// P.IVA, Imposte (deciso con Mattia, dicembre 2026): imposta sostitutiva del regime forfettario per anno
// d'imposta N. Regole pure, senza importi veri: i parametri di ogni anno li scrive Mattia in piva_years.
// - Reddito lordo di N = compensi incassati in N (imponibile, senza il 4%) × coefficiente di redditività di N
//   (di base 78%), oppure il reddito concordato scritto a mano (Concordato Preventivo Biennale, `tax_cpb_income`,
//   con il reddito incrementale a parte: vedi `CPB_RATE`).
// - Contributi dedotti = contributi CNPADC versati in N, solo soggettivo e maternità (l'integrativo no; delle
//   rate conta solo quanto versato in N; gli interessi delle rate no). Nell'anno in corso si aggiungono le rate
//   ancora da versare che scadono entro l'anno. Si possono scrivere a mano (`tax_deductible`). Compensi e
//   contributi dedotti arrotondati all'euro.
// - Reddito imponibile = reddito lordo − contributi dedotti (mai sotto zero); imposta = reddito × aliquota
//   (di base 5% fino al 2022, poi 15%). Reddito e imposta arrotondati all'euro.
// - Con il concordato (deciso con Mattia): entro il 2° acconto di N la maggiorazione dell'acconto pari all'imposta
//   incrementale (codice 4072), che si scomputa come acconto dall'imposta ordinaria; l'imposta incrementale si versa
//   a sé con il saldo, il 30/06/N+1 (codice 4073).
// - Rate di N: 1° e 2° acconto (50% ciascuno dell'imposta di N−1; nel 2019 il 1° fu il 40%: `ACCONTO_PCT`) entro il 30/06/N e il 30/11/N; saldo = imposta
//   di N − acconti versati, entro il 30/06/N+1 (se negativo è un credito). Scadenze slittate al primo giorno
//   lavorativo e modificabili a mano per le proroghe (`tax_deadlines`).
// Il reddito concordato non tocca i contributi CNPADC, sempre sul reddito effettivo.
import { round2 } from './format.js';
import { nextWorkingDay, invoiceYear } from './piva-model.js';
import { cnpadcBases, DEFAULTS as CN_DEFAULTS } from './piva-cnpadc-model.js';

// Concordato (deciso con Mattia): I = maggiorazione dell'acconto entro il 2° acconto (vale come acconto
// dell'imposta ordinaria), IS = imposta sostitutiva sul reddito incrementale, con il saldo
export const INSTALLMENTS = { A1: '1° acconto', A2: '2° acconto', I: 'Maggiorazione acconto (CPB)', S: 'Saldo', IS: 'Imposta incrementale (CPB)' };
export const F24_CODES = { A1: '1790', A2: '1791', I: '4072', S: '1792', IS: '4073' };
// Percentuali del 1° e 2° acconto sull'imposta dell'anno prima; nel 2019 il 1° fu il 40% (deciso con Mattia)
export const ACCONTO_PCT = { 2019: [40, 50] };
export const accontoPct = (year) => ACCONTO_PCT[year] ?? [50, 50];
export const defaultRate = (year) => (year <= 2022 ? 5 : 15);
// Concordato Preventivo Biennale (deciso con Mattia): il reddito concordato fino al reddito lordo dell'ultimo anno
// prima senza concordato si tassa come sempre (meno i contributi dedotti, aliquota dell'anno); il resto, «reddito
// incrementale», con la sostitutiva del 10% (`tax_cpb_rate`), senza deduzioni. Riferimento scrivibile a mano (`tax_cpb_base`).
export const CPB_RATE = 10;

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const euro = (n) => Math.round(round2(n));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Parametri dell'anno: { year, coefficient, rate, cpbIncome, cpbRate, cpbBase, deductible, deadlines { A1?, A2?, S? } }
export function taxParams(rows, year) {
  const r = rows.find((x) => Number(x.year) === year) ?? {};
  const dl = r.tax_deadlines && typeof r.tax_deadlines === 'object' ? r.tax_deadlines : {};
  return {
    year,
    coefficient: num(r.coefficient) ?? CN_DEFAULTS.coefficient,
    rate: num(r.tax_rate) ?? defaultRate(year),
    cpbIncome: num(r.tax_cpb_income),
    cpbRate: num(r.tax_cpb_rate) ?? CPB_RATE,
    cpbBase: num(r.tax_cpb_base),
    deductible: num(r.tax_deductible),
    deadlines: Object.fromEntries(Object.entries(dl).filter(([k, v]) => INSTALLMENTS[k] && ISO.test(String(v)))),
  };
}

