// Test della Panoramica di P.IVA (dati inventati)
import { test, eq } from './runner.js';
import * as O from '../js/piva-overview-model.js';
import { parseAmount } from '../js/format.js';

test('Panoramica: netto residuo per competenza', () => {
  const invoices = [
    { invoice_date: '2027-02-10', taxable: 10000, cassa: 400, stamp: 'E', paid_date: '2027-03-05', issued: true },
    { invoice_date: '2027-06-10', taxable: 5000, cassa: 200, stamp: 'E', paid_date: null, issued: false },
    { invoice_date: '2026-05-10', taxable: 3000, cassa: 120, stamp: null, paid_date: '2026-06-01', issued: true }];
  // 2027 e 2028 senza parametri: valgono quelli del 2026
  const params = [{ year: 2026, coefficient: 78, cnpadc_rate: 12, cnpadc_min_sogg: 1000, cnpadc_min_int: 200, cnpadc_maternity: 100 }];
  const expenses = [
    { expense_date: '2027-01-10', category: 'pec', amount: 30, method: 'conto' },
    { expense_date: '2027-12-05', category: 'benzina', amount: 100, method: 'carta' },   // bollo carta 2 € addebitato nel 2028, del 2027
    { expense_date: '2026-12-20', category: 'benzina', amount: 50, method: 'carta' },
    { expense_date: '2027-02-01', category: 'altre_mt', amount: 20, method: 'mt' }];
  const y = O.netYear({ invoices, params, taxYears: [{ year: 2027, tax: 1500 }], expenses, year: 2027 });
  // reddito 15.000 × 78% = 11.700, soggettivo 12% = 1.404 (sopra il minimo), più maternità 100
  eq([y.taxable, y.invoices, y.sogg, y.maternity, y.contributions, y.tax], [15000, 2, 1404, 100, 1504, 1500]);
  eq([y.expenses, y.cardStamp, y.invoiceStamps, y.costs], [150, 2, 4, 156]);
  eq([y.net, y.monthly], [11840, 987]);
  // anno senza imposte calcolate: tax null, netto senza imposte
  eq(O.netYear({ invoices, params, taxYears: [], expenses, year: 2026 }).tax, null);
  eq(O.overviewYears(invoices, '2027-03-15'), [2028, 2027, 2026]);
});

test('Panoramica: costi per cassa delle voci scelte, con le spese extra', () => {
  const flows = [{ kind: 'stamp', date: '2027-05-31', amount: 8 }, { kind: 'exp_pec', date: '2027-01-10', amount: 30 }, { kind: 'exp_pec', date: '2028-01-01', amount: 5 },
    { kind: 'exp_benzina', date: '2027-05-01', amount: 60, planned: true }, { kind: 'exp_cellulare', date: '2027-02-01', amount: 20 }];
  const extras = [{ id: 1, year: 2027, category: 'quota_odcec', amount: 400 }, { id: 2, year: 2027, category: 'pec', amount: 10 },
    { id: 3, year: 2026, category: 'pec', amount: 99 }];
  const c = O.cashCosts({ flows, extras, year: 2027, categories: ['pec', 'benzina'] });
  // ordine dell'elenco; quota ODCEC e cellulare non scelti: niente, nemmeno la spesa extra
  eq(c.rows.map((r) => [r.key, r.system, r.extras.length, r.total]), [['benzina', 60, 0, 60], ['pec', 30, 1, 40]]);
  eq([c.total, c.rounding, c.rounded], [100, 0, 100]);
  const r = O.cashCosts({ flows: [{ kind: 'exp_pec', date: '2027-01-10', amount: 30.75 }], extras: [], year: 2027, categories: ['pec'] });
  eq([r.total, r.rounding, r.rounded], [30.75, -0.75, 30]);
  // marche da bollo sulle fatture: versamenti dell'imposta di bollo
  eq(O.cashCosts({ flows, extras, year: 2027, categories: ['stamp', 'quota_odcec'] }).rows.map((r) => [r.key, r.total]), [['stamp', 8], ['quota_odcec', 400]]);
  eq(O.validateExtra({ year: 2027, category: 'pec', amount: '12,50' }, parseAmount).record, { year: 2027, category: 'pec', amount: 12.5, note: null });
  eq(O.validateExtra({ year: 2027, category: 'altro', amount: '0' }, parseAmount).errors.length, 2);
  eq(O.validateExtra({ year: 2027, category: 'pec', amount: '-30' }, parseAmount).record.amount, -30);
  const neg = O.cashCosts({ flows, extras: [{ id: 9, year: 2027, category: 'pec', amount: -12.5 }], year: 2027, categories: ['pec'] });
  eq([neg.rows[0].total, neg.rounded, neg.rounding], [17.5, 17, -0.5]);
});
