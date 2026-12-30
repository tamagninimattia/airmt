// P.IVA (deciso con Mattia, dicembre 2026): la posizione professionale di Mattia, in regime forfettario.
// Regole pure delle fatture emesse: totale = imponibile + cassa previdenza (4% dell'imponibile), senza IVA né
// ritenuta; imposta di bollo di 2 € sempre a carico di Mattia e fuori dal totale, cartacea (C) o elettronica (E).
import { parseAmount, round2 } from './format.js';
import { parseDate, parseImportAmount } from './import-model.js';

export const CASSA_RATE = 0.04;
export const STAMP_AMOUNT = 2;
export const STAMP_THRESHOLD = 77.47;   // sopra questo importo la fattura senza IVA vuole il bollo
export const STAMP_TYPES = [
  { code: 'E', label: 'Elettronico' },
  { code: 'C', label: 'Cartaceo' },
];
export const stampLabel = (code) => STAMP_TYPES.find((t) => t.code === code)?.label ?? '';

const clean = (s) => String(s ?? '').trim();
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
  && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;   // niente 30 febbraio
const norm = (s) => clean(s).toLowerCase().replace(/\s+/g, ' ');

export const cassaOf = (taxable) => round2(Number(taxable) * CASSA_RATE);
export const invoiceTotal = (inv) => round2(Number(inv.taxable) + Number(inv.cassa));
export const stampDue = (inv) => (inv.stamp ? STAMP_AMOUNT : 0);
export const invoiceYear = (inv) => Number(String(inv.invoice_date).slice(0, 4));
// Emessa o prevista (deciso con Mattia): a inizio anno le fatture si scrivono come previste e si segnano
// emesse quando si emettono; le righe vecchie senza il campo sono emesse
export const isIssued = (inv) => inv.issued !== false;

// Numero della fattura confrontato senza spazi né maiuscole («12/2026» e «12 / 2026» sono lo stesso)
const numKey = (n) => clean(n).toLowerCase().replace(/\s+/g, '');
const sameInvoice = (a, number, year) => numKey(a.number) === numKey(number) && invoiceYear(a) === year;

// Ordine naturale dei numeri («2» prima di «10»)
const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });
export function sortInvoices(list, desc = true) {
  const s = [...list].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || collator.compare(a.number ?? '', b.number ?? ''));
  return desc ? s.reverse() : s;
}

// Numero proposto per una fattura nuova dell'anno: il più alto dell'anno + 1, con lo stesso suffisso
// («7/2026» -> «8/2026»; «7» -> «8»); «1» se l'anno non ne ha. Contano solo le emesse.
// Con il nuovo anno la numerazione ricomincia da 1 (deciso con Mattia), con la forma delle fatture
// dell'ultimo anno prima: zeri davanti, prefisso e suffisso, con l'anno cambiato (10/2026 -> 1/2027).
export function nextNumber(invoices, year) {
  let best = null;
  let prev = null;
  for (const inv of invoices) {
    if (!isIssued(inv)) continue;
    const m = /^(\D*)(\d+)(.*)$/.exec(clean(inv.number));
    if (!m) continue;
    const y = invoiceYear(inv);
    const cur = { pre: m[1], n: Number(m[2]), post: m[3], width: m[2].length, zero: m[2].startsWith('0'), year: y };
    if (y === year && (!best || cur.n > best.n)) best = cur;
    if (y < year && (!prev || cur.year > prev.year || (cur.year === prev.year && cur.n > prev.n))) prev = cur;
  }
  if (best) return best.pre + String(best.n + 1).padStart(best.width, '0') + best.post;
  if (!prev) return '1';
  const swap = (s) => s.replace(new RegExp(`(^|\\D)${prev.year}(?!\\d)`, 'g'), `$1${year}`)
    .replace(new RegExp(`(^|\\D)${String(prev.year).slice(2)}(?!\\d)`, 'g'), `$1${String(year).slice(2)}`);
  // zeri davanti solo se il numero li aveva (007, non 10)
  const width = prev.zero ? prev.width : 1;
  return swap(prev.pre) + '1'.padStart(width, '0') + swap(prev.post);
}

// Bollo proposto: sopra la soglia quello usato l'ultima volta (di base elettronico), sotto nessuno
export const proposedStamp = (total, last = 'E') => (Number(total) > STAMP_THRESHOLD ? (last || 'E') : '');

