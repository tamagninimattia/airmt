// P.IVA, Imposte: reddito, contributi dedotti, imposta, acconti e saldo (dati inventati)
import { test, eq, ok } from './runner.js';
import * as T from '../js/piva-tax-model.js';
import { parseAmount } from '../js/format.js';

const inv = (number, date, taxable, more = {}) => ({ id: number + date, number, invoice_date: date, client: 'X', taxable, cassa: taxable * 0.04, stamp: null, paid_date: null, ...more });
const list = [inv('1', '2024-03-01', 20000, { paid_date: '2024-04-01' }), inv('2', '2025-03-01', 30000, { paid_date: '2025-04-01' })];

test('Imposte: aliquota e parametri di base', () => {
  eq([T.defaultRate(2018), T.defaultRate(2022), T.defaultRate(2023)], [5, 5, 15]);
  const p = T.taxParams([{ year: 2025, coefficient: 67, tax_deadlines: { S: '2026-07-21', X: '2026-01-01', A1: 'boh' } }], 2025);
  eq([p.coefficient, p.rate, p.cpbIncome, p.deductible, p.deadlines], [67, 15, null, null, { S: '2026-07-21' }]);
  eq(T.taxDue(15600.4, 1000.6, 15), { reddito: 14600, tax: 2190 });
  eq(T.taxDue(500, 800, 15), { reddito: 0, tax: 0 });
});

test('Imposte: anni, acconti dal 50% dell\'anno prima, saldo e credito', () => {
  const pays = [
    { id: 'a', year: 2025, installment: 'A1', paid_date: '2025-06-30', amount: 1170 },
    { id: 'b', year: 2025, installment: 'A2', paid_date: '2025-12-01', amount: 1170 },
  ];
  const ys = T.taxYears(list, [], [], [], pays, '2026-03-01');
  eq(ys.map((y) => [y.year, y.gross, y.reddito, y.tax]), [[2026, 0, 0, 0], [2025, 23400, 23400, 3510], [2024, 15600, 15600, 2340]]);
  // 2024: primo anno, niente acconti, saldo al 30/06/2025
  eq(ys[2].installments.map((r) => [r.code, r.deadline, r.amount, r.f24]), [['S', '2025-06-30', 2340, '1792']]);
  eq(ys[2].installments[0].status, 'scaduto');
  // 2025: acconti 1.170 + 1.170 (30/11 domenica -> 1/12), saldo 3.510 − 2.340
  eq(ys[1].installments.map((r) => [r.code, r.deadline, r.amount, r.status]),
    [['A1', '2025-06-30', 1170, 'versato'], ['A2', '2025-12-01', 1170, 'versato'], ['S', '2026-06-30', 1170, 'da-versare']]);
  // 2026: acconti sull'imposta 2025; ancora senza fatture: niente saldo né credito
  eq([ys[0].installments.map((r) => [r.code, r.amount]), ys[0].pending, ys[0].credit, ys[0].saldo], [[['A1', 1755], ['A2', 1755]], true, 0, 0]);
  eq(T.taxAlerts(ys).map((a) => [a.year, a.code]), [[2024, 'S']]);
  // 2019: 1° acconto al 40%, 2° al 50% dell'imposta 2018
  const y19 = T.taxYears([inv('1', '2018-03-01', 10000, { paid_date: '2018-04-01' })], [{ year: 2018, tax_rate: 5 }], [], [], [], '2019-01-10')
    .find((y) => y.year === 2019);
  eq(y19.installments.map((r) => [r.code, r.amount]), [['A1', 156], ['A2', 195]]);   // imposta 2018: 7.800 × 5% = 390
});

