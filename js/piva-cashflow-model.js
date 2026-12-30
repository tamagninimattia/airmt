// P.IVA, CashFlow (deciso con Mattia, dicembre 2026): budget di cassa del conto corrente professionale, dal 2026.
// Una colonna per mese; righe: Saldo iniziale, entrate (incassi delle fatture), uscite (bollo, imposte, contributi,
// prelievi) e Saldo finale. Regole pure, senza dati veri.
// - Prelievi: elenco con data e importo (tabella piva_withdrawals), sommati nel mese; previsti finché Mattia non li
//   conferma (colonna planned, deciso con Mattia).
// - Movimenti avvenuti: fatture incassate (data di incasso, totale = imponibile + cassa) e versamenti registrati di
//   bollo, imposte e contributi (data del versamento; le compensazioni dei crediti non sono cassa).
// - Movimenti previsti: fatture non ancora incassate (data di incasso indicata, altrimenti la data della fattura) e
//   quanto resta da versare di ogni rata alla sua scadenza; quelli con la data passata vanno nel mese di oggi.
// - Saldo iniziale di gennaio scritto a mano (`piva_years.cash_opening`), altrimenti il saldo finale di dicembre
//   dell'anno prima (0 nel primo anno); ogni mese parte dal saldo finale del mese prima.
// - Altre spese (deciso con Mattia; tabella piva_expenses): data, categoria (una riga per categoria tra le uscite),
//   descrizione, importo e pagamento: dal conto (alla sua data, prevista finché non si conferma), con carta di credito
//   o anticipata da MT. Carta e MT si addebitano sul conto il mese dopo, tutte insieme (carta il 15, MT il 1°): la
//   spesa resta prevista finché non si conferma l'addebito accorpato del suo mese, che conferma tutte le sue spese
//   (charged_on = data dell'addebito). Sulla carta, se le spese del mese superano 77,47 €, l'addebito comprende
//   l'imposta di bollo di 2 € (riga «Imposta di bollo carta di credito», calcolata).
import { round2 } from './format.js';
import { isIssued, invoiceTotal } from './piva-model.js';

