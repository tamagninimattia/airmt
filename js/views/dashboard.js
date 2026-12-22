// Dashboard: avvisi, schede di fine anno (patrimonio, liquidità, risultato, imprevisti, target),
// andamento del patrimonio e budget dei costi per sezione
import { sb, rows, rowsAll } from '../db.js';
import { h, say, busy, noYear, alertsMark } from '../ui.js';
import { loadYear, yearList, pickYear } from '../data.js';
import { computeActual, computeBudget, suggestAdjustments, budgetSummary } from '../engine/year.js';
import { currentMonth, alignmentByMonth } from '../budget-model.js';
import { yearEndFigures, sectionBudgets, wealthSeries, portfolioLatent, backupReminder, marketSeries } from '../dashboard-model.js';
import { lineChart, valueBars } from '../charts.js';
import { MONTHS, fmtAmount, fmtEuro, parseAmount, isoDate } from '../format.js';

let S = null;

export async function render(root, { params }) {
  const years = await yearList();
  if (!years.length) return noYear(root, 'Dashboard');
  const year = pickYear(years, params[0], +isoDate().slice(0, 4));
  const [data, portfolio, lastBackup] = await Promise.all([loadYear(year), loadPortfolio(), loadLastBackup()]);
  S = { root, years, data, portfolio, lastBackup, market: null };
  compute();
  draw();
  loadMarket(S);
}

// Linea a valori di mercato (deciso con Mattia): lo storico dei prezzi di Eureka si legge dopo, la
// Dashboard compare senza aspettarlo. Solo l'anno mostrato (più un mese prima, per i titoli senza
// prezzo nei primi giorni di gennaio); se non risponde, il grafico resta senza la linea.
async function loadMarket(state) {
  const raw = state.portfolio?.raw;
  if (!raw || !raw.acquisti.length) return;
  const { year } = state.data;
  try {
    const history = await rowsAll(() => sb.from('port_history').select('isin_key,data,prez')
      .gte('data', `${year - 1}-12-01`).lte('data', `${year}-12-31`).order('isin_key').order('data'));
    if (S !== state) return;   // nel frattempo si è cambiata pagina o anno
    S.market = marketSeries(wealthSeries(S.data, S.result).actual, year, { ...raw, history });
    // solo il grafico, e solo se la Dashboard è ancora quella mostrata
    S.root.querySelector(':scope > .dash .wealth-chart')?.replaceChildren(wealthChart());
  } catch (e) {
    console.warn('storico dei prezzi non disponibile', e);
  }
}

// Portafoglio titoli di Eureka (stesso progetto Supabase). Se non si riesce a leggerlo
// (tabelle mancanti, rete) la card del plusvalore latente non compare: la Dashboard resta utilizzabile.
async function loadPortfolio() {
  try {
    const [acquisti, vendite, prices, anagrafica] = await Promise.all([
      rowsAll(() => sb.from('acquisti').select('id,data,isin,titolo,prezzo,qty,tobin,comm').order('id')),
      rowsAll(() => sb.from('vendite').select('id,data,isin,titolo,qty').order('id')),
      rowsAll(() => sb.from('port_prices').select('isin_key,prez,updated_at').order('id')),
      rowsAll(() => sb.from('anagrafica').select('isin,nome,aliquota,metallo,sconto_realizzo').order('id'))]);   // aliquota: titoli di stato al 12,5%; metallo e sconto: oro e argento fisici
    // raw: movimenti e anagrafica, per la linea a valori di mercato del grafico del patrimonio
    return { ...portfolioLatent({ acquisti, vendite, prices, anagrafica }), raw: { acquisti, vendite, anagrafica } };
  } catch (e) {
    console.warn('portafoglio di Eureka non disponibile', e);
    return null;
  }
}

// Data dell'ultimo backup (user_settings): undefined se la tabella non risponde (niente promemoria),
// null se non c'è ancora nessun backup
async function loadLastBackup() {
  try {
    const r = await rows(sb.from('user_settings').select('last_backup_at').maybeSingle());
    return r?.last_backup_at ?? null;
  } catch (e) {
    console.warn('data del backup non letta', e);
    return undefined;
  }
}

