// P.IVA, CNPADC (deciso con Mattia, dicembre 2026): contributi alla Cassa dei dottori commercialisti, per anno
// di contribuzione N, calcolati sul reddito e sul volume d'affari dell'anno prima (N−1). Regole pure, senza importi
// veri: i parametri di ogni anno N (aliquote, minimi, maternità, massimale) li scrive Mattia e stanno nella tabella
// piva_years; il coefficiente di redditività è quello dell'anno del reddito (N−1, scheda Imposte).
// - Integrativo: aliquota di N (di base 4%) del volume d'affari di N−1 = imponibile delle fatture emesse con data
//   in N−1.
// - Soggettivo: aliquota scelta per N (di base 12%) del reddito professionale di N−1 = compensi incassati in N−1
//   (imponibile, senza il 4%) × coefficiente di redditività di N−1 (di base 78%), fino al massimale se indicato.
// - Dovuto: il maggiore tra calcolato e minimo di N, salvo l'esonero dai minimi (primi anni di iscrizione): allora
//   il calcolato e niente rate dei minimi.
// - Minimi di N: due rate uguali il 31/05/N e il 31/10/N, scomputate dalle eccedenze. Eccedenze (soggettivo +
//   integrativo − minimi): 20/12/N, oppure in 4 rate (20/12/N, 31/3, 30/6, 30/9/N+1) con gli interessi scritti a
//   mano. Una scadenza di sabato, domenica o festivo slitta al primo giorno lavorativo.
// - Maternità di N: non si rateizza. Fino al 2023 si versa entro il 31/10/N con la 2ª rata dei minimi, dal 2024
//   il 20/12/N con le eccedenze; il primo anno, senza versamenti, va all'anno dopo con quella dell'anno dopo
//   (deciso con Mattia: `MAT_WITH_BALANCE_FROM`).
import { round2 } from './format.js';
import { invoiceYear, isIssued, nextWorkingDay } from './piva-model.js';

export const DEFAULTS = { coefficient: 78, cnpadc_rate: 12, cnpadc_int_rate: 4 };
export const INSTALLMENTS = {
  M1: 'Minimi, 1ª rata', M2: 'Minimi, 2ª rata', MAT: 'Maternità', S: 'Eccedenze',
  R1: 'Eccedenze, 1ª rata', R2: 'Eccedenze, 2ª rata', R3: 'Eccedenze, 3ª rata', R4: 'Eccedenze, 4ª rata',
};
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const pct = (v, d) => (num(v) ?? d);

// Parametri dell'anno con i valori di base: { year, coefficient, rate, intRate, minSogg, minInt, maternity, cap,
// exempt, split, interest[4], missing[] } (missing = minimi o maternità non scritti)
export function yearParams(rows, year) {
  const r = rows.find((x) => Number(x.year) === year) ?? {};
  const interest = Array.isArray(r.cnpadc_interest) ? r.cnpadc_interest : [];
  const p = {
    year, id: r.id ?? null,
    coefficient: pct(r.coefficient, DEFAULTS.coefficient),
    rate: pct(r.cnpadc_rate, DEFAULTS.cnpadc_rate),
    intRate: pct(r.cnpadc_int_rate, DEFAULTS.cnpadc_int_rate),
    minSogg: num(r.cnpadc_min_sogg), minInt: num(r.cnpadc_min_int), maternity: num(r.cnpadc_maternity), cap: num(r.cnpadc_cap),
    exempt: Boolean(r.cnpadc_exempt), split: Boolean(r.cnpadc_split),
    interest: [0, 1, 2, 3].map((i) => num(interest[i]) ?? 0),
  };
  p.missing = [...(p.exempt ? [] : [['minSogg', 'il minimo soggettivo'], ['minInt', 'il minimo integrativo']]), ['maternity', 'il contributo di maternità']]
    .filter(([k]) => p[k] === null).map(([, label]) => label);
  return p;
}

// Basi di N dalle fatture: confermate (emesse) e con le previste (incasso previsto = data di incasso, se manca la
// data della fattura)
export function cnpadcBases(invoices, year) {
  const b = { income: 0, volume: 0, plannedIncome: 0, plannedVolume: 0, planned: 0 };
  for (const inv of invoices) {
    const t = Number(inv.taxable);
    if (isIssued(inv)) {
      if (invoiceYear(inv) === year) b.volume += t;
      if (inv.paid_date && Number(inv.paid_date.slice(0, 4)) === year) b.income += t;
    } else {
      const inYear = invoiceYear(inv) === year;
      const paidYear = Number((inv.paid_date || inv.invoice_date).slice(0, 4));
      if (inYear) b.plannedVolume += t;
      if (paidYear === year) b.plannedIncome += t;
      if (inYear || paidYear === year) b.planned += 1;
    }
  }
  return { income: round2(b.income), volume: round2(b.volume), planned: b.planned,
    plannedIncome: round2(b.income + b.plannedIncome), plannedVolume: round2(b.volume + b.plannedVolume) };
}