/**
 * Fattura -> { row, errors }. input con testi (dal modulo) o valori (dal file); others = fatture già salvate
 * (per il numero doppio nello stesso anno; la fattura in modifica, con lo stesso id, non conta).
 * cassa vuota = 4% dell'imponibile. issued: emessa (di base) o prevista; una prevista può non avere il numero.
 */
export function validateInvoice(input, others = []) {
  const errors = [];
  const issued = input.issued === undefined ? true : Boolean(input.issued);
  const number = clean(input.number);
  if (!number && issued) errors.push('Scrivi il numero della fattura.');
  const date = clean(input.invoice_date);
  if (!validDate(date)) errors.push('Scrivi la data della fattura.');
  const fte = clean(input.fte_date) || null;
  if (fte && !validDate(fte)) errors.push('La data di emissione della fattura elettronica non è valida.');
  else if (fte && validDate(date) && fte < date) errors.push('La fattura elettronica non può essere emessa prima della data della fattura.');
  const client = clean(input.client);
  if (!client) errors.push('Scrivi il cliente.');
  const taxable = typeof input.taxable === 'number' ? round2(input.taxable) : parseAmount(input.taxable);
  if (Number.isNaN(taxable) || !(taxable > 0)) errors.push('Scrivi un imponibile maggiore di zero.');
  const cassaText = typeof input.cassa === 'number' ? input.cassa : clean(input.cassa);
  let cassa = cassaText === '' || cassaText == null ? (taxable > 0 ? cassaOf(taxable) : NaN)
    : typeof cassaText === 'number' ? round2(cassaText) : parseAmount(cassaText);
  if (Number.isNaN(cassa) || cassa < 0) { if (taxable > 0) errors.push('La cassa previdenza non è un importo valido.'); cassa = NaN; }
  const stamp = clean(input.stamp).toUpperCase() || null;
  if (stamp && !STAMP_TYPES.some((t) => t.code === stamp)) errors.push('Il bollo è C (cartaceo), E (elettronico) o vuoto.');
  const paid = clean(input.paid_date) || null;
  if (paid && !validDate(paid)) errors.push('La data di incasso non è valida.');
  if (number && issued && validDate(date)) {
    const year = Number(date.slice(0, 4));
    if (others.some((o) => (input.id == null || o.id !== input.id) && isIssued(o) && sameInvoice(o, number, year))) errors.push(`C'è già una fattura n. ${number} del ${year}.`);
  }
  const row = { number: number || null, invoice_date: date, fte_date: fte, client, taxable, cassa, stamp, paid_date: paid, issued };
  return { row, errors };
}

// Avvisi che non bloccano: cassa diversa dal 4%, bollo mancante sopra la soglia o presente sotto
export function invoiceWarnings(row) {
  const out = [];
  if (row.taxable > 0 && Math.abs(row.cassa - cassaOf(row.taxable)) > 0.01) out.push(`la cassa non è il 4% dell'imponibile (${cassaOf(row.taxable).toFixed(2).replace('.', ',')})`);
  const total = invoiceTotal(row);
  if (total > STAMP_THRESHOLD && !row.stamp) out.push('sopra 77,47 € serve il bollo');
  if (total <= STAMP_THRESHOLD && row.stamp) out.push('fino a 77,47 € il bollo non serve');
  return out;
}

