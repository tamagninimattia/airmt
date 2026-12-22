// Interessi attivi di un conto (es. conto corrente remunerato): stima giornaliera, liquidazione mensile.
// Funzioni pure, senza DOM né Supabase.
//
// Regole (decise con Mattia):
// - saldo giornaliero dai movimenti reali del conto: registrati e provvisori alla loro data;
// - la parte solo a budget (budget del mese − già registrato, per causale e lato, mai sotto zero) entra
//   in due voci, entrate e uscite a budget, alla data fittizia del 2 del mese; nel mese in corso, se il 2
//   è passato, alla data di oggi; nei mesi passati non entra più;
// - interessi giornalieri sul saldo di fine giornata (mai sotto zero), giorni effettivi / giorni dell'anno,
//   al tasso annuo lordo valido quel giorno (periodi dal/al);
// - liquidazione il 1° del mese dopo, al netto delle imposte (26%): finché non è registrata nel Giornale
//   entra nel saldo come stima; registrata, vale l'importo reale e la differenza è l'arrotondamento;
// - la stima netta alimenta il budget della voce degli interessi nel mese della liquidazione.
import { round2 } from './format.js';

export const TAX_RATE = 0.26;

const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;   // m: 0 = gennaio
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const daysInYear = (y) => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);

// Tasso annuo lordo (%) valido in un giorno: il periodo iniziato più di recente che lo comprende
export function rateOn(rates, iso) {
  let best = null;
  for (const r of rates) {
    if (r.valid_from <= iso && (!r.valid_to || iso <= r.valid_to) && (!best || r.valid_from > best.valid_from)) best = r;
  }
  return best ? Number(best.rate) : null;
}

// Controlli sui periodi dei tassi: date, tasso, sovrapposizioni. Restituisce i messaggi d'errore.
export function validateRates(rates) {
  const errors = [];
  for (const r of rates) {
    if (!r.valid_from) errors.push('Ogni tasso ha bisogno della data di inizio.');
    else if (r.valid_to && r.valid_to < r.valid_from) errors.push(`Il periodo dal ${r.valid_from} finisce prima di iniziare.`);
    const v = Number(r.rate);
    if (r.rate === '' || r.rate == null || !Number.isFinite(v) || v < 0 || v > 100) {
      errors.push(`Il tasso del periodo dal ${r.valid_from || '?'} deve essere un numero tra 0 e 100.`);
    }
  }
  const sorted = rates.filter((r) => r.valid_from).sort((a, b) => a.valid_from.localeCompare(b.valid_from));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    if (!prev.valid_to || prev.valid_to >= sorted[i].valid_from) {
      errors.push(`I periodi dal ${prev.valid_from} e dal ${sorted[i].valid_from} si sovrappongono.`);
    }
  }
  return errors;
}

/**
 * Stima degli interessi di un anno su un conto patrimoniale.
 * input = {
 *   year, account,                 // conto patrimoniale (side: attivo/passivo)
 *   income,                        // voce di ricavo degli interessi (conto economico) o null
 *   opening,                       // saldo iniziale dell'anno
 *   entries,                       // registrazioni dell'anno, confermate e provvisorie ({ provisional })
 *   causali,                       // tutte le causali
 *   budget,                        // risultato di computeBudget (moves, econ)
 *   rates,                         // [{ valid_from, valid_to, rate }] del conto
 *   today,                         // 'aaaa-mm-gg'
 *   nextJanuary                    // anno dopo già creato: { registered, closed, budget } del suo gennaio
 *                                  // (liquidazione di dicembre registrata, mese chiuso, budget della voce); null se non c'è
 * }
 * Restituisce { months: [12], days, warnings, nextJanuary }.
 */