// Quota deducibile di una rata CNPADC (soggettivo e maternità, senza interessi), con la spiegazione
function deductibleShare(inst, due) {
  const principal = inst.amount > 0 ? (inst.amount - (inst.interest ?? 0)) / inst.amount : 1;
  let share, rule;
  if (inst.code === 'MAT') { share = 1; rule = 'mat'; }
  else if (inst.code === 'M1' || inst.code === 'M2') {
    share = due.minimi ? due.minSogg / due.minimi : 0;
    rule = 'min';
  } else {
    share = due.balance ? (due.sogg - due.minSogg) / due.balance : 0;
    rule = 'ecc';
  }
  return { principal, share, rule, factor: principal * share };
}

/**
 * Contributi deducibili nell'anno: { paid (versati nell'anno), expected (rate dell'anno ancora da versare, solo se
 * l'anno non è finito), total, lines }. cnYears = risultato di cnpadcYears (rate e dovuto per anno di contribuzione).
 * lines = dettaglio del calcolo (deciso con Mattia): { kind: 'paid' | 'expected', contribYear, code, label, date,
 * amount, interest, share, rule (mat, min, ecc, off), due (dovuto CNPADC dell'anno), deductible }.
 */
export function deductibleContributions(cnYears, cnPayments, year, today) {
  const lines = [];
  const pays = cnPayments.filter((x) => Number(String(x.paid_date).slice(0, 4)) === year)
    .sort((a, b) => String(a.paid_date).localeCompare(String(b.paid_date)));
  for (const x of pays) {
    const amount = Number(x.amount);
    const cy = cnYears.find((y) => y.year === Number(x.year));
    const inst = cy?.installments.find((r) => r.code === x.installment);
    const base = { kind: 'paid', contribYear: Number(x.year), code: x.installment, label: inst?.label ?? x.installment, date: x.paid_date, amount };
    if (inst) {
      const s = deductibleShare(inst, cy.due);
      lines.push({ ...base, interest: round2(amount * (1 - s.principal)), share: s.share, rule: s.rule, due: cy.due, deductible: round2(amount * s.factor) });
    } else if (x.installment === 'MAT') {
      lines.push({ ...base, interest: 0, share: 1, rule: 'mat', due: null, deductible: round2(amount) });
    } else {
      lines.push({ ...base, interest: 0, share: 0, rule: 'off', due: null, deductible: 0 });
    }
  }
  if (today <= `${year}-12-31`) {
    for (const cy of cnYears) for (const r of cy.installments) {
      if (!(r.residual > 0 && r.deadline.slice(0, 4) === String(year))) continue;
      const s = deductibleShare(r, cy.due);
      lines.push({ kind: 'expected', contribYear: cy.year, code: r.code, label: r.label, date: r.deadline, amount: r.residual,
        interest: round2(r.residual * (1 - s.principal)), share: s.share, rule: s.rule, due: cy.due, deductible: round2(r.residual * s.factor) });
    }
  }
  const sum = (k) => lines.filter((l) => l.kind === k).reduce((t, l) => t + l.deductible, 0);
  // arrotondati all'euro (deciso con Mattia)
  const p = euro(sum('paid')), e = euro(sum('expected'));
  return { paid: p, expected: e, total: p + e, lines };
}

// Imposta dato il reddito lordo e i contributi dedotti
export function taxDue(gross, deductible, rate) {
  const reddito = Math.max(0, euro(gross - deductible));
  return { reddito, tax: euro(reddito * rate / 100) };
}

function status(r, today, open) {
  if (r.residual <= 0) return r.paidOn && r.paidOn > r.deadline ? 'versato-ritardo' : 'versato';
  if (open) return 'in-corso';
  if (r.deadline < today) return 'scaduto';
  if (daysBetween(today, r.deadline) <= 30) return 'in-scadenza';
  return r.paid > 0 ? 'parziale' : 'da-versare';
}

function settle(r, pays, today, open) {
  const mine = pays.filter((x) => x.installment === r.code).sort((a, b) => a.paid_date.localeCompare(b.paid_date));
  const paid = round2(mine.reduce((s, x) => s + Number(x.amount), 0));
  let paidOn = null, acc = 0;
  for (const x of mine) { acc = round2(acc + Number(x.amount)); if (acc >= r.amount) { paidOn = x.paid_date; break; } }
  const residual = Math.max(0, round2(r.amount - paid));
  const out = { ...r, paid, residual, paidOn };
  return { ...out, status: status(out, today, open) };
}