// ── Caricamento da Excel/CSV ─────────────────────────────────────────────────
// Colonne riconosciute dall'intestazione (prima riga), in qualsiasi ordine; Cassa e Totale facoltative
const COLUMNS = {
  number: ['numero', 'n.', 'n', 'nr', 'numero fattura'],
  invoice_date: ['data', 'data fattura'],
  fte_date: ['data fte', 'data emissione fte', 'emissione fte', 'data emissione', 'fte'],
  client: ['cliente'],
  taxable: ['imponibile'],
  cassa: ['cassa', 'cassa previdenza', 'cassa 4%', 'contributo integrativo'],
  total: ['totale', 'totale fattura'],
  stamp: ['bollo', 'imposta di bollo'],
  paid_date: ['data incasso', 'incasso', 'incassata', 'data pagamento'],
  issued: ['emessa', 'emesse'],
};
export const TEMPLATE_HEADERS = ['Numero', 'Data', 'Data FTE', 'Cliente', 'Imponibile', 'Cassa', 'Totale', 'Bollo', 'Data incasso', 'Emessa'];
// Colonna «Emessa» (facoltativa, vuota = sì): sì/no, x, 1/0, vero/falso; null se non si capisce
export function parseIssued(v) {
  if (v === '' || v == null || v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  const s = norm(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (['si', 's', 'x', '1', 'vero', 'true', 'emessa'].includes(s)) return true;
  if (['no', 'n', '0', 'falso', 'false', 'prevista'].includes(s)) return false;
  return null;
}

// Intestazione -> { campo: indice della colonna }; null se mancano le colonne obbligatorie
export function headerMap(cells) {
  const map = {};
  cells.forEach((c, i) => {
    const n = norm(c).replace(/[()]/g, '').trim();
    for (const [field, names] of Object.entries(COLUMNS)) if (map[field] == null && names.includes(n)) map[field] = i;
  });
  const missing = ['number', 'invoice_date', 'client', 'taxable'].filter((f) => map[f] == null);
  return { map, missing: missing.map((f) => ({ number: 'Numero', invoice_date: 'Data', client: 'Cliente', taxable: 'Imponibile' }[f])) };
}

const cellDate = (v) => (v === '' || v == null ? '' : parseDate(v) ?? '?');
const cellAmount = (v) => (v === '' || v == null ? '' : parseImportAmount(v));

/**
 * Righe del file ({ line, cells }, la prima è l'intestazione) -> { items, errors, missing }.
 * items: { line, row, warnings, duplicate } (duplicate = numero già salvato nello stesso anno, escluso di base);
 * errors: { line, message } per le righe da correggere nel file.
 */
export function parseInvoiceImport(table, existing = []) {
  if (!table.length) return { items: [], errors: [], missing: ['Numero', 'Data', 'Cliente', 'Imponibile'] };
  const { map, missing } = headerMap(table[0].cells);
  if (missing.length) return { items: [], errors: [], missing };
  const items = [], errors = [];
  const seen = [];
  for (const r of table.slice(1)) {
    const get = (f) => (map[f] == null ? '' : r.cells[map[f]] ?? '');
    const dates = { invoice_date: cellDate(get('invoice_date')), fte_date: cellDate(get('fte_date')), paid_date: cellDate(get('paid_date')) };
    const bad = Object.entries(dates).filter(([, v]) => v === '?').map(([k]) => ({ invoice_date: 'Data', fte_date: 'Data FTE', paid_date: 'Data incasso' }[k]));
    const issued = parseIssued(get('issued'));
    const taxable = cellAmount(get('taxable'));
    const cassa = cellAmount(get('cassa'));
    const { row, errors: errs } = validateInvoice({
      number: typeof get('number') === 'number' ? String(get('number')) : get('number'),
      invoice_date: dates.invoice_date === '?' ? '' : dates.invoice_date,
      fte_date: dates.fte_date === '?' ? '' : dates.fte_date,
      client: get('client'), taxable: taxable === '' ? '' : taxable, cassa,
      stamp: get('stamp'), paid_date: dates.paid_date === '?' ? '' : dates.paid_date, issued: issued ?? true,
    }, seen);
    // una data sbagliata si dice una volta sola (senza anche «scrivi la data»)
    const msgs = [...bad.map((c) => `«${c}» non è una data valida.`), ...(issued === null ? ['«Emessa» è sì o no.'] : []), ...errs.filter((e) => !(dates.invoice_date === '?' && /^Scrivi la data/.test(e)))];
    const total = cellAmount(get('total'));
    if (!msgs.length && typeof total === 'number' && !Number.isNaN(total) && Math.abs(total - invoiceTotal(row)) > 0.01) {
      msgs.push(`il totale ${total.toFixed(2).replace('.', ',')} non è imponibile + cassa (${invoiceTotal(row).toFixed(2).replace('.', ',')}).`);
    }
    if (msgs.length) { errors.push({ line: r.line, message: msgs.join(' ') }); continue; }
    seen.push(row);
    const year = invoiceYear(row);
    items.push({ line: r.line, row, warnings: invoiceWarnings(row), duplicate: Boolean(row.number) && row.issued && existing.some((e) => isIssued(e) && sameInvoice(e, row.number, year)) });
  }
  return { items, errors, missing: [] };
}

// ── Riepilogo per anno ───────────────────────────────────────────────────────
// Per ogni anno: fatture emesse (data della fattura) con imponibile, cassa e totale; incassato nell'anno
// (data di incasso, come conta il forfettario) e fatture dell'anno ancora da incassare; bolli dovuti.
export function yearSummary(invoices) {
  const years = new Map();
  const at = (y) => {
    if (!years.has(y)) years.set(y, { year: y, count: 0, taxable: 0, cassa: 0, total: 0, paid: 0, paidTaxable: 0, open: 0, openCount: 0, stamps: 0,
      plannedCount: 0, plannedTaxable: 0, plannedTotal: 0 });
    return years.get(y);
  };
  for (const inv of invoices) {
    const y = at(invoiceYear(inv));
    if (!isIssued(inv)) {   // prevista: a parte, fuori da fatturato, incassi e bolli
      y.plannedCount += 1;
      y.plannedTaxable += Number(inv.taxable);
      y.plannedTotal += invoiceTotal(inv);
      continue;
    }
    y.count += 1;
    y.taxable += Number(inv.taxable);
    y.cassa += Number(inv.cassa);
    y.total += invoiceTotal(inv);
    y.stamps += stampDue(inv);
    if (inv.paid_date) {
      const p = at(Number(inv.paid_date.slice(0, 4)));
      p.paid += invoiceTotal(inv);
      p.paidTaxable += Number(inv.taxable);
    } else {
      y.open += invoiceTotal(inv);
      y.openCount += 1;
    }
  }
  return [...years.values()].map((y) => Object.fromEntries(Object.entries(y).map(([k, v]) => [k, k === 'year' || k.endsWith('ount') ? v : round2(v)])))
    .sort((a, b) => b.year - a.year);
}

// Clienti già usati, dal più frequente (per suggerirli nel campo)
export function knownClients(invoices) {
  const n = new Map();
  for (const inv of invoices) { const c = clean(inv.client); if (c) n.set(c, (n.get(c) ?? 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0])).map(([c]) => c);
}

// Ricerca: tutte le parole tra numero, cliente, date e importi
export function matchInvoice(inv, q) {
  const words = norm(q).normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(' ').filter(Boolean);
  if (!words.length) return true;
  const d = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const hay = [inv.number, inv.client, d(inv.invoice_date), d(inv.fte_date), d(inv.paid_date),
    String(inv.taxable).replace('.', ','), String(invoiceTotal(inv)).replace('.', ','), stampLabel(inv.stamp),
    isIssued(inv) ? (inv.paid_date ? 'incassata emessa' : 'da incassare emessa') : 'prevista']
    .join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return words.every((w) => hay.includes(w));
}

// ── Imposta di bollo sulle fatture elettroniche (deciso con Mattia) ──────────
// Contano solo le fatture con bollo E (le cartacee si pagano con il contrassegno, prima del 2021 erano tutte
// cartacee), nel trimestre della data di emissione FTE (la data della fattura se manca). 2 € a fattura.
// Scadenze «comode»: I trimestre 31/5, II 30/9, III 30/11, IV ultimo giorno di febbraio dell'anno dopo; se il
// I non supera la soglia si paga con il II, se I + II non la superano con il III (soglia 5.000 € dal 2022,
// 250 € nel 2021). Una scadenza di sabato, domenica o festivo slitta al primo giorno lavorativo.
// I versamenti (data e importo) valgono per l'anno indicato e coprono i trimestri in ordine.
export const STAMP_CODES = ['2521', '2522', '2523', '2524'];   // codici tributo F24 per trimestre
export const QUARTER_NAMES = ['I', 'II', 'III', 'IV'];
export const stampThreshold = (year) => (year <= 2021 ? 250 : 5000);
export const stampDate = (inv) => inv.fte_date || inv.invoice_date;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));

