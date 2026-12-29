// P.IVA, CNPADC: basi dalle fatture, dovuto con minimi ed esonero, rate e versamenti (dati inventati)
import { test, eq, ok } from './runner.js';
import * as C from '../js/piva-cnpadc-model.js';
import { parseAmount } from '../js/format.js';

const inv = (number, date, taxable, more = {}) => ({ id: number + date, number, invoice_date: date, client: 'X', taxable, cassa: taxable * 0.04, stamp: null, paid_date: null, ...more });
const params = (year, more = {}) => ({ id: 'p' + year, year, cnpadc_min_sogg: 1000, cnpadc_min_int: 300, cnpadc_maternity: 50, ...more });

test('CNPADC: basi = volume d\'affari (fatturato) e compensi incassati, previste a parte', () => {
  const list = [
    inv('1', '2025-03-01', 10000, { paid_date: '2025-04-01' }),
    inv('2', '2025-11-01', 5000, { paid_date: '2026-01-10' }),   // fatturata nel 2025, incassata nel 2026
    inv('3', '2024-12-01', 2000, { paid_date: '2025-01-05' }),   // incassata nel 2025
    inv(null, '2025-12-15', 1000, { issued: false }),            // prevista
  ];
  eq(C.cnpadcBases(list, 2025), { income: 12000, volume: 15000, planned: 1, plannedIncome: 13000, plannedVolume: 16000 });
});

test('CNPADC: dovuto con minimi, massimale ed esonero', () => {
  let p = C.yearParams([params(2025)], 2025);
  eq([p.coefficient, p.rate, p.intRate, p.missing], [78, 12, 4, []]);
  // reddito 10.000 × 78% = 7.800; soggettivo 12% = 936 < minimo 1.000; integrativo 4% di 20.000 = 800 > 300
  let d = C.cnpadcDue(10000, 20000, p);
  eq([d.reddito, d.soggCalc, d.sogg, d.intCalc, d.integ, d.minimi, d.total, d.balance], [7800, 936, 1000, 800, 800, 1300, 1850, 500]);   // eccedenze senza la maternità
  // massimale
  p = C.yearParams([params(2025, { cnpadc_cap: 5000, cnpadc_rate: 20 })], 2025);
  d = C.cnpadcDue(10000, 0, p);
  eq([d.soggBase, d.soggCalc, d.capped], [5000, 1000, true]);
  // esonero: niente minimi, si paga il calcolato
  p = C.yearParams([params(2019, { cnpadc_exempt: true })], 2019);
  d = C.cnpadcDue(10000, 20000, p);
  eq([d.sogg, d.integ, d.minimi, d.balance], [936, 800, 0, 1736]);
  eq(C.yearParams([], 2030).missing, ['il minimo soggettivo', 'il minimo integrativo', 'il contributo di maternità']);
});

test('CNPADC: rate dei minimi e del saldo, anche rateizzato con interessi', () => {
  const p = C.yearParams([params(2025)], 2025);
  const d = C.cnpadcDue(10000, 20000, p);
  let s = C.cnpadcSchedule(2025, d, p);
  // contributi 2025 (sul reddito 2024): eccedenze e, dal 2024, maternità il 20/12/2025 (sabato -> lunedì 22)
  eq(s.map((r) => [r.code, r.deadline, r.amount]), [['M1', '2025-06-03', 650], ['M2', '2025-10-31', 650], ['MAT', '2025-12-22', 50], ['S', '2025-12-22', 500]]);
  eq(C.cnpadcSchedule(2025, d, p, true).find((r) => r.code === 'MAT').deadline, '2026-12-21');   // primo anno: con quella dell'anno dopo
  // fino al 2023 con la 2ª rata dei minimi; il primo anno con quella dell'anno dopo
  eq(C.cnpadcSchedule(2023, d, p).find((r) => r.code === 'MAT').deadline, '2023-10-31');
  eq(C.cnpadcSchedule(2022, d, p, true).find((r) => r.code === 'MAT').deadline, '2023-10-31');
  eq(s[0].legal, '2025-05-31');   // sabato, poi 1 giugno domenica e 2 giugno festa
  const ps = C.yearParams([params(2025, { cnpadc_split: true, cnpadc_interest: [0, 1.5, 2, 2.25] })], 2025);
  s = C.cnpadcSchedule(2025, C.cnpadcDue(10000, 20000, ps), ps);
  // la maternità non si rateizza
  eq(s.slice(2).map((r) => [r.code, r.deadline, r.amount, r.interest]),
    [['MAT', '2025-12-22', 50, 0], ['R1', '2025-12-22', 125, 0], ['R2', '2026-03-31', 126.5, 1.5], ['R3', '2026-06-30', 127, 2], ['R4', '2026-09-30', 127.25, 2.25]]);
});

