// P.IVA, Panoramica (deciso con Mattia): regole pure dei due riepiloghi per anno.
//  - Netto residuo (per competenza): imponibile dell'anno (fatture previste comprese) − contributi di competenza
//    (soggettivo dovuto sul reddito dell'anno, cioè quello che la CNPADC chiede nell'anno dopo, più la maternità
//    dell'anno; l'integrativo no: lo paga il cliente con la cassa 4%) − imposta sostitutiva dell'anno − costi
//    dell'anno per data della spesa (tutte le spese, previste comprese, bollo della carta compreso, più i 2 € di bollo
//    di ogni fattura dell'anno); netto mensile = annuo / 12 arrotondato all'euro.
//  - Costi per cassa: per le categorie di spesa scelte, i movimenti dell'anno (confermati e previsti) alla loro data
//    di cassa, più le spese «extra» scritte a mano (tabella piva_extra_costs: anno, categoria, importo, note).
import { round2 } from './format.js';
import { invoiceYear, stampDue } from './piva-model.js';
import { yearParams, cnpadcBases, cnpadcDue } from './piva-cnpadc-model.js';
import { debits, EXPENSE_CATEGORIES, categoryLabel } from './piva-cashflow-model.js';

// Parametri CNPADC di un anno; senza la riga dell'anno valgono quelli dell'ultimo anno prima (come propone la CNPADC)
function paramsOf(rows, year) {
  if (rows.some((r) => Number(r.year) === year)) return yearParams(rows, year);
  const prev = rows.filter((r) => Number(r.year) < year).sort((a, b) => b.year - a.year)[0];
  return prev ? { ...yearParams(rows, Number(prev.year)), year } : yearParams(rows, year);
}

/**
 * Riepilogo per competenza dell'anno: { year, taxable, invoices, sogg, maternity, contributions, tax (null se l'anno
 * non è nelle Imposte), expenses, cardStamp, invoiceStamps, costs, net, monthly }.
 * taxYears: righe di taxYears (scheda Imposte).
 */
export function netYear({ invoices, params, taxYears, expenses, year }) {
  const mine = invoices.filter((inv) => invoiceYear(inv) === year);
  const taxable = round2(mine.reduce((s, inv) => s + Number(inv.taxable), 0));
  // soggettivo sul reddito dell'anno, con le aliquote e i minimi dell'anno dopo (fatture previste comprese)
  const pNext = { ...paramsOf(params, year + 1), coefficient: paramsOf(params, year).coefficient };
  const b = cnpadcBases(invoices, year);
  const sogg = cnpadcDue(b.plannedIncome, b.plannedVolume, pNext).sogg;
  const maternity = paramsOf(params, year).maternity ?? 0;
  const contributions = round2(sogg + maternity);
  const tax = taxYears.find((t) => t.year === year)?.tax ?? null;
  const spent = expenses.filter((e) => Number(String(e.expense_date).slice(0, 4)) === year);
  const expensesSum = round2(spent.reduce((s, e) => s + Number(e.amount), 0));
  // bollo della carta: dell'anno delle spese addebitate (l'addebito di gennaio è delle spese di dicembre)
  const cardStamp = round2(debits(expenses, 'carta').filter((d) => Number(d.expenses[0].expense_date.slice(0, 4)) === year)
    .reduce((s, d) => s + d.stamp, 0));
  const invoiceStamps = round2(mine.reduce((s, inv) => s + stampDue(inv), 0));
  const costs = round2(expensesSum + cardStamp + invoiceStamps);
  const net = round2(taxable - contributions - (tax ?? 0) - costs);
  return { year, taxable, invoices: mine.length, sogg, maternity, contributions, tax, expenses: expensesSum, cardStamp, invoiceStamps,
    costs, net, monthly: Math.round(net / 12) };
}

// Voci dei costi per cassa: le marche da bollo sulle fatture (versamenti dell'imposta di bollo, deciso con Mattia) e le
// categorie delle spese; flow = tipo del movimento di cassa
export const COST_ITEMS = [{ key: 'stamp', label: 'Marche da bollo sulle fatture', flow: 'stamp' },
  ...EXPENSE_CATEGORIES.map((c) => ({ key: c.key, label: c.label, flow: 'exp_' + c.key }))];
export const costLabel = (key) => COST_ITEMS.find((c) => c.key === key)?.label ?? categoryLabel(key);

/**
 * Costi per cassa delle voci scelte: { rows: [{ key, label, system, extras: [riga extra], total }], total, rounding,
 * rounded }: totale arrotondato all'euro sempre per difetto, rounding = rounded − total (zero o negativo; deciso con Mattia).
 * flows: movimenti di cassa (cashFlows), confermati e previsti, di tutti i conti; extras: righe di piva_extra_costs.
 * Solo le voci scelte, anche per le spese extra (deciso con Mattia). Ordine: quello di COST_ITEMS.
 */
export function cashCosts({ flows, extras, year, categories }) {
  const chosen = new Set(categories);
  const mineExtras = extras.filter((x) => Number(x.year) === year);
  const rows = COST_ITEMS.filter((c) => chosen.has(c.key)).map(({ key, label, flow }) => {
    const system = round2(flows.filter((f) => f.kind === flow && Number(f.date.slice(0, 4)) === year).reduce((s, f) => s + f.amount, 0));
    const ex = mineExtras.filter((x) => x.category === key);
    return { key, label, system, extras: ex, total: round2(system + ex.reduce((s, x) => s + Number(x.amount), 0)) };
  });
  const total = round2(rows.reduce((s, r) => s + r.total, 0));
  const rounded = Math.floor(round2(total) + 1e-9);
  return { rows, total, rounding: round2(rounded - total), rounded };
}

// Controllo di una spesa extra: { errors, record }
export function validateExtra(input, parse) {
  const errors = [];
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) errors.push('Scegli l\'anno.');
  if (!COST_ITEMS.some((c) => c.key === input.category)) errors.push('Scegli la tipologia.');
  const amount = parse(String(input.amount ?? ''));
  // anche negativa (deciso con Mattia): riduce la voce, ad esempio un rimborso
  if (Number.isNaN(amount) || String(input.amount ?? '').trim() === '' || round2(amount) === 0) errors.push('Scrivi l\'importo, diverso da zero, come 120,00 o −30,00.');
  const note = String(input.note ?? '').trim();
  if (input.category === 'altro' && !note) errors.push('Per «Altro» scrivi la descrizione nelle note.');
  return { errors, record: errors.length ? null : { year, category: input.category, amount: round2(amount), note: note || null } };
}

// Anni dei riepiloghi: dal primo con fatture all'anno dopo quello di oggi
export function overviewYears(invoices, today) {
  const thisYear = Number(today.slice(0, 4));
  const first = Math.min(...invoices.map(invoiceYear).filter(Boolean), thisYear);
  const out = [];
  for (let y = thisYear + 1; y >= first; y--) out.push(y);
  return out;
}