// Pasqua (calendario gregoriano, algoritmo di Gauss/Meeus)
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), hh = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - hh - k) % 7, m = Math.floor((a + 11 * hh + 22 * l) / 451);
  const month = Math.floor((hh + l - 7 * m + 114) / 31), day = ((hh + l - 7 * m + 114) % 31) + 1;
  return isoOf(utc(y, month, day));
}
const FIXED_HOLIDAYS = ['01-01', '01-06', '04-25', '05-01', '06-02', '08-15', '11-01', '12-08', '12-25', '12-26'];
export function isWorkingDay(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false;
  if (FIXED_HOLIDAYS.includes(iso.slice(5))) return false;
  const em = new Date(easter(d.getUTCFullYear()) + 'T00:00:00Z');
  em.setUTCDate(em.getUTCDate() + 1);   // Lunedì dell'Angelo
  return isoOf(em) !== iso;
}
export function nextWorkingDay(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  while (!isWorkingDay(isoOf(d))) d.setUTCDate(d.getUTCDate() + 1);
  return isoOf(d);
}

// Scadenze dei quattro trimestri di un anno, dati gli importi dovuti: [{ legal, due }] (due = slittata)
export function stampDeadlines(year, dues) {
  const lim = stampThreshold(year);
  const febEnd = isoOf(utc(year + 1, 3, 0));
  const q2 = dues[0] + dues[1] <= lim ? `${year}-11-30` : `${year}-09-30`;
  const q1 = dues[0] <= lim ? q2 : `${year}-05-31`;
  const legal = [`${year}-05-31`, `${year}-09-30`, `${year}-11-30`, febEnd];
  return [q1, q2, `${year}-11-30`, febEnd].map((d, i) => ({ legal: legal[i], due: nextWorkingDay(d) }));
}