// Plusvalore latente = Net Liquidation Value − Capitale investito (come nella Dashboard di Eureka)
function latentTile(p) {
  if (!p || !p.open) return null;
  const line = (label, v) => h('div', { class: 'tile-pair small' }, h('span', null, label), h('strong', null, fmtEuro(v)));
  const when = p.updatedAt ? new Date(p.updatedAt).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) : null;
  return h('a', { class: 'tile tile-link' + (p.plus < 0 ? ' bad' : ''), href: '#/eureka',
                  title: 'Net Liquidation Value − Capitale investito, come nella Dashboard di Eureka (senza filtri, imposte e commissioni latenti incluse). Apri Eureka' },
    h('span', { class: 'tile-label' }, 'Plusvalore latente titoli'),
    h('strong', { class: 'tile-value' }, fmtEuro(p.plus)),
    line('NLV', p.nlv),
    line('Capitale', p.capitale),
    p.missing.length
      ? h('span', { class: 'tile-sub warn-text' }, `senza prezzo: ${p.missing.join(', ')} (fuori dal NLV)`)
      : when && h('span', { class: 'tile-sub' }, 'prezzi del ' + when));
}

function compute() {
  const { data } = S;
  S.result = { actual: computeActual(data), budget: computeBudget(data) };
  S.cur = currentMonth(data.months);
  S.align = alignmentByMonth(suggestAdjustments(data), S.result.budget.adjustments, S.cur);
}

function draw() {
  const { data, result } = S;
  const summary = budgetSummary(data, result.budget);
  const k = yearEndFigures(data, result);
  const budgetLine = (v) => `budget ${fmtAmount(v)} €`;

  S.root.replaceChildren(h('div', { class: 'dash' },
    h('div', { class: 'budget-head' },
      h('h1', null, 'Dashboard'),
      alerts(summary),
      S.years.length > 1 && h('nav', { class: 'tabs', 'aria-label': 'Anni' },
        S.years.map((y) => h('a', { href: '#/dashboard/' + y, 'aria-current': y === data.year ? 'page' : null }, y)))),
    h('div', { class: 'tiles' },
      tile('Patrimonio finale', k.patrimonio, budgetLine(k.patrimonioBudget), k.patrimonio < 0),
      tile('Liquidità finale', k.liquidita, budgetLine(k.liquiditaBudget), k.liquidita < 0),
      tile('Risultato economico finale', k.risultato, budgetLine(k.risultatoBudget), k.risultato < 0),
      contingencyTile(k, summary),
      targetTile(summary),
      latentTile(S.portfolio)),
    h('div', { class: 'dash-cols' },
      h('section', { class: 'card wealth-chart' }, wealthChart()),
      h('section', { class: 'card' }, sectionChart()))));
}

function wealthChart() {
  return lineChart({ title: 'Andamento del patrimonio', ...wealthChartData(),
    caption: 'Saldi a fine mese. Il traguardo è patrimonio iniziale + target.' +
      (S.market ? ' A valori di mercato: più il plusvalore latente dei titoli, ai prezzi di fine mese.' : '') });
}

function wealthChartData() {
  const w = wealthSeries(S.data, S.result);
  return { budget: w.budget, actual: w.actual, market: S.market, goal: { value: w.goal, label: 'traguardo' } };
}

function sectionChart() {
  const items = sectionBudgets(S.data, S.result).map((x) => ({ label: x.section, value: x.value }));
  if (!items.length) {
    return h('div', null, h('h2', null, 'Costi per sezione'), h('p', { class: 'muted' }, 'Nessun costo a budget.'));
  }
  return valueBars({ title: 'Costi per sezione', items, caption: 'Budget dell\'anno, imprevisti esclusi.' });
}

function tile(label, value, sub, bad = false) {
  return h('div', { class: 'tile' + (bad ? ' bad' : '') },
    h('span', { class: 'tile-label' }, label),
    h('strong', { class: 'tile-value' }, fmtEuro(value)),
    h('span', { class: 'tile-sub' }, sub));
}

