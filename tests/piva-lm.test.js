// P.IVA, Quadro LM: righi LM21-LM39 e LM42-LM47 dagli anni della scheda Imposte (dati inventati)
import { test, eq } from './runner.js';
import * as T from '../js/piva-tax-model.js';
import * as L from '../js/piva-lm-model.js';

const inv = (number, date, taxable, more = {}) => ({ id: number + date, number, invoice_date: date, client: 'X', taxable, cassa: taxable * 0.04, stamp: null, paid_date: null, ...more });
const invoices = [inv('1', '2023-03-01', 40000, { paid_date: '2023-04-01' }), inv('2', '2024-03-01', 20000, { paid_date: '2024-04-01' }),
  inv('3', '2025-03-01', 30000, { paid_date: '2025-04-01' })];
const params = [{ year: 2023, tax_rate: 5, lm_codes: { activity: '111111', ateco: '222222' } }, { year: 2025, tax_deductible: 2000 }];
const pays = [
  { id: 'a', year: 2024, installment: 'A1', paid_date: '2024-07-01', amount: 780 },
  { id: 'b', year: 2024, installment: 'A2', paid_date: '2024-12-02', amount: 2000 },   // troppo: credito 440
  { id: 'c', year: 2025, installment: 'A1', paid_date: '2025-06-30', amount: 730 },    // + 440 di credito compensato
  { id: 'd', year: 2025, installment: 'A2', paid_date: '2025-12-01', amount: 1170 },
];
const lm = (ps = params) => L.lmYears(T.taxYears(invoices, ps, [], [], pays, '2026-03-01'), ps);

test('Quadro LM: righi della Sezione III e IV', () => {
  const ys = lm();
  eq(ys.map((y) => y.year), [2025, 2024, 2023]);   // il 2026, ancora senza fatture, non ha il quadro
  const y25 = ys.find((y) => y.year === 2025).rows;
  eq([y25.LM21, y25.LM22], [{ 1: true, 2: true, 3: false, 4: '222222' }, { 1: '111111', 2: 78, 3: 30000, 4: 0, 5: 23400, 6: '2', 7: '' }]);
  // 23.400 − 2.000 = 21.400 al 15% = 3.210
  eq([y25.LM34[3], y25.LM35, y25.LM36, y25.LM38, y25.LM39, y25.LM42], [23400, { 1: 2000, 2: 2000 }, 21400, 21400, 3210, 3210]);
  // credito 2024 di 440 compensato; acconti 1.170 + 1.170 (compensazione compresa): a debito 3.210 − 2.340
  eq([y25.LM43, y25.LM44, y25.LM45[2], y25.LM46, y25.LM47], [440, 440, 2340, 870, 0]);
  // 2024: acconti 2.780 su un'imposta di 2.340: a credito 440
  const y24 = ys.find((y) => y.year === 2024).rows;
  eq([y24.LM39, y24.LM43, y24.LM45[2], y24.LM46, y24.LM47], [2340, 0, 2780, 0, 440]);
  // 2023: nuova attività al 5%
  const y23 = ys.find((y) => y.year === 2023).rows;
  eq([y23.LM21[3], y23.LM39], [true, 1560]);
});

test('Quadro LM: contributi oltre il reddito, concordato e anni senza fatture', () => {
  const y24 = lm([...params, { year: 2024, tax_deductible: 30000 }]).find((y) => y.year === 2024).rows;
  eq([y24.LM35, y24.LM36, y24.LM39], [{ 1: 30000, 2: 15600 }, 0, 0]);
  // concordato 40.000 sul reddito 2023 di 31.200: incrementale 8.800 al 10% = 880, ordinaria 31.200 al 15% = 4.680
  const c = lm([...params, { year: 2024, tax_cpb_income: 40000 }]).find((y) => y.year === 2024);
  eq([c.cpb, c.rows.LM32, c.rows.LM33, c.rows.LM34[3], c.rows.LM36, c.rows.LM39, c.rows.LM42],
    [true, { 1: 40000, 2: 31200, 3: 8800 }, 31200, 15600, 31200, { 1: 880, 2: 4680 }, 4680]);
  // acconti 2024 sull'imposta 2023: 2.780 versati, a debito 4.680 − 2.780
  eq([c.rows.LM45[2], c.rows.LM46, c.rows.LM47], [2780, 1900, 0]);
  // l'anno dopo l'ultimo con fatture (solo acconti) non ha il quadro
  eq(L.lmYears(T.taxYears(invoices, params, [], [], pays, '2025-12-01'), params).map((y) => y.year), [2025, 2024, 2023]);
});

test('Quadro LM: codici dall\'anno prima e controllo', () => {
  eq(L.lmCodes([{ year: 2023, lm_codes: { activity: '1', ateco: '2' } }, { year: 2025, lm_codes: { activity: '9', ateco: '' } }], 2026), { activity: '9', ateco: '2' });
  eq(L.validateLmCodes({ activity: '69.20.11', ateco: '' }), { row: { lm_codes: { activity: '692011', ateco: '' } }, errors: [] });
  eq(L.validateLmCodes({ activity: '', ateco: '' }).row, { lm_codes: null });
  eq(L.validateLmCodes({ activity: 'abc', ateco: '' }).errors.length, 1);
});

test('Quadro LM: maggiorazione del concordato scomputata come acconto', () => {
  const ps = [...params, { year: 2024, tax_cpb_income: 40000 }];
  const pp = [{ id: 'a', year: 2024, installment: 'A1', paid_date: '2024-07-01', amount: 780 },
    { id: 'b', year: 2024, installment: 'A2', paid_date: '2024-12-02', amount: 3500 },
    { id: 'i', year: 2024, installment: 'I', paid_date: '2024-12-02', amount: 880 }];
  const ty = T.taxYears(invoices, ps, [], [], pp, '2026-03-01');
  const t24 = ty.find((y) => y.year === 2024);
  // ordinaria 4.680 − acconti 5.160 (maggiorazione compresa) = credito 480; l'incrementale 880 resta da versare col saldo
  eq([t24.accontiCounted, t24.credit, t24.installments.find((r) => r.code === 'IS').residual], [5160, 480, 880]);
  const r = L.lmYears(ty, ps).find((y) => y.year === 2024).rows;
  eq([r.LM39, r.LM42, r.LM45[2], r.LM46, r.LM47], [{ 1: 880, 2: 4680 }, 4680, 5160, 0, 480]);
});