export function interestPlan({ year, account, income = null, opening = 0, entries, causali, budget, rates, today,
                               nextJanuary = null }) {
  const sign = account.side === 'passivo' ? -1 : 1;
  const delta = (e) => (e.debit_account_id === account.id ? sign : -sign) * Number(e.amount);
  const isInterest = (e) => Boolean(income) && e.debit_account_id === account.id && e.credit_account_id === income.id;
  const mine = entries.filter((e) => +e.entry_date.slice(0, 4) === year &&
    (e.debit_account_id === account.id || e.credit_account_id === account.id));

  const flows = new Map();   // giorno iso -> [{ kind, label, amount, ... }]
  const flow = (iso, f) => { if (!flows.has(iso)) flows.set(iso, []); flows.get(iso).push(f); };
  const months = Array.from({ length: 12 }, (_, m) => ({
    month: m + 1, budgetIn: 0, budgetOut: 0, budgetDate: null, registered: 0, hasRegistered: false,
    gross: 0, tax: 0, net: 0, days: 0, balanceSum: 0, missingRate: 0
  }));

  // movimenti reali (anche provvisori) alla loro data; le liquidazioni registrate a parte per mese
  const registeredBy = new Map();   // "causale|lato|mese" -> importo registrato (interessi esclusi)
  for (const e of mine) {
    const m = +e.entry_date.slice(5, 7) - 1;
    const c = causali.find((x) => x.id === e.causale_id);
    if (isInterest(e)) {
      months[m].registered = round2(months[m].registered + Number(e.amount));
      months[m].hasRegistered = true;
      flow(e.entry_date, { kind: 'interessi', label: 'Interessi registrati', amount: delta(e), provisional: e.provisional, note: e.note });
      continue;
    }
    const side = e.debit_account_id === account.id ? 'dare' : 'avere';
    const key = `${e.causale_id}|${side}|${m}`;
    registeredBy.set(key, (registeredBy.get(key) ?? 0) + Number(e.amount));
    flow(e.entry_date, { kind: e.provisional ? 'provvisorio' : 'reale', label: c?.description ?? '', amount: delta(e), note: e.note,
                         other: side === 'dare' ? e.credit_account_id : e.debit_account_id });
  }

  // parte solo a budget: budget − registrato per causale e lato, mai sotto zero, al 2 del mese
  // (oggi se il 2 del mese in corso è passato; i mesi passati non contano più)
  const todayYm = today.slice(0, 7);
  const byCausale = budget.moves.get(account.id) ?? new Map();
  const incomeBudget = income ? (budget.econ.get(income.id) ?? new Array(12).fill(0)) : null;
  for (let m = 0; m < 12; m++) {
    const ym = isoDay(year, m, 1).slice(0, 7);
    if (ym < todayYm) continue;
    let budgetIn = 0;
    let budgetOut = 0;
    for (const [causaleId, s] of byCausale) {
      for (const side of ['dare', 'avere']) {
        let b = s[side][m];
        // la voce degli interessi non è un movimento da stimare qui: la sua parte di budget si toglie
        if (income && causaleId === income.standard_causale_id && side === 'dare') b -= incomeBudget[m];
        const rest = round2(b - (registeredBy.get(`${causaleId}|${side}|${m}`) ?? 0));
        if (rest <= 0) continue;
        const d = (side === 'dare' ? sign : -sign) * rest;
        if (d > 0) budgetIn += d; else budgetOut -= d;
      }
    }
    const day = ym === todayYm ? Math.max(2, +today.slice(8, 10)) : 2;
    const iso = isoDay(year, m, Math.min(day, daysInMonth(year, m)));
    months[m].budgetIn = round2(budgetIn);
    months[m].budgetOut = round2(budgetOut);
    months[m].budgetDate = iso;
    if (budgetIn) flow(iso, { kind: 'budget', label: 'Entrate a budget', amount: round2(budgetIn) });
    if (budgetOut) flow(iso, { kind: 'budget', label: 'Uscite a budget', amount: -round2(budgetOut) });
  }

  // gennaio: la liquidazione di dicembre dell'anno prima, se non è registrata, vale il budget della voce
  if (income && !months[0].hasRegistered && incomeBudget[0]) {
    flow(isoDay(year, 0, 1), { kind: 'stima', label: 'Interessi a budget', amount: sign * incomeBudget[0] });
  }

  // giorno per giorno: saldo di fine giornata e interessi maturati
  const yearDays = daysInYear(year);
  const days = [];
  let balance = Number(opening);
  let accrued = 0;
  for (let m = 0; m < 12; m++) {
    const first = isoDay(year, m, 1);
    // liquidazione del mese prima, se non è registrata: entra la stima netta il 1°
    if (m > 0 && !months[m].hasRegistered && months[m - 1].net) {
      flow(first, { kind: 'stima', label: 'Interessi stimati (netti)', amount: sign * months[m - 1].net });
    }
    for (let d = 1; d <= daysInMonth(year, m); d++) {
      const iso = isoDay(year, m, d);
      const today_ = flows.get(iso) ?? [];
      for (const f of today_) balance += f.amount;
      balance = round2(balance);
      const rate = rateOn(rates, iso);
      if (rate == null) months[m].missingRate++;
      // un saldo negativo non matura interessi; per un conto passivo il saldo "naturale" non conta
      const base = sign === 1 ? Math.max(0, balance) : 0;
      const interest = rate == null ? 0 : base * rate / 100 / yearDays;
      accrued += interest;
      months[m].days++;
      months[m].balanceSum += balance;
      days.push({ date: iso, flows: today_, balance, rate, interest });
    }
    const gross = round2(accrued);
    months[m].gross = gross;
    months[m].tax = round2(gross * TAX_RATE);
    months[m].net = round2(gross - months[m].tax);
    months[m].avgBalance = round2(months[m].balanceSum / months[m].days);
    accrued = 0;
  }

  // liquidazione: il 1° del mese dopo; registrata (mese dopo) → arrotondamento = reale − stima
  // (dicembre: gennaio dell'anno dopo, se è già stato creato)
  for (let m = 0; m < 12; m++) {
    const L = m < 11 ? months[m + 1]
      : nextJanuary?.registered ? { hasRegistered: true, registered: round2(nextJanuary.registered) } : null;
    months[m].liquidation = m < 11 ? isoDay(year, m + 1, 1) : isoDay(year + 1, 0, 1);
    months[m].paid = L?.hasRegistered ? L.registered : null;
    months[m].rounding = L?.hasRegistered ? round2(L.registered - months[m].net) : null;
  }

  const warnings = [];
  if (!rates.length) warnings.push('Nessun tasso inserito: senza tasso gli interessi sono zero.');
  else {
    const gaps = months.filter((x) => x.missingRate).map((x) => x.month);
    if (gaps.length) warnings.push('Giorni senza tasso in ' + gaps.length + (gaps.length === 1 ? ' mese' : ' mesi') + ': lì gli interessi sono zero.');
  }
  if (!income) warnings.push('Scegli la voce degli interessi: senza, le liquidazioni registrate non si riconoscono.');
  else if (!causali.some((c) => c.id === income.standard_causale_id && c.debit_account_id === account.id)) {
    warnings.push(`Il canale standard di «${income.name}» non porta sul conto «${account.name}»: il budget scritto qui non muoverebbe questo conto.`);
  }
  return { year, months, days, warnings, nextJanuary };
}