export const FIRST_YEAR = 2026;
export const EXPENSE_CATEGORIES = [
  { key: 'benzina', label: 'Benzina' },
  { key: 'auto_assicurazione', label: 'Assicurazione auto' },
  { key: 'auto_bollo', label: 'Bollo auto' },
  { key: 'auto_manutenzione', label: 'Manutenzione auto' },
  { key: 'ungdcec', label: 'Convegni UNGDCEC' },
  { key: 'ungdcec_trasferte', label: 'Vitto, alloggio e trasporti Convegni UNGDCEC' },
  { key: 'cellulare', label: 'Cellulare' },
  { key: 'parcheggi', label: 'Parcheggi' },
  { key: 'pranzi', label: 'Pranzi' },
  { key: 'assicurazione_sanitaria', label: 'Assicurazione sanitaria' },
  { key: 'bollo_carta', label: 'Imposta di bollo carta di credito', auto: true },
  { key: 'altre_mt', label: 'Altre spese MT' },
  { key: 'firma_digitale', label: 'Firma digitale' },
  { key: 'quota_odcec', label: 'Quota ODCEC' },
  { key: 'quota_ugdcec', label: 'Quota UGDCEC' },
  { key: 'quota_revisori', label: 'Quota Reg. Revisori' },
  { key: 'quota_esg', label: 'Quota Reg. ESG' },
  { key: 'assicurazione_professionale', label: 'Assicurazione professionale' },
  { key: 'pec', label: 'PEC' },
  { key: 'tenuta_conto', label: 'Spese tenuta conto' },
  { key: 'quota_csc', label: 'Quota CSC' },
  { key: 'spid', label: 'SPID' },
  { key: 'nordvpn', label: 'NordVPN' },
  { key: 'lavanderia', label: 'Lavanderia' },
  { key: 'altro', label: 'Altro', describe: true },
];
export const categoryLabel = (key) => EXPENSE_CATEGORIES.find((c) => c.key === key)?.label ?? key;
// direct: la spesa esce alla sua data dal conto indicato (account); carta e MT si addebitano il mese dopo sul conto
export const METHODS = [
  { key: 'conto', label: 'Conto', direct: true, account: 'conto' },
  { key: 'carta', label: 'Carta di credito', day: 15 },
  { key: 'mt', label: 'Anticipata da MT', day: 1 },
  { key: 'revolut', label: 'Revolut', direct: true, account: 'revolut' },
];
export const methodLabel = (key) => METHODS.find((m) => m.key === key)?.label ?? key;
export const isDirect = (method) => !method || METHODS.find((m) => m.key === method)?.direct === true;
// Revolut (deciso con Mattia): conto parallelo dal 2027, saldo iniziale 0, alimentato con giroconti dal conto
// principale; ci passano solo spese (pagamento «Revolut») e giroconti (tabella piva_transfers).
export const REVOLUT_FROM = 2027;
export const ACCOUNTS = [
  { key: 'conto', label: 'Conto corrente', from: 2026 },
  { key: 'revolut', label: 'Revolut', from: REVOLUT_FROM },
];
export const accountFrom = (account) => ACCOUNTS.find((a) => a.key === account)?.from ?? 2026;
export const TRANSFER_DIRECTIONS = [
  { key: 'to_revolut', label: 'Dal conto a Revolut' },
  { key: 'from_revolut', label: 'Da Revolut al conto' },
];
export const CARD_STAMP = 2;
export const CARD_STAMP_THRESHOLD = 77.47;
export const OUT_ROWS = [
  { key: 'stamp', label: 'Versamento imposta di bollo' },
  { key: 'tax', label: 'Versamento imposte' },
  { key: 'cnpadc', label: 'Versamento contributi' },
  ...EXPENSE_CATEGORIES.map((c) => ({ key: 'exp_' + c.key, label: c.label, expense: true })),
  { key: 'to_revolut', label: 'Giroconto a Revolut', from: REVOLUT_FROM },
  { key: 'withdrawals', label: 'Prelievi' },
];
// Righe di entrata e di uscita di ogni conto (deciso con Mattia)
const ROWS = {
  conto: { in: [{ key: 'in', label: 'Incassi fatture' }, { key: 'from_revolut', label: 'Giroconto da Revolut', from: REVOLUT_FROM }], out: OUT_ROWS },
  revolut: { in: [{ key: 'from_conto', label: 'Giroconto dal conto principale' }],
    out: [...EXPENSE_CATEGORIES.filter((c) => !c.auto).map((c) => ({ key: 'exp_' + c.key, label: c.label, expense: true })),
      { key: 'to_conto', label: 'Giroconto al conto principale' }] },
};
export const rowsOf = (account = 'conto') => ROWS[account] ?? ROWS.conto;
export const KINDS = [...new Set(Object.values(ROWS).flatMap((r) => [...r.in, ...r.out].map((x) => x.key)))];
const IN_KEYS = new Set(Object.values(ROWS).flatMap((r) => r.in.map((x) => x.key)));
export const isIncome = (kind) => IN_KEYS.has(kind);

