// P.IVA, CashFlow: movimenti di cassa per mese e saldi (dati inventati)
import { test, eq, ok } from './runner.js';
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
  // dopo il primo anno il saldo iniziale è sempre quello riportato, anche se c'è uno scritto a mano
  eq(CF.cashflowYear(flows, [...params, { year: 2027, cash_opening: 100 }], 2027).months[0].opening, 5500);
  // saldo giorno per giorno (grafico della Panoramica): torna con il prospetto
  const dd = CF.dailyBalances(flows, params, 2026);
  const at = (d) => dd.days.find((x) => x.date === d);
  eq([dd.opening, dd.days.length, at('2026-01-09').balance, at('2026-01-10').balance, at('2026-02-01').balance, at('2026-12-31').balance],
    [5000, 365, 5000, 6000, 5700, y.months[11].closing]);
  eq([at('2026-02-20').planned, at('2026-02-20').items, at('2026-02-03').items], [true, [{ kind: 'in', amount: 200, planned: true }], [{ kind: 'withdrawals', amount: -150, planned: false }]]);
  eq(CF.dailyBalances(flows, params, 2027).days.at(-1).balance, 5550);
  eq(CF.kindLabel('withdrawals'), 'Prelievi');
  // senza saldo iniziale il 2026 parte da 0
  eq(CF.cashflowYear([], [], 2026).months[0].opening, 0);
  // prelievi: elenco dell'anno per data e controlli
  const ws = [{ withdrawal_date: '2026-05-02', amount: 10 }, { withdrawal_date: '2025-12-01', amount: 5 }, { withdrawal_date: '2026-01-15', amount: 20 }];
  eq(CF.withdrawalsOf(ws, 2026).map((w) => w.withdrawal_date), ['2026-01-15', '2026-05-02']);
  eq(CF.validateWithdrawal({ date: '2026-02-01', amount: '1.200,50', note: ' bonifico ', planned: true }, parseAmount).row, { withdrawal_date: '2026-02-01', amount: 1200.5, note: 'bonifico', planned: true });
  eq(CF.validateWithdrawal({ date: '', amount: '0' }, parseAmount).errors.length, 2);
  eq(CF.cashflowYearList('2026-12-29'), [2026, 2027]);
});

const exp = (date, category, amount, method = 'conto', more = {}) => ({ expense_date: date, category, amount, method, planned: true, ...more });

test('CashFlow: altre spese dal conto, con carta e anticipate da MT', () => {
  const today = '2026-03-10';
  const expenses = [
    exp('2026-02-05', 'pranzi', 50, 'carta'), exp('2026-02-20', 'benzina', 40, 'carta'),   // 90 > 77,47: bollo 2 €
    exp('2026-03-02', 'parcheggi', 10, 'carta'),                                            // 10: niente bollo
    exp('2026-01-31', 'altre_mt', 30, 'mt', { planned: false, charged_on: '2026-02-01' }),
    exp('2026-03-05', 'pec', 6, 'conto', { planned: false }), exp('2026-04-20', 'spid', 12, 'conto'),
  ];
  // addebiti accorpati: mese dopo, carta il 15, MT il 1°
  const card = CF.debits(expenses, 'carta');
  eq(card.map((d) => [d.month, d.spent, d.stamp, d.amount, d.planned, d.date, d.expenses.length]),
    [['2026-04', 10, 0, 10, true, '2026-04-15', 1], ['2026-03', 90, 2, 92, true, '2026-03-15', 2]]);
  eq(CF.debits(expenses, 'mt').map((d) => [d.month, d.amount, d.planned, d.date]), [['2026-02', 30, false, '2026-02-01']]);
  const flows = CF.cashFlows({ invoices: [], expenses, today }).map((f) => [f.kind, f.date, f.amount, f.planned]);
  eq(flows, [
    ['exp_pranzi', '2026-03-15', 50, true], ['exp_benzina', '2026-03-15', 40, true], ['exp_parcheggi', '2026-04-15', 10, true],
    ['exp_altre_mt', '2026-02-01', 30, false], ['exp_pec', '2026-03-05', 6, false], ['exp_spid', '2026-04-20', 12, true],
    ['exp_bollo_carta', '2026-03-15', 2, true],
  ]);
  // nel prospetto ogni categoria ha la sua riga tra le uscite
  const y = CF.cashflowYear(CF.cashFlows({ invoices: [], expenses, today }), [{ year: 2026, cash_opening: 1000 }], 2026);
  eq([y.months[2].exp_pranzi, y.months[2].exp_bollo_carta, y.months[2].out, y.months[2].closing, y.totals.out], [50, 2, 98, 872, 150]);
  eq([CF.nextMonth('2026-12-10'), CF.debitDate('2027-02', 'carta'), CF.debitDate('2027-02', 'mt')], ['2027-01', '2027-02-15', '2027-02-01']);
});