/**
 * Budget della voce degli interessi da scrivere: la stima netta del mese m va nel mese della liquidazione
 * (m + 1; dicembre va nel gennaio dell'anno dopo, se è già stato creato). Si saltano i mesi chiusi e
 * quelli con la liquidazione già registrata. Restituisce solo i mesi che cambiano: [{ year, month, from, to }].
 */
export function interestBudgetChanges(plan, current, closedMonths = new Set()) {
  const out = [];
  for (let m = 0; m < 11; m++) {
    const L = m + 1;                  // indice del mese della liquidazione
    if (closedMonths.has(L + 1) || plan.months[L].hasRegistered) continue;
    const to = plan.months[m].net;
    const from = round2(current[L] ?? 0);
    if (from !== to) out.push({ year: plan.year, month: L + 1, from, to });
  }
  const next = plan.nextJanuary;
  if (next && !next.closed && !next.registered) {
    const to = plan.months[11].net;
    const from = round2(next.budget ?? 0);
    if (from !== to) out.push({ year: plan.year + 1, month: 1, from, to });
  }
  return out;
}

/**
 * Liquidazione di un mese da registrare nel Giornale (pulsante «Registra» della pagina Interessi, deciso
 * con Mattia): movimento provvisorio alla data della liquidazione (il 1° del mese dopo) con la stima
 * netta, sulla voce degli interessi, con la causale di ricavo del conto (prima il canale standard della
 * voce). Si propone solo se la liquidazione è arrivata (data ≤ oggi), non è ancora registrata e la stima
 * è positiva. month: un mese di interestPlan. Restituisce { entry } oppure { error } oppure null.
 */
export function liquidationEntry({ month, account, income, causali, today, label = '' }) {
  if (!income || !month || month.paid != null || !(month.net > 0) || month.liquidation > today) return null;
  const list = causali.filter((c) => c.kind === 'ricavo' && c.active !== false && c.debit_account_id === account.id);
  const causale = list.find((c) => c.id === income.standard_causale_id) ?? list[0];
  if (!causale) return { error: `Manca una causale di ricavo su «${account.name}»: creala in Impostazioni → Causali.` };
  return { entry: { entry_date: month.liquidation, causale_id: causale.id, debit_account_id: account.id,
                    credit_account_id: income.id, amount: round2(month.net), provisional: true,
                    note: `Interessi ${label} (stima)`.replace(/\s+/g, ' ') } };
}