test('Imposte: concordato, contributi a mano e scadenze prorogate', () => {
  const params = [{ year: 2024, tax_cpb_income: 10000 }, { year: 2025, tax_deductible: 400, tax_deadlines: { S: '2026-07-21' } }];
  const l = [inv('0', '2023-03-01', 10000, { paid_date: '2023-04-01' }), ...list];   // reddito lordo 2023: 7.800
  const ys = T.taxYears(l, params, [], [], [], '2026-03-01');
  const y24 = ys.find((y) => y.year === 2024), y25 = ys.find((y) => y.year === 2025);
  // concordato 10.000: 7.800 (reddito 2023) al 15% = 1.170, incrementale 2.200 al 10% = 220
  eq([y24.effective, y24.gross, y24.reddito, y24.tax], [15600, 10000, 7800, 1390]);
  eq([y24.cpb.refYear, y24.cpb.ordinaryTax, y24.cpb.incremental, y24.cpb.incrementalTax], [2023, 1170, 2200, 220]);
  // maggiorazione dell'acconto entro il 2° acconto 2024 (4072); il saldo resta sulla sola imposta ordinaria
  const inc = y24.installments.find((r) => r.code === 'I');
  eq([inc.label, inc.amount, inc.f24, inc.deadline, y24.saldo], ['Maggiorazione acconto (CPB)', 220, '4072', '2024-12-02', 1170]);
  // l'imposta incrementale si versa a sé con il saldo (4073)
  const is = y24.installments.find((r) => r.code === 'IS');
  eq([is.amount, is.f24, is.deadline], [220, '4073', '2025-06-30']);
  eq([y25.deductible, y25.reddito, y25.tax, y25.cpb], [400, 23000, 3450, null]);
  // acconti 2025 sulla sola imposta ordinaria del 2024 (1.170), senza l'incrementale
  // acconti 2025 sull'imposta concordata del 2024; nessun versamento: contano zero, saldo pieno
  const s = y25.installments.find((r) => r.code === 'S');
  eq([y25.installments.map((r) => r.amount), s.deadline, s.extended, y25.saldo], [[585, 585, 3450], '2026-07-21', true, 3450]);
});

test('Imposte: anche l\'anno dopo l\'ultimo con fatture, con i soli acconti', () => {
  const ys = T.taxYears(list, [], [], [], [], '2025-12-01');
  eq(ys.map((y) => y.year), [2026, 2025, 2024]);
  const y26 = ys[0];
  // imposta 2025 (stimata): 23.400 × 15% = 3.510 -> acconti 1.755 + 1.755; niente saldo finché non ci sono fatture
  eq([y26.pending, y26.saldo, y26.credit, y26.installments.map((r) => [r.code, r.amount])], [true, 0, 0, [['A1', 1755], ['A2', 1755]]]);
  eq(ys[1].pending, false);
});

test('Imposte: credito compensato alla scadenza del suo saldo', () => {
  const l = [inv('0', '2023-03-01', 40000, { paid_date: '2023-04-01' }), ...list];   // imposta 2023: 4.680
  const pays = [{ id: 'a', year: 2024, installment: 'A1', paid_date: '2024-07-01', amount: 2340 },
    { id: 'b', year: 2024, installment: 'A2', paid_date: '2024-12-02', amount: 2340 }];
  const ys = T.taxYears(l, [], [], [], pays, '2026-03-01');
  const y24 = ys.find((y) => y.year === 2024), y25 = ys.find((y) => y.year === 2025);
  // 2024: imposta 2.340, acconti 4.680 -> credito 2.340 compensato il 30/06/2025
  eq([y24.tax, y24.credit, y24.creditDate], [2340, 2340, '2025-06-30']);
  // 2025: acconti 1.170 + 1.170 coperti dal credito alla stessa data, saldo = 3.510 − 2.340
  eq(y25.installments.slice(0, 2).map((r) => [r.code, r.paid, r.residual, r.status]), [['A1', 1170, 0, 'versato'], ['A2', 1170, 0, 'versato']]);
  eq([y25.saldo, y25.payments.every((x) => x.credit && x.paid_date === '2025-06-30')], [1170, true]);
});

