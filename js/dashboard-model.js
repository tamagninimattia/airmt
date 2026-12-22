// Dashboard: numeri di fine anno, budget dei costi per sezione e serie del patrimonio. Funzioni pure.
import { round2 } from './format.js';
import { costLedger } from './eureka-link-model.js';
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
 * - posizioni come getPort, in ordine di data (costLedger: costo contabile con Tobin e commissioni, costo
 *   fiscale senza Tobin; le vendite al costo medio del momento); chiave ISIN o nome del titolo;
 * - Capitale investito: costo contabile delle posizioni aperte;
 * - NLV: per le posizioni aperte con prezzo, controvalore − 26% × (controvalore − costo fiscale −
 *   commissione) − commissione; per i titoli al 12,5% in anagrafica (titoli di stato) la plusvalenza
 *   conta per il 48,08% (26% × 48,08% = 12,5%). Le posizioni senza prezzo non entrano nel NLV (come in Eureka).
 * - oro e argento fisici (anagrafica.metallo): al posto della commissione lo sconto di realizzo, in % del
 *   controvalore (anagrafica.sconto_realizzo; vuoto = 0).
 */
// Valore di liquidazione di una posizione al prezzo dato: controvalore − imposte latenti − costo di uscita
function liquidationValue(anagrafica, { commission = 19, taxRate = 0.26 } = {}) {
  // anagrafica del titolo: si cerca per ISIN, poi per nome (come anaByKey di Eureka)
  const anaOf = (k) => anagrafica.find((r) => r.isin && r.isin === k) ?? anagrafica.find((r) => r.nome === k);
  // titolo al 12,5%: plusvalenza imponibile al 48,08%
  const govBase = (k) => Number(anaOf(k)?.aliquota) === 12.5 ? 0.4808 : 1;
  // costo di uscita: oro e argento fisici lo sconto di realizzo in % del valore, gli altri la commissione
  const exitCost = (k, ctv) => {
    const a = anaOf(k);
    return a?.metallo ? ctv * (Number(a.sconto_realizzo) || 0) / 100 : commission;
  };
  return (k, p, prez) => {
    const ctv = Number(prez) * p.qty;
    const exit = exitCost(k, ctv);
    return ctv - (ctv - p.fiscal - exit) * govBase(k) * taxRate - exit;
  };
}

export function portfolioLatent({ acquisti = [], vendite = [], prices = [], anagrafica = [] }, opts = {}) {
  const value = liquidationValue(anagrafica, opts);
  // posizioni in ordine di data, per titolo, come getPort di Eureka (costLedger)
  const { pos } = costLedger(acquisti, vendite, null, { byKey: true });
  const price = new Map(prices.filter((r) => r.prez !== null && r.prez !== '' && r.prez !== undefined)
    .map((r) => [r.isin_key, r]));
  let capitale = 0, nlv = 0, priced = 0, updatedAt = null;
  const missing = [];
  for (const [k, p] of pos) {
    if (p.qty <= 0) continue;
    capitale += p.cost;
    const pr = price.get(k);
    if (!pr) { missing.push(p.titolo || k); continue; }
    priced++;
    nlv += value(k, p, pr.prez);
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

/**
 * Patrimonio a valori di mercato (deciso con Mattia): per ogni mese con il consuntivo, patrimonio +
 * plusvalore latente dei titoli a fine mese (NLV − capitale investito, come la card). Prezzo di ogni
 * titolo: l'ultimo dello storico di Eureka (port_history) fino a fine mese; un titolo senza prezzo
 * vale il costo (plusvalore 0), come nel grafico di Eureka. actual: 12 valori (null nei mesi senza consuntivo).
 * Restituisce 12 valori (null dove manca il consuntivo).
 */
export function marketSeries(actual, year, { acquisti = [], vendite = [], history = [], anagrafica = [] }, opts = {}) {
  const value = liquidationValue(anagrafica, opts);
  const byKey = new Map();
  for (const r of history) {
    if (r.prez == null || r.prez === '') continue;
    if (!byKey.has(r.isin_key)) byKey.set(r.isin_key, []);
    byKey.get(r.isin_key).push(r);
  }
  for (const list of byKey.values()) list.sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const priceAt = (k, until) => {
    let found = null;
    for (const r of byKey.get(k) ?? []) { if (String(r.data) > until) break; found = r.prez; }
    return found;
  };
  return actual.map((v, m) => {
    if (v == null) return null;
    const until = new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10);
    const { pos } = costLedger(acquisti, vendite, until, { byKey: true });
    let latent = 0;
    for (const [k, p] of pos) {
      if (p.qty <= 0) continue;
      const prez = priceAt(k, until);
      if (prez != null) latent += value(k, p, prez) - p.cost;
    }
    return round2(v + latent);
  });
}

// Promemoria del backup (deciso con Mattia): giorni dall'ultimo backup scaricato, se sono più di
// `days` (o se non ce n'è nessuno: last null); null se il backup è recente.
export function backupReminder(last, now = new Date(), days = 30) {
  if (!last) return { never: true, days: null };
  const age = Math.floor((now - new Date(last)) / 86400000);
  return age > days ? { never: false, days: age } : null;
}
