// Dashboard: numeri di fine anno, budget per sezione, serie del patrimonio
import { test, eq, ok } from './runner.js';
import { EXCEL_2027 as X } from './excel-2027.js';
import { E } from './expected-2027.js';
import { year2027, PROVA_GIORNALE } from './fixture-2027.js';
import { computeActual, computeBudget, budgetSummary } from '../js/engine/year.js';
import { yearEndFigures, sectionBudgets, wealthSeries } from '../js/dashboard-model.js';
import { round2 } from '../js/format.js';

const result = (data) => ({ actual: computeActual(data), budget: computeBudget(data) });
const closed = (...ms) => ms.map((month) => ({ month, closed: true }));

test('riepilogo dell\'anno di budget come nell\'Excel', () => {
  const data = year2027();
  const s = budgetSummary(data, computeBudget(data));
  eq([s.ricavi, s.costiEsclusi, s.lordo, s.spendibile, s.netto],
     [E.riepilogo.ricavi, E.riepilogo.costiEsclusi, E.riepilogo.lordo, E.riepilogo.spendibile, E.riepilogo.target]);
  const c = budgetSummary(year2027({ months: closed(1, 2) }), computeBudget(year2027({ months: closed(1, 2) })));
  eq([c.quotaMensile, c.openMonths], [round2(E.riepilogo.spendibile / 10), 10], 'spendibile sui 10 mesi aperti');
});

test('numeri a fine anno', () => {
  const data = year2027({ entries: PROVA_GIORNALE });
  const k = yearEndFigures(data, result(data));
  eq(k.month, 1);
  eq(k.patrimonio, X.actualJanuary.posizione, 'consuntivo: nessuna registrazione dopo gennaio');
  eq(k.patrimonioBudget, round2(E.patrimonioIniziale + E.riepilogo.target), 'budget di dicembre = iniziale + target');
  eq(k.liquidita, E.liquiditaRealeGennaio, 'disponibilità reali');
  eq([k.risultato, k.risultatoBudget], [9990.01, E.riepilogo.target], 'risultato: consuntivo e budget (= target)');
  eq([k.imprevistiMese, k.imprevistiAnno], [E.quotaImprevisti, E.riepilogo.spendibile], 'imprevisti del mese e dell\'anno');
});

test('budget dei costi per sezione', () => {
  const data = year2027();
  const s = sectionBudgets(data, result(data));
  ok(!s.some((x) => x.section === 'Imprevisti'), 'imprevisti esclusi');
  ok(s.every((x, i) => i === 0 || s[i - 1].value >= x.value), 'dal più alto');
  eq(round2(s.reduce((t, x) => t + x.value, 0)), E.riepilogo.costiEsclusi, 'totale = costi esclusi imprevisti');
});

test('serie del patrimonio: traguardo = patrimonio iniziale + target', () => {
  const data = year2027({ entries: PROVA_GIORNALE, months: closed(1) });
  const w = wealthSeries(data, result(data));
  eq(w.goal, round2(E.patrimonioIniziale + E.riepilogo.target), 'traguardo');
  eq(w.goal, w.budget[11], 'il budget di dicembre arriva al traguardo');
  const jan = X.actualJanuary.posizione;
  eq(w.actual.slice(0, 3), [jan, jan, null], 'consuntivo fino al mese corrente (febbraio)');
});
