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
  // 2026: acconti sull'imposta 2025, ancora da scadere: contano per intero; saldo negativo = credito, senza rata
  eq([ys[0].installments.map((r) => [r.code, r.amount]), ys[0].credit, ys[0].saldo], [[['A1', 1755], ['A2', 1755]], 3510, -3510]);
  eq(T.taxAlerts(ys).map((a) => [a.year, a.code]), [[2024, 'S']]);
  // 2019: 1° acconto al 40%, 2° al 50% dell'imposta 2018
  const y19 = T.taxYears([inv('1', '2018-03-01', 10000, { paid_date: '2018-04-01' })], [{ year: 2018, tax_rate: 5 }], [], [], [], '2019-01-10')
    .find((y) => y.year === 2019);
  eq(y19.installments.map((r) => [r.code, r.amount]), [['A1', 156], ['A2', 195]]);   // imposta 2018: 7.800 × 5% = 390
});

test('Imposte: concordato, contributi a mano e scadenze prorogate', () => {
  const params = [{ year: 2024, tax_cpb_income: 10000 }, { year: 2025, tax_deductible: 400, tax_deadlines: { S: '2026-07-21' } }];
  const ys = T.taxYears(list, params, [], [], [], '2026-03-01');
  const y24 = ys.find((y) => y.year === 2024), y25 = ys.find((y) => y.year === 2025);
  eq([y24.effective, y24.gross, y24.tax], [15600, 10000, 1500]);
  eq([y25.deductible, y25.reddito, y25.tax], [400, 23000, 3450]);
  // acconti 2025 sull'imposta concordata del 2024; nessun versamento: contano zero, saldo pieno
  const s = y25.installments.find((r) => r.code === 'S');
  eq([y25.installments.map((r) => r.amount), s.deadline, s.extended, y25.saldo], [[750, 750, 3450], '2026-07-21', true, 3450]);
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
