// Interessi attivi di un conto remunerato: saldo giornaliero, parte a budget, tassi, liquidazione
// (dati di prova inventati)
import { test, eq, ok } from './runner.js';
import * as I from '../js/interest-model.js';

const z = () => new Array(12).fill(0);
const fill = (v) => new Array(12).fill(v);
const account = { id: 'cc', name: 'Conto remunerato', type: 'patrimoniale', side: 'attivo' };
const income = { id: 'int', name: 'Interessi attivi', type: 'economico', kind: 'ricavo', standard_causale_id: 'ricint' };
const causali = [
  { id: 'ricint', description: 'Ricavi su conto', kind: 'ricavo', debit_account_id: 'cc', credit_account_id: null },
  { id: 'stip', description: 'Entrate su conto', kind: 'ricavo', debit_account_id: 'cc', credit_account_id: null },
  { id: 'spesa', description: 'Costi su conto', kind: 'costo', debit_account_id: null, credit_account_id: 'cc' }
];
const noBudget = { moves: new Map(), econ: new Map() };
const rates = [{ valid_from: '2030-01-01', valid_to: null, rate: 1 }];

test('interessi: giorno per giorno, imposte 26% e liquidazione il 1° del mese dopo', () => {
  // 36.500 € all'1%: 1 € al giorno
  const p = I.interestPlan({ year: 2030, account, income, opening: 36500, entries: [], causali,
    budget: noBudget, rates, today: '2029-12-31' });
  eq([p.months[0].gross, p.months[0].tax, p.months[0].net], [31, 8.06, 22.94], 'gennaio');
  eq(p.days[31].balance, 36522.94, 'il 1° febbraio entra la stima netta di gennaio');
  eq(p.months[1].gross, 28.02, 'febbraio matura anche sugli interessi di gennaio');
  eq(p.months[0].liquidation, '2030-02-01');
  eq(p.months[11].liquidation, '2031-01-01', 'dicembre si liquida l\'anno dopo');
  eq(p.warnings.length, 0);
});

test('interessi: parte solo a budget al 2 del mese (oggi nel mese in corso), registrati e provvisori alla loro data', () => {
  const budget = {
    moves: new Map([['cc', new Map([
      ['stip', { dare: fill(1000), avere: z() }],
      ['spesa', { dare: z(), avere: fill(400) }],
      ['ricint', { dare: fill(5), avere: z() }]])]]),
    econ: new Map([['int', fill(5)]])
  };
  const entries = [
    { entry_date: '2030-03-10', causale_id: 'stip', debit_account_id: 'cc', credit_account_id: 'x', amount: 600, provisional: false },
    { entry_date: '2030-03-15', causale_id: 'spesa', debit_account_id: 'y', credit_account_id: 'cc', amount: 100, provisional: true }
  ];
  const p = I.interestPlan({ year: 2030, account, income, opening: 0, entries, causali, budget, rates, today: '2030-03-20' });
  eq([p.months[1].budgetIn, p.months[1].budgetOut], [0, 0], 'i mesi passati non contano più');
  eq([p.months[2].budgetIn, p.months[2].budgetOut, p.months[2].budgetDate], [400, 300, '2030-03-20'],
    'marzo: budget − registrato (provvisori compresi), alla data di oggi; la voce interessi è esclusa');
  eq([p.months[3].budgetIn, p.months[3].budgetOut, p.months[3].budgetDate], [1000, 400, '2030-04-02'], 'aprile al 2');
  eq(p.days[0].balance, 5, 'gennaio: la liquidazione non registrata vale il budget della voce');
  eq(p.days.find((d) => d.date === '2030-03-15').balance, 505, 'registrato e provvisorio alla loro data');
  eq(p.days.find((d) => d.date === '2030-03-20').balance, 605, 'la parte a budget entra oggi');
});

test('interessi: liquidazione registrata = importo reale, differenza come arrotondamento', () => {
  const entries = [{ entry_date: '2030-02-01', causale_id: 'ricint', debit_account_id: 'cc', credit_account_id: 'int',
                     amount: 23, provisional: false }];
  const p = I.interestPlan({ year: 2030, account, income, opening: 36500, entries, causali, budget: noBudget, rates,
    today: '2030-02-10' });
  eq([p.months[0].net, p.months[0].paid, p.months[0].rounding], [22.94, 23, 0.06]);
  eq(p.days[31].balance, 36523, 'dal 1° febbraio vale l\'importo registrato, non la stima');
  eq(p.months[1].paid, null, 'febbraio non è ancora liquidato');
});