const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const quarterEnd = (year, q) => isoOf(utc(year, q * 3 + 1, 0));

/**
 * Bollo per anno, dal più recente: { year, quarters: [{ q, name, code, start, end, invoices, count, due,
 * deadline, legal, paid, residual, status }], due, paid, residual, extra, payments }. Un versamento con
 * quarter (1-4) vale prima per quel trimestre; gli altri e l'eccedenza coprono i trimestri in ordine.
 * status: 'nessuno' (niente da versare), 'in-corso' (trimestre non finito), 'versato', 'parziale' (versato in
 * parte, scadenza lontana), 'da-versare', 'in-scadenza' (entro 30 giorni), 'scaduto'.
 */
export function stampYears(invoices, payments = [], today) {
  const years = new Map();
  const at = (y) => {
    if (!years.has(y)) years.set(y, { year: y, quarters: [0, 1, 2, 3].map(() => []), payments: [] });
    return years.get(y);
  };
  // anche le fatture previste con la data (deciso con Mattia): contano nel dovuto, segnate come previste
  for (const inv of invoices) {
    if (inv.stamp !== 'E') continue;
    const d = stampDate(inv);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d ?? ''))) continue;
    at(Number(d.slice(0, 4))).quarters[Math.floor((Number(d.slice(5, 7)) - 1) / 3)].push(inv);
  }
  for (const p of payments) at(Number(p.year)).payments.push(p);
  return [...years.values()].sort((a, b) => b.year - a.year).map(({ year, quarters, payments: pays }) => {
    const dues = quarters.map((l) => l.length * STAMP_AMOUNT);
    const dl = stampDeadlines(year, dues);
    // prima i versamenti di un trimestre (pulsante nella casella «Versato»), il resto copre i trimestri in ordine
    // I versamenti si seguono uno per uno in ordine di data, per sapere quando ogni trimestre è stato coperto
    // del tutto (lastDate): dopo la scadenza = versato in ritardo (deciso con Mattia)
    const total = round2(pays.reduce((s, p) => s + Number(p.amount), 0));
    const byDate = [...pays].sort((a, b) => a.paid_date.localeCompare(b.paid_date));
    const byQ = [0, 0, 0, 0];
    const lastDate = [null, null, null, null];
    const pool = [];   // { amount, date }: versamenti senza trimestre ed eccedenze, in ordine di data
    for (const p of byDate) {
      const i = Number(p.quarter) - 1;
      if (p.quarter != null && i >= 0 && i < 4) {
        const take = Math.min(round2(dues[i] - byQ[i]), Number(p.amount));
        if (take > 0) { byQ[i] = round2(byQ[i] + take); lastDate[i] = p.paid_date; }
        const rest = round2(Number(p.amount) - take);
        if (rest > 0) pool.push({ amount: rest, date: p.paid_date });
      } else pool.push({ amount: Number(p.amount), date: p.paid_date });
    }
    pool.sort((a, b) => a.date.localeCompare(b.date));
    const qs = quarters.map((list, i) => {
      const due = dues[i];
      while (round2(due - byQ[i]) > 0 && pool.length) {
        const chunk = pool[0];
        const take = Math.min(round2(due - byQ[i]), chunk.amount);
        byQ[i] = round2(byQ[i] + take);
        if (!lastDate[i] || chunk.date > lastDate[i]) lastDate[i] = chunk.date;
        chunk.amount = round2(chunk.amount - take);
        if (chunk.amount <= 0) pool.shift();
      }
      const paid = byQ[i];
      const residual = round2(due - paid);
      const end = quarterEnd(year, i + 1);
      let status;
      if (!due) status = today <= end ? 'in-corso' : 'nessuno';
      else if (residual <= 0) status = lastDate[i] && lastDate[i] > dl[i].due ? 'versato-ritardo' : 'versato';
      else if (dl[i].due < today) status = 'scaduto';
      else if (today <= end) status = 'in-corso';
      else if (daysBetween(today, dl[i].due) <= 30) status = 'in-scadenza';
      else status = paid > 0 ? 'parziale' : 'da-versare';
      return { q: i + 1, name: QUARTER_NAMES[i], code: STAMP_CODES[i], start: isoOf(utc(year, i * 3 + 1, 1)), end,
        invoices: sortInvoices(list, false), count: list.length, planned: list.filter((inv) => !isIssued(inv)).length,
        plannedDue: round2(list.filter((inv) => !isIssued(inv)).length * STAMP_AMOUNT),
        due, deadline: dl[i].due, legal: dl[i].legal, paid: round2(paid), residual, status,
        paidOn: residual <= 0 && due ? lastDate[i] : null };
    });
    const due = round2(dues.reduce((s, v) => s + v, 0));
    const left = round2(pool.reduce((s, c) => s + c.amount, 0));
    return { year, quarters: qs, due, paid: total, residual: round2(due - total), extra: left,
      payments: [...pays].sort((a, b) => b.paid_date.localeCompare(a.paid_date)) };
  });
}