// Arrotondamento all'euro (mezzo euro in su)
const euro = (n) => Math.round(round2(n));

// Contributi dovuti per reddito e volume d'affari dati
export function cnpadcDue(income, volume, p) {
  // reddito e contributi arrotondati all'euro prima di dividere in rate (deciso con Mattia)
  const reddito = euro(income * p.coefficient / 100);
  const soggBase = p.cap !== null ? Math.min(reddito, p.cap) : reddito;
  const soggCalc = euro(soggBase * p.rate / 100);
  const intCalc = euro(volume * p.intRate / 100);
  const minSogg = p.exempt ? 0 : p.minSogg ?? 0;
  const minInt = p.exempt ? 0 : p.minInt ?? 0;
  const sogg = euro(Math.max(soggCalc, minSogg));
  const integ = euro(Math.max(intCalc, minInt));
  const maternity = p.maternity ?? 0;
  const minimi = round2(minSogg + minInt);
  const total = round2(sogg + integ + maternity);
  return { reddito, soggBase, soggCalc, intCalc, minSogg, minInt, sogg, integ, maternity, minimi, total,
    balance: round2(sogg + integ - minimi), capped: p.cap !== null && reddito > p.cap };
}

// Rate di N: [{ code, label, legal, deadline, amount, interest }]
// Dal 2024 la maternità scade con le eccedenze, il 20/12/N (deciso con Mattia)
export const MAT_WITH_BALANCE_FROM = 2024;

// firstYear: il primo anno, la cui maternità va all'anno dopo
export function cnpadcSchedule(year, due, p, firstYear = false) {
  const out = [];
  const add = (code, legal, amount, interest = 0) => {
    if (round2(amount + interest) <= 0) return;
    out.push({ code, label: INSTALLMENTS[code], legal, deadline: nextWorkingDay(legal), amount: round2(amount + interest), interest: round2(interest) });
  };
  if (due.minimi > 0) {
    const first = round2(due.minimi / 2);
    add('M1', `${year}-05-31`, first);
    add('M2', `${year}-10-31`, round2(due.minimi - first));
  }
  const matYear = firstYear ? year + 1 : year;
  add('MAT', `${matYear}-${year >= MAT_WITH_BALANCE_FROM ? '12-20' : '10-31'}`, due.maternity);
  if (!p.split) add('S', `${year}-12-20`, due.balance);
  else {
    const q = Math.floor(due.balance / 4 * 100) / 100;
    const legal = [`${year}-12-20`, `${year + 1}-03-31`, `${year + 1}-06-30`, `${year + 1}-09-30`];
    legal.forEach((d, i) => add(`R${i + 1}`, d, i < 3 ? q : round2(due.balance - 3 * q), p.interest[i]));
  }
  return out;
}

const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/**
 * CNPADC per anno di contribuzione N, dal più recente: { year, incomeYear (N−1), params (coefficient = quello di
 * N−1), bases (di N−1; se N−1 non è finito con le fatture previste, withPlanned = quante), due, planned (dovuto con le previste, se ce ne sono), installments: [{ ...rata, paid,
 * residual, paidOn, status, payments }], total, paid, residual, regular, payments }. Anni: dal primo con fatture
 * all'anno dopo quello di oggi (il cui reddito è quello di quest'anno), più quelli con parametri o versamenti.
 * status: 'versato', 'versato-ritardo', 'in-corso' (eccedenze stimate: l'anno N−1 non è finito), 'parziale',
 * 'da-versare', 'in-scadenza' (entro 30 giorni), 'scaduto'.
 */