// Imprevisti: solo budget; il residuo del mese corrente e quello di tutto l'anno (mesi non chiusi)
function contingencyTile(k, summary) {
  const line = (label, v) => h('div', { class: 'tile-pair' + (v < 0 ? ' neg' : '') },
    h('span', null, label), h('strong', null, fmtEuro(v)));
  return h('div', { class: 'tile' },
    h('span', { class: 'tile-label' }, 'Residuo imprevisti'),
    line(MONTHS[k.month - 1], k.imprevistiMese),
    line('anno', k.imprevistiAnno),
    !summary.targetRaggiungibile && h('span', { class: 'tile-sub' }, 'negativi: target non raggiungibile'));
}

function targetTile(year) {
  const input = h('input', { id: 'target', inputmode: 'decimal', autocomplete: 'off', value: fmtAmount(year.target) });
  const save = h('button', { type: 'submit', class: 'small' }, 'Salva');
  const form = h('form', { class: 'tile target-tile' },
    h('label', { class: 'tile-label', for: 'target' }, 'Target di risparmio annuo'),
    h('div', { class: 'row' }, input, save));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = parseAmount(input.value);
    if (Number.isNaN(v) || v < 0) {
      say('Target non valido: scrivi un importo positivo, come 10.000.', true);
      return;
    }
    busy(save, 'Salvataggio del target', async () => {
      await rows(sb.from('years').update({ target: v }).eq('year', S.data.year));
      S.data.target = v;
      compute();
      draw();
      say('Target salvato: imprevisti ricalcolati.');
    });
  });
  return form;
}

function alerts(year) {
  const { result } = S;
  const items = [];
  const months = (s) => s.map((v, m) => (v !== 0 ? MONTHS[m] : null)).filter(Boolean).join(', ');
  if (S.data.status === 'bozza') {
    items.push(h('li', { class: 'warn' }, `Il ${S.data.year} è ancora in bozza: controlla i saldi iniziali e attiva l'anno. `,
      h('a', { href: '#/apertura/' + S.data.year }, 'Apri i saldi iniziali')));
  }
  if (!year.targetRaggiungibile) {
    items.push(h('li', { class: 'warn' }, `Target non raggiungibile: con il budget attuale mancano ${fmtAmount(-year.spendibile)} € e gli imprevisti sono negativi. `,
      h('a', { href: '#/budget/' + S.data.year }, 'Rivedi il budget')));
  }
  if (S.align.items.length) {
    items.push(h('li', { class: 'warn' }, `${S.align.items.length} Var da allineare (${months(S.align.counts)}). `,
      h('a', { href: '#/budget/' + S.data.year }, 'Allineale nel Budget')));
  }
  if (result.budget.unassigned.length) {
    items.push(h('li', { class: 'warn' }, 'Voci con budget ma senza canale standard: ',
      result.budget.unassigned.map((a) => a.name).join(', '), '. ', h('a', { href: '#/impostazioni/economici' }, 'Impostale')));
  }
  for (const [label, s] of [['consuntivo', result.actual.quadratura], ['budget', result.budget.quadratura]]) {
    if (s.some((v) => v !== 0)) {
      items.push(h('li', { class: 'warn' }, `Quadratura del ${label} diversa da 0 in ${months(s)}. `,
        h('a', { href: '#/patrimonio/' + S.data.year }, 'Controlla')));
    }
  }
  // promemoria del backup dopo 30 giorni (deciso con Mattia)
  const bk = S.lastBackup === undefined ? null : backupReminder(S.lastBackup);
  if (bk) {
    items.push(h('li', { class: 'warn' }, bk.never ? 'Nessun backup registrato. '
      : `Ultimo backup ${bk.days} giorni fa, il ${new Date(S.lastBackup).toLocaleDateString('it-IT')}. `,
      h('a', { href: '#/backup' }, 'Scarica il backup')));
  }
  // se è tutto in ordine non si vede nulla
  return alertsMark(items);
}
