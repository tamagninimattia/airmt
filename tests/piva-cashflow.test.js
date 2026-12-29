// P.IVA, CashFlow: movimenti di cassa per mese e saldi (dati inventati)
import { test, eq } from './runner.js';
import * as CF from '../js/piva-cashflow-model.js';
import { parseAmount } from '../js/format.js';

const inv = (date, taxable, paid, issued = true) => ({ invoice_date: date, taxable, cassa: taxable * 0.04, paid_date: paid, issued });

test('CashFlow: incassi e versamenti avvenuti o previsti', () => {
  const today = '2026-03-15';
  const flows = CF.cashFlows({
    invoices: [inv('2026-01-10', 1000, '2026-02-05'), inv('2026-02-20', 500, null), inv('2026-04-01', 2000, '2026-05-10', false)],
    stampPayments: [{ paid_date: '2026-02-27', amount: 4 }],
    taxPayments: [{ paid_date: '2026-01-20', amount: 100 }],
    cnPayments: [],
    withdrawals: [{ withdrawal_date: '2026-03-01', amount: 200 }, { withdrawal_date: '2026-04-10', amount: 300, planned: true }, { withdrawal_date: '2026-02-10', amount: 80, planned: true }],
    stampYears: [{ quarters: [{ residual: 2, deadline: '2026-05-31' }] }],
    taxYears: [{ installments: [{ residual: 300, deadline: '2026-06-30' }, { residual: 0, deadline: '2026-11-30' }] }],
    cnYears: [{ installments: [{ residual: 50, deadline: '2026-02-28' }] }],
    today,
  });
  const pick = (k) => flows.filter((f) => f.kind === k).map((f) => [f.date, f.amount, f.planned]);
  // incassata, da incassare (data passata: a oggi), prevista con la data di incasso
  eq(pick('in'), [['2026-02-05', 1040, false], ['2026-03-15', 520, true], ['2026-05-10', 2080, true]]);
  eq(pick('stamp'), [['2026-02-27', 4, false], ['2026-05-31', 2, true]]);
  eq(pick('tax'), [['2026-01-20', 100, false], ['2026-06-30', 300, true]]);
  // rata scaduta e non versata: nel mese di oggi
  eq(pick('cnpadc'), [['2026-03-15', 50, true]]);
  // prelievi alla loro data; i previsti restano tali finché non si confermano (con la data passata: a oggi)
  eq(pick('withdrawals'), [['2026-03-01', 200, false], ['2026-04-10', 300, true], ['2026-03-15', 80, true]]);
  // le compensazioni dei crediti non sono cassa
  eq(CF.cashFlows({ invoices: [], taxPayments: [{ paid_date: '2026-06-30', amount: 80, credit: true }], today }).length, 0);
});

test('CashFlow: saldi per mese, prelievi e saldo iniziale', () => {
  const flows = [
    { kind: 'in', date: '2026-01-10', amount: 1000, planned: false },
    { kind: 'tax', date: '2026-02-01', amount: 300, planned: false },
    { kind: 'in', date: '2026-02-20', amount: 200, planned: true },
    { kind: 'in', date: '2027-01-05', amount: 50, planned: true },
    { kind: 'withdrawals', date: '2026-02-03', amount: 150, planned: false },
    { kind: 'withdrawals', date: '2026-02-25', amount: 250, planned: false },
  ];
  const params = [{ year: 2026, cash_opening: 5000 }];
  const y = CF.cashflowYear(flows, params, 2026);
  eq(y.months.slice(0, 3).map((c) => [c.opening, c.in, c.out, c.closing]), [[5000, 1000, 0, 6000], [6000, 200, 700, 5500], [5500, 0, 0, 5500]]);
  eq([y.months[1].planned.in, y.months[1].withdrawals, y.totals.in, y.totals.out, y.months[11].closing, y.manualOpening], [200, 400, 1200, 700, 5500, 5000]);
  // l'anno dopo parte dal dicembre prima, salvo saldo scritto a mano
  eq(CF.cashflowYear(flows, params, 2027).months[0].opening, 5500);
  eq(CF.cashflowYear(flows, [...params, { year: 2027, cash_opening: 100 }], 2027).months[0].closing, 150);
  // senza saldo iniziale il 2026 parte da 0
  eq(CF.cashflowYear([], [], 2026).months[0].opening, 0);
  // prelievi: elenco dell'anno per data e controlli
  const ws = [{ withdrawal_date: '2026-05-02', amount: 10 }, { withdrawal_date: '2025-12-01', amount: 5 }, { withdrawal_date: '2026-01-15', amount: 20 }];
  eq(CF.withdrawalsOf(ws, 2026).map((w) => w.withdrawal_date), ['2026-01-15', '2026-05-02']);
  eq(CF.validateWithdrawal({ date: '2026-02-01', amount: '1.200,50', note: ' bonifico ', planned: true }, parseAmount).row, { withdrawal_date: '2026-02-01', amount: 1200.5, note: 'bonifico', planned: true });
  eq(CF.validateWithdrawal({ date: '', amount: '0' }, parseAmount).errors.length, 2);
  eq(CF.cashflowYearList('2026-12-29'), [2026, 2027]);
});