export function cnpadcYears(invoices, params, payments, today) {
  const thisYear = Number(today.slice(0, 4));
  const ys = new Set([thisYear]);
  const first = Math.min(...invoices.map(invoiceYear).filter(Boolean), thisYear);
  for (let y = first; y <= thisYear + 1; y++) ys.add(y);
  for (const r of params) ys.add(Number(r.year));
  for (const p of payments) ys.add(Number(p.year));
  return [...ys].sort((a, b) => b - a).map((year) => {
    const incomeYear = year - 1;
    const p = { ...yearParams(params, year), coefficient: yearParams(params, incomeYear).coefficient };
    const yearOpen = today <= `${incomeYear}-12-31`;
    let bases = cnpadcBases(invoices, incomeYear);
    // stima sul reddito di un anno non finito: con tutte le fatture, previste comprese (deciso con Mattia)
    if (yearOpen) bases = { ...bases, income: bases.plannedIncome, volume: bases.plannedVolume, withPlanned: bases.planned };
    const due = cnpadcDue(bases.income, bases.volume, p);
    const planned = bases.planned && !yearOpen ? cnpadcDue(bases.plannedIncome, bases.plannedVolume, p) : null;
    const pays = payments.filter((x) => Number(x.year) === year);
    const installments = cnpadcSchedule(year, due, p, year === first).map((r) => {
      const mine = pays.filter((x) => x.installment === r.code).sort((a, b) => a.paid_date.localeCompare(b.paid_date));
      const paid = round2(mine.reduce((s, x) => s + Number(x.amount), 0));
      const residual = round2(r.amount - paid);
      let paidOn = null, acc = 0;
      for (const x of mine) { acc = round2(acc + Number(x.amount)); if (acc >= r.amount) { paidOn = x.paid_date; break; } }
      let status;
      if (residual <= 0) status = paidOn && paidOn > r.deadline ? 'versato-ritardo' : 'versato';
      else if ((r.code === 'S' || r.code.startsWith('R')) && yearOpen) status = 'in-corso';   // eccedenze stimate
      else if (r.deadline < today) status = 'scaduto';
      else if (daysBetween(today, r.deadline) <= 30) status = 'in-scadenza';
      else status = paid > 0 ? 'parziale' : 'da-versare';
      return { ...r, paid, residual: Math.max(0, residual), paidOn, status };
    });
    const total = round2(installments.reduce((s, r) => s + r.amount, 0));
    const paid = round2(pays.reduce((s, x) => s + Number(x.amount), 0));
    return { year, incomeYear, params: p, bases, due, planned, installments, total, paid,
      residual: round2(installments.reduce((s, r) => s + r.residual, 0)),
      regular: installments.length > 0 && installments.every((r) => r.status === 'versato'),
      payments: [...pays].sort((a, b) => b.paid_date.localeCompare(a.paid_date)) };
  });
}

// Reddito per anno (scheda Imposte), dal più recente: { year, coefficient, income, reddito } con le sole fatture
// emesse, dal primo anno con fatture a quello di oggi, più quelli con parametri
export function incomeYears(invoices, params, today) {
  const thisYear = Number(today.slice(0, 4));
  const first = Math.min(...invoices.map(invoiceYear).filter(Boolean), thisYear);
  const ys = new Set();
  for (let y = first; y <= thisYear; y++) ys.add(y);
  for (const r of params) if (Number(r.year) <= thisYear) ys.add(Number(r.year));
  return [...ys].sort((a, b) => b - a).map((year) => {
    const coefficient = yearParams(params, year).coefficient;
    const income = cnpadcBases(invoices, year).income;
    return { year, coefficient, income, reddito: euro(income * coefficient / 100) };
  });
}

// Rate da versare scadute o entro 30 giorni, dalla più vicina
export function cnpadcAlerts(years) {
  const out = [];
  for (const y of years) for (const r of y.installments) {
    if (r.residual > 0 && (r.status === 'scaduto' || r.status === 'in-scadenza')) out.push({ year: y.year, ...r });
  }
  return out.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// Parametri scritti nella finestra -> { row, errors } (row con le sole colonne CNPADC; vuoto = null)
export function validateCnpadcParams(input, parse) {
  const errors = [];
  const amount = (v, label) => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    const n = parse(t);
    if (Number.isNaN(n) || n < 0) { errors.push(`${label}: scrivi un importo valido.`); return null; }
    return round2(n);
  };
  const percent = (v, label, d) => {
    const t = String(v ?? '').trim();
    if (!t) return d;
    const n = parse(t.replace('%', ''));
    if (Number.isNaN(n) || n < 0 || n > 100) { errors.push(`${label}: scrivi una percentuale tra 0 e 100.`); return d; }
    return round2(n);
  };
  const row = {
    cnpadc_rate: percent(input.rate, 'Aliquota soggettiva', DEFAULTS.cnpadc_rate),
    cnpadc_int_rate: percent(input.intRate, 'Aliquota integrativa', DEFAULTS.cnpadc_int_rate),
    cnpadc_min_sogg: amount(input.minSogg, 'Minimo soggettivo'),
    cnpadc_min_int: amount(input.minInt, 'Minimo integrativo'),
    cnpadc_maternity: amount(input.maternity, 'Contributo di maternità'),
    cnpadc_cap: amount(input.cap, 'Massimale'),
    cnpadc_exempt: Boolean(input.exempt),
    cnpadc_split: Boolean(input.split),
    cnpadc_interest: (input.interest ?? []).map((v, i) => amount(v, `Interessi della ${i + 1}ª rata`) ?? 0),
  };
  return { row, errors };
}

// Coefficiente di redditività scritto nella scheda Imposte -> numero o NaN (vuoto = 78)
export function parseCoefficient(text, parse) {
  const t = String(text ?? '').trim().replace('%', '');
  if (!t) return DEFAULTS.coefficient;
  const n = parse(t);
  return Number.isNaN(n) || n <= 0 || n > 100 ? NaN : round2(n);
}
