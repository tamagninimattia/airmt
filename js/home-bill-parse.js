// Home, lettura delle bollette (deciso con Mattia): dal testo del PDF (js/home-pdf.js) ricava tipo, fornitore,
// numero e data della fattura, periodo, consumo, importo e scadenza. Regole scritte sulle bollette di Enel Energia
// (luce e gas), TIM (internet) e Hera (acqua); per gli altri fornitori si prova con regole generiche e il resto si
// scrive a mano nell'anteprima. Funzioni pure, provate in tests/home.test.js con testi inventati.

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const monthIndex = (word) => {
  const w = String(word).toLowerCase().replace(/\.$/, '');
  return MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w.slice(0, 3)) + 1;   // 0 = sconosciuto
};
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fullYear = (y) => (String(y).length === 2 ? 2000 + Number(y) : Number(y));

// "12/01/2025", "12.01.2025", "12/01/25" -> "2025-01-12"
export function parseDate(s) {
  const m = String(s ?? '').match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), fullYear(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > lastDay(y, mo)) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
// "30 dicembre 2026" -> "2026-12-30"
function wordDate(day, month, year) {
  const mo = monthIndex(month);
  const y = fullYear(year);
  const d = Number(day);
  if (!mo || d < 1 || d > lastDay(y, mo)) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
// "1.234,56" -> 1234.56; "17,000" -> 17; "83,26" -> 83.26
export function parseNumber(s) {
  const t = String(s ?? '').replace(/\s/g, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+(,\d+)?$/.test(t)) return null;
  return Number(t.replace(/\./g, '').replace(',', '.'));
}

const NUM = '(\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d+,\\d{2})';      // importo con 2 decimali
const QTY = '(\\d{1,3}(?:\\.\\d{3})*(?:,\\d+)?|\\d+(?:,\\d+)?)';   // consumo
const DATE = '(\\d{1,2}[./]\\d{1,2}[./]\\d{2,4})';
const find = (text, re) => text.match(re);

// Unità dei consumi come possono uscire dal PDF: «Smc», «S mc», «Sm c», «mc», «m³», «m3», «kWh», «kW h»
const UNITS = { luce: 'k\\s?W\\s?h', gas: 'S\\s?m\\s?c|S\\s?m\\s?3|S\\s?m³|m\\s?c\\b|m³|m3\\b', acqua: 'm\\s?c\\b|m³|m3\\b' };
const unitOf = (type) => UNITS[type] ?? `${UNITS.luce}|${UNITS.gas}`;
// Consumo dopo un'etichetta («Quanto ho consumato?»): il primo numero seguito dall'unità entro 200 caratteri,
// anche se in mezzo il PDF mette altre scritte («nel periodo», «consumi rilevati»…) o l'unità prima del numero
function consumptionAfter(t, label) {
  const i = t.search(label);
  if (i < 0) return null;
  const win = t.slice(i, i + 200).replace(label, ' ');
  const u = unitOf(null);   // tutte le unità: il tipo potrebbe essere sbagliato
  const m = win.match(new RegExp('(?<![\\d.,/])' + QTY + '\\s*(?:' + u + ')', 'i'))
         ?? win.match(new RegExp('(?:' + u + ')\\s*' + QTY + '(?![\\d.,/])', 'i'));
  return m ? parseNumber(m[1]) : null;
}
// Ripiego: un'etichetta di consumo con numero e unità in tutto il testo, saltando consumo annuo, medio e progressivo
function consumptionAnywhere(t, type) {
  const u = unitOf(type);
  for (const m of t.matchAll(new RegExp('(?:consumo|consumato|consumi)[^€]{0,80}?(?<![\\d.,/])' + QTY + '\\s*(?:' + u + ')', 'gi'))) {
    if (!/annu|12 mesi|medio|progressiv|storic/i.test(m[0])) return parseNumber(m[1]);
  }
  return null;
}

// testo del PDF -> una riga sola con spazi semplici (le regole non dipendono da come il PDF va a capo)
export const flatten = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function detectSupplier(t) {
  if (/Enel Energia/i.test(t)) return 'Enel Energia';
  if (/\bTIM\s+S\.p\.A\b|telecomitalia|Offerta TIM/i.test(t)) return 'TIM';
  if (/\bHERA\b|gruppohera/i.test(t)) return 'Hera';
  return null;
}

// Il testo legale delle bollette nomina sia «energia elettrica» sia «gas naturale»: valgono le intestazioni
// (Codice PDR, Codice POD, titoli in maiuscolo) e il fornitore
function detectType(t, supplier) {
  if (supplier === 'Hera') return /\bAcqua\b|acquedotto/i.test(t) ? 'acqua' : null;
  if (supplier === 'TIM') return 'internet';
  if (/Codice PDR|GAS NATURALE/.test(t)) return 'gas';
  if (/Codice POD|ENERGIA ELETTRICA/.test(t)) return 'luce';
  if (/acquedotto/i.test(t)) return 'acqua';
  if (/\bSmc\b/.test(t)) return 'gas';
  if (/\bkWh\b/.test(t)) return 'luce';
  return null;
}

// Periodo «SET. 2024 - DIC. 2024» (Enel) -> dal primo giorno del primo mese all'ultimo dell'ultimo
function monthRange(t) {
  const m = t.match(/Periodo\s+([A-Za-zÀ-ú]{3,})\.?\s+(\d{4})\s*[-–]\s*([A-Za-zÀ-ú]{3,})\.?\s+(\d{4})/i);
  if (!m) return null;
  const [m1, y1, m2, y2] = [monthIndex(m[1]), Number(m[2]), monthIndex(m[3]), Number(m[4])];
  if (!m1 || !m2) return null;
  return { from: `${y1}-${pad(m1)}-01`, to: `${y2}-${pad(m2)}-${pad(lastDay(y2, m2))}` };
}

function parseEnel(t, out) {
  // da pagare = bolletta + canone TV: prima «TOTALE DA PAGARE», poi il numero subito dopo «Quanto pago…?» (bollette senza canone)
  let m = find(t, new RegExp('TOTALE DA PAGARE\\s*' + NUM, 'i')) ?? find(t, new RegExp('Quanto pago per questa bolletta\\?\\s*' + NUM));
  if (m) out.amount = parseNumber(m[1]);
  m = find(t, new RegExp('Quando Scade\\?\\s*' + DATE, 'i'));
  if (m) out.due_date = parseDate(m[1]);
  m = find(t, new RegExp('fattura elettronica n\\.\\s*(\\d+)\\s+del\\s+' + DATE, 'i'));
  if (m) { out.invoice_number = m[1]; out.issue_date = parseDate(m[2]); }
  // bollette vecchie «Quanto ho consumato?», nuove «Consumo del periodo» in prima pagina; poi il dettaglio «Consumo Fatturato»
  for (const label of [/Quanto ho consumato\s*\?/i, /Consumo del periodo/i, /Consumo Fatturato/i]) {
    out.consumption = consumptionAfter(t, label);
    if (out.consumption != null) break;
  }
  // luce: periodo esatto dei consumi; gas: mesi della bolletta
  m = find(t, new RegExp('Consumo (?:rilevato|fatturato)\\s*\\(dal\\s+' + DATE + '\\s+al\\s+' + DATE + '\\)', 'i'));
  const range = m ? { from: parseDate(m[1]), to: parseDate(m[2]) } : monthRange(t);
  if (range) { out.period_from = range.from; out.period_to = range.to; }
  // canone TV dentro la bolletta della luce: si paga con la bolletta, ma non è un costo della fornitura
  m = find(t, new RegExp('Canone di abbonamento alla televisione per uso privato\\s+dal\\s+\\S+\\s+al\\s+\\S+\\s*\\(VF\\)\\s*' + NUM, 'i'))
    ?? find(t, new RegExp('Canone di abbonamento alla televisione per uso privato\\s*' + NUM, 'i'));
  if (m) out.extra_amount = parseNumber(m[1]);
}

function parseTim(t, out) {
  let m = find(t, /Numero fattura:\s*([A-Z0-9]+)/i);
  if (m) out.invoice_number = m[1];
  m = find(t, new RegExp('Data emissione:\\s*' + DATE, 'i'));
  if (m) out.issue_date = parseDate(m[1]);
  m = find(t, new RegExp('RATA UNICA entro il\\s+' + DATE + '\\s+Euro\\s+' + NUM, 'i'));
  if (m) { out.due_date = parseDate(m[1]); out.amount = parseNumber(m[2]); }
  if (out.amount == null) {
    m = find(t, new RegExp('Totale da pagare\\s*€\\s*' + NUM, 'i'));
    if (m) out.amount = parseNumber(m[1]);
  }
  if (!out.due_date) {
    // «Scadenza 09 Febbraio» con l'anno vicino: l'anno della fattura, o il successivo se il mese viene prima
    m = find(t, /(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/i);
    if (m && out.issue_date) {
      const y = Number(out.issue_date.slice(0, 4));
      const d = wordDate(m[1], m[2], y);
      out.due_date = d && d < out.issue_date ? wordDate(m[1], m[2], y + 1) : d;
    }
  }
  // periodo «01 gen 26 - 31 gen 26»
  m = find(t, /(\d{1,2})\s+([a-z]{3})\s+(\d{2})\s*-\s*(\d{1,2})\s+([a-z]{3})\s+(\d{2})/i);
  if (m) { out.period_from = wordDate(m[1], m[2], m[3]); out.period_to = wordDate(m[4], m[5], m[6]); }
}

function parseHera(t, out) {
  let m = find(t, new RegExp('Totale da pagare\\s*' + NUM + '\\s*€', 'i')) ?? find(t, new RegExp('Totale fattura\\s*' + NUM, 'i'));
  if (m) out.amount = parseNumber(m[1]);
  m = find(t, new RegExp('Scadenza\\s*' + DATE, 'i'));
  if (m) out.due_date = parseDate(m[1]);
  if (!out.due_date) {
    m = find(t, /Scadenza\s*(\d{1,2})\s+([a-zà]+)\s+(\d{4})/i);
    if (m) out.due_date = wordDate(m[1], m[2], m[3]);
  }
  m = find(t, /fattura elettronica valida ai fini fiscali\s*(\d+)/i) ?? find(t, /fattura elettronica Hera S\.?p\.?a\.? n\.\s*(\d+)/i);
  if (m) out.invoice_number = m[1];
  m = find(t, new RegExp('Data emissione\\s*' + DATE, 'i'));
  if (m) out.issue_date = parseDate(m[1]);
  m = find(t, new RegExp('Consumo (?:stimato|rilevato|effettivo|fatturato)?\\s*dal\\s+' + DATE + '\\s+al\\s+' + DATE, 'i'));
  if (m) { out.period_from = parseDate(m[1]); out.period_to = parseDate(m[2]); }
  m = find(t, new RegExp('Consumo fatturato \\(metri cubi\\)\\s*' + QTY + '\\s*mc', 'i'))
    ?? find(t, new RegExp('\\(\\d+ giorni\\)\\s*' + QTY + '\\s*mc', 'i'));
  if (m) out.consumption = parseNumber(m[1]);
}

// Regole generiche per i fornitori sconosciuti: importo, scadenza, periodo «dal … al …»
function parseGeneric(t, out) {
  let m;
  if (out.amount == null) {
    // in ordine: il totale da pagare comprende le voci fuori bolletta (canone TV)
    for (const label of ['Totale da pagare', 'Importo da pagare', 'Totale bolletta', 'Totale fattura']) {
      m = find(t, new RegExp(label + '\\s*(?:€|euro)?\\s*' + NUM, 'i'));
      if (m) break;
    }
    if (m) out.amount = parseNumber(m[1]);
  }
  if (!out.due_date) {
    m = find(t, new RegExp('(?:Scadenza|Scade il|da pagare entro il|entro il)\\s*:?\\s*' + DATE, 'i'));
    if (m) out.due_date = parseDate(m[1]);
  }
  if (!out.period_from) {
    m = find(t, new RegExp('dal\\s+' + DATE + '\\s+al\\s+' + DATE, 'i'));
    if (m) { out.period_from = parseDate(m[1]); out.period_to = parseDate(m[2]); }
  }
}

// testo -> campi trovati (null dove non trovati) e l'elenco di quelli trovati
export function parseBillText(text) {
  const t = flatten(text);
  const supplier = detectSupplier(t);
  const out = { bill_type: detectType(t, supplier), supplier, invoice_number: null, issue_date: null, period_from: null,
                period_to: null, consumption: null, amount: null, extra_amount: null, due_date: null };
  if (supplier === 'Enel Energia') parseEnel(t, out);
  else if (supplier === 'TIM') parseTim(t, out);
  else if (supplier === 'Hera') parseHera(t, out);
  parseGeneric(t, out);
  if (out.consumption == null && ['luce', 'gas', 'acqua'].includes(out.bill_type)) out.consumption = consumptionAnywhere(t, out.bill_type);
  out.found = Object.entries(out).filter(([k, v]) => k !== 'found' && v != null).map(([k]) => k);
  return out;
}