test('Imposte: concordato con i contributi dedotti, riferimento a mano e sotto il riferimento', () => {
  const l = [inv('0', '2023-03-01', 50000, { paid_date: '2023-04-01' }), ...list];    // reddito lordo 2023: 39.000
  const at = (p) => T.taxYears(l, [{ year: 2024, ...p }], [], [], [], '2026-03-01').find((y) => y.year === 2024);
  // 39.000 − 4.000 dedotti = 35.000 al 15% = 5.250; incrementale 6.000 al 10% = 600
  const a = at({ tax_cpb_income: 45000, tax_deductible: 4000 });
  eq([a.reddito, a.cpb.ordinaryTax, a.cpb.incrementalTax, a.tax], [35000, 5250, 600, 5850]);
  // riferimento scritto a mano e aliquota incrementale diversa
  const b = at({ tax_cpb_income: 45000, tax_deductible: 4000, tax_cpb_base: 40000, tax_cpb_rate: 3 });
  eq([b.cpb.refYear, b.cpb.manualBase, b.reddito, b.cpb.incremental, b.tax], [null, true, 36000, 5000, 5400 + 150]);
  // concordato sotto il reddito di riferimento: niente incrementale
  const c = at({ tax_cpb_income: 30000 });
  eq([c.cpb.ordinary, c.cpb.incremental, c.tax], [30000, 0, 4500]);
});

test('Imposte: contributi dedotti = soggettivo e maternità versati nell\'anno', () => {
  const cnYears = [{ year: 2025, due: { minimi: 1300, minSogg: 1000, sogg: 2000, balance: 1500 }, installments: [
    { code: 'M1', amount: 650, interest: 0, residual: 0, deadline: '2025-06-03' },
    { code: 'MAT', amount: 50, interest: 0, residual: 0, deadline: '2025-12-22' },
    { code: 'S', amount: 1500, interest: 0, residual: 900, deadline: '2025-12-22' },
    { code: 'R2', amount: 101, interest: 1, residual: 101, deadline: '2026-03-31' }] }];
  const cnPays = [
    { year: 2025, installment: 'M1', paid_date: '2025-05-30', amount: 650 },    // 650 × 1.000/1.300 = 500
    { year: 2025, installment: 'MAT', paid_date: '2025-10-30', amount: 50 },    // tutta
    { year: 2025, installment: 'S', paid_date: '2025-12-20', amount: 600 },     // 600 × 1.000/1.500 = 400
    { year: 2025, installment: 'R2', paid_date: '2026-03-31', amount: 101 },    // altro anno
  ];
  const tot = ({ paid, expected, total }) => ({ paid, expected, total });
  const d25 = T.deductibleContributions(cnYears, cnPays, 2025, '2026-03-01');
  eq(tot(d25), { paid: 950, expected: 0, total: 950 });
  // dettaglio del calcolo: una riga per versamento, in ordine di data
  eq(d25.lines.map((l) => [l.kind, l.code, l.rule, l.deductible]), [['paid', 'M1', 'min', 500], ['paid', 'MAT', 'mat', 50], ['paid', 'S', 'ecc', 400]]);
  // anno in corso: più le rate ancora da versare che scadono entro l'anno
  eq(tot(T.deductibleContributions(cnYears, cnPays.slice(0, 3), 2025, '2025-12-01')), { paid: 950, expected: 600, total: 1550 });
  // interessi delle rate esclusi
  const d26 = T.deductibleContributions(cnYears, cnPays, 2026, '2027-01-10');
  eq([d26.paid, d26.lines[0].interest], [67, 1]);
});

test('Imposte: compensi arrotondati all\'euro', () => {
  const l = [inv('1', '2024-03-01', 1000.4, { paid_date: '2024-04-01' }), inv('2', '2024-05-01', 1000.3, { paid_date: '2024-06-01' })];
  const y = T.taxYears(l, [], [], [], [], '2025-03-01').find((x) => x.year === 2024);
  eq(y.income, 2001);
});

test('Imposte: controllo dei parametri', () => {
  const r = T.validateTaxParams({ coefficient: '67%', rate: '', cpbIncome: '12.000,00', deductible: 'x', deadlines: { A1: '', A2: '2025-12-16', S: '' } }, parseAmount);
  eq(r.errors.length, 1);
  eq([r.row.coefficient, r.row.tax_rate, r.row.tax_cpb_income, r.row.tax_deductible, r.row.tax_deadlines], [67, null, 12000, null, { A2: '2025-12-16' }]);
  ok(T.validateTaxParams({ coefficient: '0' }, parseAmount).errors.length === 1, 'coefficiente zero rifiutato');
  eq(T.validateTaxParams({}, parseAmount).row.tax_deadlines, null);
});