// Prossima scadenza da versare (la più vicina con un residuo, trimestri finiti): { year, deadline, quarters, amount }
export function nextStampDue(years) {
  const groups = [];
  for (const y of years) {
    for (const q of y.quarters) {
      if (q.residual <= 0 || q.status === 'in-corso') continue;
      let g = groups.find((x) => x.year === y.year && x.deadline === q.deadline);
      if (!g) groups.push(g = { year: y.year, deadline: q.deadline, quarters: [], amount: 0, status: q.status });
      g.quarters.push(q.name);
      g.amount = round2(g.amount + q.residual);
    }
  }
  return groups.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// Versamento -> { row, errors }
export function validateStampPayment(input) {
  const errors = [];
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) errors.push('Scegli l\'anno delle fatture a cui si riferisce il versamento.');
  const paid_date = clean(input.paid_date);
  if (!validDate(paid_date)) errors.push('Scrivi la data del versamento.');
  const amount = typeof input.amount === 'number' ? input.amount : parseAmount(clean(input.amount));
  if (!(amount > 0)) errors.push('Scrivi l\'importo versato, maggiore di zero.');
  const note = clean(input.note) || null;
  const row = { year, paid_date, amount: round2(amount), note };
  // trimestre (1-4) solo se indicato: il versamento fatto dalla casella «Versato» di un trimestre
  if (input.quarter !== undefined) {
    const q = input.quarter === null || input.quarter === '' ? null : Number(input.quarter);
    if (q !== null && !(Number.isInteger(q) && q >= 1 && q <= 4)) errors.push('Il trimestre del versamento non è valido.');
    row.quarter = q;
  }
  return { row, errors };
}

// Anno a posto (deciso con Mattia): tutti i trimestri con bollo versati entro la scadenza e nessun trimestre
// ancora in corso o da versare; un anno senza bollo non lo è (non c'è nulla da segnalare)
export const stampYearRegular = (y) => y.due > 0 && y.quarters.every((q) => q.status === 'versato' || q.status === 'nessuno');
