// P.IVA, CashFlow (deciso con Mattia, dicembre 2026): budget di cassa del conto corrente professionale, dal 2026.
// Una colonna per mese; righe: Saldo iniziale, entrate (incassi delle fatture), uscite (bollo, imposte, contributi,
// prelievi scritti a mano) e Saldo finale. Regole pure, senza dati veri.
// - Movimenti avvenuti: fatture incassate (data di incasso, totale = imponibile + cassa) e versamenti registrati di
//   bollo, imposte e contributi (data del versamento; le compensazioni dei crediti non sono cassa).
// - Movimenti previsti: fatture non ancora incassate (data di incasso indicata, altrimenti la data della fattura) e
//   quanto resta da versare di ogni rata alla sua scadenza; quelli con la data passata vanno nel mese di oggi.
// - Saldo iniziale di gennaio scritto a mano (`piva_years.cash_opening`), altrimenti il saldo finale di dicembre
//   dell'anno prima (0 nel primo anno); ogni mese parte dal saldo finale del mese prima.
import { round2 } from './format.js';
import { isIssued, invoiceTotal } from './piva-model.js';

export const FIRST_YEAR = 2026;
export const OUT_ROWS = [
  { key: 'stamp', label: 'Versamento imposta di bollo' },
  { key: 'tax', label: 'Versamento imposte' },
  { key: 'cnpadc', label: 'Versamento contributi' },
  { key: 'withdrawals', label: 'Prelievi', manual: true },
];
export const KINDS = ['in', ...OUT_ROWS.map((r) => r.key)];

const later = (date, today) => (date < today ? today : date);

/**
 * Movimenti di cassa: [{ kind: 'in' | 'stamp' | 'tax' | 'cnpadc', date, amount, planned }].
 * stampYears, taxYears, cnYears: dai rispettivi modelli (per i residui da versare); payments: tabelle dei versamenti.
 */
export function cashFlows({ invoices, stampPayments = [], taxPayments = [], cnPayments = [], stampYears = [], taxYears = [], cnYears = [], today }) {
  const out = [];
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
 * planned: { in, stamp, tax, cnpadc } }], totals: { in, stamp, tax, cnpadc, withdrawals, out } }.
 * manual: righe di piva_cashflow { year, month (1-12), item, amount }; params: righe di piva_years (cash_opening).
 */
export function cashflowYear(flows, manual, params, year) {
  let closing = 0;
  let result = null;
  for (let y = FIRST_YEAR; y <= year; y++) {
    const row = params.find((r) => Number(r.year) === y);
    const manualOpening = row?.cash_opening === null || row?.cash_opening === undefined || row?.cash_opening === '' ? null : Number(row.cash_opening);
    let opening = manualOpening ?? closing;
    const months = [];
    for (let m = 0; m < 12; m++) {
      const cell = { opening: round2(opening), planned: {} };
      for (const k of KINDS) { cell[k] = 0; cell.planned[k] = 0; }
      for (const f of flows) {
        if (Number(f.date.slice(0, 4)) !== y || Number(f.date.slice(5, 7)) - 1 !== m) continue;
        cell[f.kind] = round2(cell[f.kind] + f.amount);
        if (f.planned) cell.planned[f.kind] = round2(cell.planned[f.kind] + f.amount);
      }
      for (const x of manual) {
        if (Number(x.year) === y && Number(x.month) - 1 === m && x.item === 'withdrawals') cell.withdrawals = round2(cell.withdrawals + Number(x.amount));
      }
      cell.out = round2(OUT_ROWS.reduce((s, r) => s + cell[r.key], 0));
      cell.closing = round2(cell.opening + cell.in - cell.out);
      opening = cell.closing;
      months.push(cell);
    }
    closing = opening;
    if (y === year) {
      const totals = {};
      for (const k of [...KINDS, 'out']) totals[k] = round2(months.reduce((s, c) => s + c[k], 0));
      result = { year, manualOpening, months, totals };
    }
  }
  return result;
}

// Anni del prospetto: dal 2026 all'anno dopo quello di oggi
export function cashflowYearList(today) {
  const last = Number(today.slice(0, 4)) + 1;
  const out = [];
  for (let y = FIRST_YEAR; y <= last; y++) out.push(y);
  return out;
}