test('interessi: tassi per periodo e controlli', () => {
  const r = [{ valid_from: '2030-01-01', valid_to: '2030-03-31', rate: 2 }, { valid_from: '2030-04-01', valid_to: null, rate: 1.5 }];
  eq([I.rateOn(r, '2030-03-31'), I.rateOn(r, '2030-04-01'), I.rateOn(r, '2029-12-31')], [2, 1.5, null]);
  eq(I.validateRates(r), []);
  ok(/sovrappongono/.test(I.validateRates([{ valid_from: '2030-01-01', valid_to: null, rate: 2 },
    { valid_from: '2030-04-01', valid_to: null, rate: 1 }])[0]), 'un periodo aperto seguito da un altro');
  ok(/prima di iniziare/.test(I.validateRates([{ valid_from: '2030-05-01', valid_to: '2030-04-01', rate: 1 }])[0]));
  ok(/tra 0 e 100/.test(I.validateRates([{ valid_from: '2030-05-01', valid_to: null, rate: '' }])[0]));
  const p = I.interestPlan({ year: 2030, account, income, opening: 36500, entries: [], causali, budget: noBudget,
    rates: [{ valid_from: '2030-01-11', valid_to: null, rate: 1 }], today: '2029-12-31' });
  eq(p.months[0].gross, 21, 'nessun interesse nei giorni senza tasso');
  ok(p.warnings.some((w) => /senza tasso/.test(w)));
});

test('interessi: budget della voce nel mese della liquidazione, esclusi mesi chiusi e già liquidati', () => {
  const entries = [{ entry_date: '2030-02-01', causale_id: 'ricint', debit_account_id: 'cc', credit_account_id: 'int',
                     amount: 23, provisional: false }];
  const p = I.interestPlan({ year: 2030, account, income, opening: 36500, entries, causali, budget: noBudget, rates,
    today: '2029-12-31' });
  const ch = I.interestBudgetChanges(p, z(), new Set([3]));
  eq(ch.map((c) => c.month), [4, 5, 6, 7, 8, 9, 10, 11, 12], 'febbraio liquidato, marzo chiuso, gennaio dall\'anno prima');
  eq(ch[0].to, p.months[2].net, 'aprile riceve la stima netta di marzo');
  eq(I.interestBudgetChanges(p, p.months.map((x, m) => (m ? p.months[m - 1].net : 0)), new Set()), [], 'niente da cambiare');
});

test('interessi: dicembre va nel budget di gennaio dell\'anno dopo, se esiste', () => {
  const base = { year: 2030, account, income, opening: 36500, entries: [], causali, budget: noBudget, rates, today: '2029-12-31' };
  const cur = (p) => p.months.map((x, m) => (m ? p.months[m - 1].net : 0));
  const none = I.interestPlan(base);
  eq(I.interestBudgetChanges(none, cur(none)), [], 'anno dopo non creato: niente');
  const next = I.interestPlan({ ...base, nextJanuary: { registered: 0, closed: false, budget: 10 } });
  eq(I.interestBudgetChanges(next, cur(next)), [{ year: 2031, month: 1, from: 10, to: next.months[11].net }]);
  eq(I.interestBudgetChanges(I.interestPlan({ ...base, nextJanuary: { registered: 0, closed: true, budget: 10 } }), cur(next)), [],
    'gennaio chiuso');
  const paid = I.interestPlan({ ...base, nextJanuary: { registered: 30, closed: false, budget: 10 } });
  eq(I.interestBudgetChanges(paid, cur(paid)), [], 'liquidazione di dicembre già registrata');
  eq(paid.months[11].paid, 30, 'dicembre: liquidato il 1° gennaio dell\'anno dopo');
  eq(paid.months[11].rounding, Math.round((30 - paid.months[11].net) * 100) / 100);
});

test('liquidazione da registrare: provvisoria, netta, il 1° del mese dopo, solo se arrivata e non registrata', () => {
  const m = { month: 3, net: 12.34, paid: null, liquidation: '2026-04-01' };
  const r = I.liquidationEntry({ month: m, account, income, causali, today: '2026-04-02', label: 'di marzo' });
  eq(r.entry, { entry_date: '2026-04-01', causale_id: 'ricint', debit_account_id: 'cc', credit_account_id: 'int',
                amount: 12.34, provisional: true, note: 'Interessi di marzo (stima)' });
  eq(I.liquidationEntry({ month: m, account, income, causali, today: '2026-03-31' }), null, 'non ancora arrivata');
  eq(I.liquidationEntry({ month: { ...m, paid: 12 }, account, income, causali, today: '2026-04-02' }), null, 'già registrata');
  eq(I.liquidationEntry({ month: { ...m, net: 0 }, account, income, causali, today: '2026-04-02' }), null, 'niente da liquidare');
  ok(/Manca una causale di ricavo/.test(I.liquidationEntry({ month: m, account, income, causali: [], today: '2026-04-02' }).error));
});
