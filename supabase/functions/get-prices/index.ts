// Edge Function "get-prices" per Eureka: intermediario verso Yahoo Finance (prezzi, storico giornaliero o settimanale, ricerca titoli,
// future dei metalli e cambio euro/dollaro per oro e argento fisici)
// e BCE (inflazione HICP Italia). Non usa segreti e non tocca il database.
// Rispetto alla versione del vecchio progetto: valori codificati negli indirizzi, periodo controllato,
// al massimo 60 ticker per richiesta e ricerca di al massimo 60 caratteri.
// Si installa dal pannello Supabase: Edge Functions → Deploy a new function → editor, nome "get-prices".
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MAX_TICKERS = 60;
// simbolo di Yahoo: un ticker senza borsa è di Borsa Italiana (.MI); future (GC=F), cambi (EURUSD=X)
// e indici (^...) restano come sono
const yahooSymbol = (t: string) => (t.includes(".") || /[=^]/.test(t)) ? t : `${t}.MI`;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();

    // MODALITÀ HICP (inflazione BCE): startPeriod come 2024 o 2024-01;
    // suffix "INX" = livello dell'indice (base 2025 = 100), "ANR" (di base) = variazione annua in %
    if (body.hicp) {
      const startPeriod = String(body.hicp.startPeriod ?? "");
      if (!/^\d{4}(-\d{2})?$/.test(startPeriod)) return json({ error: "startPeriod non valido" }, 400);
      const suffix = body.hicp.suffix === "INX" ? "INX" : "ANR";
      const url = `https://data-api.ecb.europa.eu/service/data/HICP/M.IT.N.000000.4D0.${suffix}?startPeriod=${encodeURIComponent(startPeriod)}&format=jsondata`;
      const res = await fetch(url, { headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" } });
      if (!res.ok) throw new Error(`ECB HTTP ${res.status}`);
      return json(await res.json());
    }

    // MODALITÀ RICERCA
    if (body.search) {
      const query = encodeURIComponent(String(body.search).slice(0, 60));
      const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${query}&lang=it-IT&region=IT&quotesCount=8&newsCount=0&listsCount=0`;
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" } });
      const data = await res.json();
      const quotes = (data?.quotes || [])
        .filter((q: any) => q.symbol && q.quoteType !== "FUTURE")
        .map((q: any) => ({
          symbol: q.symbol,
          name: q.longname || q.shortname || q.symbol,
          exchange: q.exchange || "",
          type: q.quoteType || "",
          isin: q.isin || "",
        }));
      return json(quotes);
    }

    // MODALITÀ STORICO: chiusure dal giorno indicato a oggi, per il grafico del dossier.
    // history: [{ ticker, from: "AAAA-MM-GG" }], interval: "1d" (giornaliere) o "1wk" (settimanali, di base)
    // → { ticker: { symbol, currency, interval, points: [["AAAA-MM-GG", chiusura]] } }
    if (body.history) {
      if (!Array.isArray(body.history)) return json({ error: "history deve essere un elenco" }, 400);
      const interval = body.interval === "1d" ? "1d" : "1wk";
      const items = body.history.slice(0, MAX_TICKERS);
      const results: Record<string, unknown> = {};
      for (const item of items) {
        const ticker = String(item?.ticker ?? "");
        const from = String(item?.from ?? "");
        if (!ticker || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
          results[ticker] = { error: "ticker o data non validi", points: [] };
          continue;
        }
        try {
          const symbol = yahooSymbol(ticker);
          const period1 = Math.floor(Date.parse(from + "T00:00:00Z") / 1000) - 7 * 86400; // una settimana prima
          const period2 = Math.floor(Date.now() / 1000);
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&period1=${period1}&period2=${period2}`;
          const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
          const data = await res.json();
          const r = data?.chart?.result?.[0];
          const ts: number[] = r?.timestamp ?? [];
          const close: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
          const points = ts
            .map((t, i) => [new Date(t * 1000).toISOString().slice(0, 10), close[i]])
            .filter(([, c]) => typeof c === "number" && (c as number) > 0)
            .map(([d, c]) => [d, +(c as number).toFixed(4)]);
          results[ticker] = { symbol, currency: r?.meta?.currency ?? null, interval, points,
                              error: r ? null : (data?.chart?.error?.description ?? "nessun dato") };
        } catch (e) {
          results[ticker] = { error: (e as Error).message, points: [] };
        }
      }
      return json(results);
    }

    // MODALITÀ PREZZI
    if (body.tickers) {
      if (!Array.isArray(body.tickers)) return json({ error: "tickers deve essere un elenco" }, 400);
      const tickers: string[] = body.tickers.slice(0, MAX_TICKERS).map((t: unknown) => String(t));
      const results: Record<string, { price: number | null; change: number | null; changePct: number | null }> = {};
      for (const ticker of tickers) {
        try {
          const symbol = yahooSymbol(ticker);
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
          const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
          const data = await res.json();
          const meta = data?.chart?.result?.[0]?.meta;
          const price = meta?.regularMarketPrice ?? null;
          const prevClose = meta?.chartPreviousClose ?? meta?.previousClose ?? null;
          const change = (price !== null && prevClose !== null) ? +(price - prevClose).toFixed(4) : null;
          const changePct = (change !== null && prevClose) ? +((change / prevClose) * 100).toFixed(2) : null;
          results[ticker] = { price, change, changePct };
        } catch {
          results[ticker] = { price: null, change: null, changePct: null };
        }
      }
      return json(results);
    }

    return json({ error: "Parametri mancanti" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