/**
 * Imposte per anno d'imposta, dal più recente: { year, params, open, income, withPlanned, deducted, deductible,
 * gross, reddito, cpb ({ refYear, base, manualBase, ordinary, ordinaryTax, incremental, rate, incrementalTax }
 * solo con il concordato; reddito = imponibile della parte ordinaria), tax, prevTax, accontiCounted, saldo, credit, installments: [{ code, label, f24, legal, deadline,
 * extended, amount, paid, residual, paidOn, status }], total, paid, residual, regular, payments }.
 * Nell'anno in corso (open) compensi con le fatture previste e saldo «stimato» (deciso con Mattia).
 */
export function taxYears(invoices, params, cnYears, cnPayments, payments, today) {
  const thisYear = Number(today.slice(0, 4));
  const invYears = invoices.map(invoiceYear).filter(Boolean);
  const first = Math.min(...invYears, thisYear);
  // fino all'anno dopo l'ultimo con fatture: è quello dei versamenti delle sue imposte (deciso con Mattia)
  const last = Math.max(Math.max(...invYears, first) + 1, thisYear);
  const ys = new Set();
  for (let y = first; y <= last; y++) ys.add(y);
  for (const x of payments) ys.add(Number(x.year));
  const out = [];
  const taxOf = {};
  const creditOf = {}; // credito di un anno chiuso: { amount, date } compensato alla scadenza del suo saldo
  const grossOf = {}; // reddito lordo dichiarato degli anni senza concordato, per il riferimento del concordato
  for (const year of [...ys].sort((a, b) => a - b)) {
    const p = taxParams(params, year);
    const open = today <= `${year}-12-31`;
    const b = cnpadcBases(invoices, year);
    const income = euro(open ? b.plannedIncome : b.income); // compensi arrotondati all'euro (deciso con Mattia)
    const deducted = deductibleContributions(cnYears, cnPayments, year, today);
    const deductible = p.deductible ?? euro(deducted.total);
    const effective = euro(income * p.coefficient / 100);
    const gross = p.cpbIncome ?? effective;
    let reddito, tax, cpb = null;
    if (p.cpbIncome === null) {
      ({ reddito, tax } = taxDue(gross, deductible, p.rate));
      grossOf[year] = gross;
    } else {
      // concordato: parte fino al reddito di riferimento tassata come sempre, il resto (incrementale) al 10%
      const refYear = Math.max(...Object.keys(grossOf).map(Number).filter((y) => y < year), -Infinity);
      const base = p.cpbBase ?? (Number.isFinite(refYear) ? grossOf[refYear] : 0);
      const ordinary = Math.min(gross, base);
      const incremental = Math.max(0, euro(gross - base));
      ({ reddito, tax } = taxDue(ordinary, deductible, p.rate));
      const ordinaryTax = tax;
      const incrementalTax = euro(incremental * p.cpbRate / 100);
      tax = ordinaryTax + incrementalTax;
      cpb = { refYear: p.cpbBase !== null || !Number.isFinite(refYear) ? null : refYear, base, manualBase: p.cpbBase !== null,
        ordinary, ordinaryTax, incremental, rate: p.cpbRate, incrementalTax };
    }
    // gli acconti dell'anno dopo si calcolano sulla sola imposta ordinaria, senza l'incrementale (deciso con Mattia)
    taxOf[year] = cpb ? cpb.ordinaryTax : tax;
    const prevTax = taxOf[year - 1] ?? 0;
    const make = (code, legal, amount) => ({ code, label: INSTALLMENTS[code], f24: F24_CODES[code], legal,
      deadline: p.deadlines[code] ?? nextWorkingDay(legal), extended: Boolean(p.deadlines[code]), amount: round2(amount) });
    const [p1, p2] = accontoPct(year);
    const a1 = round2(prevTax * p1 / 100);
    const a2 = p1 + p2 === 100 ? round2(prevTax - a1) : round2(prevTax * p2 / 100);
    // credito dell'anno prima: compensato alla scadenza del suo saldo (deciso con Mattia), prima sul 1° acconto,
    // il resto sul 2° (che così riduce anche il saldo); versamenti in memoria, non modificabili
    const pays = payments.filter((x) => Number(x.year) === year);
    const cr = creditOf[year - 1];
    if (cr) {
      const onA1 = Math.min(cr.amount, a1);
      const note = `credito ${year - 1} compensato`;
      if (onA1 > 0) pays.push({ id: `credit-${year}-A1`, year, installment: 'A1', paid_date: cr.date, amount: onA1, note, credit: true });
      if (cr.amount - onA1 > 0) pays.push({ id: `credit-${year}-A2`, year, installment: 'A2', paid_date: cr.date, amount: round2(cr.amount - onA1), note, credit: true });
    }
    const incremental = cpb ? cpb.incrementalTax : 0;
    const acconti = [make('A1', `${year}-06-30`, a1), make('A2', `${year}-11-30`, a2), make('I', `${year}-11-30`, incremental)]
      .filter((r) => r.amount > 0 || pays.some((x) => x.installment === r.code))
      .map((r) => settle(r, pays, today, false));
    // acconti già scaduti: quanto versato; quelli ancora da scadere: almeno l'importo dovuto
    const accontiCounted = round2(acconti.reduce((s, r) => s + (r.deadline < today ? r.paid : Math.max(r.paid, r.amount)), 0));
    // concordato: la maggiorazione (I) conta tra gli acconti; il saldo è sulla sola imposta ordinaria e
    // l'incrementale si versa a sé con il saldo (IS)
    // anno non ancora finito e ancora senza fatture né compensi: solo gli acconti, il saldo si vedrà con le fatture
    const pending = open && income === 0 && b.planned === 0 && !invYears.includes(year);
    const saldo = pending ? 0 : round2(tax - incremental - accontiCounted);
    const installments = [...acconti];
    const saldoRow = make('S', `${year + 1}-06-30`, Math.max(0, saldo));
    if (saldo < 0 && !open) creditOf[year] = { amount: -saldo, date: saldoRow.deadline };
    if (saldoRow.amount > 0 || pays.some((x) => x.installment === 'S')) installments.push(settle(saldoRow, pays, today, open));
    if (incremental > 0 || pays.some((x) => x.installment === 'IS')) installments.push(settle(make('IS', `${year + 1}-06-30`, incremental), pays, today, open));
    out.push({ year, params: p, open, income, withPlanned: open ? b.planned : 0, effective, deducted, deductible, gross, reddito, cpb, tax,
      prevTax, accontiCounted, pending, saldo, credit: saldo < 0 ? -saldo : 0, creditDate: saldo < 0 ? saldoRow.deadline : null, installments,
      total: round2(installments.reduce((s, r) => s + r.amount, 0)),
      paid: round2(pays.reduce((s, x) => s + Number(x.amount), 0)),
      residual: round2(installments.reduce((s, r) => s + r.residual, 0)),
      regular: installments.length > 0 && installments.every((r) => r.status === 'versato'),
      payments: [...pays].sort((a, c) => c.paid_date.localeCompare(a.paid_date)) });
  }
  return out.reverse();
}