const later = (date, today) => (date < today ? today : date);
const pad = (n) => String(n).padStart(2, '0');
// mese dopo quello della data: 'YYYY-MM'
export function nextMonth(iso) {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
}
// data dell'addebito nel mese 'YYYY-MM' al giorno fisso del mezzo (al massimo l'ultimo del mese)
export function debitDate(month, method) {
  const day = METHODS.find((m) => m.key === method)?.day ?? 1;
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${pad(Math.min(day, last))}`;
}

/**
 * Addebiti accorpati di carta o MT, dal più recente: [{ method, month ('YYYY-MM' dell'addebito), expenses, spent,
 * stamp (bollo della carta), amount, planned (qualche spesa ancora prevista), date (addebito confermato o proposto) }].
 */
export function debits(expenses, method) {
  const groups = new Map();
  for (const e of expenses) {
    if (e.method !== method) continue;
    const month = nextMonth(e.expense_date);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(e);
  }
  return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => {
    const spent = round2(list.reduce((s, e) => s + Number(e.amount), 0));
    const stamp = method === 'carta' && spent > CARD_STAMP_THRESHOLD ? CARD_STAMP : 0;
    const planned = list.some((e) => e.planned !== false);
    const charged = list.find((e) => e.planned === false && e.charged_on)?.charged_on ?? null;
    return { method, month, expenses: [...list].sort((a, b) => a.expense_date.localeCompare(b.expense_date)), spent, stamp,
      amount: round2(spent + stamp), planned, date: charged ?? debitDate(month, method) };
  });
}

// Data di cassa di una spesa: dal conto la sua data; carta e MT l'addebito (confermato o al giorno fisso del mese dopo)
function expenseFlow(e, today) {
  const planned = e.planned !== false;
  const direct = isDirect(e.method);
  const date = direct ? e.expense_date : (!planned && e.charged_on) || debitDate(nextMonth(e.expense_date), e.method);
  const account = direct ? METHODS.find((m) => m.key === (e.method || 'conto')).account : 'conto';
  return { account, kind: 'exp_' + e.category, date: planned ? later(date, today) : date, amount: Number(e.amount), planned };
}

/**
 * Movimenti di cassa: [{ kind: 'in' | 'stamp' | 'tax' | 'cnpadc' | 'withdrawals' | 'exp_<categoria>', date, amount, planned }].
 * stampYears, taxYears, cnYears: dai rispettivi modelli (per i residui da versare); payments: tabelle dei versamenti.
 */
export function cashFlows({ invoices, stampPayments = [], taxPayments = [], cnPayments = [], withdrawals = [], expenses = [], transfers = [], stampYears = [], taxYears = [], cnYears = [], today }) {
  const out = [];
  // giroconti tra conto principale e Revolut: un'uscita da un conto e un'entrata nell'altro, alla stessa data
  for (const t of transfers) {
    const planned = t.planned === true;
    const date = planned ? later(t.transfer_date, today) : t.transfer_date;
    const amount = Number(t.amount);
    const toRevolut = t.direction === 'to_revolut';
    out.push({ account: 'conto', kind: toRevolut ? 'to_revolut' : 'from_revolut', date, amount, planned });
    out.push({ account: 'revolut', kind: toRevolut ? 'from_conto' : 'to_conto', date, amount, planned });
  }
  for (const inv of invoices) {
    const amount = invoiceTotal(inv);
    if (isIssued(inv) && inv.paid_date && inv.paid_date <= today) out.push({ kind: 'in', date: inv.paid_date, amount, planned: false });
    else out.push({ kind: 'in', date: later(inv.paid_date || inv.invoice_date, today), amount, planned: true });
  }
  const paid = (kind, list) => {
    for (const p of list) if (!p.credit) out.push({ kind, date: p.paid_date, amount: Number(p.amount), planned: p.paid_date > today });
  };
  paid('stamp', stampPayments);
  paid('tax', taxPayments);
  paid('cnpadc', cnPayments);
  for (const w of withdrawals) {
    const planned = w.planned === true;
    out.push({ kind: 'withdrawals', date: planned ? later(w.withdrawal_date, today) : w.withdrawal_date, amount: Number(w.amount), planned });
  }
  for (const e of expenses) out.push(expenseFlow(e, today));
  // bollo della carta: con l'addebito accorpato, previsto finché l'addebito non è confermato
  for (const d of debits(expenses, 'carta')) {
    if (d.stamp) out.push({ kind: 'exp_bollo_carta', date: d.planned ? later(d.date, today) : d.date, amount: d.stamp, planned: d.planned });
  }
  for (const y of stampYears) for (const q of y.quarters) {
    if (q.residual > 0) out.push({ kind: 'stamp', date: later(q.deadline, today), amount: q.residual, planned: true });
  }
  for (const y of taxYears) for (const r of y.installments) {
    if (r.residual > 0) out.push({ kind: 'tax', date: later(r.deadline, today), amount: r.residual, planned: true });
  }
  for (const y of cnYears) for (const r of y.installments) {
    if (r.residual > 0) out.push({ kind: 'cnpadc', date: later(r.deadline, today), amount: r.residual, planned: true });
  }
  return out;
}

/**
 * Prospetto di un anno: { year, manualOpening, months: [{ opening, in, stamp, tax, cnpadc, withdrawals, out, closing,
 * planned: { … } }], totals: { in, stamp, tax, cnpadc, withdrawals, out } }. params: righe di piva_years (cash_opening).
 */
export function cashflowYear(flows, params, year, account = 'conto') {
  const from = accountFrom(account);
  if (year < from) return null;
  const rows = rowsOf(account);
  const mine = flows.filter((f) => (f.account ?? 'conto') === account);
  let closing = 0;
  let result = null;
  for (let y = from; y <= year; y++) {
    const row = params.find((r) => Number(r.year) === y);
    // saldo iniziale scritto a mano solo nel primo anno del conto principale (Revolut parte da 0); dopo è sempre il
    // saldo finale dell'anno prima (deciso con Mattia)
    const manualOpening = account !== 'conto' || y !== FIRST_YEAR || row?.cash_opening === null || row?.cash_opening === undefined || row?.cash_opening === '' ? null : Number(row.cash_opening);
    let opening = manualOpening ?? closing;
    const months = [];
    for (let m = 0; m < 12; m++) {
      const cell = { opening: round2(opening), planned: {} };
      for (const k of KINDS) { cell[k] = 0; cell.planned[k] = 0; }
      for (const f of mine) {
        if (Number(f.date.slice(0, 4)) !== y || Number(f.date.slice(5, 7)) - 1 !== m) continue;
        cell[f.kind] = round2(cell[f.kind] + f.amount);
        if (f.planned) cell.planned[f.kind] = round2(cell.planned[f.kind] + f.amount);
      }
      cell.inSum = round2(rows.in.reduce((s, r) => s + cell[r.key], 0));
      cell.out = round2(rows.out.reduce((s, r) => s + cell[r.key], 0));
      cell.closing = round2(cell.opening + cell.inSum - cell.out);
      opening = cell.closing;
      months.push(cell);
    }
    closing = opening;
    if (y === year) {
      const totals = {};
      for (const k of [...KINDS, 'inSum', 'out']) totals[k] = round2(months.reduce((s, c) => s + c[k], 0));
      result = { year, manualOpening, months, totals };
    }
  }
  return result;
}

// Prelievi di un anno, per data
export const withdrawalsOf = (list, year) => list.filter((w) => Number(String(w.withdrawal_date).slice(0, 4)) === year)
  .sort((a, b) => String(a.withdrawal_date).localeCompare(String(b.withdrawal_date)));

// Controllo di un prelievo: { row, errors }
export function validateWithdrawal(input, parse) {
  const errors = [];
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Scrivi la data del prelievo.');
  const text = String(input.amount ?? '').trim();
  const amount = text === '' ? NaN : parse(text);
  if (Number.isNaN(amount) || amount <= 0) errors.push('Scrivi l\'importo del prelievo, maggiore di zero.');
  return { row: { withdrawal_date: date, amount: round2(amount), note: String(input.note ?? '').trim() || null, planned: Boolean(input.planned) }, errors };
}

// Spese di un anno (data della spesa), per data
export const expensesOf = (list, year) => list.filter((e) => Number(String(e.expense_date).slice(0, 4)) === year)
  .sort((a, b) => String(a.expense_date).localeCompare(String(b.expense_date)) || String(a.category).localeCompare(String(b.category)));

// Filtri per colonna dell'elenco delle spese (deciso con Mattia): f = { month: 'AAAA-MM', category, description,
// method, amount }; vuoti = tutti. Descrizione: tutte le parole, senza badare a maiuscole e accenti; importo: 12,5 trova
// 12,50 e 112,50 (si confronta il testo dell'importo con la virgola).
const foldText = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function filterExpenses(list, f = {}) {
  const words = foldText(f.description).split(/\s+/).filter(Boolean);
  const amount = String(f.amount ?? '').trim().replace(/\./g, '').replace(/\s|€/g, '');
  return list.filter((e) => {
    if (f.month && String(e.expense_date).slice(0, 7) !== f.month) return false;
    if (f.category && e.category !== f.category) return false;
    if (f.method && (e.method ?? 'conto') !== f.method) return false;
    if (words.length) {
      const text = foldText(e.description);
      if (!words.every((w) => text.includes(w))) return false;
    }
    if (amount && !Number(e.amount).toFixed(2).replace('.', ',').includes(amount.replace('.', ','))) return false;
    return true;
  });
}

// Controllo di una spesa: { row, errors }. Carta e MT restano previste finché non si conferma l'addebito.
export function validateExpense(input, parse) {
  const errors = [];
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Scrivi la data della spesa.');
  const cat = EXPENSE_CATEGORIES.find((c) => c.key === input.category && !c.auto);
  if (!cat) errors.push('Scegli la categoria.');
  const description = String(input.description ?? '').trim();
  if (cat?.describe && !description) errors.push('Per «Altro» scrivi la descrizione.');
  const text = String(input.amount ?? '').trim();
  const amount = text === '' ? NaN : parse(text);
  if (Number.isNaN(amount) || amount <= 0) errors.push('Scrivi l\'importo della spesa, maggiore di zero.');
  const method = METHODS.some((m) => m.key === input.method) ? input.method : 'conto';
  if (method === 'revolut' && date && date < `${REVOLUT_FROM}-01-01`) errors.push(`Revolut si usa dal ${REVOLUT_FROM}: scegli un altro pagamento o una data dal ${REVOLUT_FROM}.`);
  const direct = isDirect(method);
  const planned = direct ? Boolean(input.planned) : input.planned !== false;
  return { row: { expense_date: date, category: input.category, description: description || null, amount: round2(amount), method,
    planned, charged_on: direct || planned ? null : input.charged_on ?? null }, errors };
}

// Giroconti di un anno, per data
export const transfersOf = (list, year) => list.filter((t) => Number(String(t.transfer_date).slice(0, 4)) === year)
  .sort((a, b) => String(a.transfer_date).localeCompare(String(b.transfer_date)));
export const directionLabel = (key) => TRANSFER_DIRECTIONS.find((d) => d.key === key)?.label ?? key;

// Controllo di un giroconto: { row, errors }
export function validateTransfer(input, parse) {
  const errors = [];
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Scrivi la data del giroconto.');
  else if (date < `${REVOLUT_FROM}-01-01`) errors.push(`I giroconti con Revolut partono dal ${REVOLUT_FROM}.`);
  const text = String(input.amount ?? '').trim();
  const amount = text === '' ? NaN : parse(text);
  if (Number.isNaN(amount) || amount <= 0) errors.push('Scrivi l\'importo del giroconto, maggiore di zero.');
  const direction = TRANSFER_DIRECTIONS.some((d) => d.key === input.direction) ? input.direction : null;
  if (!direction) errors.push('Scegli il verso del giroconto.');
  return { row: { transfer_date: date, amount: round2(amount), direction, note: String(input.note ?? '').trim() || null, planned: Boolean(input.planned) }, errors };
}

// Anni del prospetto: dal 2026 all'anno dopo quello di oggi
export const kindLabel = (kind) => Object.values(ROWS).flatMap((r) => [...r.in, ...r.out]).find((r) => r.key === kind)?.label ?? kind;

/**
 * Saldo del conto giorno per giorno di un anno (deciso con Mattia, grafico della Panoramica): dal saldo iniziale
 * di gennaio del prospetto, ogni movimento alla sua data (previsti compresi; carta e MT alla data di addebito).
 * { opening, days: [{ date, balance, items: [{ kind, amount (+ entrata, − uscita), planned }], planned }] }
 */
export function dailyBalances(flows, params, year, account = 'conto') {
  const cf = cashflowYear(flows, params, year, account);
  if (!cf) return null;
  const byDay = new Map();
  for (const f of flows) {
    if ((f.account ?? 'conto') !== account || Number(f.date.slice(0, 4)) !== year || !f.amount) continue;
    if (!byDay.has(f.date)) byDay.set(f.date, new Map());
    const day = byDay.get(f.date);
    const key = f.kind + (f.planned ? ':p' : '');
    const prev = day.get(key);
    const amount = isIncome(f.kind) ? f.amount : -f.amount;
    day.set(key, { kind: f.kind, amount: round2((prev?.amount ?? 0) + amount), planned: Boolean(f.planned) });
  }
  let balance = cf.months[0].opening;
  const days = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const items = [...(byDay.get(date)?.values() ?? [])].filter((i) => i.amount)
      .sort((a, b) => b.amount - a.amount);
    for (const i of items) balance = round2(balance + i.amount);
    days.push({ date, balance, items, planned: items.some((i) => i.planned) });
  }
  return { opening: cf.months[0].opening, days };
}

export function cashflowYearList(today) {
  const last = Number(today.slice(0, 4)) + 1;
  const out = [];
  for (let y = FIRST_YEAR; y <= last; y++) out.push(y);
  return out;
}

// ── CashFlow con budget, dal 2027 (deciso con Mattia) ─────────────────────────────────────────────
// Come il Budget di AirTM: per ogni riga e mese il Budget scritto a mano (tabella piva_cash_budget: conto, anno, mese,
// riga, importo; una cella vuota = nessuna riga), il Progr. dai soli movimenti confermati e lo scostamento (entrate:
// Progr. − Budget; uscite: Budget − Progr.). I previsti restano negli elenchi ma non entrano nel prospetto: servono a
// «Proponi dai previsti», che compila le celle vuote con confermati + previsti del mese. Saldi su due catene (budget
// e Progr.), entrambe da gennaio con il saldo finale reale (Progr.) di dicembre dell'anno prima; per il 2027 il saldo
// finale 2026 del prospetto di prima; Revolut parte da 0.
export const BUDGET_FROM = 2027;
export const isBudgetYear = (year) => Number(year) >= BUDGET_FROM;

const zeros12 = () => Array(12).fill(0);
const monthOf = (date) => Number(String(date).slice(5, 7)) - 1;

// Somme per riga e mese dei movimenti di un conto e anno: { key: [12] }
function sumsBy(flows, year, account, pick) {
  const out = {};
  for (const f of flows) {
    if ((f.account ?? 'conto') !== account || Number(String(f.date).slice(0, 4)) !== Number(year) || !pick(f)) continue;
    (out[f.kind] ??= zeros12())[monthOf(f.date)] = round2(out[f.kind][monthOf(f.date)] + f.amount);
  }
  return out;
}

// Celle del budget scritte: { key: [12] con null dove vuota }
function typedBy(budgets, year, account) {
  const out = {};
  for (const b of budgets) {
    if ((b.account ?? 'conto') !== account || Number(b.year) !== Number(year)) continue;
    (out[b.row_key] ??= Array(12).fill(null))[Number(b.month) - 1] = round2(Number(b.amount));
  }
  return out;
}

/**
 * Prospetto con budget di un conto e anno (dal 2027): { year, account, rows: [{ key, label, kind: 'ricavo' | 'costo',
 * from?, expense?, budget[12], typed[12] (importo scritto o null), actual[12] }], opening: { budget, actual },
 * closing: { budget, actual }, totals: { in: { budget, actual }, out: { budget, actual } } }.
 * budgets: righe di piva_cash_budget; params: righe di piva_years (per il saldo 2026).
 */
export function cashBudgetYear(flows, params, budgets, year, account = 'conto') {
  if (!isBudgetYear(year) || year < accountFrom(account)) return null;
  // saldo di partenza: Progr. di dicembre dell'anno prima (2026: prospetto di prima; Revolut nel primo anno: 0)
  let start = 0;
  if (year - 1 >= accountFrom(account)) {
    start = isBudgetYear(year - 1) ? cashBudgetYear(flows, params, budgets, year - 1, account).closing.actual[11]
      : cashflowYear(flows, params, year - 1, account).months[11].closing;
  }
  const actual = sumsBy(flows, year, account, (f) => !f.planned);
  const typed = typedBy(budgets, year, account);
  const def = rowsOf(account);
  const rows = [...def.in.map((r) => ({ ...r, kind: 'ricavo' })), ...def.out.map((r) => ({ ...r, kind: 'costo' }))]
    .filter((r) => !r.from || year >= r.from)
    .map((r) => {
      const t = typed[r.key] ?? Array(12).fill(null);
      return { ...r, typed: t, budget: t.map((v) => v ?? 0), actual: actual[r.key] ?? zeros12() };
    });
  const sum = (kind, field, m) => round2(rows.filter((r) => r.kind === kind).reduce((s, r) => s + r[field][m], 0));
  const totals = { in: { budget: zeros12(), actual: zeros12() }, out: { budget: zeros12(), actual: zeros12() } };
  const opening = { budget: zeros12(), actual: zeros12() };
  const closing = { budget: zeros12(), actual: zeros12() };
  for (const field of ['budget', 'actual']) {
    let bal = round2(start);
    for (let m = 0; m < 12; m++) {
      totals.in[field][m] = sum('ricavo', field, m);
      totals.out[field][m] = sum('costo', field, m);
      opening[field][m] = bal;
      bal = round2(bal + totals.in[field][m] - totals.out[field][m]);
      closing[field][m] = bal;
    }
  }
  return { year, account, rows, opening, closing, totals };
}

// Celle vuote del budget da proporre: confermati + previsti del mese (diversi da zero). [{ account, year, month, row_key, amount }]
export function proposeBudget(flows, budgets, year, account = 'conto') {
  const all = sumsBy(flows, year, account, () => true);
  const typed = typedBy(budgets, year, account);
  const out = [];
  for (const [key, months] of Object.entries(all)) {
    months.forEach((v, m) => {
      if (v && (typed[key]?.[m] ?? null) === null) out.push({ account, year: Number(year), month: m + 1, row_key: key, amount: v });
    });
  }
  return out.sort((a, b) => a.month - b.month || a.row_key.localeCompare(b.row_key));
}

// Budget di una riga per mese (0 dove vuota): per il collegamento con AirTM (riga Prelievi del conto)
export function rowBudget(budgets, year, account, key) {
  return (typedBy(budgets, year, account)[key] ?? Array(12).fill(null)).map((v) => v ?? 0);
}