test('CashFlow: controlli delle spese', () => {
  eq(CF.validateExpense({ date: '2026-02-01', category: 'altro', description: '', amount: '5', method: 'conto' }, parseAmount).errors.length, 1);
  // filtri per colonna
  const fl = [{ id: 1, expense_date: '2026-02-03', category: 'pranzi', description: 'Pranzo Città', amount: 12.5, method: 'carta' },
    { id: 2, expense_date: '2026-03-03', category: 'pec', description: null, amount: 112.5 },
    { id: 3, expense_date: '2026-03-09', category: 'pranzi', description: 'cena cliente', amount: 40, method: 'mt' }];
  const ids = (f) => CF.filterExpenses(fl, f).map((e) => e.id);
  eq([ids({}), ids({ month: '2026-03' }), ids({ category: 'pranzi' }), ids({ method: 'conto' }), ids({ description: 'citta pranzo' }),
    ids({ amount: '12,5' }), ids({ amount: '40' }), ids({ category: 'pranzi', month: '2026-03' })],
    [[1, 2, 3], [2, 3], [1, 3], [2], [1], [1, 2], [3], [3]]);
  eq(CF.validateExpense({ date: '2026-02-01', category: 'bollo_carta', amount: '2' }, parseAmount).errors.length, 1);   // calcolata, non si sceglie
  // con carta o MT nuova: prevista finché non si conferma l'addebito
  eq(CF.validateExpense({ date: '2026-02-01', category: 'pranzi', amount: '12,50', method: 'carta' }, parseAmount).row,
    { expense_date: '2026-02-01', category: 'pranzi', description: null, amount: 12.5, method: 'carta', planned: true, charged_on: null });
  eq(CF.validateExpense({ date: '2026-02-01', category: 'pec', amount: '6', method: 'conto', planned: false }, parseAmount).row.planned, false);
  eq(CF.expensesOf([exp('2026-05-01', 'pec', 1), exp('2025-05-01', 'pec', 1), exp('2026-01-01', 'spid', 1)], 2026).map((e) => e.expense_date), ['2026-01-01', '2026-05-01']);
});

test('CashFlow: Revolut dal 2027, giroconti e spese con Revolut', () => {
  const today = '2027-03-15';
  const flows = CF.cashFlows({ invoices: [], today,
    transfers: [{ transfer_date: '2027-01-05', amount: 500, direction: 'to_revolut', planned: false },
      { transfer_date: '2027-04-05', amount: 100, direction: 'from_revolut', planned: true }],
    expenses: [{ expense_date: '2027-02-10', category: 'pec', amount: 30, method: 'revolut', planned: false },
      { expense_date: '2027-02-11', category: 'pec', amount: 20, method: 'conto', planned: false },
      { expense_date: '2027-02-12', category: 'pranzi', amount: 40, method: 'carta', planned: false, charged_on: '2027-03-15' }] });
  const params = [{ year: 2026, cash_opening: 1000 }];
  const conto = CF.cashflowYear(flows, params, 2027, 'conto');
  const rev = CF.cashflowYear(flows, params, 2027, 'revolut');
  // conto: 1000 − 500 a Revolut − 20 PEC − 40 carta + 100 da Revolut
  eq([conto.months[0].to_revolut, conto.months[1].exp_pec, conto.months[2].exp_pranzi, conto.months[3].from_revolut, conto.months[3].inSum, conto.months[11].closing],
    [500, 20, 40, 100, 100, 540]);
  // Revolut parte da 0: + 500 − 30 PEC − 100 al conto (previsto)
  eq([rev.months[0].opening, rev.months[0].from_conto, rev.months[1].exp_pec, rev.months[3].to_conto, rev.months[3].planned.to_conto, rev.months[11].closing],
    [0, 500, 30, 100, 100, 370]);
  eq(CF.cashflowYear(flows, params, 2026, 'revolut'), null);
  eq(CF.cashflowYear(flows, params, 2028, 'revolut').months[0].opening, 370);
  // grafico: saldo di Revolut giorno per giorno
  const dd = CF.dailyBalances(flows, params, 2027, 'revolut');
  eq([dd.days.find((d) => d.date === '2027-01-05').balance, dd.days.at(-1).balance, CF.dailyBalances(flows, params, 2026, 'revolut')], [500, 370, null]);
  eq(CF.kindLabel('to_conto'), 'Giroconto al conto principale');
  // righe: le categorie calcolate della carta non sono di Revolut
  ok(!CF.rowsOf('revolut').out.some((r) => r.key === 'exp_bollo_carta'), 'niente bollo carta su Revolut');
  // controlli
  eq(CF.validateTransfer({ date: '2027-02-01', amount: '250', direction: 'to_revolut', note: ' ', planned: true }, parseAmount).row,
    { transfer_date: '2027-02-01', amount: 250, direction: 'to_revolut', note: null, planned: true });
  eq(CF.validateTransfer({ date: '2026-12-01', amount: '0', direction: 'x' }, parseAmount).errors.length, 3);
  eq(CF.validateExpense({ date: '2026-12-01', category: 'pec', amount: '5', method: 'revolut' }, parseAmount).errors.length, 1);
  eq(CF.validateExpense({ date: '2027-01-01', category: 'pec', amount: '5', method: 'revolut', planned: false }, parseAmount).row.planned, false);
  ok(CF.isDirect('revolut') && CF.isDirect('conto') && CF.isDirect(undefined) && !CF.isDirect('carta'), 'pagamenti diretti');
});

