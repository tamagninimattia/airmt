// Dashboard: numeri di fine anno, budget dei costi per sezione e serie del patrimonio. Funzioni pure.
import { round2 } from './format.js';
import { currentMonth } from './budget-model.js';
import { sortByOrder, groupBy } from './settings-model.js';

const sum = (series) => round2((series ?? []).reduce((t, v) => t + v, 0));

/**
 * Schede in alto: consuntivo e budget a fine anno (dicembre).
 * Il consuntivo comprende tutte le registrazioni confermate dell'anno, anche future.
 * Imprevisti: solo budget (non si consumano); il mese è il corrente, l'anno la somma dei mesi
 * (i mesi chiusi valgono 0, quindi è quanto resta sui mesi non chiusi).
 */
export function yearEndFigures(data, { actual, budget }) {
  const m = currentMonth(data.months) - 1;
  const liquid = data.accounts.filter((a) => a.type === 'patrimoniale' && a.grp === 'disponibilita');
  const atDec = (closing) => round2(liquid.reduce((t, a) => t + (closing.get(a.id)?.[11] ?? 0), 0));
  const contingency = data.accounts.find((a) => a.is_contingency);
  const imprevisti = contingency ? budget.econ.get(contingency.id) : null;
  return {
    month: m + 1,
    patrimonio: actual.posizione[11],
    patrimonioBudget: budget.posizione[11],
    patrimonioIniziale: actual.initial,
    liquidita: atDec(actual.closing),
    liquiditaBudget: atDec(budget.closing),
    risultato: round2(sum(actual.ricavi) - sum(actual.costi)),
    risultatoBudget: round2(sum(budget.ricavi) - sum(budget.costi)),
    imprevistiMese: imprevisti?.[m] ?? 0,
    imprevistiAnno: sum(imprevisti)
  };
}

// Budget dell'anno dei costi per sezione del Budget (imprevisti esclusi), dal più alto
export function sectionBudgets(data, { budget }) {
  const costs = sortByOrder(data.accounts.filter((a) => a.type === 'economico' && a.kind === 'costo' && !a.is_contingency));
  const out = [];
  for (const [section, items] of groupBy(costs, (a) => a.budget_section || 'Senza sezione')) {
    const value = round2(items.reduce((t, a) => t + sum(budget.econ.get(a.id)), 0));
    if (value !== 0) out.push({ section, value });
  }
  return out.sort((a, b) => b.value - a.value);
}

// Serie del grafico del patrimonio: budget su 12 mesi, consuntivo fino al mese corrente,
// e il punto d'arrivo del target (patrimonio iniziale + target)
export function wealthSeries(data, { actual, budget }) {
  const cur = currentMonth(data.months);
  return {
    budget: budget.posizione,
    actual: actual.posizione.map((v, m) => (m < cur ? v : null)),
    goal: round2(budget.initial + Number(data.target || 0)),
    initial: budget.initial
  };
}