test('CNPADC: anni, versamenti per rata, stati e anno regolare', () => {
  const list = [inv('1', '2025-03-01', 10000, { paid_date: '2025-04-01' }), inv('2', '2025-05-01', 10000), inv('3', '2026-02-01', 30000, { paid_date: '2026-03-01' })];
  const pays = [
    { id: 'a', year: 2025, installment: 'M1', paid_date: '2025-05-20', amount: 650 },
    { id: 'b', year: 2025, installment: 'M2', paid_date: '2025-11-05', amount: 650 },   // in ritardo
  ];
  let ys = C.cnpadcYears(list, [params(2025), params(2026), params(2027, { coefficient: 67 })], pays, '2026-12-01');
  // anni di contribuzione fino al prossimo (sul reddito di quest'anno)
  eq(ys.map((y) => [y.year, y.incomeYear]), [[2027, 2026], [2026, 2025], [2025, 2024]]);
  // contributi 2026 sul reddito 2025 (coefficiente del 2025, non del 2026 o del 2027), con i minimi del 2026
  eq([ys[1].bases.income, ys[1].bases.volume, ys[1].params.coefficient, ys[1].due.balance], [10000, 20000, 78, 500]);
  eq(ys[0].params.coefficient, 78);
  // 2025 primo anno: nessun reddito prima, solo minimi; maternità all'anno dopo
  eq(ys[2].installments.map((r) => [r.code, r.deadline, r.status]), [['M1', '2025-06-03', 'versato'], ['M2', '2025-10-31', 'versato-ritardo'], ['MAT', '2026-12-21', 'in-scadenza']]);
  eq(ys[1].installments.map((r) => [r.code, r.status]), [['M1', 'scaduto'], ['M2', 'scaduto'], ['MAT', 'in-scadenza'], ['S', 'in-scadenza']]);
  ok(!ys[1].regular, 'saldo da versare');
  eq(C.cnpadcAlerts(ys).map((a) => [a.year, a.code]), [[2026, 'M1'], [2026, 'M2'], [2026, 'MAT'], [2026, 'S'], [2025, 'MAT']]);
  // le eccedenze sul reddito di un anno non finito sono una stima; la maternità no
  eq(ys[0].installments.map((r) => [r.code, r.status]), [['M1', 'da-versare'], ['M2', 'da-versare'], ['MAT', 'da-versare'], ['S', 'in-corso']]);
  // tutto versato in tempo
  ys = C.cnpadcYears(list, [params(2025)], [pays[0], { ...pays[1], paid_date: '2025-10-30' }, { id: 'd', year: 2025, installment: 'MAT', paid_date: '2026-12-10', amount: 50 }], '2026-12-30');
  ok(ys.find((x) => x.year === 2025).regular, 'anno regolare');
});

test('CNPADC: controllo dei parametri e del coefficiente', () => {
  const r = C.validateCnpadcParams({ rate: '15', intRate: '', minSogg: '1.000,00', minInt: '', maternity: '50', cap: 'boh', exempt: false, split: true, interest: ['', '1,50', '', ''] }, parseAmount);
  eq(r.errors.length, 1);
  eq([r.row.cnpadc_rate, r.row.cnpadc_int_rate, r.row.cnpadc_min_sogg, r.row.cnpadc_min_int, r.row.cnpadc_interest], [15, 4, 1000, null, [0, 1.5, 0, 0]]);
  eq([C.parseCoefficient('', parseAmount), C.parseCoefficient('67%', parseAmount), Number.isNaN(C.parseCoefficient('0', parseAmount))], [78, 67, true]);
});

test('CNPADC: reddito e contributi arrotondati all\'euro prima delle rate', () => {
  const p = C.yearParams([params(2019, { cnpadc_exempt: true, cnpadc_split: true })], 2019);
  // 3.333,33 × 78% = 2.599,9974 -> 2.600; 12% = 312; 4% di 4.567,89 = 182,7156 -> 183
  const d = C.cnpadcDue(3333.33, 4567.89, p);
  eq([d.reddito, d.soggCalc, d.intCalc, d.sogg, d.integ, d.balance], [2600, 312, 183, 312, 183, 495]);
  eq(C.cnpadcSchedule(2019, d, p).filter((r) => r.code.startsWith('R')).map((r) => r.amount), [123.75, 123.75, 123.75, 123.75]);
  // mezzo euro in su
  eq(C.cnpadcDue(0, 1012.5, p).intCalc, 41);   // 40,50 -> 41
});

test('CNPADC: stima delle eccedenze con le fatture previste; reddito per anno della scheda Imposte', () => {
  const list = [
    inv('1', '2025-03-01', 10000, { paid_date: '2025-04-01' }),
    inv('2', '2026-02-01', 10000, { paid_date: '2026-03-01' }),
    inv(null, '2026-12-20', 5000, { issued: false }),             // prevista, incasso previsto alla data della fattura
    inv(null, '2025-12-20', 1000, { issued: false }),             // prevista rimasta nel 2025, anno finito
  ];
  const ys = C.cnpadcYears(list, [params(2026, { coefficient: 50 }), params(2027)], [], '2026-12-29');
  const y27 = ys.find((y) => y.year === 2027);
  // reddito 2026 non finito: con la prevista; coefficiente del 2026
  eq([y27.bases.income, y27.bases.volume, y27.bases.withPlanned, y27.due.reddito, y27.planned], [15000, 15000, 1, 7500, null]);
  eq(y27.installments.find((r) => r.code === 'S').status, 'in-corso');
  // anno del reddito finito: solo le emesse, le previste a parte
  const y26 = ys.find((y) => y.year === 2026);
  eq([y26.bases.income, y26.bases.withPlanned, y26.planned !== null], [10000, undefined, true]);
  eq(C.incomeYears(list, [params(2026, { coefficient: 50 }), params(2027)], '2026-12-29').map((y) => [y.year, y.coefficient, y.income, y.reddito]),
    [[2026, 50, 10000, 5000], [2025, 78, 10000, 7800]]);
});