test('CashFlow con budget (dal 2027): Budget scritto, Progr. dai confermati, saldi e proposta', () => {
  const today = '2027-03-15';
  const flows = CF.cashFlows({ today,
    invoices: [{ invoice_date: '2026-11-10', taxable: 1000, cassa: 40, paid_date: '2026-12-01', issued: true },
      { invoice_date: '2027-01-10', taxable: 500, cassa: 20, paid_date: '2027-02-05', issued: true },
      { invoice_date: '2027-04-10', taxable: 2000, cassa: 80, paid_date: null, issued: false }],
    withdrawals: [{ withdrawal_date: '2027-01-20', amount: 300, planned: false }, { withdrawal_date: '2027-05-20', amount: 300, planned: true }],
    transfers: [{ transfer_date: '2027-01-05', amount: 100, direction: 'to_revolut', planned: false }] });
  const params = [{ year: 2026, cash_opening: 1000 }];
  const budgets = [{ account: 'conto', year: 2027, month: 2, row_key: 'in', amount: 500 },
    { account: 'conto', year: 2027, month: 1, row_key: 'withdrawals', amount: 300 },
    { account: 'conto', year: 2027, month: 5, row_key: 'withdrawals', amount: 0 }];
  eq([CF.isBudgetYear(2026), CF.isBudgetYear(2027), CF.cashBudgetYear(flows, params, budgets, 2026)], [false, true, null]);
  const y = CF.cashBudgetYear(flows, params, budgets, 2027);
  const row = (k) => y.rows.find((r) => r.key === k);
  // gennaio parte dal saldo finale 2026 del prospetto di prima (1000 + 1040)
  eq([y.opening.budget[0], y.opening.actual[0]], [2040, 2040]);
  // Progr.: solo confermati (la fattura prevista di aprile e il prelievo previsto di maggio no)
  eq([row('in').actual[1], row('in').actual[3], row('withdrawals').actual[0], row('withdrawals').actual[4], row('to_revolut').actual[0]], [520, 0, 300, 0, 100]);
  // Budget: celle scritte (vuota = null, 0 scritto resta 0)
  eq([row('in').typed[1], row('in').typed[0], row('withdrawals').typed[4], row('in').budget[0]], [500, null, 0, 0]);
  // saldi sulle due catene
  eq([y.closing.budget[0], y.closing.budget[1], y.closing.actual[0], y.closing.actual[1], y.closing.actual[11]], [1740, 2240, 1640, 2160, 2160]);
  // 2028: parte dal Progr. di dicembre 2027
  eq(CF.cashBudgetYear(flows, params, budgets, 2028).opening.budget[0], 2160);
  // proposta: celle vuote con confermati + previsti (non tocca quelle scritte, anche se 0)
  eq(CF.proposeBudget(flows, budgets, 2027), [
    { account: 'conto', year: 2027, month: 1, row_key: 'to_revolut', amount: 100 },
    { account: 'conto', year: 2027, month: 4, row_key: 'in', amount: 2080 }]);
  eq(CF.proposeBudget(flows, budgets, 2027, 'revolut'), [{ account: 'revolut', year: 2027, month: 1, row_key: 'from_conto', amount: 100 }]);
  // Revolut: parte da 0
  const r = CF.cashBudgetYear(flows, params, budgets, 2027, 'revolut');
  eq([r.opening.actual[0], r.closing.actual[0], r.closing.budget[0]], [0, 100, 0]);
  eq(CF.rowBudget(budgets, 2027, 'conto', 'withdrawals').slice(0, 5), [300, 0, 0, 0, 0]);
});
