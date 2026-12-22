// Dashboard: numeri di fine anno, budget per sezione, serie del patrimonio
import { test, eq, ok } from './runner.js';
import { EXCEL_2027 as X } from './excel-2027.js';
import { E } from './expected-2027.js';
import { year2027, PROVA_GIORNALE } from './fixture-2027.js';
import { computeActual, computeBudget, budgetSummary } from '../js/engine/year.js';
import { yearEndFigures, sectionBudgets, wealthSeries, portfolioLatent } from '../js/dashboard-model.js';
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

test('plusvalore latente dei titoli: NLV − capitale investito, come in Eureka', () => {
  const p = portfolioLatent({
    acquisti: [
      { isin: 'A', titolo: 'Titolo A', prezzo: 10, qty: 100, tobin: 1, comm: 5 },
      { isin: 'A', titolo: 'Titolo A', prezzo: 12, qty: 100, tobin: 0, comm: 5 },
      { isin: '', titolo: 'Titolo B', prezzo: 50, qty: 10, tobin: 0, comm: 0 },
      { isin: 'C', titolo: 'Titolo C', prezzo: 20, qty: 5, tobin: 0, comm: 0 }],
    vendite: [{ isin: 'A', qty: 50 }, { isin: 'C', qty: 5 }],
    prices: [{ isin_key: 'A', prez: 15, updated_at: '2026-12-17T10:00:00Z' }, { isin_key: 'C', prez: 30 }]
  });
  // A: costo 2211 − 50 × 11,055 = 1658,25; fiscale 2210 − 50 × 11,05 = 1657,5
  // NLV A = 2250 − (2250 − 1657,5 − 19) × 26% − 19 = 2081,89; B senza prezzo; C chiuso
  eq(p.capitale, 2158.25, 'capitale: A + B (C venduto del tutto)');
  eq(p.nlv, 2081.89, 'NLV solo delle posizioni con prezzo');
  eq(p.plus, -76.36, 'plusvalore = NLV − capitale');
  eq(p.open, 2, 'posizioni aperte');
  eq(p.missing, ['Titolo B'], 'senza prezzo');
  eq(p.updatedAt, '2026-12-17T10:00:00Z', 'data dei prezzi');
  eq(portfolioLatent({}).open, 0, 'senza titoli niente card');
});

test('plusvalore latente: titoli di stato al 12,5% (plusvalenza al 48,08%)', () => {
  const base = { acquisti: [{ isin: 'IT1', titolo: 'BTP', prezzo: 100, qty: 10, tobin: 0, comm: 0 }],
                 prices: [{ isin_key: 'IT1', prez: 110 }] };
  // plusvalenza 1100 − 1000 − 19 = 81
  eq(portfolioLatent(base).nlv, round2(1100 - 81 * 0.26 - 19), '26% senza anagrafica');
  eq(portfolioLatent({ ...base, anagrafica: [{ isin: 'IT1', nome: 'BTP', aliquota: 12.5 }] }).nlv,
     round2(1100 - 81 * 0.4808 * 0.26 - 19), '12,5%: 26% sul 48,08%');
  eq(portfolioLatent({ ...base, anagrafica: [{ isin: 'IT1', nome: 'BTP', aliquota: null }] }).nlv,
     round2(1100 - 81 * 0.26 - 19), 'aliquota vuota = 26%');
});

test('plusvalore latente: oro fisico con lo sconto di realizzo al posto della commissione', () => {
  const base = { acquisti: [{ isin: '', titolo: 'Oro', prezzo: 100, qty: 10, tobin: 0, comm: 0 }],
                 prices: [{ isin_key: 'Oro', prez: 120 }] };
  const oro = (sconto) => ({ ...base, anagrafica: [{ isin: '', nome: 'Oro', metallo: 'oro_g', sconto_realizzo: sconto }] });
  // controvalore 1200, sconto 3% = 36, plusvalenza 1200 − 1000 − 36 = 164
  eq(portfolioLatent(oro(3)).nlv, round2(1200 - 164 * 0.26 - 36), 'sconto 3%');
  eq(portfolioLatent(oro(null)).nlv, round2(1200 - 200 * 0.26), 'sconto vuoto = 0');
  eq(portfolioLatent(base).nlv, round2(1200 - 181 * 0.26 - 19), 'senza metallo: commissione 19');
});

test('plusvalore latente: costo in ordine di data (un acquisto dopo una vendita non cambia il costo venduto)', () => {
  const p = portfolioLatent({
    acquisti: [{ id: 1, data: '2026-01-10', isin: 'A', titolo: 'A', prezzo: 100, qty: 10, tobin: 0, comm: 0 },
               { id: 3, data: '2026-03-10', isin: 'A', titolo: 'A', prezzo: 200, qty: 10, tobin: 0, comm: 0 }],
    vendite: [{ id: 2, data: '2026-02-10', isin: 'A', qty: 5 }],
    prices: [{ isin_key: 'A', prez: 200 }] });
  eq(p.capitale, 2500, '500 rimasti + 2000');
  // NLV = 3000 − (3000 − 2500 − 19) × 26% − 19
  eq(p.nlv, round2(3000 - 481 * 0.26 - 19));
});