// Rate da versare scadute o entro 30 giorni, dalla più vicina
export function taxAlerts(years) {
  const out = [];
  for (const y of years) for (const r of y.installments) {
    if (r.residual > 0 && (r.status === 'scaduto' || r.status === 'in-scadenza')) out.push({ year: y.year, ...r });
  }
  return out.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// Parametri scritti nella finestra -> { row, errors } (vuoto = null, cioè il valore di base)
export function validateTaxParams(input, parse) {
  const errors = [];
  const amount = (v, label) => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    const n = parse(t);
    if (Number.isNaN(n) || n < 0) { errors.push(`${label}: scrivi un importo valido.`); return null; }
    return round2(n);
  };
  const percent = (v, label, min = 0) => {
    const t = String(v ?? '').trim().replace('%', '');
    if (!t) return null;
    const n = parse(t);
    if (Number.isNaN(n) || n < min || n > 100) { errors.push(`${label}: scrivi una percentuale tra 0 e 100.`); return null; }
    return round2(n);
  };
  const deadlines = {};
  for (const code of Object.keys(INSTALLMENTS)) {
    const v = String(input.deadlines?.[code] ?? '').trim();
    if (!v) continue;
    if (!ISO.test(v)) errors.push(`Scadenza «${INSTALLMENTS[code]}»: scrivi una data valida.`);
    else deadlines[code] = v;
  }
  const row = {
    coefficient: percent(input.coefficient, 'Coefficiente di redditività', 0.01),
    tax_rate: percent(input.rate, 'Aliquota'),
    tax_cpb_income: amount(input.cpbIncome, 'Reddito concordato'),
    tax_cpb_rate: percent(input.cpbRate, 'Aliquota del reddito incrementale'),
    tax_cpb_base: amount(input.cpbBase, 'Reddito di riferimento del concordato'),
    tax_deductible: amount(input.deductible, 'Contributi dedotti'),
    tax_deadlines: Object.keys(deadlines).length ? deadlines : null,
  };
  return { row, errors };
}

