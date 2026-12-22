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

/**
 * Plusvalore latente del portafoglio titoli di Eureka = Net Liquidation Value − Capitale investito,
 * con lo stesso calcolo della Dashboard di Eureka e i suoi valori di base (nessun filtro, imposte e
 * commissioni latenti incluse, commissione di vendita stimata per posizione):
 * - posizioni come getPort: prima tutti gli acquisti (costo contabile con Tobin e commissioni, costo
 *   fiscale senza Tobin), poi le vendite al prezzo medio del momento; chiave ISIN o nome del titolo;
 * - Capitale investito: costo contabile delle posizioni aperte;
 * - NLV: per le posizioni aperte con prezzo, controvalore − 26% × (controvalore − costo fiscale −
 *   commissione) − commissione; per i titoli al 12,5% in anagrafica (titoli di stato) la plusvalenza
 *   conta per il 48,08% (26% × 48,08% = 12,5%). Le posizioni senza prezzo non entrano nel NLV (come in Eureka).
 * - oro e argento fisici (anagrafica.metallo): al posto della commissione lo sconto di realizzo, in % del
 *   controvalore (anagrafica.sconto_realizzo; vuoto = 0).
 */
export function portfolioLatent({ acquisti = [], vendite = [], prices = [], anagrafica = [] }, { commission = 19, taxRate = 0.26 } = {}) {
  // anagrafica del titolo: si cerca per ISIN, poi per nome (come anaByKey di Eureka)
  const anaOf = (k) => anagrafica.find((r) => r.isin && r.isin === k) ?? anagrafica.find((r) => r.nome === k);
  // titolo al 12,5%: plusvalenza imponibile al 48,08%
  const govBase = (k) => Number(anaOf(k)?.aliquota) === 12.5 ? 0.4808 : 1;
  // costo di uscita: oro e argento fisici lo sconto di realizzo in % del valore, gli altri la commissione
  const exitCost = (k, ctv) => {
    const a = anaOf(k);
    return a?.metallo ? ctv * (Number(a.sconto_realizzo) || 0) / 100 : commission;
  };
  const pos = new Map();
  const keyOf = (r) => r.isin || r.titolo;
  for (const a of acquisti) {
    const k = keyOf(a);
    const p = pos.get(k) ?? { titolo: a.titolo, qty: 0, costo: 0, fiscale: 0 };
    const imp = Number(a.prezzo) * Number(a.qty);
    p.qty += Number(a.qty);
    p.costo += imp + (Number(a.tobin) || 0) + (Number(a.comm) || 0);
    p.fiscale += imp + (Number(a.comm) || 0);
    pos.set(k, p);
  }
  for (const v of vendite) {
    const p = pos.get(keyOf(v));
    if (!p) continue;
    const pmc = p.costo / p.qty;
    const pmcFisc = p.fiscale / p.qty;
    p.qty -= Number(v.qty);
    p.costo -= pmc * Number(v.qty);
    p.fiscale -= pmcFisc * Number(v.qty);
    if (p.qty <= 0) { p.qty = 0; p.costo = 0; p.fiscale = 0; }
  }
  const price = new Map(prices.filter((r) => r.prez !== null && r.prez !== '' && r.prez !== undefined)
    .map((r) => [r.isin_key, r]));
  let capitale = 0, nlv = 0, priced = 0, updatedAt = null;
  const missing = [];
  for (const [k, p] of pos) {
    if (p.qty <= 0) continue;
    capitale += p.costo;
    const pr = price.get(k);
    if (!pr) { missing.push(p.titolo || k); continue; }
    priced++;
    const ctv = Number(pr.prez) * p.qty;
    const exit = exitCost(k, ctv);
    nlv += ctv - (ctv - p.fiscale - exit) * govBase(k) * taxRate - exit;
    if (pr.updated_at && (!updatedAt || pr.updated_at > updatedAt)) updatedAt = pr.updated_at;
  }
  return { nlv: round2(nlv), capitale: round2(capitale), plus: round2(nlv - capitale),
           open: priced + missing.length, missing, updatedAt };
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
