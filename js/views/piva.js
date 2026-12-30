// P.IVA (deciso con Mattia, dicembre 2026): la posizione professionale di Mattia (forfettario).
// Schede (#/piva/<scheda>): Panoramica, Fatture, CashFlow, Imposte, CNPADC, Bollo, Quadro LM, Formazione.
// Per ora sono fatte le Fatture (con il caricamento dello storico da Excel/CSV), il Bollo e un primo riepilogo per anno;
// le altre schede aspettano i dettagli di Mattia. Regole pure in js/piva-model.js.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import { fmtEuro, fmtAmount, isoDate, parseAmount } from '../format.js';
import * as M from '../piva-model.js';
import * as C from '../piva-cnpadc-model.js';
import * as T from '../piva-tax-model.js';
import * as L from '../piva-lm-model.js';
import * as F from '../piva-training-model.js';
import * as CF from '../piva-cashflow-model.js';
import { readFile } from '../import-view.js';
import { periodicDates } from '../journal-model.js';
import { balanceChart } from '../charts.js';
import * as PA from '../piva-airtm-model.js';
import * as O from '../piva-overview-model.js';
import { TOTAL, monthHeader, columnCount, setNum, cellVariance, budgetReached } from '../grid.js';
import { rowTotal } from '../budget-model.js';
import { spreadTotal } from '../engine/year.js';

const SQL_HINT = ' Se le tabelle di P.IVA non ci sono ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
const TABS = {
  panoramica: { title: 'Panoramica', draw: drawOverview },
  fatture: { title: 'Fatture', draw: drawInvoices },
  cashflow: { title: 'CashFlow', draw: drawCashflow },
  imposte: { title: 'Imposte', draw: drawTaxes },
  cnpadc: { title: 'CNPADC', draw: drawCnpadc },
  bollo: { title: 'Bollo', draw: drawStamp },
  lm: { title: 'Quadro LM', draw: drawLm },
  formazione: { title: 'Formazione', draw: drawTraining },
};

let S = null;   // { root, tab, today, invoices, payments, params, cnpadcPayments }

const recall = (k, d) => { try { return localStorage.getItem('piva.' + k) ?? d; } catch { return d; } };
const remember = (k, v) => { try { localStorage.setItem('piva.' + k, v); } catch { /* niente */ } };
const fmtDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

export async function render(root, { params }) {
  const tab = TABS[params[0]] ? params[0] : 'panoramica';
  S = { root, tab, sub: params[1] ?? null, today: isoDate(), invoices: [], payments: [], params: [], cnpadcPayments: [] };
  root.replaceChildren(h('div', { class: 'piva' }, h('h1', null, TABS[tab].title), h('p', { class: 'muted' }, 'Carico…')));
  try {
    await loadTab();
  } catch (e) {
    root.replaceChildren(h('div', { class: 'piva' }, h('h1', null, TABS[tab].title),
      h('p', { class: 'form-error' }, (tab === 'fatture' || tab === 'panoramica' ? 'Non riesco a leggere le fatture: ' : 'Non riesco a leggere i dati: ') + e.message + '.' + SQL_HINT)));
    return;
  }
  draw();
}

const load = () => rowsAll(() => sb.from('piva_invoices').select('*').order('invoice_date').order('id'));
const loadPayments = () => rowsAll(() => sb.from('piva_stamp_payments').select('*').order('paid_date').order('id'));
const loadParams = () => rowsAll(() => sb.from('piva_years').select('*').order('year'));
const loadCnpadcPayments = () => rowsAll(() => sb.from('piva_cnpadc_payments').select('*').order('paid_date').order('id'));
const loadTaxPayments = () => rowsAll(() => sb.from('piva_tax_payments').select('*').order('paid_date').order('id'));
// Dati della scheda: fatture sempre, poi quello che serve alla scheda
async function loadTab() {
  S.invoices = await load();
  const cash = S.tab === 'cashflow' || S.tab === 'panoramica';   // la Panoramica ha il saldo del conto (deciso con Mattia)
  if (S.tab === 'bollo' || cash) S.payments = await loadPayments();
  const taxes = S.tab === 'imposte' || S.tab === 'lm' || cash;
  if (cash) {
    try { S.withdrawals = await rowsAll(() => sb.from('piva_withdrawals').select('*').order('withdrawal_date').order('id')); S.cashMissing = false; }
    catch { S.withdrawals = []; S.cashMissing = true; }   // tabella non ancora creata
    try { S.expenses = await rowsAll(() => sb.from('piva_expenses').select('*').order('expense_date').order('id')); S.expensesMissing = false; }
    catch { S.expenses = []; S.expensesMissing = true; }   // tabella non ancora creata
    try { S.cashChecks = await rowsAll(() => sb.from('piva_cash_checks').select('*').order('year').order('month')); S.checksMissing = false; }
    catch { S.cashChecks = []; S.checksMissing = true; }   // tabella non ancora creata
    try { S.transfers = await rowsAll(() => sb.from('piva_transfers').select('*').order('transfer_date').order('id')); S.transfersMissing = false; }
    catch { S.transfers = []; S.transfersMissing = true; }   // tabella non ancora creata
    try { S.cashBudget = await rowsAll(() => sb.from('piva_cash_budget').select('*').order('year').order('month').order('id')); S.budgetMissing = false; }
    catch { S.cashBudget = []; S.budgetMissing = true; }   // tabella non ancora creata
    if (S.tab === 'panoramica') {
      try { S.extras = await rowsAll(() => sb.from('piva_extra_costs').select('*').order('year').order('id')); S.extrasMissing = false; }
      catch { S.extras = []; S.extrasMissing = true; }   // tabella non ancora creata
    }
    // voci di ricavo e causali di AirTM, per il collegamento dei prelievi (dal 2027, deciso con Mattia)
    try {
      [S.airtmAccounts, S.airtmCausali] = await Promise.all([
        rows(sb.from('accounts').select('id, name, type, kind, active, sort_order, standard_causale_id, piva_withdrawals').eq('type', 'economico').order('sort_order').order('name')),
        rows(sb.from('causali').select('id, code, kind, debit_account_id, credit_account_id'))]);
      S.airtmMissing = false;
    } catch { S.airtmAccounts = []; S.airtmCausali = []; S.airtmMissing = true; }   // colonna non ancora creata
  }
  if (S.tab === 'cnpadc' || taxes || S.tab === 'formazione') S.params = await loadParams();
  if (S.tab === 'formazione') {
    try { S.courses = await rowsAll(() => sb.from('piva_training_courses').select('*').order('course_date').order('id')); S.trainingMissing = false; }
    catch { S.courses = []; S.trainingMissing = true; }   // tabella non ancora creata
  }
  if (S.tab === 'cnpadc' || taxes) S.cnpadcPayments = await loadCnpadcPayments();
  if (taxes) {
    try { S.taxPayments = await loadTaxPayments(); S.taxMissing = false; }
    catch { S.taxPayments = []; S.taxMissing = true; }   // tabella non ancora creata
  }
}

function draw() {
  if (!S || !S.root.isConnected) return;
  TABS[S.tab].draw();
}
async function reload() {
  await loadTab();
  draw();
}
function page(...children) {
  S.root.replaceChildren(h('div', { class: 'piva piva-' + S.tab }, ...children));
}
const field = (label, control, id, hint) => h('div', { class: 'field' }, h('label', id ? { for: id } : null, label), control, hint ?? '');

function dateField(id, value, label = 'Oggi') {
  const input = h('input', { id, type: 'date', value: value ?? '' });
  const today = h('button', { type: 'button', class: 'quiet today', onclick: () => { input.value = S.today; input.dispatchEvent(new Event('input')); } }, label);
  return { input, el: h('div', { class: 'date-row' }, input, today) };
}

// Scelta a pulsanti (bollo): { el, get, set }
function seg(name, options, value, onchange = () => {}) {
  const el = h('div', { class: 'home-seg', role: 'radiogroup', 'aria-label': name });
  let current = value;
  const paint = () => { for (const b of el.children) b.setAttribute('aria-checked', String(b.dataset.v === current)); };
  for (const o of options) {
    el.append(h('button', { type: 'button', role: 'radio', 'data-v': o.code, 'aria-checked': 'false',
      onclick: () => { current = o.code; paint(); onchange(current); } }, o.label));
  }
  paint();
  return { el, get: () => current, set: (v) => { current = v; paint(); } };
}

// ── Panoramica: un primo riepilogo per anno dalle fatture ────────────────────

// Movimenti di cassa di tutti gli anni, previsti compresi (CashFlow e grafico della Panoramica)
function cashFlowsNow() {
  const cnYears = C.cnpadcYears(S.invoices, S.params, S.cnpadcPayments, S.today);
  const taxYears = T.taxYears(S.invoices, S.params, cnYears, S.cnpadcPayments, S.taxPayments, S.today);
  return CF.cashFlows({ invoices: S.invoices, stampPayments: S.payments, taxPayments: S.taxPayments, cnPayments: S.cnpadcPayments,
    withdrawals: S.withdrawals, expenses: S.expenses, transfers: S.transfers ?? [], stampYears: M.stampYears(S.invoices, S.payments, S.today), taxYears, cnYears, today: S.today });
}

// Saldo del conto giorno per giorno nell'anno scelto, previsti compresi (deciso con Mattia)
function balanceCard() {
  const years = CF.cashflowYearList(S.today);
  const thisYear = Number(S.today.slice(0, 4));
  let year = Number(recall('panoramica.saldo', String(Math.max(thisYear, CF.FIRST_YEAR))));
  if (!years.includes(year)) year = years.includes(thisYear) ? thisYear : years[0];
  const box = h('div');
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Anno del saldo' });
  const paint = () => {
    tabs.replaceChildren(...years.map((y) => h('a', { href: '#/piva/panoramica', 'aria-current': y === year ? 'page' : null,
      onclick: (ev) => { ev.preventDefault(); year = y; remember('panoramica.saldo', String(y)); paint(); } }, String(y))));
    // un grafico per conto: conto principale e, dal 2027, Revolut sotto (deciso con Mattia)
    const flows = cashFlowsNow();
    const describe = (d) => d.items.map((i) => h('div', { class: 'cf-tip-item' + (i.planned ? ' planned' : '') },
      h('span', null, CF.kindLabel(i.kind) + (i.planned ? ' (previsto)' : '')), h('span', null, (i.amount > 0 ? '+' : '−') + fmtAmount(Math.abs(i.amount)))));
    // dal 2027 anche la linea del budget a fine mese del CashFlow (deciso con Mattia): consuntivo e previsto restano giornalieri
    const withBudget = CF.isBudgetYear(year);
    box.replaceChildren(...CF.ACCOUNTS.filter((a) => year >= a.from).map((a) => {
      const b = withBudget ? CF.cashBudgetYear(flows, S.params, S.cashBudget ?? [], year, a.key) : null;
      return h('div', { class: 'piva-balance-chart' },
        balanceChart({ title: a.key === 'conto' ? `Saldo del conto ${year}` : `Saldo ${a.label} ${year}`,
          caption: (withBudget ? 'a fine giornata: consuntivo con i movimenti confermati, previsto con quelli previsti alla loro data'
            : 'a fine giornata, con i movimenti previsti alla loro data') + (a.key === 'conto' ? ' (carta e MT alla data di addebito)' : ''),
          days: CF.dailyBalances(flows, S.params, year, a.key).days, today: S.today, describe,
          budget: b ? { opening: b.opening.budget[0], closing: b.closing.budget } : null }));
    }));
  };
  paint();
  return h('section', { class: 'card piva-balance' }, tabs, box,
    S.cashMissing || S.expensesMissing ? h('p', { class: 'hint warn' }, 'Prelievi o spese non disponibili.' + SQL_HINT) : '');
}

function drawOverview() {
  // grafici a sinistra, i due riepiloghi per anno a destra uno sotto l'altro (deciso con Mattia)
  page(
    h('h1', null, 'Panoramica'),
    S.extrasMissing ? h('p', { class: 'hint warn' }, 'Spese extra non disponibili.' + SQL_HINT) : '',
    h('div', { class: 'pv-layout' },
      balanceCard(),
      h('div', { class: 'pv-side' }, netCard(), costsCard())));
}

// Selettore dell'anno dei riepiloghi, ricordato nel browser: { year, el }
function overviewYear(key, onchange) {
  const years = O.overviewYears(S.invoices, S.today);
  const thisYear = Number(S.today.slice(0, 4));
  let year = Number(recall(key, String(thisYear)));
  if (!years.includes(year)) year = thisYear;
  const select = h('select', { class: 'pv-year', 'aria-label': 'Anno',
    onchange: (ev) => { remember(key, ev.target.value); onchange(Number(ev.target.value)); } },
    years.map((y) => h('option', { value: y, selected: y === year }, String(y))));
  return { year, el: select };
}

// Riepilogo per competenza: imponibile, contributi, imposte, costi, netto annuo e mensile
function netCard() {
  const box = h('section', { class: 'card pv-card' });
  const paint = (year) => {
    const cnYears = C.cnpadcYears(S.invoices, S.params, S.cnpadcPayments, S.today);
    const taxYears = T.taxYears(S.invoices, S.params, cnYears, S.cnpadcPayments, S.taxPayments, S.today);
    const y = O.netYear({ invoices: S.invoices, params: S.params, taxYears, expenses: S.expenses ?? [], year });
    const sel = overviewYear('panoramica.netto', paint);
    sel.el.value = String(year);
    const line = (label, value, title, cls = '') => h('tr', { class: cls, title },
      h('th', { scope: 'row' }, label), h('td', { class: 'num' }, value === null ? '—' : fmtAmount(value)));
    box.replaceChildren(
      h('div', { class: 'pv-head' }, h('h2', null, 'Netto residuo'), sel.el),
      h('table', { class: 'pv-table' }, h('tbody', null,
        line('Totale imponibile', y.taxable, `${y.invoices} fatture con data nel ${year}, previste comprese`),
        line('Contributi di competenza', -y.contributions,
          `Soggettivo sul reddito del ${year} ${fmtEuro(y.sogg)} (si versa nel ${year + 1}) + maternità ${year} ${fmtEuro(y.maternity)}; l'integrativo lo paga il cliente con la cassa 4%`),
        line('Imposte di competenza', y.tax === null ? null : -y.tax, y.tax === null ? `Imposte del ${year} non ancora calcolate` : `Imposta sostitutiva del ${year} (scheda Imposte)`),
        line('Costi sostenuti nell\'anno', -y.costs,
          `Spese con data nel ${year}, previste comprese, ${fmtEuro(y.expenses)}` + (y.cardStamp ? ` + bollo carta ${fmtEuro(y.cardStamp)}` : '') + ` + bolli delle fatture ${fmtEuro(y.invoiceStamps)}`),
        line('Netto residuo annuale', y.net, null, 'pv-total' + (y.net < 0 ? ' bad' : '')),
        line('Netto residuo mensile', y.monthly, 'Annuale / 12, arrotondato all\'euro', 'pv-total' + (y.monthly < 0 ? ' bad' : '')))));
  };
  paint(overviewYear('panoramica.netto', () => {}).year);
  return box;
}

// Voci di costo scelte per il riepilogo per cassa (ricordate nel browser; di base tutte)
const chosenCategories = () => {
  try { const v = JSON.parse(recall('panoramica.voci', 'null')); if (Array.isArray(v)) return v; } catch { /* niente */ }
  return O.COST_ITEMS.map((c) => c.key);
};

// Riepilogo per cassa delle voci scelte, con le spese extra
function costsCard() {
  const box = h('section', { class: 'card pv-card' });
  const paint = (year) => {
    const c = O.cashCosts({ flows: cashFlowsNow(), extras: S.extras ?? [], year, categories: chosenCategories() });
    const sel = overviewYear('panoramica.costi', paint);
    sel.el.value = String(year);
    const count = (S.extras ?? []).filter((x) => Number(x.year) === year).length;
    box.replaceChildren(
      h('div', { class: 'pv-head' }, h('h2', null, 'Costi per cassa'), sel.el),
      h('div', { class: 'pv-actions' },
        h('button', { type: 'button', class: 'quiet', onclick: () => openCategories() }, 'Seleziona voci di costo'),
        h('button', { type: 'button', class: 'quiet', onclick: () => openExtras(year) }, count ? `Spese extra (${count})` : 'Spese extra')),
      c.rows.length ? h('table', { class: 'pv-table' }, h('tbody', null,
        // tutte le voci scelte, anche senza spese nell'anno; le spese extra solo nel totale della voce (deciso con Mattia)
        c.rows.map((r) => h('tr', null,
          h('th', { scope: 'row' }, r.label), h('td', { class: 'num' + (r.total ? '' : ' muted') }, fmtAmount(r.total)))),
        // totale arrotondato all'euro per difetto, con l'arrotondamento in negativo (deciso con Mattia)
        c.rounding ? h('tr', { class: 'pv-rounding', title: `Totale esatto ${fmtEuro(c.total)}` },
          h('th', { scope: 'row' }, 'Arrotondamento'), h('td', { class: 'num' }, fmtAmount(c.rounding))) : '',
        h('tr', { class: 'pv-total' }, h('th', { scope: 'row' }, 'Totale'), h('td', { class: 'num' }, fmtAmount(c.rounded)))))
        : h('p', { class: 'muted' }, 'Nessuna voce scelta.'));
  };
  paint(overviewYear('panoramica.costi', () => {}).year);
  return box;
}

// «Seleziona voci di costo»: categorie da spuntare
function openCategories() {
  const chosen = new Set(chosenCategories());
  const boxes = O.COST_ITEMS.map((c) => ({ key: c.key, el: h('input', { type: 'checkbox', checked: chosen.has(c.key) }) }));
  const setAll = (v) => boxes.forEach((b) => { b.el.checked = v; });
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog' },
      h('h2', null, 'Seleziona voci di costo'),
      h('div', { class: 'pv-actions' },
        h('button', { type: 'button', class: 'quiet', onclick: () => setAll(true) }, 'Tutte'),
        h('button', { type: 'button', class: 'quiet', onclick: () => setAll(false) }, 'Nessuna')),
      h('div', { class: 'pv-cats' }, boxes.map((b) => h('label', { class: 'check' }, b.el, ' ', O.costLabel(b.key)))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
        h('button', { type: 'submit', onclick: (ev) => {
          ev.preventDefault();
          remember('panoramica.voci', JSON.stringify(boxes.filter((b) => b.el.checked).map((b) => b.key)));
          dlg.close();
          draw();
        } }, 'Applica'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// Spesa extra: anno, tipologia (categoria delle spese), importo, note
function openExtra(x, year) {
  const editing = Boolean(x?.id);
  const years = O.overviewYears(S.invoices, S.today);
  const yearSel = h('select', { id: 'px-year' }, years.map((y) => h('option', { value: y, selected: y === Number(x?.year ?? year) }, String(y))));
  const cat = h('select', { id: 'px-cat' }, h('option', { value: '' }, 'Scegli…'),
    O.COST_ITEMS.map((c) => h('option', { value: c.key, selected: c.key === (x?.category ?? recall('panoramica.extra', '')) }, c.label)));
  const amount = h('input', { id: 'px-amount', inputmode: 'decimal', autocomplete: 'off', value: x ? fmtAmount(Number(x.amount)) : '' });
  const note = h('input', { id: 'px-note', autocomplete: 'off', maxlength: 300, value: x?.note ?? '' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, editing ? 'Modifica spesa extra' : 'Nuova spesa extra'),
      field('Anno', yearSel, 'px-year'), field('Tipologia', cat, 'px-cat'), field('Importo', amount, 'px-amount'),
      field('Note', note, 'px-note', h('p', { class: 'hint' }, 'Obbligatorie per «Altro».')),
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
        h('button', { type: 'submit', onclick: async (ev) => {
          ev.preventDefault();
          const { errors, record } = O.validateExtra({ year: yearSel.value, category: cat.value, amount: amount.value, note: note.value }, parseAmount);
          if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
          try {
            if (editing) await rows(sb.from('piva_extra_costs').update(record).eq('id', x.id));
            else await rows(sb.from('piva_extra_costs').insert(record));
            remember('panoramica.extra', record.category);
            remember('panoramica.costi', String(record.year));
            dlg.close();
            say(editing ? 'Spesa extra modificata.' : 'Spesa extra aggiunta.');
            await reload();
          } catch (e) { error.textContent = 'Spesa extra non salvata: ' + e.message + '.' + SQL_HINT; error.hidden = false; }
        } }, editing ? 'Salva' : 'Aggiungi'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// Elenco delle spese extra dell'anno, da aggiungere, modificare ed eliminare (nel riepilogo solo nel totale della voce)
function openExtras(year) {
  const list = (S.extras ?? []).filter((x) => Number(x.year) === year)
    .sort((a, b) => O.COST_ITEMS.findIndex((c) => c.key === a.category) - O.COST_ITEMS.findIndex((c) => c.key === b.category));
  const act = (fn) => () => { dlg.close(); fn(); };
  const dlg = h('dialog', { class: 'sheet' },
    h('h2', null, `Spese extra ${year}`),
    list.length ? h('table', { class: 'pv-table' }, h('tbody', null, list.map((x) => h('tr', null,
      h('th', { scope: 'row' }, O.costLabel(x.category), x.note ? h('span', { class: 'muted' }, ' · ' + x.note) : ''),
      h('td', { class: 'num' }, fmtAmount(Number(x.amount)),
        h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica la spesa extra ${O.costLabel(x.category)}`, onclick: act(() => openExtra(x, year)) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina la spesa extra ${O.costLabel(x.category)}`, onclick: act(() => removeExtra(x)) }, '✕'))))))
      : h('p', { class: 'muted' }, `Nessuna spesa extra nel ${year}.`),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi'),
      h('button', { type: 'button', onclick: act(() => openExtra(null, year)) }, 'Aggiungi spesa extra')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function removeExtra(x) {
  if (!await confirmBox({ title: 'Eliminare la spesa extra?', lines: [`${O.costLabel(x.category)}${x.note ? ' · ' + x.note : ''}: ${fmtEuro(Number(x.amount))}.`], ok: 'Elimina', danger: true })) return;
  try { await rows(sb.from('piva_extra_costs').delete().eq('id', x.id)); say('Spesa extra eliminata.'); await reload(); }
  catch (e) { say('Spesa extra non eliminata: ' + e.message + '.', true); }
}

// ── Bollo: imposta di bollo sulle fatture elettroniche ───────────────────────

const STAMP_STATUS = {
  nessuno: { label: '—', cls: 'muted' },
  'in-corso': { label: 'in corso', cls: 'muted' },
  versato: { label: 'versato', cls: 'ok' },
  'versato-ritardo': { label: 'versato in ritardo', cls: 'late' },
  parziale: { label: 'versato in parte', cls: 'warn' },
  'da-versare': { label: 'da versare', cls: '' },
  'in-scadenza': { label: 'in scadenza', cls: 'warn' },
  scaduto: { label: 'scaduto', cls: 'bad' },
};
const quarterList = (names) => (names.length === 1 ? `trimestre ${names[0]}` : `trimestri ${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);
const codesOf = (names) => names.map((n) => M.STAMP_CODES[M.QUARTER_NAMES.indexOf(n)]).join(', ');

function drawStamp() {
  const years = M.stampYears(S.invoices, S.payments, S.today);
  const next = M.nextStampDue(years);
  const urgent = next.filter((g) => g.status === 'scaduto' || g.status === 'in-scadenza');
  const head = h('div', { class: 'tcg-head' }, h('h1', null, 'Bollo'),
    h('button', { type: 'button', class: 'push', onclick: () => openPayment(null, years) }, 'Registra versamento'));
  const alerts = urgent.length ? h('div', { class: 'alert-summary', role: 'status' }, urgent.map((g) => h('p', null,
    g.status === 'scaduto' ? 'Scaduto il ' : 'Da versare entro il ', h('b', null, fmtDate(g.deadline)), ': ',
    h('b', null, fmtEuro(g.amount)), ` (bollo ${g.year}, ${quarterList(g.quarters)}; codici F24 ${codesOf(g.quarters)}).`))) : '';
  const nextBox = next.length && !urgent.length ? h('p', { class: 'piva-next' }, 'Prossimo versamento: ',
    h('b', null, fmtEuro(next[0].amount)), ' entro il ', h('b', null, fmtDate(next[0].deadline)),
    ` (bollo ${next[0].year}, ${quarterList(next[0].quarters)}; codici F24 ${codesOf(next[0].quarters)}).`) : '';
  if (!years.length) {
    page(head, h('p', { class: 'muted' }, 'Nessuna fattura con bollo elettronico (E) e nessun versamento. Il bollo si indica nella scheda ',
      h('a', { href: '#/piva/fatture' }, 'Fatture'), '.'));
    return;
  }
  page(head, alerts, nextBox, ...years.map(stampYearCard));
}

function stampYearCard(y) {
  const tbody = h('tbody');
  for (const q of y.quarters) {
    const st = STAMP_STATUS[q.status];
    const detail = h('tr', { class: 'piva-detail', hidden: true }, h('td', { colspan: 8 },
      h('ul', null, q.invoices.map((i) => h('li', { class: M.isIssued(i) ? null : 'planned' }, h('b', null, i.number || 'prevista'), ` · ${fmtDate(i.invoice_date)}`,
        i.fte_date && i.fte_date !== i.invoice_date ? ` (FTE ${fmtDate(i.fte_date)})` : '', ` · ${i.client} · ${fmtEuro(M.invoiceTotal(i))}`,
        M.isIssued(i) ? '' : ' · prevista')))));
    const toggle = q.count ? h('button', { type: 'button', class: 'link', 'aria-expanded': 'false', title: 'Mostra le fatture',
      onclick: (ev) => { detail.hidden = !detail.hidden; ev.currentTarget.setAttribute('aria-expanded', String(!detail.hidden)); } }, String(q.count)) : '';
    const plannedNote = q.planned ? h('span', { class: 'cf-planned-note' }, ` (${q.planned} ${q.planned === 1 ? 'prevista' : 'previste'})`) : '';
    const moved = q.deadline !== q.legal;
    tbody.append(h('tr', null,
      h('td', { class: 'nowrap' }, h('b', null, q.name), h('span', { class: 'muted' }, ` ${fmtDate(q.start).slice(0, 5)} – ${fmtDate(q.end).slice(0, 5)}`)),
      h('td', { class: 'num' }, toggle, plannedNote),
      h('td', { class: 'num' + (q.plannedDue && q.plannedDue === q.due ? ' planned' : ''), title: q.plannedDue ? `di cui previsto ${fmtEuro(q.plannedDue)}` : null },
        q.due ? fmtAmount(q.due) : ''),
      h('td', { class: 'nowrap', title: moved ? `Scadenza del trimestre: ${fmtDate(q.legal)}; rimandata con le regole delle soglie e dei giorni lavorativi` : null },
        q.due || q.status === 'in-corso' ? fmtDate(q.deadline) + (moved ? ' *' : '') : ''),
      h('td', { class: 'muted' }, q.code),
      h('td', { class: 'num' }, h('span', { class: 'piva-paid' }, q.paid ? fmtAmount(q.paid) : '',
        q.residual > 0 && q.status !== 'in-corso' ? h('button', { type: 'button', class: 'quiet piva-pay',
          title: `Registra il versamento di ${fmtEuro(q.residual)} del trimestre ${q.name} (codice F24 ${q.code})`,
          'aria-label': `Registra il versamento del trimestre ${q.name} ${y.year}`, onclick: () => openQuarterPayment(y, q) }, 'Versa') : '')),
      h('td', { class: 'num' + (q.residual > 0 && q.status === 'scaduto' ? ' bad' : '') }, q.residual > 0 ? fmtAmount(q.residual) : ''),
      h('td', null, h('span', { class: 'badge ' + st.cls, title: q.paidOn ? `Coperto con il versamento del ${fmtDate(q.paidOn)}; scadenza ${fmtDate(q.deadline)}` : null }, st.label))), detail);
  }
  const pays = y.payments.length ? h('div', { class: 'piva-pays' }, h('h3', null, 'Versamenti'),
    h('ul', null, y.payments.map((p) => h('li', null,
      h('span', { class: 'nowrap' }, fmtDate(p.paid_date)), h('b', { class: 'num' }, fmtEuro(p.amount)),
      h('span', { class: 'muted' }, p.quarter ? `trimestre ${M.QUARTER_NAMES[p.quarter - 1]} (${M.STAMP_CODES[p.quarter - 1]})` : '',
        p.quarter && p.note ? ' · ' : '', p.note ?? ''),
      h('span', { class: 'act' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica il versamento del ${fmtDate(p.paid_date)}`, onclick: () => openPayment(p) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina il versamento del ${fmtDate(p.paid_date)}`, onclick: () => removePayment(p) }, '✕')))))) : '';
  // anno comprimibile (deciso con Mattia): gli anni chiusi si ricordano nel browser
  const closed = closedYears().includes(y.year);
  const body = h('div', { class: 'piva-year-body', hidden: closed });
  const head = h('button', { type: 'button', class: 'piva-year-head', 'aria-expanded': String(!closed),
    onclick: () => {
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', String(!body.hidden));
      const set = new Set(closedYears());
      if (body.hidden) set.add(y.year); else set.delete(y.year);
      remember('bollo.chiusi', JSON.stringify([...set]));
    } },
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'), h('h2', null, String(y.year)),
    M.stampYearRegular(y) ? h('span', { class: 'badge ok', title: 'Tutti i trimestri versati entro la scadenza' }, 'Versamenti regolari') : '',
    h('span', { class: 'muted' }, `Dovuto ${fmtEuro(y.due)} · versato ${fmtEuro(y.paid)}`,
      y.residual > 0 ? ` · da versare ${fmtEuro(y.residual)}` : y.extra > 0 ? ` · versato in più ${fmtEuro(y.extra)}` : ''));
  body.append(
    h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list piva-stamp' },
      h('thead', null, h('tr', null, h('th', null, 'Trimestre'), h('th', { class: 'num' }, 'Fatture'), h('th', { class: 'num' }, 'Dovuto'),
        h('th', { title: 'Con * la scadenza è rimandata (soglie e giorni lavorativi)' }, 'Scadenza'), h('th', null, 'Codice F24'),
        h('th', { class: 'num' }, 'Versato'), h('th', { class: 'num' }, 'Da versare'), h('th', null, 'Stato'))),
      tbody)),
    pays);
  return h('section', { class: 'card piva-year' }, head, body);
}

function closedYears() {
  try { return JSON.parse(recall('bollo.chiusi', '[]')).map(Number); } catch { return []; }
}

// Versamento di un trimestre dalla casella «Versato»: importo = da versare del trimestre, si chiede solo la data
function openQuarterPayment(y, q) {
  const date = dateField('pq-date', q.deadline ?? S.today);   // proposta la scadenza (deciso con Mattia)
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Registra');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `Bollo ${y.year}, trimestre ${q.name}`),
      h('p', null, 'Importo: ', h('b', null, fmtEuro(q.residual)), ` · codice F24 ${q.code} · scadenza ${fmtDate(q.deadline)}`),
      field('Data del versamento', date.el, 'pq-date'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateStampPayment({ year: y.year, quarter: q.q, paid_date: date.input.value, amount: q.residual });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      await rows(sb.from('piva_stamp_payments').insert(row));
      dlg.close();
      say(`Versamento del bollo ${y.year}, trimestre ${q.name} (${fmtEuro(row.amount)}) registrato con data ${fmtDate(row.paid_date)}.`);
      await reload();
    } catch (e) {
      error.textContent = 'Versamento non registrato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  date.input.focus();
}

// Finestra del versamento (nuovo o in modifica); l'importo proposto è quello della prossima scadenza dell'anno
function openPayment(pay, years = M.stampYears(S.invoices, S.payments, S.today)) {
  const next = M.nextStampDue(years);
  const thisYear = Number(S.today.slice(0, 4));
  const choices = [...new Set([...years.map((y) => y.year), thisYear, thisYear - 1])].sort((a, b) => b - a);
  const firstYear = pay ? Number(pay.year) : (next[0]?.year ?? (S.today.slice(5) <= '03-31' ? thisYear - 1 : thisYear));
  const year = h('select', { id: 'ps-year' }, choices.map((y) => h('option', { value: String(y) }, String(y))));
  year.value = String(firstYear);
  const date = dateField('ps-date', pay?.paid_date ?? S.today);
  const amount = h('input', { id: 'ps-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: pay ? fmtAmount(pay.amount) : '' });
  const note = h('input', { id: 'ps-note', maxlength: 200, autocomplete: 'off', value: pay?.note ?? '' });
  const hint = h('p', { class: 'hint' });
  let amountTouched = Boolean(pay);
  amount.addEventListener('input', () => { amountTouched = amount.value.trim() !== ''; });
  const propose = () => {
    const g = next.find((x) => x.year === Number(year.value));
    hint.textContent = g ? `Da versare entro il ${fmtDate(g.deadline)}: ${fmtEuro(g.amount)} (${quarterList(g.quarters)}; codici F24 ${codesOf(g.quarters)}).`
      : 'Per questo anno non c\'è nulla da versare.';
    if (!amountTouched) amount.value = g ? fmtAmount(g.amount) : '';
  };
  year.addEventListener('change', propose);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, pay ? 'Versamento del bollo' : 'Registra versamento del bollo'),
      field('Bollo dell\'anno', year, 'ps-year', hint),
      field('Data del versamento', date.el, 'ps-date'),
      field('Importo versato', amount, 'ps-amount'),
      field('Note (facoltative)', note, 'ps-note'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateStampPayment({ year: year.value, paid_date: date.input.value, amount: amount.value, note: note.value });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (pay) await rows(sb.from('piva_stamp_payments').update(row).eq('id', pay.id));
      else await rows(sb.from('piva_stamp_payments').insert(row));
      dlg.close();
      say(`Versamento di ${fmtEuro(row.amount)} del ${fmtDate(row.paid_date)} salvato.`);
      await reload();
    } catch (e) {
      error.textContent = 'Versamento non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  propose();
  dlg.showModal();
  amount.focus();
}

async function removePayment(p) {
  const ok = await confirmBox({ title: 'Eliminare il versamento?', ok: 'Elimina', danger: true,
    lines: [`${fmtDate(p.paid_date)} · ${fmtEuro(p.amount)} · bollo ${p.year}`] });
  if (!ok) return;
  try {
    await rows(sb.from('piva_stamp_payments').delete().eq('id', p.id));
    say('Versamento eliminato.');
    await reload();
  } catch (e) {
    say('Versamento non eliminato: ' + e.message + '.', true);
  }
}

// ── Parametri per anno (tabella piva_years: coefficiente, parametri CNPADC) ──

const pctTxt = (n) => String(n).replace('.', ',') + '%';
const closedOf = (key) => { try { return JSON.parse(recall(key, '[]')).map(Number); } catch { return []; } };

// Salva alcune colonne della riga dell'anno: la aggiorna se c'è, altrimenti la crea
async function saveYearRow(year, fields) {
  const row = S.params.find((r) => Number(r.year) === year);
  if (row) await rows(sb.from('piva_years').update(fields).eq('id', row.id));
  else await rows(sb.from('piva_years').insert({ year, ...fields }));
}

// Intestazione comprimibile di un anno (Bollo e CNPADC): { head, body, card }
function yearSection(year, key, badges, summary) {
  const closed = closedOf(key).includes(year);
  const body = h('div', { class: 'piva-year-body', hidden: closed });
  const head = h('button', { type: 'button', class: 'piva-year-head', 'aria-expanded': String(!closed),
    onclick: () => {
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', String(!body.hidden));
      const set = new Set(closedOf(key));
      if (body.hidden) set.add(year); else set.delete(year);
      remember(key, JSON.stringify([...set]));
    } },
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'), h('h2', null, String(year)), ...badges, h('span', { class: 'muted' }, summary));
  return { body, card: h('section', { class: 'card piva-year' }, head, body) };
}

// ── Imposte: imposta sostitutiva del forfettario per anno d'imposta ─────────

function drawTaxes() {
  const cnYears = C.cnpadcYears(S.invoices, S.params, S.cnpadcPayments, S.today);
  const years = T.taxYears(S.invoices, S.params, cnYears, S.cnpadcPayments, S.taxPayments, S.today);
  const alerts = T.taxAlerts(years);
  page(h('h1', null, 'Imposte'),
    S.taxMissing ? h('p', { class: 'hint warn' }, 'Versamenti delle imposte non disponibili.' + SQL_HINT) : '',
    alerts.length ? h('div', { class: 'alert-summary', role: 'status' }, alerts.map((a) => h('p', null,
      a.status === 'scaduto' ? 'Scaduto il ' : 'Da versare entro il ', h('b', null, fmtDate(a.deadline)), ': ', h('b', null, fmtEuro(a.residual)),
      ` (imposta ${a.year}, ${a.label.toLowerCase()}, codice F24 ${a.f24}).`))) : '',
    ...years.map(taxYearCard));
}

function taxYearCard(y) {
  const p = y.params;
  const badges = [
    y.regular ? h('span', { class: 'badge ok', title: 'Tutte le rate versate entro la scadenza' }, 'Versamenti regolari') : '',
    p.cpbIncome !== null ? h('span', { class: 'badge muted', title: 'Concordato Preventivo Biennale: reddito concordato scritto a mano' }, 'concordato') : '',
  ];
  const { body, card } = yearSection(y.year, 'imposte.chiusi', badges,
    (y.pending ? `Acconti ${fmtEuro(y.total)}` : `Imposta ${fmtEuro(y.tax)}`) + ` · versato ${fmtEuro(y.paid)}` + (y.residual > 0 ? ` · da versare ${fmtEuro(y.residual)}` : '') + (y.credit ? ` · credito ${fmtEuro(y.credit)}` : ''));
  const paramsLine = h('div', { class: 'piva-params' },
    h('span', null, `Coefficiente ${pctTxt(p.coefficient)} · aliquota ${pctTxt(p.rate)}`),
    h('span', null, p.cpbIncome !== null ? `reddito concordato ${fmtEuro(p.cpbIncome)}` : '',
      p.deductible !== null ? `${p.cpbIncome !== null ? ' · ' : ''}contributi dedotti scritti a mano` : '',
      Object.keys(p.deadlines).length ? `${p.cpbIncome !== null || p.deductible !== null ? ' · ' : ''}scadenze prorogate` : ''),
    h('button', { type: 'button', class: 'quiet piva-pay', onclick: () => openTaxParams(y) }, 'Parametri'));
  const row = (label, value, cls, title) => h('tr', { class: cls ?? null }, h('td', title ? { title } : null, label), h('td', { class: 'num' + (cls === 'total' ? ' strong' : '') }, value));
  const dedTitle = p.deductible !== null ? `Scritti a mano; calcolati: ${fmtEuro(y.deducted.total)}`
    : `Soggettivo e maternità versati nel ${y.year}: ${fmtEuro(y.deducted.paid)}` + (y.deducted.expected ? `; da versare entro l'anno: ${fmtEuro(y.deducted.expected)}` : '');
  const calc = h('div', { class: 'table-wrap piva-narrow' }, h('table', { class: 'list piva-list piva-calc' },
    h('tbody', null,
      row(`Compensi incassati nel ${y.year}` + (y.withPlanned ? ' (con le previste)' : ''), fmtAmount(y.income)),
      p.cpbIncome !== null
        ? row('Reddito concordato (CPB)', fmtAmount(p.cpbIncome), null, `Reddito effettivo: ${fmtEuro(y.effective)} (compensi × ${pctTxt(p.coefficient)})`)
        : row(`Reddito lordo (× ${pctTxt(p.coefficient)})`, fmtAmount(y.gross)),
      ...(y.cpb ? cpbRows(y, row, dedTitle) : [
        row('Contributi dedotti' + (p.deductible !== null ? ' (a mano)' : ''), '− ' + fmtAmount(y.deductible), null, dedTitle),
        row('Reddito imponibile', fmtAmount(y.reddito), 'total'),
        row(`Imposta (${pctTxt(p.rate)})`, fmtAmount(y.tax), 'total')]),
      y.cpb?.incrementalTax ? row('Imposta incrementale (con il saldo, a parte)', '− ' + fmtAmount(y.cpb.incrementalTax), null, `Si versa entro il ${fmtDate(`${y.year + 1}-06-30`)} con il codice F24 4073`) : '',
      y.accontiCounted ? row('Acconti', '− ' + fmtAmount(y.accontiCounted), null, `1° e 2° acconto: ${T.accontoPct(y.year).map(pctTxt).join(' e ')} dell'imposta ${y.year - 1} (${fmtEuro(y.prevTax)})`
        + (y.cpb?.incrementalTax ? '; più la maggiorazione del concordato (4072), che vale come acconto' : '')) : '',
      row(y.saldo < 0 ? `Credito (compensato il ${fmtDate(y.creditDate)})` : `Saldo (${fmtDate(`${y.year + 1}-06-30`)})`, fmtAmount(Math.abs(y.saldo)), 'total'))));
  const tbody = h('tbody');
  for (const r of y.installments) {
    const st = CNPADC_STATUS[r.status];
    const moved = r.deadline !== r.legal;
    tbody.append(h('tr', null,
      h('td', null, r.label),
      h('td', { title: r.extended ? `Prorogata; scadenza di legge ${fmtDate(r.legal)}` : moved ? `Scadenza: ${fmtDate(r.legal)}; slitta al primo giorno lavorativo` : null },
        fmtDate(r.deadline) + (moved ? ' *' : ''), r.extended ? h('span', { class: 'badge muted' }, 'prorogata') : ''),
      h('td', null, r.f24),
      h('td', { class: 'num' }, fmtAmount(r.amount)),
      h('td', { class: 'num' }, h('span', { class: 'piva-paid' }, r.paid ? fmtAmount(r.paid) : '',
        r.residual > 0 ? h('button', { type: 'button', class: 'quiet piva-pay', 'aria-label': `Registra il versamento: ${r.label}, ${y.year}`,
          title: `Registra il versamento di ${fmtEuro(r.residual)}`, onclick: () => openInstPayment('tax', y, r) }, 'Versa') : '')),
      h('td', { class: 'num' + (r.status === 'scaduto' ? ' bad' : '') }, r.residual > 0 ? fmtAmount(r.residual) : ''),
      h('td', null, h('span', { class: 'badge ' + st.cls, title: r.status === 'in-corso' ? `Stima: il ${y.year} non è ancora finito` : r.paidOn ? `Versato il ${fmtDate(r.paidOn)}; scadenza ${fmtDate(r.deadline)}` : null }, st.label))));
  }
  const schedule = y.installments.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list piva-sched' },
    h('thead', null, h('tr', null, h('th', null, 'Rata'), h('th', null, 'Scadenza'), h('th', null, 'F24'), h('th', { class: 'num' }, 'Importo'),
      h('th', { class: 'num' }, 'Versato'), h('th', { class: 'num' }, 'Da versare'), h('th', null, 'Stato'))), tbody))
    : h('p', { class: 'muted' }, 'Nessuna rata.');
  const hint = y.withPlanned ? h('p', { class: 'hint' }, `Stima con ${y.withPlanned === 1 ? 'la fattura prevista' : `le ${y.withPlanned} fatture previste`}.`) : '';
  const pendingHint = h('p', { class: 'hint' }, `Nessuna fattura del ${y.year}: per ora solo gli acconti, sull'imposta ${y.year - 1}`
    + (y.prevTax ? ` (${fmtEuro(y.prevTax)})` : '') + '. Il saldo si calcola con le fatture.');
  body.append(paramsLine, y.pending ? pendingHint : calc, hint, h('h3', { class: 'piva-sub' }, 'Rate'), schedule, paymentList('tax', y));
  return card;
}

// Concordato: parte fino al reddito di riferimento tassata come sempre, reddito incrementale con la sostitutiva
function cpbRows(y, row, dedTitle) {
  const c = y.cpb, p = y.params;
  const refTxt = c.manualBase ? 'reddito di riferimento scritto a mano' : c.refYear ? `reddito lordo ${c.refYear}` : 'nessun anno prima senza concordato';
  return [
    row(`Parte ordinaria (fino al ${refTxt})`, fmtAmount(c.ordinary), null, `Reddito di riferimento: ${fmtEuro(c.base)}`),
    row('Contributi dedotti' + (p.deductible !== null ? ' (a mano)' : ''), '− ' + fmtAmount(y.deductible), null, dedTitle),
    row('Reddito imponibile ordinario', fmtAmount(y.reddito), 'total'),
    row(`Imposta ordinaria (${pctTxt(p.rate)})`, fmtAmount(c.ordinaryTax)),
    row('Reddito incrementale', fmtAmount(c.incremental), null, `Reddito concordato − reddito di riferimento ${fmtEuro(c.base)}`),
    row(`Imposta sul reddito incrementale (${pctTxt(c.rate)})`, fmtAmount(c.incrementalTax)),
    row('Imposta', fmtAmount(y.tax), 'total'),
  ];
}

// Parametri dell'anno d'imposta: coefficiente, aliquota, reddito concordato, contributi dedotti, scadenze prorogate
function openTaxParams(y) {
  const own = S.params.find((r) => Number(r.year) === y.year) ?? {};
  const p = y.params;
  const val = (v, pctField) => (v === null || v === undefined ? '' : pctField ? String(Number(v)).replace('.', ',') : fmtAmount(v));
  const inp = (id, v, ph) => h('input', { id, inputmode: 'decimal', autocomplete: 'off', placeholder: ph ?? '', value: v });
  const coefficient = inp('tx-coef', val(own.coefficient, true), pctTxt(C.DEFAULTS.coefficient));
  const rate = inp('tx-rate', val(own.tax_rate, true), pctTxt(T.defaultRate(y.year)));
  const cpb = inp('tx-cpb', val(own.tax_cpb_income), 'nessuno');
  const cpbRate = inp('tx-cpbr', val(own.tax_cpb_rate, true), pctTxt(T.CPB_RATE));
  const cpbBase = inp('tx-cpbb', val(own.tax_cpb_base), y.cpb && !y.cpb.manualBase ? fmtAmount(y.cpb.base) : 'calcolato');
  const ded = inp('tx-ded', val(own.tax_deductible), fmtAmount(y.deducted.total));
  const dl = {};
  const dlCodes = ['A1', 'A2', ...(y.cpb || p.deadlines.I ? ['I'] : []), 'S', ...(y.cpb || p.deadlines.IS ? ['IS'] : [])];
  for (const r of dlCodes) {
    const inst = y.installments.find((x) => x.code === r);
    const legal = r === 'S' || r === 'IS' ? `${y.year + 1}-06-30` : `${y.year}-${r === 'A1' ? '06-30' : '11-30'}`;
    dl[r] = { input: h('input', { id: 'tx-dl-' + r, type: 'date', value: p.deadlines[r] ?? '' }), proposed: inst && !inst.extended ? inst.deadline : M.nextWorkingDay(legal) };
  }
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `Parametri delle imposte ${y.year}`),
      h('div', { class: 'home-form-grid' },
        field('Coefficiente di redditività %', coefficient, 'tx-coef', h('p', { class: 'hint' }, `Vuoto = ${pctTxt(C.DEFAULTS.coefficient)}. Vale anche per i contributi CNPADC sul reddito ${y.year}.`)),
        field('Aliquota %', rate, 'tx-rate', h('p', { class: 'hint' }, `Vuota = ${pctTxt(T.defaultRate(y.year))}.`)),
        field('Reddito concordato (CPB)', cpb, 'tx-cpb', h('p', { class: 'hint' }, 'Solo con il Concordato Preventivo Biennale: prende il posto di compensi × coefficiente. Non cambia i contributi.')),
        field('Concordato: reddito di riferimento', cpbBase, 'tx-cpbb', h('p', { class: 'hint' }, 'Vuoto = reddito lordo (prima dei contributi) dell\'ultimo anno senza concordato. Fino a qui il concordato si tassa con l\'aliquota dell\'anno.')),
        field('Concordato: aliquota del reddito incrementale %', cpbRate, 'tx-cpbr', h('p', { class: 'hint' }, `Vuota = ${pctTxt(T.CPB_RATE)}, sulla parte del concordato oltre il reddito di riferimento.`)),
        field('Contributi dedotti', h('div', { class: 'date-row' }, ded,
          h('button', { type: 'button', class: 'quiet', title: 'Dettaglio del calcolo proposto', onclick: () => openDeductibleDetail(y) }, 'Dettaglio')), 'tx-ded', h('p', { class: 'hint' }, `Vuoto = calcolati dai versamenti CNPADC: ${fmtEuro(y.deducted.total)}.`))),
      h('h3', { class: 'piva-sub' }, 'Scadenze prorogate'),
      h('div', { class: 'home-form-grid' }, dlCodes.map((r) => field(T.INSTALLMENTS[r], dl[r].input, 'tx-dl-' + r,
        h('p', { class: 'hint' }, `Vuota = ${fmtDate(dl[r].proposed)}.`)))),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = T.validateTaxParams({ coefficient: coefficient.value, rate: rate.value, cpbIncome: cpb.value, cpbRate: cpbRate.value, cpbBase: cpbBase.value, deductible: ded.value,
      deadlines: Object.fromEntries(Object.entries(dl).map(([k, v]) => [k, v.input.value])) }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      await saveYearRow(y.year, row);
      dlg.close();
      say(`Parametri delle imposte ${y.year} salvati.`);
      await reload();
    } catch (e) {
      error.textContent = 'Parametri non salvati: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  coefficient.focus();
}

// Dettaglio del calcolo dei contributi dedotti proposti (deciso con Mattia)
function openDeductibleDetail(y) {
  const d = y.deducted;
  const pct = (n) => pctTxt(Math.round(n * 10000) / 100);
  const why = (l) => ({
    mat: 'Maternità: tutta',
    min: l.due && `Minimo soggettivo ${fmtEuro(l.due.minSogg)} su minimi ${fmtEuro(l.due.minimi)}`,
    ecc: l.due && `(Soggettivo ${fmtEuro(l.due.sogg)} − minimo soggettivo ${fmtEuro(l.due.minSogg)}) su eccedenze ${fmtEuro(l.due.balance)}`,
    off: 'Rata non più prevista: esclusa',
  }[l.rule] ?? '');
  const num = (v, opts) => h('td', { class: 'num', ...opts }, v);
  const section = (kind, title, total) => {
    const ls = d.lines.filter((l) => l.kind === kind);
    if (!ls.length) return [];
    return [
      h('tr', { class: 'piva-ded-head' }, h('th', { colspan: 7 }, title)),
      ...ls.map((l) => h('tr', null,
        h('td', null, fmtDate(l.date)),
        h('td', null, `${l.label} ${l.contribYear}`),
        num(fmtAmount(l.amount)),
        num(l.interest ? '− ' + fmtAmount(l.interest) : ''),
        num(pct(l.share)),
        h('td', { class: 'muted' }, why(l)),
        num(fmtAmount(l.deductible)))),
      h('tr', { class: 'total' }, h('td', { colspan: 6 }, `Totale ${title.toLowerCase()} (arrotondato all'euro)`), num(fmtAmount(total))),
    ];
  };
  const rows = [...section('paid', `Versati nel ${y.year}`, d.paid), ...section('expected', `Da versare entro il ${y.year}`, d.expected)];
  const dlg = h('dialog', { class: 'sheet wide piva-ded' },
    h('h2', null, `Contributi dedotti ${y.year}`),
    rows.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list' },
          h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Rata'), h('th', { class: 'num' }, 'Importo'),
            h('th', { class: 'num' }, 'Interessi'), h('th', { class: 'num' }, 'Quota'), h('th', null, 'Quota deducibile'), h('th', { class: 'num' }, 'Dedotto'))),
          h('tbody', null, rows,
            h('tr', { class: 'total' }, h('td', { colspan: 6 }, h('b', null, 'Contributi dedotti proposti')), num(h('b', null, fmtAmount(d.total)))))))
      : h('p', { class: 'muted' }, `Nessun versamento CNPADC nel ${y.year}.`),
    y.params.deductible !== null ? h('p', { class: 'hint' }, `Per il ${y.year} valgono i contributi scritti a mano: ${fmtEuro(y.params.deductible)}.`) : '',
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => dlg.close() }, 'Chiudi')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ── Quadro LM: righi LM21-LM39 e LM42-LM47 del modello Redditi PF ───────────

function drawLm() {
  const cnYears = C.cnpadcYears(S.invoices, S.params, S.cnpadcPayments, S.today);
  const years = T.taxYears(S.invoices, S.params, cnYears, S.cnpadcPayments, S.taxPayments, S.today);
  page(h('h1', null, 'Quadro LM'),
    S.taxMissing ? h('p', { class: 'hint warn' }, 'Versamenti delle imposte non disponibili.' + SQL_HINT) : '',
    ...L.lmYears(years, S.params).map(lmYearCard));
}

// Casella del modello: numero di colonna, didascalia facoltativa e valore
function lmBox(col, caption, value, cls = '') {
  const empty = value === '' || value === 0 || value === false || value === null || value === undefined;
  const text = value === true ? 'X' : typeof value === 'number' ? fmtAmount(value) : (value || '');
  return h('span', { class: 'lm-box ' + cls + (empty ? ' empty' : '') },
    h('span', { class: 'lm-col' }, String(col)), caption ? h('span', { class: 'lm-cap' }, caption) : '',
    h('span', { class: 'lm-val' }, empty && typeof value === 'number' ? ',00' : text));
}

function lmYearCard(y) {
  const r = y.rows;
  const badges = [
    y.estimated ? h('span', { class: 'badge muted', title: `Stima: il ${y.year} non è ancora finito` }, 'stimato') : '',
    y.cpb ? h('span', { class: 'badge muted', title: 'Concordato Preventivo Biennale' }, 'concordato') : '',
    !y.codes.activity || !y.codes.ateco ? h('span', { class: 'badge warn', title: 'Mancano i codici attività' }, 'codici mancanti') : '',
  ];
  const summary = r.LM46 ? `Imposta a debito ${fmtEuro(r.LM46)}` : r.LM47 ? `Imposta a credito ${fmtEuro(r.LM47)}` : 'Niente da versare';
  const { body, card } = yearSection(y.year, 'lm.chiusi', badges, summary);
  const codesLine = h('div', { class: 'piva-params' },
    h('span', null, `Modello Redditi PF ${y.year + 1}, periodo d'imposta ${y.year}`),
    h('button', { type: 'button', class: 'quiet piva-pay', onclick: () => openLmCodes(y) }, 'Codici attività'));
  // rigo: codice, descrizione, caselle di dettaglio, casella finale
  const rigo = (code, desc, details = [], total = null, cls = '') => h('tr', { class: cls || null },
    h('th', { scope: 'row' }, code), desc ? h('td', { class: 'lm-desc' }, desc) : '',
    h('td', desc ? null : { colspan: 2 }, h('div', { class: 'lm-details' }, details)), h('td', { class: 'lm-total' }, total));
  const sec = (title) => h('tr', { class: 'lm-sec' }, h('th', { colspan: 4 }, title));
  const t = h('table', { class: 'lm-form' }, h('tbody', null,
    sec('Sezione III – Regime forfetario: determinazione del reddito'),
    rigo('LM21', '', [
      lmBox(1, 'Sussistenza requisiti accesso e assenza cause cessazione regime (art. 1, commi 54 e 71)', r.LM21[1], 'check'),
      lmBox(2, 'Assenza cause ostative applicazione regime (art. 1, comma 57)', r.LM21[2], 'check'),
      lmBox(3, 'Nuova attività (art. 1, comma 65)', r.LM21[3], 'check'),
      lmBox(4, 'ATECO 2025', r.LM21[4], 'code')]),
    rigo('LM22', '', [
      lmBox(1, 'Codice attività', r.LM22[1], 'code'),
      lmBox(2, 'Coefficiente redditività', r.LM22[2] ? pctTxt(r.LM22[2]) : '', 'pct'),
      lmBox(3, 'Componenti positivi', r.LM22[3]),
      lmBox(4, 'Diritto autore correlati', r.LM22[4]),
      lmBox(5, 'Reddito per attività', r.LM22[5]),
      lmBox(6, 'Impresa/lavoro autonomo', r.LM22[6], 'check'),
      lmBox(7, 'Casi particolari', r.LM22[7], 'check')]),
    ...(r.LM32 ? [
      sec('Reddito CPB'),
      rigo('LM32', 'Reddito concordato ad imposta sostitutiva CPB (art. 31-bis D.Lgs. 13/2024)',
        [lmBox(1, 'Reddito concordato', r.LM32[1]), lmBox(2, 'Reddito effettivo anno precedente', r.LM32[2])], lmBox(3, 'Quota incrementale imponibile', r.LM32[3])),
      rigo('LM33', 'Reddito concordato ad imposta sostitutiva forfetari (art. 1 L. 190/2014)', [], lmBox(1, 'Reddito CPB al netto della quota incrementale', r.LM33)),
    ] : []),
    rigo('LM34', 'Reddito lordo', [lmBox(1, 'Artigiani e commercianti', r.LM34[1]), lmBox(2, 'Gestione separata autonomi (art. 2 c. 26 L. 335/95)', r.LM34[2])], lmBox(3, '', r.LM34[3])),
    rigo('LM35', 'Contributi previdenziali e assistenziali', [lmBox(1, 'Versati', r.LM35[1])], lmBox(2, '', r.LM35[2])),
    rigo('LM36', 'Reddito netto', [], lmBox('', '', r.LM36), 'strong'),
    rigo('LM38', 'Reddito al netto delle perdite soggetto ad imposta sostitutiva', [], lmBox('', '', r.LM38), 'strong'),
    typeof r.LM39 === 'object'
      ? rigo('LM39', `Imposta sostitutiva (${pctTxt(y.cpbRate)} e ${pctTxt(y.rate)})`, [lmBox(1, 'Art. 31-bis D.Lgs. 13/2024', r.LM39[1])], lmBox(2, 'Art. 1 L. 190/2014', r.LM39[2]), 'strong')
      : rigo('LM39', `Imposta sostitutiva (${pctTxt(y.rate)})`, [], lmBox('', 'Art. 1 L. 190/2014', r.LM39), 'strong'),
    sec('Sezione IV – Determinazione dell\'imposta dovuta'),
    rigo('LM42', 'Differenza', [], lmBox('', '', r.LM42)),
    rigo('LM43', 'Eccedenza d\'imposta risultante dalla precedente dichiarazione', [], lmBox('', '', r.LM43)),
    rigo('LM44', 'Eccedenza d\'imposta risultante dalla precedente dichiarazione compensata nel Mod. F24', [], lmBox('', '', r.LM44)),
    rigo('LM45', 'Acconti', [lmBox(1, 'di cui sospesi', r.LM45[1])], lmBox(2, '', r.LM45[2])),
    rigo('LM46', 'Imposta a debito', [], lmBox('', '', r.LM46), 'strong'),
    rigo('LM47', 'Imposta a credito', [], lmBox('', '', r.LM47), 'strong'),
));
  body.append(codesLine, h('div', { class: 'table-wrap' }, t));
  return card;
}

// Codici attività dell'anno (LM22 col. 1 e LM21 col. 4), proposti dall'anno prima
function openLmCodes(y) {
  const own = S.params.find((r) => Number(r.year) === y.year)?.lm_codes ?? {};
  const inp = (id, v, ph) => h('input', { id, inputmode: 'numeric', autocomplete: 'off', value: v ?? '', placeholder: ph ?? '' });
  const activity = inp('lm-act', own.activity, y.codes.activity || '');
  const ateco = inp('lm-ateco', own.ateco, y.codes.ateco || '');
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet small' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `Codici attività ${y.year}`),
      field('Codice attività (LM22)', activity, 'lm-act', h('p', { class: 'hint' }, 'Vuoto = quello dell\'anno prima.')),
      field('Codice ATECO 2025 (LM21)', ateco, 'lm-ateco', h('p', { class: 'hint' }, 'Vuoto = quello dell\'anno prima.')),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = L.validateLmCodes({ activity: activity.value, ateco: ateco.value });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      await saveYearRow(y.year, row);
      dlg.close();
      say(`Codici attività ${y.year} salvati.`);
      await reload();
    } catch (e) {
      error.textContent = 'Codici non salvati: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  activity.focus();
}

// ── CashFlow: budget di cassa del conto professionale, dal 2026 (deciso con Mattia) ─────────────

const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

function drawCashflow() {
  const years = CF.cashflowYearList(S.today);
  const thisYear = Number(S.today.slice(0, 4));
  let year = Number(S.sub || recall('cashflow.anno', String(Math.max(thisYear, CF.FIRST_YEAR))));
  if (!years.includes(year)) year = years.includes(thisYear) ? thisYear : years[0];
  remember('cashflow.anno', String(year));
  const flows = cashFlowsNow();
  const curMonth = year === thisYear ? Number(S.today.slice(5, 7)) - 1 : -1;

  const amount = (v) => (v ? fmtAmount(v) : '');
  const th = (m) => h('th', { class: 'num' + (m === curMonth ? ' cf-now' : ''), scope: 'col' }, MONTHS[m]);
  const flowCell = (c, k) => {
    const part = c.planned[k];
    return h('td', { class: 'num' + (part ? ' planned' : ''), title: part ? `di cui previsto ${fmtEuro(part)}` : null }, amount(c[k]));
  };
  const input = (value, placeholder, label, save) => {
    const el = h('input', { class: 'cell', inputmode: 'decimal', autocomplete: 'off', 'aria-label': label,
      value: value === null || value === undefined ? '' : fmtAmount(value), placeholder: placeholder ?? ' ' });
    el.addEventListener('change', async () => {
      const text = el.value.trim();
      const n = text === '' ? null : parseAmount(text);
      if (Number.isNaN(n)) { say(`${label}: scrivi un importo valido, o lascia vuoto.`, true); return; }   // i saldi possono essere negativi
      el.classList.add('saving');
      try { await save(n === null ? null : Math.round(n * 100) / 100); await reload(); }
      catch (e) { el.classList.remove('saving'); say(`${label} non salvato: ${e.message}.` + SQL_HINT, true); }
    });
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); el.blur(); } });
    return el;
  };
  const sign = (v) => (v < 0 ? ' bad' : '');
  // righe delle categorie di spesa: solo quelle con importi nell'anno, salvo «Mostra anche le righe a zero» (deciso con Mattia)
  const showZero = recall('cashflow.zero', '') === '1';
  const zeroBox = h('input', { type: 'checkbox', class: 'switch', checked: showZero,
    onchange: (ev) => { remember('cashflow.zero', ev.target.checked ? '1' : ''); draw(); } });

  // un prospetto per conto: conto principale e, dal 2027, Revolut (deciso con Mattia)
  const accounts = CF.ACCOUNTS.filter((a) => year >= a.from);
  const table = (account) => {
    const cf = CF.cashflowYear(flows, S.params, year, account.key);
    const months = cf.months;
    const rowsOf = CF.rowsOf(account.key);
    const visible = (r) => (!r.from || year >= r.from) && (!r.expense || showZero || months.some((c) => c[r.key]));
    const inRows = rowsOf.in.filter(visible);
    const outRows = rowsOf.out.filter(visible);
    const checkOf = (m) => S.cashChecks.find((r) => (r.account ?? 'conto') === account.key && Number(r.year) === year && Number(r.month) === m + 1);
    const real = (m) => { const r = checkOf(m); return r ? Number(r.balance) : null; };
    const saveReal = async (m, v) => {
      const r = checkOf(m);
      if (v === null) { if (r) await rows(sb.from('piva_cash_checks').delete().eq('id', r.id)); }
      else if (r) await rows(sb.from('piva_cash_checks').update({ balance: v }).eq('id', r.id));
      else await rows(sb.from('piva_cash_checks').insert({ year, month: m + 1, balance: v, ...(account.key === 'conto' ? {} : { account: account.key }) }));
    };
    const first = year === account.from;
    const typed = account.key === 'conto' && first;
    const carried = first ? (typed ? '' : 'parte da 0') : `riportato dal saldo finale di dicembre ${year - 1}`;
    const line = (r) => h('tr', null, h('th', { scope: 'row' }, r.label), ...months.map((c) => flowCell(c, r.key)), h('td', { class: 'num strong' }, amount(cf.totals[r.key])));
    const tbody = h('tbody', null,
      h('tr', { class: 'cf-balance' }, h('th', { scope: 'row' }, 'Saldo iniziale'),
        typed
          ? h('td', { class: 'num' }, input(cf.manualOpening, ' ', `Saldo iniziale ${year}`, (v) => saveYearRow(year, { cash_opening: v })))
          : h('td', { class: 'num' + sign(months[0].opening), title: `Saldo iniziale ${carried}` }, fmtAmount(months[0].opening)),
        ...months.slice(1).map((c) => h('td', { class: 'num' + sign(c.opening) }, fmtAmount(c.opening))),
        h('td', { class: 'num' + sign(months[0].opening) }, fmtAmount(months[0].opening))),
      h('tr', { class: 'cf-section' }, h('th', { scope: 'rowgroup', colspan: 14 }, 'Entrate')),
      ...inRows.map(line),
      h('tr', { class: 'cf-section' }, h('th', { scope: 'rowgroup', colspan: 14 }, 'Uscite')),
      ...outRows.map(line),
      h('tr', { class: 'cf-balance' }, h('th', { scope: 'row' }, 'Saldo finale'),
        ...months.map((c) => h('td', { class: 'num' + sign(c.closing) }, fmtAmount(c.closing))),
        h('td', { class: 'num' + sign(months[11].closing) }, fmtAmount(months[11].closing))),
      // saldo reale del conto a fine mese, scritto a mano, e differenza con il saldo finale (deciso con Mattia)
      h('tr', { class: 'cf-real' }, h('th', { scope: 'row' }, 'Saldo reale'),
        ...months.map((c, m) => h('td', { class: 'num' }, input(real(m), ' ', `Saldo reale ${account.label} ${MONTHS[m]} ${year}`, (v) => saveReal(m, v)))),
        h('td', null, '')),
      h('tr', { class: 'cf-diff' }, h('th', { scope: 'row' }, 'Differenza'),
        ...months.map((c, m) => {
          const r = real(m);
          if (r === null) return h('td', null, '');
          const diff = Math.round((r - c.closing) * 100) / 100;
          return h('td', { class: 'num ' + (diff === 0 ? 'cf-ok' : 'cf-ko') }, fmtAmount(diff));
        }),
        h('td', null, '')));
    return [
      accounts.length > 1 ? h('h2', { class: 'cf-account' }, account.label) : '',
      h('section', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list cf-table' },
        h('thead', null, h('tr', null, h('th', null, ''), ...MONTHS.map((_, m) => th(m)), h('th', { class: 'num' }, 'Totale'))),
        tbody))),
      carried ? h('p', { class: 'muted small' }, `Saldo iniziale ${carried}.`) : ''];
  };

  page(h('div', { class: 'cf-head' }, h('h1', null, 'CashFlow'),
      h('label', { class: 'check' }, zeroBox, ' Mostra anche le righe a zero')),
    S.cashMissing ? h('p', { class: 'hint warn' }, 'Prelievi non disponibili.' + SQL_HINT) : '',
    S.expensesMissing ? h('p', { class: 'hint warn' }, 'Spese non disponibili.' + SQL_HINT) : '',
    S.transfersMissing && year >= CF.REVOLUT_FROM ? h('p', { class: 'hint warn' }, 'Giroconti con Revolut non disponibili.' + SQL_HINT) : '',
    h('nav', { class: 'tabs', 'aria-label': 'Anni' },
      years.map((y) => h('a', { href: `#/piva/cashflow/${y}`, 'aria-current': y === year ? 'page' : null }, String(y)))),
    // dal 2027 il prospetto è a budget, come il Budget di AirTM (deciso con Mattia)
    ...(CF.isBudgetYear(year) ? [
      S.budgetMissing ? h('p', { class: 'hint warn' }, 'Budget del CashFlow non disponibile.' + SQL_HINT) : '',
      h('div', { class: 'cf-budget-tools' },
        h('button', { type: 'button', class: 'quiet', title: 'Compila le celle vuote del budget con i movimenti confermati e previsti del mese',
          onclick: () => proposeCashBudget(year, flows, accounts) }, 'Proponi dai previsti')),
      ...accounts.flatMap((a) => budgetTable(a, year, flows, showZero, accounts.length > 1))]
      : accounts.flatMap(table)),
    // prelievi e spese a sinistra; giroconti con Revolut e addebiti di carta e MT a destra (deciso con Mattia)
    h('div', { class: 'cf-lists' },
      h('div', { class: 'cf-col' }, withdrawalsCard(year), expensesCard(year)),
      h('div', { class: 'cf-col' }, year >= CF.REVOLUT_FROM ? transfersCard(year) : '', debitsCard(year, 'carta'), debitsCard(year, 'mt'))));
  // Invio in una cella del budget: dopo il salvataggio il cursore va sulla cella sotto
  if (S.cfFocus) { S.root.querySelector(`input[data-id="${S.cfFocus}"]`)?.focus(); S.cfFocus = null; }
}

// Giroconti tra conto principale e Revolut, dal 2027 (deciso con Mattia): come i prelievi, previsti finché non confermati
function transfersCard(year) {
  const list = CF.transfersOf(S.transfers ?? [], year);
  const sum = (dir) => list.filter((t) => t.direction === dir).reduce((s, t) => s + Number(t.amount), 0);
  const label = (t) => `il giroconto del ${fmtDate(t.transfer_date)}`;
  return foldCard('giroconti', `Giroconti con Revolut ${year}`,
    list.length ? `${list.length} · a Revolut ${fmtEuro(sum('to_revolut'))} · al conto ${fmtEuro(sum('from_revolut'))}` : 'nessuno',
    h('button', { type: 'button', onclick: () => openTransfer(null, year) }, 'Aggiungi giroconto'),
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Verso'), h('th', { class: 'num' }, 'Importo'), h('th', null, 'Note'), h('th', null, ''))),
      h('tbody', null, list.map((t) => h('tr', { class: t.planned ? 'planned' : null, title: t.planned ? 'Previsto: da confermare' : null },
        h('td', { class: 'nowrap' }, fmtDate(t.transfer_date)),
        h('td', { class: 'nowrap' }, CF.directionLabel(t.direction)),
        h('td', { class: 'num' }, fmtAmount(Number(t.amount))),
        h('td', null, t.note ?? ''),
        h('td', { class: 'act' },
          t.planned ? h('button', { type: 'button', class: 'quiet piva-pay', title: 'Conferma il giroconto, con la sua data', 'aria-label': `Conferma ${label(t)}`, onclick: () => confirmTransfer(t) }, 'Conferma')
            : h('button', { type: 'button', class: 'quiet piva-pay', title: 'Togli la conferma: il giroconto torna previsto', 'aria-label': `Togli la conferma del${label(t).slice(2)}`, onclick: () => setTransferPlanned(t, true) }, 'Togli'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Duplica', 'aria-label': `Duplica ${label(t)}`, onclick: () => openTransfer({ ...t, id: undefined }, year) }, '⧉'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica ${label(t)}`, onclick: () => openTransfer(t, year) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina ${label(t)}`, onclick: () => removeTransfer(t) }, '✕'))))),
      h('tfoot', null, h('tr', null, h('td', { colspan: 5 }, `Totale (${list.length})`)))))
      : h('p', { class: 'muted' }, 'Nessun giroconto nel ' + year + '.'));
}

function openTransfer(t, year) {
  const editing = Boolean(t?.id);
  const thisYear = Number(S.today.slice(0, 4));
  const date = dateField('ct-date', t?.transfer_date ?? (year === thisYear ? S.today : `${year}-01-01`));
  const amount = h('input', { id: 'ct-amount', inputmode: 'decimal', autocomplete: 'off', value: t ? fmtAmount(Number(t.amount)) : '' });
  const note = h('input', { id: 'ct-note', autocomplete: 'off', maxlength: 300, value: t?.note ?? '' });
  const direction = seg('Verso', CF.TRANSFER_DIRECTIONS.map((d) => ({ code: d.key, label: d.label })), t?.direction ?? recall('cashflow.giroconto', 'to_revolut'));
  const confirmed = h('input', { type: 'checkbox', class: 'switch', id: 'ct-confirmed', checked: t ? !t.planned : date.input.value <= S.today });
  let touched = Boolean(t);
  confirmed.addEventListener('change', () => { touched = true; });
  date.input.addEventListener('input', () => { if (!touched) confirmed.checked = date.input.value <= S.today; });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, editing ? 'Salva' : 'Aggiungi');
  const periodic = editing ? '' : h('button', { type: 'button', class: 'quiet', title: 'Ripeti il giroconto ogni mese, 2, 3, 6 mesi o anno, con importi anche diversi',
    onclick: () => {
      clearMsg();
      const { errors } = CF.validateTransfer({ date: date.input.value, amount: amount.value.trim() === '' ? '1' : amount.value, direction: direction.get() }, parseAmount);
      if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
      const base = { date: date.input.value, amount: amount.value.trim(), note: note.value.trim(), direction: direction.get(), confirmed: confirmed.checked };
      dlg.close();
      periodicDialog({ title: 'Giroconto periodico', subtitle: CF.directionLabel(base.direction),
        hint: 'I giroconti con una data futura nascono previsti, in lilla nel CashFlow, finché non li confermi.',
        date: base.date, amount: base.amount, text: base.note, textLabel: 'Note', table: 'piva_transfers',
        count: (n) => (n === 1 ? 'Aggiungi 1 giroconto' : `Aggiungi ${n} giroconti`),
        build: (d, a, text) => CF.validateTransfer({ date: d, amount: a, note: text, direction: base.direction, planned: !(base.confirmed && d <= S.today) }, parseAmount),
        done: (recs) => `${recs.length === 1 ? 'Aggiunto 1 giroconto' : `Aggiunti ${recs.length} giroconti`}, ${span(recs, 'transfer_date')}.` });
    } }, 'Periodico…');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, editing ? 'Modifica giroconto' : 'Nuovo giroconto'),
      h('label', { class: 'piva-issued' }, confirmed, h('span', null, 'Confermato'),
        h('span', { class: 'hint' }, ' spento = previsto: nel CashFlow in lilla')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Verso'), direction.el),
      field('Data', date.el, 'ct-date'), field('Importo', amount, 'ct-amount'), field('Note', note, 'ct-note'),
      error,
      h('div', { class: 'actions' }, save, periodic, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = CF.validateTransfer({ date: date.input.value, amount: amount.value, note: note.value, direction: direction.get(), planned: !confirmed.checked }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('piva_transfers').update(row).eq('id', t.id));
      else await rows(sb.from('piva_transfers').insert(row));
      remember('cashflow.giroconto', row.direction);
      dlg.close();
      say(`Giroconto del ${fmtDate(row.transfer_date)} ${editing ? 'modificato' : 'aggiunto'}.`);
      await reload();
    } catch (e) {
      error.textContent = 'Giroconto non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  (editing ? amount : date.input).focus();
}

function confirmTransfer(t) {
  confirmDateDialog({ title: 'Conferma il giroconto',
    lines: [h('span', null, CF.directionLabel(t.direction), ': ', h('b', null, fmtEuro(Number(t.amount))), t.note ? ` · ${t.note}` : '')],
    date: t.transfer_date, label: 'Data del giroconto',
    onSave: async (date) => {
      await rows(sb.from('piva_transfers').update({ planned: false, transfer_date: date }).eq('id', t.id));
      say(`Giroconto di ${fmtEuro(Number(t.amount))} confermato con data ${fmtDate(date)}.`);
    } });
}

async function setTransferPlanned(t, planned) {
  if (!await confirmBox({ title: 'Togliere la conferma del giroconto?',
    lines: [`${fmtEuro(Number(t.amount))} del ${fmtDate(t.transfer_date)}: torna previsto.`], ok: 'Togli la conferma' })) return;
  clearMsg();
  try {
    await rows(sb.from('piva_transfers').update({ planned }).eq('id', t.id));
    say(`Giroconto del ${fmtDate(t.transfer_date)} di nuovo previsto.`);
    await reload();
  } catch (e) {
    say('Conferma non tolta: ' + e.message + '.' + SQL_HINT, true);
  }
}

async function removeTransfer(t) {
  if (!await confirmBox({ title: 'Eliminare il giroconto?', lines: [`${CF.directionLabel(t.direction)}: ${fmtEuro(Number(t.amount))} del ${fmtDate(t.transfer_date)}`], ok: 'Elimina', danger: true })) return;
  try {
    await rows(sb.from('piva_transfers').delete().eq('id', t.id));
    say(`Giroconto del ${fmtDate(t.transfer_date)} eliminato.`);
    await reload();
  } catch (e) {
    say('Giroconto non eliminato: ' + e.message + '.', true);
  }
}

// ── CashFlow con budget, dal 2027 (deciso con Mattia): Budget a mano, Progr. dai confermati, Scost. ─────────

// Mesi esplosi del CashFlow, per anno (il corrente di base) e il totale (esploso di base), separati dal Budget di AirTM
function cfExpanded(year, cur) {
  let set = new Set(cur >= 1 && cur <= 12 ? [cur - 1] : [0]);
  try { const saved = JSON.parse(recall('cashflow.espansi.' + year, 'null')); if (Array.isArray(saved)) set = new Set(saved.filter((m) => m >= 0 && m < 12)); } catch { /* niente */ }
  if (recall('cashflow.totale', '') !== 'ridotto') set.add(TOTAL);
  return set;
}
function saveCfExpanded(year, set) {
  remember('cashflow.espansi.' + year, JSON.stringify([...set].filter((m) => m < 12)));
  remember('cashflow.totale', set.has(TOTAL) ? '' : 'ridotto');
}
// mese corrente del prospetto (1–12): quello di oggi; 12 per gli anni passati, 0 per quelli futuri
const cfCurrent = (year) => {
  const y = Number(S.today.slice(0, 4));
  return year < y ? 12 : year > y ? 0 : Number(S.today.slice(5, 7));
};

// Salva una cella del budget: null = vuota (riga eliminata)
async function saveBudgetCell(account, year, month, key, value) {
  const row = S.cashBudget.find((b) => (b.account ?? 'conto') === account && Number(b.year) === year && Number(b.month) === month && b.row_key === key);
  if (value === null) { if (row) await rows(sb.from('piva_cash_budget').delete().eq('id', row.id)); return; }
  if (row) await rows(sb.from('piva_cash_budget').update({ amount: value }).eq('id', row.id));
  else await rows(sb.from('piva_cash_budget').insert({ account, year, month, row_key: key, amount: value }));
}

function budgetTable(account, year, flows, showZero, titled) {
  const y = CF.cashBudgetYear(flows, S.params, S.cashBudget, year, account.key);
  const cur = cfCurrent(year);
  const expanded = cfExpanded(year, cur);
  const toggle = (m) => { if (expanded.has(m)) expanded.delete(m); else expanded.add(m); saveCfExpanded(year, expanded); draw(); };
  const ncols = columnCount(expanded);
  const visible = (r) => !r.expense || showZero || r.typed.some((v) => v !== null) || r.actual.some((v) => v);
  const lines = y.rows.filter(visible);
  const inputs = [];   // per Invio: la cella sotto nella stessa colonna

  const cellInput = (r, m) => {
    const b = r.typed[m];
    const el = h('input', { class: 'cell' + (budgetReached(r, b, m + 1 <= cur ? r.actual[m] : null) ? ' reached' : ''), inputmode: 'decimal', autocomplete: 'off',
      placeholder: ' ', 'data-m': m, 'data-id': `${account.key}|${r.key}|${m}`, value: b === null ? '' : fmtAmount(b),
      'aria-label': `${r.label}, ${MONTHS[m]} ${year}` });
    el.addEventListener('focus', () => el.select());
    el.addEventListener('change', async () => {
      const text = el.value.trim();
      const n = text === '' ? null : parseAmount(text);
      if (Number.isNaN(n)) { el.setAttribute('aria-invalid', 'true'); say(`${r.label}: scrivi un importo come 12,50, o lascia vuoto.`, true); return; }
      el.classList.add('saving');
      try { await saveBudgetCell(account.key, year, m + 1, r.key, n === null ? null : Math.round(n * 100) / 100); await reload(); }
      catch (e) { el.classList.remove('saving'); say(`Budget non salvato: ${e.message}.` + SQL_HINT, true); }
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { el.value = b === null ? '' : fmtAmount(b); el.select(); return; }
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const column = inputs.filter((i) => i.dataset.m === String(m));
      const next = column[column.indexOf(el) + (ev.shiftKey ? -1 : 1)];
      S.cfFocus = next?.dataset.id ?? null;
      if (el.value.trim() === (b === null ? '' : fmtAmount(b))) { if (next) next.focus(); else el.blur(); S.cfFocus = null; }
      else el.blur();   // il salvataggio ridisegna e rimette il cursore sulla cella sotto
    });
    inputs.push(el);
    return el;
  };
  // «←»: porta il budget del mese al Progr. (mesi esplosi fino al corrente)
  const syncBtn = (r, m) => {
    const show = m + 1 <= cur && (r.typed[m] ?? 0) !== r.actual[m];
    return h('button', { type: 'button', class: 'sync' + (show ? '' : ' off'), tabindex: show ? null : '-1', 'aria-hidden': show ? null : 'true',
      title: 'Porta il budget al Progr.', 'aria-label': `Porta il budget di ${r.label} di ${MONTHS[m]} al Progr.`,
      onclick: async () => {
        try {
          await saveBudgetCell(account.key, year, m + 1, r.key, r.actual[m]);
          say(`«${r.label}» di ${MONTHS[m]}: budget portato a ${fmtAmount(r.actual[m])}.`);
          await reload();
        } catch (e) { say(`Budget non salvato: ${e.message}.` + SQL_HINT, true); }
      } }, '←');
  };
  const numTd = (v, row, cls, opts) => { const td = h('td', { class: 'num ' + cls }); setNum(td, v, row, opts); return td; };
  const futureA = (m) => (m + 1 > cur ? ' future' : '');

  const lineRow = (r) => {
    const row = { ...r, type: 'line', total: 'sum' };
    const cells = [h('th', { scope: 'row', class: 'label' }, h('span', { class: 'name', title: r.label }, r.label),
      h('button', { type: 'button', class: 'row-menu', 'aria-label': 'Compila i mesi di ' + r.label, title: 'Copia su tutti i mesi o dividi il totale annuo',
        onclick: () => openCfFill(account.key, year, r) }, '⋯'))];
    for (let m = 0; m < 12; m++) {
      const open = expanded.has(m);
      cells.push(h('td', { class: 'num mstart' }, cellInput(r, m), open ? syncBtn(r, m) : ''));
      if (open) {
        const a = m + 1 <= cur ? r.actual[m] : null;
        cells.push(numTd(a, row, 'a' + futureA(m)), numTd(cellVariance(row, r.budget[m], a), row, 's', { scost: true }));
      }
    }
    const tb = rowTotal(row, r.budget), ta = rowTotal(row, r.actual);
    cells.push(numTd(tb, row, 'mstart tot'));
    if (expanded.has(TOTAL)) cells.push(numTd(ta, row, 'a tot'), numTd(cellVariance(row, tb, ta), row, 's tot', { scost: true }));
    return h('tr', { class: 'line' }, cells);
  };
  const sumRow = (label, series, kind, total, extra = '') => {
    const row = { type: 'total', kind, total, negRed: kind === 'saldo' };
    const k = kind === 'saldo' ? 'ricavo' : kind;
    const cells = [h('th', { scope: 'row', class: 'label' }, h('span', { class: 'name' }, label))];
    for (let m = 0; m < 12; m++) {
      cells.push(numTd(series.budget[m], row, 'mstart'));
      if (expanded.has(m)) {
        const a = m + 1 <= cur || kind === 'saldo' && m === 0 && total === 'first' ? series.actual[m] : null;
        cells.push(numTd(a, row, 'a' + futureA(m)), numTd(cellVariance({ ...row, kind: k }, series.budget[m], a), row, 's', { scost: true }));
      }
    }
    const tb = rowTotal(row, series.budget), ta = rowTotal(row, series.actual);
    cells.push(numTd(tb, row, 'mstart tot'));
    if (expanded.has(TOTAL)) cells.push(numTd(ta, row, 'a tot'), numTd(cellVariance({ ...row, kind: k }, tb, ta), row, 's tot', { scost: true }));
    return h('tr', { class: 'total' + extra }, cells);
  };
  // saldo reale e differenza con il Progr., nella colonna Progr. dei mesi esplosi (come la riconciliazione di AirTM)
  const checkOf = (m) => S.cashChecks.find((r) => (r.account ?? 'conto') === account.key && Number(r.year) === year && Number(r.month) === m + 1);
  const real = (m) => { const r = checkOf(m); return r ? Number(r.balance) : null; };
  const saveReal = async (m, v) => {
    const r = checkOf(m);
    if (v === null) { if (r) await rows(sb.from('piva_cash_checks').delete().eq('id', r.id)); }
    else if (r) await rows(sb.from('piva_cash_checks').update({ balance: v }).eq('id', r.id));
    else await rows(sb.from('piva_cash_checks').insert({ year, month: m + 1, balance: v, ...(account.key === 'conto' ? {} : { account: account.key }) }));
  };
  const realInput = (m) => {
    const v = real(m);
    const el = h('input', { class: 'cell', inputmode: 'decimal', autocomplete: 'off', placeholder: ' ', value: v === null ? '' : fmtAmount(v),
      'aria-label': `Saldo reale ${account.label} ${MONTHS[m]} ${year}` });
    el.addEventListener('change', async () => {
      const text = el.value.trim();
      const n = text === '' ? null : parseAmount(text);
      if (Number.isNaN(n)) { say('Saldo reale: scrivi un importo valido, o lascia vuoto.', true); return; }
      try { await saveReal(m, n === null ? null : Math.round(n * 100) / 100); await reload(); }
      catch (e) { say(`Saldo reale non salvato: ${e.message}.` + SQL_HINT, true); }
    });
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); el.blur(); } });
    return el;
  };
  const checkRow = (label, cell) => {
    const cells = [h('th', { scope: 'row', class: 'label' }, h('span', { class: 'name' }, label))];
    for (let m = 0; m < 12; m++) {
      cells.push(h('td', { class: 'num mstart' }));
      if (expanded.has(m)) cells.push(cell(m), h('td', { class: 'num s' }));
    }
    cells.push(h('td', { class: 'num mstart tot' }));
    if (expanded.has(TOTAL)) cells.push(h('td', { class: 'num a tot' }), h('td', { class: 'num s tot' }));
    return h('tr', { class: 'line cf-check' }, cells);
  };
  const head = (label) => h('tr', { class: 'head' }, h('th', { colspan: ncols, scope: 'colgroup' }, h('span', null, label)));

  const body = h('tbody', null,
    sumRow('Saldo iniziale', y.opening, 'saldo', 'first'),
    head('Entrate'), ...lines.filter((r) => r.kind === 'ricavo').map(lineRow), sumRow('Totale entrate', y.totals.in, 'ricavo', 'sum'),
    head('Uscite'), ...lines.filter((r) => r.kind === 'costo').map(lineRow), sumRow('Totale uscite', y.totals.out, 'costo', 'sum'),
    sumRow('Saldo finale', y.closing, 'saldo', 'last', ' cf-closing'),
    checkRow('Saldo reale', (m) => h('td', { class: 'num a' }, realInput(m))),
    checkRow('Differenza', (m) => {
      const r = real(m);
      if (r === null) return h('td', { class: 'num a' });
      const diff = Math.round((r - y.closing.actual[m]) * 100) / 100;
      return h('td', { class: 'num a ' + (diff === 0 ? 'cf-ok' : 'cf-ko'), title: 'Saldo reale − saldo finale Progr.' }, fmtAmount(diff));
    }));
  const table = h('table', { class: 'grid edit cf-grid' },
    monthHeader({ expanded, cur, closed: new Set(), onToggle: toggle, label: 'Voce' }), body);
  const first = year === account.from;
  return [
    titled ? h('h2', { class: 'cf-account' }, account.label) : '',
    h('div', { class: 'grid-wrap cf-grid-wrap' }, table),
    h('p', { class: 'muted small' }, first ? (account.key === 'conto' ? `Saldo iniziale dal saldo finale di dicembre ${year - 1}.` : 'Saldo iniziale 0.')
      : `Saldo iniziale dal saldo finale Progr. di dicembre ${year - 1}.`)];
}

// «Proponi dai previsti»: celle vuote del budget = confermati + previsti del mese (deciso con Mattia)
async function proposeCashBudget(year, flows, accounts) {
  const list = accounts.flatMap((a) => CF.proposeBudget(flows, S.cashBudget, year, a.key));
  if (!list.length) { say('Nessuna cella vuota da proporre: il budget ha già tutti i mesi con movimenti.'); return; }
  const total = list.reduce((s, x) => s + x.amount, 0);
  if (!await confirmBox({ title: `Proporre il budget ${year}?`,
    lines: [`${list.length} celle vuote si compilano con i movimenti confermati e previsti del loro mese (in tutto ${fmtEuro(total)} tra entrate e uscite).`,
      'Le celle già scritte, anche a 0, non cambiano.'], ok: 'Proponi' })) return;
  clearMsg();
  try {
    await rows(sb.from('piva_cash_budget').insert(list));
    say(`Budget ${year}: compilate ${list.length} celle.`);
    await reload();
  } catch (e) { say('Budget non salvato: ' + e.message + '.' + SQL_HINT, true); }
}

// Menu ⋯ di una riga: copia su tutti i mesi o dividi il totale annuo
function openCfFill(account, year, r) {
  const current = r.budget;
  const cur = cfCurrent(year);
  const amount = h('input', { id: 'cff-amount', inputmode: 'decimal', autocomplete: 'off', value: fmtAmount(current[Math.max(0, cur - 1)] || current.find((v) => v) || 0) });
  const total = h('input', { id: 'cff-total', inputmode: 'decimal', autocomplete: 'off', value: fmtAmount(current.reduce((s, v) => s + v, 0)) });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const parsed = (input) => {
    const v = parseAmount(input.value);
    if (Number.isNaN(v)) { error.textContent = 'Scrivi l\'importo come 12,50.'; error.hidden = false; return null; }
    return Math.round(v * 100) / 100;
  };
  const run = async (values, what) => {
    if (!values) return;
    dlg.close();
    try {
      for (let m = 0; m < 12; m++) if (values[m] !== r.typed[m]) await saveBudgetCell(account, year, m + 1, r.key, values[m]);
      say(`«${r.label}»: ${what}.`);
      await reload();
    } catch (e) { say('Budget non salvato: ' + e.message + '.' + SQL_HINT, true); }
  };
  const dlg = h('dialog', { class: 'sheet' },
    h('h2', null, `Compila «${r.label}» ${year}`),
    h('div', { class: 'field' }, h('label', { for: 'cff-amount' }, 'Importo mensile'),
      h('div', { class: 'row' }, amount, h('button', { type: 'button', onclick: () => { const v = parsed(amount); run(v === null ? null : Array(12).fill(v), 'importo copiato su tutti i mesi'); } }, 'Copia su tutti i mesi'))),
    h('div', { class: 'field' }, h('label', { for: 'cff-total' }, 'Totale annuo'),
      h('div', { class: 'row' }, total, h('button', { type: 'button', onclick: () => { const v = parsed(total); run(v === null ? null : spreadTotal(current, v), 'totale annuo diviso sui mesi'); } }, 'Dividi il totale annuo')),
      h('p', { class: 'hint' }, 'Il resto dell\'arrotondamento va sull\'ultimo mese.')),
    error,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// Riquadro comprimibile sotto il CashFlow (deciso con Mattia): aperto o chiuso si ricorda nel browser
function foldCard(key, title, summary, action, content) {
  const closed = recall(`cashflow.${key}.chiuso`, '') === '1';
  const body = h('div', { class: 'cf-withdrawals-body', hidden: closed }, content);
  const head = h('button', { type: 'button', class: 'piva-year-head', 'aria-expanded': String(!closed),
    onclick: () => {
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', String(!body.hidden));
      remember(`cashflow.${key}.chiuso`, body.hidden ? '1' : '');
    } },
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'), h('h2', null, title), h('span', { class: 'muted' }, summary));
  return h('section', { class: 'card cf-withdrawals cf-' + key }, h('div', { class: 'cf-withdrawals-head' }, head, action ?? ''), body);
}

// Elenco dei prelievi dell'anno, ciascuno con la sua data (deciso con Mattia): nel CashFlow si sommano nel mese
function withdrawalsCard(year) {
  const list = CF.withdrawalsOf(S.withdrawals, year);
  const total = list.reduce((s, w) => s + Number(w.amount), 0);
  return foldCard('prelievi', `Prelievi ${year}`, list.length ? `${list.length} · ${fmtEuro(total)}` : 'nessuno',
    h('button', { type: 'button', onclick: () => openWithdrawal(null, year) }, 'Aggiungi prelievo'),
    h('div', null, linkRow(), list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', { class: 'num' }, 'Importo'), h('th', null, 'Note'), h('th', null, ''))),
      h('tbody', null, list.map((w) => h('tr', { class: w.planned ? 'planned' : null, title: w.planned ? 'Previsto: da confermare' : null },
        h('td', { class: 'nowrap' }, fmtDate(w.withdrawal_date)),
        h('td', { class: 'num' }, fmtAmount(Number(w.amount))),
        h('td', null, w.note ?? '', w.entry_id ? h('span', { class: 'badge airtm', title: 'Registrato anche nel Giornale di AirTM' }, 'in AirTM') : ''),
        h('td', { class: 'act' },
          w.planned ? h('button', { type: 'button', class: 'quiet piva-pay', title: 'Conferma il prelievo, con la sua data', 'aria-label': `Conferma il prelievo del ${fmtDate(w.withdrawal_date)}`, onclick: () => confirmWithdrawal(w) }, 'Conferma')
            : h('button', { type: 'button', class: 'quiet piva-pay', title: 'Togli la conferma: il prelievo torna previsto', 'aria-label': `Togli la conferma del prelievo del ${fmtDate(w.withdrawal_date)}`, onclick: () => unconfirmWithdrawal(w) }, 'Togli'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Duplica', 'aria-label': `Duplica il prelievo del ${fmtDate(w.withdrawal_date)}`, onclick: () => openWithdrawal({ ...w, id: undefined }, year) }, '⧉'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica il prelievo del ${fmtDate(w.withdrawal_date)}`, onclick: () => openWithdrawal(w, year) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina il prelievo del ${fmtDate(w.withdrawal_date)}`, onclick: () => removeWithdrawal(w) }, '✕'))))),
      h('tfoot', null, h('tr', null, h('td', null, `Totale (${list.length})`), h('td', { class: 'num strong' }, fmtAmount(total)), h('td', { colspan: 2 }, '')))))
      : h('p', { class: 'muted' }, 'Nessun prelievo nel ' + year + '.')));
}

// Altre spese dell'anno (deciso con Mattia): categoria, descrizione, importo e pagamento (conto, carta, MT)
// filtri delle spese per colonna (deciso con Mattia): restano finché la pagina è aperta
let expenseFilter = {};
function expensesCard(year) {
  const list = CF.expensesOf(S.expenses, year);
  const total = list.reduce((s, e) => s + Number(e.amount), 0);
  const label = (e) => `${CF.categoryLabel(e.category)} del ${fmtDate(e.expense_date)}`;
  const tbody = h('tbody');
  const foot = h('tfoot');
  const opt = (value, text) => h('option', { value }, text);
  const months = [...new Set(list.map((e) => String(e.expense_date).slice(0, 7)))].sort();
  const cats = CF.EXPENSE_CATEGORIES.filter((c) => list.some((e) => e.category === c.key));
  const methods = CF.METHODS.filter((m) => list.some((e) => (e.method ?? 'conto') === m.key));
  const control = (key, el) => {
    el.value = expenseFilter[key] ?? '';
    if (el.value !== (expenseFilter[key] ?? '')) { el.value = ''; delete expenseFilter[key]; }   // valore che non c'è più
    el.classList.add('cf-filter');
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { expenseFilter = { ...expenseFilter, [key]: el.value }; paint(); });
    return el;
  };
  const fMonth = control('month', h('select', { 'aria-label': 'Filtra per mese' }, opt('', 'Tutti'), months.map((m) => opt(m, fmtMonth(m)))));
  const fCat = control('category', h('select', { 'aria-label': 'Filtra per categoria' }, opt('', 'Tutte'), cats.map((c) => opt(c.key, c.label))));
  const fDesc = control('description', h('input', { type: 'search', autocomplete: 'off', placeholder: 'Cerca…', 'aria-label': 'Filtra per descrizione' }));
  const fMethod = control('method', h('select', { 'aria-label': 'Filtra per pagamento' }, opt('', 'Tutti'), methods.map((m) => opt(m.key, m.label))));
  const fAmount = control('amount', h('input', { type: 'search', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Cerca…', 'aria-label': 'Filtra per importo' }));
  const clear = h('button', { type: 'button', class: 'quiet piva-pay', title: 'Togli tutti i filtri', onclick: () => {
    expenseFilter = {};
    for (const el of [fMonth, fCat, fDesc, fMethod, fAmount]) el.value = '';
    paint();
  } }, 'Togli i filtri');
  function paint() {
    const shown = CF.filterExpenses(list, expenseFilter);
    const active = Object.values(expenseFilter).some((v) => v);
    clear.hidden = !active;
    const sum = shown.reduce((s, e) => s + Number(e.amount), 0);
    tbody.replaceChildren(...(shown.length ? shown.map(expenseRow) : [h('tr', null, h('td', { colspan: 6, class: 'muted' }, 'Nessuna spesa con questi filtri.'))]));
    foot.replaceChildren(h('tr', null, h('td', { colspan: 4 }, active ? `Totale filtrato (${shown.length} di ${list.length})` : `Totale (${list.length})`),
      h('td', { class: 'num strong' }, fmtAmount(sum)), h('td', null, '')));
  }
  function expenseRow(e) {
    const card = e.method === 'carta' || e.method === 'mt';
    const debit = card ? `addebito ${CF.methodLabel(e.method).toLowerCase()} ${fmtMonth(CF.nextMonth(e.expense_date))}` : '';
    return h('tr', { class: e.planned !== false ? 'planned' : null,
      title: e.planned !== false ? (card ? `Prevista: si conferma con l'${debit}` : 'Prevista: da confermare') : null },
      h('td', { class: 'nowrap' }, fmtDate(e.expense_date)),
      h('td', null, CF.categoryLabel(e.category)),
      h('td', null, e.description ?? ''),
      h('td', { class: 'nowrap' }, CF.methodLabel(e.method ?? 'conto')),
      h('td', { class: 'num' }, fmtAmount(Number(e.amount))),
      h('td', { class: 'act' },
        e.planned !== false && !card ? h('button', { type: 'button', class: 'quiet piva-pay', title: 'Conferma la spesa, con la sua data', 'aria-label': `Conferma ${label(e)}`, onclick: () => confirmExpense(e) }, 'Conferma') : '',
        h('button', { type: 'button', class: 'icon-btn', title: 'Duplica', 'aria-label': `Duplica ${label(e)}`, onclick: () => openExpense({ ...e, id: undefined, planned: true, charged_on: null }, year) }, '⧉'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica ${label(e)}`, onclick: () => openExpense(e, year) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina ${label(e)}`, onclick: () => removeExpense(e) }, '✕')));
  }
  if (list.length) paint();
  return foldCard('spese', `Spese ${year}`, list.length ? `${list.length} · ${fmtEuro(total)}` : 'nessuna',
    h('button', { type: 'button', onclick: () => openExpense(null, year) }, 'Aggiungi spesa'),
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list cf-expenses' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Categoria'), h('th', null, 'Descrizione'), h('th', null, 'Pagamento'),
        h('th', { class: 'num' }, 'Importo'), h('th', null, '')),
        h('tr', { class: 'cf-filters' }, h('th', null, fMonth), h('th', null, fCat), h('th', null, fDesc), h('th', null, fMethod),
          h('th', null, fAmount), h('th', null, clear))),
      tbody, foot))
      : h('p', { class: 'muted' }, 'Nessuna spesa nel ' + year + '.'));
}

const fmtMonth = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1].toLowerCase()} ${ym.slice(0, 4)}`;

// Addebiti accorpati di carta o MT dell'anno (mese dell'addebito): confermandone uno si confermano le sue spese
function debitsCard(year, method) {
  const list = CF.debits(S.expenses, method).filter((d) => Number(d.month.slice(0, 4)) === year);
  const card = method === 'carta';
  const total = list.reduce((s, d) => s + d.amount, 0);
  return foldCard(method, card ? `Addebiti carta di credito ${year}` : `Addebiti MT ${year}`,
    list.length ? `${list.length} · ${fmtEuro(total)}` : 'nessuno', null,
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list' },
      h('thead', null, h('tr', null, h('th', null, 'Mese'), h('th', null, 'Data addebito'), h('th', { class: 'num' }, 'Spese'),
        h('th', { class: 'num' }, 'Importo spese'), card ? h('th', { class: 'num', title: `2 € quando le spese del mese superano ${fmtEuro(CF.CARD_STAMP_THRESHOLD)}` }, 'Bollo') : '',
        h('th', { class: 'num' }, 'Addebito'), h('th', null, ''))),
      h('tbody', null, list.map((d) => h('tr', { class: d.planned ? 'planned' : null,
        title: d.expenses.map((e) => `${fmtDate(e.expense_date)} ${CF.categoryLabel(e.category)}${e.description ? ' · ' + e.description : ''}: ${fmtEuro(Number(e.amount))}`).join('\n') },
        h('td', { class: 'nowrap' }, fmtMonth(d.month)),
        h('td', { class: 'nowrap' }, fmtDate(d.date)),
        h('td', { class: 'num' }, String(d.expenses.length)),
        h('td', { class: 'num' }, fmtAmount(d.spent)),
        card ? h('td', { class: 'num' }, d.stamp ? fmtAmount(d.stamp) : '') : '',
        h('td', { class: 'num strong' }, fmtAmount(d.amount)),
        h('td', { class: 'act' }, d.planned
          ? h('button', { type: 'button', class: 'quiet piva-pay', 'aria-label': `Conferma l'addebito di ${fmtMonth(d.month)}`, onclick: () => confirmDebit(d) }, 'Conferma')
          : h('span', { class: 'cf-confirmed' }, h('span', { class: 'badge ok' }, 'confermato'),
            h('button', { type: 'button', class: 'quiet piva-pay', title: 'Togli la conferma: l\'addebito torna previsto',
              'aria-label': `Togli la conferma dell'addebito di ${fmtMonth(d.month)}`, onclick: () => unconfirmDebit(d) }, 'Togli')))))),
      h('tfoot', null, h('tr', null, h('td', { colspan: card ? 5 : 4 }, `Totale (${list.length})`), h('td', { class: 'num strong' }, fmtAmount(total)), h('td', null, '')))))
      : h('p', { class: 'muted' }, 'Nessun addebito nel ' + year + '.'));
}

// Finestra di conferma con la sola data: { title, lines, date, onSave(date) }
function confirmDateDialog({ title, lines, date: proposed, label, onSave }) {
  const date = dateField('cd-date', proposed);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Conferma');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, title), ...lines.map((l) => h('p', null, l)),
      field(label, date.el, 'cd-date'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const d = date.input.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { error.textContent = 'Scrivi la data.'; error.hidden = false; return; }
    save.disabled = true;
    try {
      await onSave(d);
      dlg.close();
      await reload();
    } catch (e) {
      error.textContent = 'Conferma non riuscita: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  date.input.focus();
}

function confirmDebit(d) {
  const ids = d.expenses.map((e) => e.id);
  confirmDateDialog({ title: `Conferma l'addebito ${d.method === 'carta' ? 'della carta' : 'MT'} di ${fmtMonth(d.month)}`,
    lines: [h('span', null, 'Addebito: ', h('b', null, fmtEuro(d.amount)), ` · ${d.expenses.length} ${d.expenses.length === 1 ? 'spesa' : 'spese'}`, d.stamp ? ` più ${fmtEuro(d.stamp)} di bollo` : ''),
      'Si confermano anche tutte le spese che lo compongono.'],
    date: d.date, label: 'Data dell\'addebito',
    onSave: async (date) => {
      await rows(sb.from('piva_expenses').update({ planned: false, charged_on: date }).in('id', ids));
      say(`Addebito di ${fmtMonth(d.month)} (${fmtEuro(d.amount)}) confermato con data ${fmtDate(date)}.`);
    } });
}

// togli la conferma (deciso con Mattia): l'addebito e le sue spese tornano previsti, alla data fissa
async function unconfirmDebit(d) {
  const ids = d.expenses.map((e) => e.id);
  if (!await confirmBox({ title: `Togliere la conferma dell'addebito di ${fmtMonth(d.month)}?`,
    lines: [`${fmtEuro(d.amount)} del ${fmtDate(d.date)}: l'addebito e le sue spese tornano previsti.`], ok: 'Togli la conferma' })) return;
  clearMsg();
  try {
    await rows(sb.from('piva_expenses').update({ planned: true, charged_on: null }).in('id', ids));
    say(`Addebito di ${fmtMonth(d.month)} di nuovo previsto.`);
    await reload();
  } catch (e) {
    say('Conferma non tolta: ' + e.message + '.', true);
  }
}

function confirmExpense(e) {
  confirmDateDialog({ title: 'Conferma la spesa',
    lines: [h('span', null, CF.categoryLabel(e.category), ': ', h('b', null, fmtEuro(Number(e.amount))), e.description ? ` · ${e.description}` : '')],
    date: e.expense_date, label: 'Data della spesa',
    onSave: async (date) => {
      await rows(sb.from('piva_expenses').update({ planned: false, expense_date: date }).eq('id', e.id));
      say(`Spesa di ${fmtEuro(Number(e.amount))} confermata con data ${fmtDate(date)}.`);
    } });
}

function openExpense(e, year) {
  const editing = Boolean(e?.id);
  const thisYear = Number(S.today.slice(0, 4));
  const last = recall('cashflow.spesa', '{}');
  let lastUsed = {};
  try { lastUsed = JSON.parse(last) || {}; } catch { /* niente */ }
  const date = dateField('ce-date', e?.expense_date ?? (year === thisYear ? S.today : `${year}-01-01`));
  const category = h('select', { id: 'ce-cat' }, h('option', { value: '' }, 'Scegli…'),
    ...CF.EXPENSE_CATEGORIES.filter((c) => !c.auto).map((c) => h('option', { value: c.key }, c.label)));
  category.value = e?.category ?? lastUsed.category ?? '';
  const description = h('input', { id: 'ce-desc', autocomplete: 'off', maxlength: 300, value: e?.description ?? '' });
  const amount = h('input', { id: 'ce-amount', inputmode: 'decimal', autocomplete: 'off', value: e?.amount ? fmtAmount(Number(e.amount)) : '' });
  const confirmed = h('input', { type: 'checkbox', class: 'switch', id: 'ce-confirmed',
    checked: e ? e.planned === false : date.input.value <= S.today });
  let touched = Boolean(e);
  confirmed.addEventListener('change', () => { touched = true; });
  date.input.addEventListener('input', () => { if (!touched) confirmed.checked = date.input.value <= S.today; });
  const confirmRow = h('label', { class: 'piva-issued' }, confirmed, h('span', null, 'Confermata'),
    h('span', { class: 'hint' }, ' spenta = prevista: nel CashFlow in lilla'));
  const cardHint = h('p', { class: 'hint' });
  const paint = (m) => {
    confirmRow.hidden = !CF.isDirect(m);
    cardHint.hidden = m === 'conto';
    cardHint.textContent = m === 'carta' ? 'Addebitata sul conto il 15 del mese dopo, con le altre spese con carta: resta prevista finché non confermi l\'addebito.'
      : m === 'mt' ? 'Addebitata sul conto il 1° del mese dopo, con le altre spese anticipate da MT: resta prevista finché non confermi l\'addebito.'
      : m === 'revolut' ? `Esce da Revolut alla sua data (dal ${CF.REVOLUT_FROM}).` : '';
  };
  const method = seg('Pagamento', CF.METHODS.map((m) => ({ code: m.key, label: m.label })), e?.method ?? lastUsed.method ?? 'conto', paint);
  paint(method.get());
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, editing ? 'Salva' : 'Aggiungi');
  // «Periodica…»: con categoria, descrizione e importo di questa, una spesa per periodo da rivedere (deciso con Mattia)
  const periodic = editing ? '' : h('button', { type: 'button', class: 'quiet', title: 'Ripeti la spesa ogni mese, 2, 3, 6 mesi o anno, con importi anche diversi',
    onclick: () => {
      clearMsg();
      const m = method.get();
      const { errors } = CF.validateExpense({ date: date.input.value, category: category.value, description: description.value,
        amount: amount.value.trim() === '' ? '1' : amount.value, method: m, planned: true, charged_on: null }, parseAmount);
      if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
      const base = { date: date.input.value, category: category.value, description: description.value.trim(), amount: amount.value.trim(),
        method: m, confirmed: confirmed.checked };
      dlg.close();
      openExpensePeriodic(base);
    } }, 'Periodica…');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, editing ? 'Modifica spesa' : 'Nuova spesa'),
      field('Data', date.el, 'ce-date'), field('Categoria', category, 'ce-cat'),
      field('Descrizione', description, 'ce-desc', h('p', { class: 'hint' }, 'Obbligatoria per «Altro».')),
      field('Importo', amount, 'ce-amount'),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Pagamento'), method.el, cardHint),
      confirmRow,
      error,
      h('div', { class: 'actions' }, save, periodic, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const m = method.get();
    // carta e MT: una spesa già confermata con il suo addebito resta confermata; una nuova è prevista
    const keep = editing && e.method === m && !CF.isDirect(m) && e.planned === false;
    const { row, errors } = CF.validateExpense({ date: date.input.value, category: category.value, description: description.value,
      amount: amount.value, method: m, planned: CF.isDirect(m) ? !confirmed.checked : !keep, charged_on: keep ? e.charged_on : null }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('piva_expenses').update(row).eq('id', e.id));
      else await rows(sb.from('piva_expenses').insert(row));
      remember('cashflow.spesa', JSON.stringify({ category: row.category, method: row.method }));
      dlg.close();
      say(`Spesa «${CF.categoryLabel(row.category)}» del ${fmtDate(row.expense_date)} ${editing ? 'modificata' : 'aggiunta'}.`);
      await reload();
    } catch (err) {
      error.textContent = 'Spesa non salvata: ' + err.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  (editing ? amount : date.input).focus();
}

// Collegamento con AirTM (deciso con Mattia, dal 2027): dopo ogni cambio di un prelievo crea, aggiorna o elimina la
// sua registrazione confermata in AirTM. w = prelievo salvato (null se eliminato); entryId = registrazione di prima.
// Restituisce il pezzo di messaggio da aggiungere.
async function syncWithdrawal(w, entryId = w?.entry_id ?? null) {
  if (S.airtmMissing) return '';
  const account = PA.linkedAccount(S.airtmAccounts);
  const causale = account ? S.airtmCausali.find((c) => c.id === account.standard_causale_id) : null;
  const r = PA.withdrawalSync(w, { account, causale, entryId });
  try {
    let action = r.action;
    if (action === 'update') {
      const done = await rows(sb.from('entries').update(r.entry).eq('id', entryId).select('id'));
      if (!done?.length) action = 'insert';   // eliminata a mano in AirTM: si ricrea
    }
    if (action === 'insert') {
      const [e] = await rows(sb.from('entries').insert(r.entry).select('id'));
      await rows(sb.from('piva_withdrawals').update({ entry_id: e.id }).eq('id', w.id));
    } else if (action === 'delete') {
      if (w) await rows(sb.from('piva_withdrawals').update({ entry_id: null }).eq('id', w.id));
      await rows(sb.from('entries').delete().eq('id', entryId));
    }
    const msg = { insert: ' Registrato anche in AirTM.', update: ' Aggiornato anche in AirTM.', delete: ' Tolto da AirTM.' }[action] ?? '';
    return msg + (r.error ? ` Attenzione: ${r.error}.` : '');
  } catch (e) {
    return ` Movimento in AirTM non aggiornato: ${e.message}.`;
  }
}

// Scelta della voce di ricavo di AirTM collegata ai prelievi: i prelievi confermati dal 2027 si riallineano
async function linkAccount(id) {
  const old = PA.linkedAccount(S.airtmAccounts);
  if ((old?.id ?? '') === id) return;
  const acc = S.airtmAccounts.find((a) => a.id === id);
  const touched = S.withdrawals.filter((w) => (!w.planned && w.withdrawal_date >= `${PA.LINK_FROM}-01-01`) || w.entry_id);
  const ok = await confirmBox({ title: acc ? `Collegare i prelievi a «${acc.name}»?` : 'Scollegare i prelievi da AirTM?',
    lines: [acc ? `Dal ${PA.LINK_FROM} il budget di «${acc.name}» in AirTM diventa la somma dei prelievi del mese e non si scrive più a mano; ogni prelievo confermato è anche una registrazione in AirTM.`
      : `Il budget di «${old.name}» torna da scrivere in AirTM e le registrazioni create dai prelievi si eliminano.`,
      touched.length ? `Prelievi confermati da riallineare in AirTM: ${touched.length}.` : ''].filter(Boolean),
    ok: acc ? 'Collega' : 'Scollega' });
  if (!ok) { draw(); return; }
  clearMsg();
  try {
    if (old) await rows(sb.from('accounts').update({ piva_withdrawals: false }).eq('id', old.id));
    if (acc) await rows(sb.from('accounts').update({ piva_withdrawals: true }).eq('id', acc.id));
    for (const a of S.airtmAccounts) a.piva_withdrawals = a.id === id;
    let problems = 0;
    for (const w of touched) if (/non aggiornato|Attenzione/.test(await syncWithdrawal(w))) problems++;
    say((acc ? `Prelievi collegati a «${acc.name}» dal ${PA.LINK_FROM}.` : 'Prelievi scollegati da AirTM.')
      + (problems ? ` ${problems} prelievi non riallineati in AirTM: salvali di nuovo.` : ''), Boolean(problems));
    await reload();
  } catch (e) {
    say('Collegamento non salvato: ' + e.message + '.' + SQL_HINT, true);
    draw();
  }
}

// Riga del collegamento sopra l'elenco dei prelievi
function linkRow() {
  if (S.airtmMissing) return h('p', { class: 'hint warn' }, 'Collegamento con AirTM non disponibile.' + SQL_HINT);
  const ricavi = S.airtmAccounts.filter((a) => a.kind === 'ricavo' && (a.active || a.piva_withdrawals));
  const linked = PA.linkedAccount(S.airtmAccounts);
  const proposed = !linked && ricavi.find((a) => /emolument/i.test(a.name));
  const sel = h('select', { id: 'cf-link', 'aria-label': 'Voce di AirTM collegata ai prelievi' },
    h('option', { value: '' }, 'Nessuna'), ricavi.map((a) => h('option', { value: a.id }, a.name)));
  sel.value = linked?.id ?? '';
  sel.addEventListener('change', () => linkAccount(sel.value));
  return h('div', { class: 'cf-link' },
    h('label', { for: 'cf-link' }, `Voce di AirTM (dal ${PA.LINK_FROM})`), sel,
    proposed ? h('button', { type: 'button', class: 'quiet piva-pay', onclick: () => linkAccount(proposed.id) }, `Collega «${proposed.name}»`)
      : linked ? h('span', { class: 'hint' }, 'budget dai prelievi, registrazione alla conferma') : '');
}

// togli la conferma di un prelievo (deciso con Mattia): torna previsto, con la stessa data
async function unconfirmWithdrawal(w) {
  if (!await confirmBox({ title: 'Togliere la conferma del prelievo?',
    lines: [`${fmtEuro(Number(w.amount))} del ${fmtDate(w.withdrawal_date)}: torna previsto.`], ok: 'Togli la conferma' })) return;
  clearMsg();
  try {
    const [saved] = await rows(sb.from('piva_withdrawals').update({ planned: true }).eq('id', w.id).select());
    const extra = await syncWithdrawal(saved ?? { ...w, planned: true });
    say(`Prelievo del ${fmtDate(w.withdrawal_date)} di nuovo previsto.` + extra);
    await reload();
  } catch (err) {
    say('Conferma non tolta: ' + err.message + '.' + SQL_HINT, true);
  }
}

// Finestra «periodica» comune a spese e prelievi (deciso con Mattia): dai dati del movimento una riga per periodo,
// ciascuna con data, importo e testo modificabili (anche importi diversi da un mese all'altro) e la spunta per saltarla.
// o: { title, subtitle, hint, date, amount, text, textLabel, count(n), build(date, amount, text) -> { row, errors },
//      table, done(recs) -> messaggio }
function periodicDialog(o) {
  const first = h('input', { type: 'date', value: o.date });
  const until = h('input', { type: 'month', value: o.date.slice(0, 4) + '-12' });
  const step = h('select', null, [[1, 'ogni mese'], [2, 'ogni 2 mesi'], [3, 'ogni 3 mesi'], [6, 'ogni 6 mesi'], [12, 'ogni anno']]
    .map(([v, t]) => h('option', { value: v }, t)));
  const body = h('tbody');
  const count = h('button', { type: 'submit' });
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  let lines = [];
  const countLabel = () => {
    const n = lines.filter((l) => l.on.checked).length;
    count.textContent = o.count(n);
    count.disabled = !n;
  };
  function generate() {
    lines = periodicDates(first.value, until.value, +step.value).map((d) => ({
      on: h('input', { type: 'checkbox', checked: true, 'aria-label': 'Aggiungi il ' + fmtDate(d) }),
      date: h('input', { type: 'date', value: d, 'aria-label': 'Data' }),
      amount: h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Importo', value: o.amount }),
      text: h('input', { autocomplete: 'off', maxlength: 300, 'aria-label': o.textLabel, value: o.text })
    }));
    body.replaceChildren(...(lines.length
      ? lines.map((l) => {
          const tr = h('tr', null, h('td', null, l.on), h('td', null, l.date), h('td', null, l.amount), h('td', null, l.text));
          l.on.addEventListener('change', () => { tr.classList.toggle('off', !l.on.checked); countLabel(); });
          return tr;
        })
      : [h('tr', null, h('td', { colspan: 4, class: 'muted' }, 'Nessuna data: controlla la prima data e «fino a».'))]));
    countLabel();
  }
  for (const x of [first, until, step]) x.addEventListener('change', generate);
  const dlg = h('dialog', { class: 'sheet wide' });
  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, o.title),
    o.subtitle ? h('p', null, o.subtitle) : '',
    h('div', { class: 'periodic-controls' },
      h('label', { class: 'field' }, 'Prima data', first),
      h('label', { class: 'field' }, 'Frequenza', step),
      h('label', { class: 'field' }, 'Fino a', until)),
    h('p', { class: 'hint' }, o.hint + ' Puoi cambiare data, importo e ' + o.textLabel.toLowerCase() + ' di ogni riga, o togliere la spunta per saltarla.'),
    h('div', { class: 'table-wrap periodic-wrap' },
      h('table', { class: 'list periodic' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, ''), h('th', { scope: 'col' }, 'Data'),
          h('th', { scope: 'col' }, 'Importo (€)'), h('th', { scope: 'col' }, o.textLabel))),
        body)),
    err,
    h('div', { class: 'actions' }, count, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla')));
  dlg.append(form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const recs = [];
    const problems = [];
    for (const l of lines.filter((x) => x.on.checked)) {
      const { row, errors } = o.build(l.date.value, l.amount.value, l.text.value);
      l.amount.setAttribute('aria-invalid', String(errors.some((t) => /importo/i.test(t))));
      l.date.setAttribute('aria-invalid', String(errors.some((t) => /data/i.test(t))));
      if (errors.length) problems.push((l.date.value ? fmtDate(l.date.value) : 'riga senza data') + ': ' + errors.join(' '));
      else recs.push(row);
    }
    if (problems.length) { err.textContent = problems.join(' · '); err.hidden = false; return; }
    count.disabled = true;
    try {
      const saved = await rows(sb.from(o.table).insert(recs).select());
      const extra = o.after ? await o.after(saved ?? []) : '';
      dlg.close();
      say(o.done(recs) + extra);
      await reload();
    } catch (e2) {
      err.textContent = 'Movimenti non salvati: ' + e2.message + '.' + SQL_HINT;
      err.hidden = false;
      count.disabled = false;
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  generate();
  document.body.append(dlg);
  dlg.showModal();
  first.focus();
}
const span = (recs, key) => { const d = recs.map((r) => r[key]).sort(); return d.length === 1 ? `il ${fmtDate(d[0])}` : `dal ${fmtDate(d[0])} al ${fmtDate(d.at(-1))}`; };

// Spesa periodica (deciso con Mattia)
function openExpensePeriodic(base) {
  const conto = CF.isDirect(base.method);
  periodicDialog({ title: 'Spesa periodica', subtitle: `${CF.categoryLabel(base.category)} · ${CF.methodLabel(base.method)}`,
    hint: conto ? 'Le spese con una data futura nascono previste, in lilla nel CashFlow, finché non le confermi.'
      : 'Restano previste finché non confermi l\'addebito del mese.',
    date: base.date, amount: base.amount, text: base.description, textLabel: 'Descrizione', table: 'piva_expenses',
    count: (n) => (n === 1 ? 'Aggiungi 1 spesa' : `Aggiungi ${n} spese`),
    build: (date, amount, text) => CF.validateExpense({ date, category: base.category, description: text, amount, method: base.method,
      planned: conto ? !(base.confirmed && date <= S.today) : true, charged_on: null }, parseAmount),
    done: (recs) => {
      remember('cashflow.spesa', JSON.stringify({ category: base.category, method: base.method }));
      return `${recs.length === 1 ? 'Aggiunta 1 spesa' : `Aggiunte ${recs.length} spese`} «${CF.categoryLabel(base.category)}», ${span(recs, 'expense_date')}.`;
    } });
}

// Prelievo periodico (deciso con Mattia): quelli con data futura nascono previsti
function openWithdrawalPeriodic(base) {
  periodicDialog({ title: 'Prelievo periodico',
    hint: 'I prelievi con una data futura nascono previsti, in lilla nel CashFlow, finché non li confermi.',
    date: base.date, amount: base.amount, text: base.note, textLabel: 'Note', table: 'piva_withdrawals',
    count: (n) => (n === 1 ? 'Aggiungi 1 prelievo' : `Aggiungi ${n} prelievi`),
    build: (date, amount, text) => CF.validateWithdrawal({ date, amount, note: text, planned: !(base.confirmed && date <= S.today) }, parseAmount),
    after: async (saved) => {
      let extra = '';
      for (const w of saved) extra = (await syncWithdrawal(w)) || extra;
      return extra;
    },
    done: (recs) => `${recs.length === 1 ? 'Aggiunto 1 prelievo' : `Aggiunti ${recs.length} prelievi`}, ${span(recs, 'withdrawal_date')}.` });
}

async function removeExpense(e) {
  if (!await confirmBox({ title: 'Eliminare la spesa?', lines: [`${CF.categoryLabel(e.category)}: ${fmtEuro(Number(e.amount))} del ${fmtDate(e.expense_date)}`], ok: 'Elimina', danger: true })) return;
  try {
    await rows(sb.from('piva_expenses').delete().eq('id', e.id));
    say('Spesa eliminata.');
    await reload();
  } catch (err) {
    say('Spesa non eliminata: ' + err.message + '.', true);
  }
}

function openWithdrawal(w, year) {
  const editing = Boolean(w?.id);
  const thisYear = Number(S.today.slice(0, 4));
  const date = dateField('cw-date', w?.withdrawal_date ?? (year === thisYear ? S.today : `${year}-01-01`));
  const amount = h('input', { id: 'cw-amount', inputmode: 'decimal', autocomplete: 'off', value: w ? fmtAmount(Number(w.amount)) : '' });
  const note = h('input', { id: 'cw-note', autocomplete: 'off', maxlength: 300, value: w?.note ?? '' });
  // confermato o previsto (deciso con Mattia): un prelievo nuovo con data futura nasce previsto, finché non si sceglie a mano
  const confirmed = h('input', { type: 'checkbox', class: 'switch', id: 'cw-confirmed',
    checked: w ? !w.planned : date.input.value <= S.today });
  let touched = Boolean(w);
  confirmed.addEventListener('change', () => { touched = true; });
  date.input.addEventListener('input', () => { if (!touched) confirmed.checked = date.input.value <= S.today; });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, editing ? 'Salva' : 'Aggiungi');
  // «Periodico…»: con importo e note di questo, un prelievo per periodo da rivedere (deciso con Mattia)
  const periodic = editing ? '' : h('button', { type: 'button', class: 'quiet', title: 'Ripeti il prelievo ogni mese, 2, 3, 6 mesi o anno, con importi anche diversi',
    onclick: () => {
      clearMsg();
      const { errors } = CF.validateWithdrawal({ date: date.input.value, amount: amount.value.trim() === '' ? '1' : amount.value }, parseAmount);
      if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
      const base = { date: date.input.value, amount: amount.value.trim(), note: note.value.trim(), confirmed: confirmed.checked };
      dlg.close();
      openWithdrawalPeriodic(base);
    } }, 'Periodico…');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, editing ? 'Modifica prelievo' : 'Nuovo prelievo'),
      h('label', { class: 'piva-issued' }, confirmed, h('span', null, 'Confermato'),
        h('span', { class: 'hint' }, ' spento = previsto: nel CashFlow in lilla')),
      field('Data', date.el, 'cw-date'), field('Importo', amount, 'cw-amount'), field('Note', note, 'cw-note'),
      error,
      h('div', { class: 'actions' }, save, periodic, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = CF.validateWithdrawal({ date: date.input.value, amount: amount.value, note: note.value, planned: !confirmed.checked }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      const [saved] = editing ? await rows(sb.from('piva_withdrawals').update(row).eq('id', w.id).select())
        : await rows(sb.from('piva_withdrawals').insert(row).select());
      const extra = saved ? await syncWithdrawal(saved) : '';
      dlg.close();
      say(`Prelievo del ${fmtDate(row.withdrawal_date)} ${editing ? 'modificato' : 'aggiunto'}.` + extra);
      await reload();
    } catch (e) {
      error.textContent = 'Prelievo non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  (editing ? amount : date.input).focus();
}

// Conferma di un prelievo previsto: chiede solo la data, proposta quella prevista (deciso con Mattia)
function confirmWithdrawal(w) {
  const date = dateField('cwc-date', w.withdrawal_date);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Conferma');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, 'Conferma il prelievo'),
      h('p', null, 'Importo: ', h('b', null, fmtEuro(Number(w.amount))), w.note ? ` · ${w.note}` : ''),
      field('Data del prelievo', date.el, 'cwc-date'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const d = date.input.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { error.textContent = 'Scrivi la data del prelievo.'; error.hidden = false; return; }
    save.disabled = true;
    try {
      const [saved] = await rows(sb.from('piva_withdrawals').update({ planned: false, withdrawal_date: d }).eq('id', w.id).select());
      const extra = await syncWithdrawal(saved ?? { ...w, planned: false, withdrawal_date: d });
      dlg.close();
      say(`Prelievo di ${fmtEuro(Number(w.amount))} confermato con data ${fmtDate(d)}.` + extra);
      await reload();
    } catch (e) {
      error.textContent = 'Prelievo non confermato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  date.input.focus();
}

async function removeWithdrawal(w) {
  if (!await confirmBox({ title: 'Eliminare il prelievo?', lines: [`${fmtEuro(Number(w.amount))} del ${fmtDate(w.withdrawal_date)}`], ok: 'Elimina', danger: true })) return;
  try {
    await rows(sb.from('piva_withdrawals').delete().eq('id', w.id));
    const extra = await syncWithdrawal(null, w.entry_id);
    say(`Prelievo del ${fmtDate(w.withdrawal_date)} eliminato.` + extra);
    await reload();
  } catch (e) {
    say('Prelievo non eliminato: ' + e.message + '.', true);
  }
}

// ── Formazione professionale continua: CNDCEC e MEF per triennio, con l'elenco dei corsi ─

const FPC_STATUS = {
  ok: { label: 'Ok', cls: 'ok' },
  esonero: { label: 'Ok', cls: 'ok', title: 'Anno esonerato' },
  'in-corso': { label: 'in corso', cls: 'muted' },
  incompleto: { label: 'Incompleto', cls: 'bad' },
};
const fmtCred = (n) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','));
const fpcBadge = (st, title) => h('span', { class: 'badge ' + FPC_STATUS[st].cls, title: title ?? FPC_STATUS[st].title ?? null }, FPC_STATUS[st].label);

function drawTraining() {
  const trienni = F.trainingTrienni(S.courses, S.params, S.today);
  page(h('h1', null, 'Formazione'),
    S.trainingMissing ? h('p', { class: 'hint warn' }, 'Corsi non disponibili.' + SQL_HINT) : '',
    h('section', { class: 'card piva-fpc' }, h('h2', null, 'Regolamento CNDCEC'), fpcTable('cndcec', trienni)),
    h('section', { class: 'card piva-fpc' }, h('h2', null, 'Regolamento MEF'), fpcTable('mef', trienni)),
    coursesCard());
}

// Tabella di un regolamento: un gruppo di tre righe per triennio, come nel file
function fpcTable(reg, trienni) {
  const isMef = reg === 'mef';
  const cols = isMef
    ? [['a', 'A', 'Caratterizzanti la revisione'], ['b', 'B', 'Economia aziendale'], ['c', 'C', 'Complementari'], ['d', 'D', 'ESG'], ['mef', 'Totale'], ['rev', 'di cui rev.'], ['esg', 'di cui ESG']]
    : [['cndcec', 'Crediti'], ['cndcecMand', 'di cui obbl.']];
  const tbody = h('tbody');
  for (const t of trienni) {
    const r = t[reg], tg = t.targets[reg];
    const minYear = isMef ? `${tg.year} (rev. ${tg.yearRev}, ESG ${tg.yearEsg})` : `${tg.year} (obbl. ${tg.yearMand})`;
    const tt = r.triTargets;
    const minTri = isMef ? `${tt.tri} (rev. ${tt.triRev}, ESG ${fmtCred(tt.triEsg)})` : `${tt.tri} (obbl. ${tt.triMand})`;
    const totTxt = isMef ? `${fmtCred(r.totals.mef)} (rev. ${fmtCred(r.totals.rev)}, ESG ${fmtCred(r.totals.esg)})` : `${fmtCred(r.totals.cndcec)} (obbl. ${fmtCred(r.totals.cndcecMand)})`;
    // triennio comprimibile (deciso con Mattia): di base chiusi quelli «Ok», la scelta si ricorda nel browser
    const key = `${reg}-${t.start}`;
    const closed = fpcFolds()[key] ?? r.status === 'ok';
    const toggle = h('button', { type: 'button', class: 'fpc-tri-name', 'aria-expanded': String(!closed),
      title: closed ? 'Apri il triennio' : 'Chiudi il triennio',
      onclick: () => { remember('formazione.chiusi', JSON.stringify({ ...fpcFolds(), [key]: !closed })); draw(); } },
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'), `${t.start} - ${t.end}`);
    const statusCell = (rowspan) => h('td', { rowspan, class: 'fpc-tri-status' }, fpcBadge(r.status, r.anyExempt && r.status === 'ok' ? 'Triennio con esonero: bastano gli anni senza esonero' : null));
    if (closed) {
      tbody.append(h('tr', { class: 'fpc-last fpc-closed' },
        h('th', { class: 'fpc-tri', scope: 'row' }, toggle, h('div', { class: 'muted' }, 'Totale ', h('b', null, totTxt))),
        h('td', { colspan: cols.length + 3, class: 'muted' },
          r.years.map((y) => `${y.year} ${y.fullExempt ? y.exempt.toLowerCase() : (y.esgExempt ? 'esonero ESG, ' : '') + FPC_STATUS[y.status].label}`).join(' · ')),
        statusCell(1)));
      continue;
    }
    r.years.forEach((y, i) => {
      const sel = h('select', { 'aria-label': `Esonero ${reg.toUpperCase()} ${y.year}`, class: 'fpc-exempt' },
        h('option', { value: '' }, '—'), ...F.exemptionsFor(reg).map((e) => h('option', { value: e }, e)));
      sel.value = y.exempt;
      sel.addEventListener('change', () => saveExempt(reg, y.year, sel.value));
      tbody.append(h('tr', { class: i === 2 ? 'fpc-last' : null },
        i === 0 ? h('th', { rowspan: 3, class: 'fpc-tri', scope: 'rowgroup' },
          toggle,
          h('div', { class: 'muted' }, 'Minimo annuo ', h('b', null, minYear)),
          r.esgExempt ? h('div', { class: 'muted' }, 'Con esonero ESG ', h('b', null, `${tg.yearNoEsg} (rev. ${tg.yearRev})`)) : '',
          h('div', { class: 'muted' }, 'Minimo triennio ', h('b', null, minTri)),
          h('div', { class: 'muted' }, 'Totale ', h('b', null, totTxt)),
          h('button', { type: 'button', class: 'quiet piva-pay', onclick: () => openTargets(t) }, 'Target')) : '',
        h('td', null, h('button', { type: 'button', class: 'link', title: `Corsi del ${y.year}`, onclick: () => { FPC.year = y.year; draw(); document.querySelector('.fpc-courses')?.scrollIntoView({ behavior: 'smooth' }); } }, String(y.year))),
        h('td', null, sel),
        ...cols.map(([k]) => h('td', { class: 'num' + (k === 'mef' || k === 'cndcec' ? ' strong' : '') }, (y.fullExempt || (y.esgExempt && k === 'esg')) && !y[k] ? '' : fmtCred(y[k]))),
        h('td', null, fpcBadge(y.status)),
        i === 0 ? statusCell(3) : ''));
    });
  }
  return h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list fpc-table' },
    h('thead', null, h('tr', null, h('th', null, 'Triennio'), h('th', null, 'Anno'), h('th', null, 'Esonero'),
      ...cols.map(([, label, title]) => h('th', { class: 'num', title: title ?? null }, label)),
      h('th', null, 'Stato anno'), h('th', null, 'Stato triennio'))), tbody));
}

function fpcFolds() {
  try { return JSON.parse(recall('formazione.chiusi', '{}')) || {}; } catch { return {}; }
}

async function saveExempt(reg, year, value) {
  clearMsg();
  try {
    await saveYearRow(year, { [reg === 'mef' ? 'fpc_mef_exempt' : 'fpc_cndcec_exempt']: value || null });
    await reload();
  } catch (e) {
    say('Esonero non salvato: ' + e.message + '.' + SQL_HINT, true);
  }
}

// Target del triennio, salvati sulla riga del primo anno
function openTargets(t) {
  const fields = {
    cndcec: [['year', 'Crediti annui'], ['yearMand', 'di cui obbligatori'], ['tri', 'Crediti nel triennio'], ['triMand', 'di cui obbligatori']],
    mef: [['year', 'Crediti annui'], ['yearRev', 'di cui revisione (A)'], ['yearEsg', 'di cui ESG (D)'], ['yearNoEsg', 'Crediti annui con esonero ESG']],
  };
  const inputs = { cndcec: {}, mef: {} };
  const group = (reg, title) => h('fieldset', { class: 'fpc-targets' }, h('legend', null, title),
    h('div', { class: 'home-form-grid' }, fields[reg].map(([k, label]) => {
      const id = `fpc-${reg}-${k}`;
      inputs[reg][k] = h('input', { id, inputmode: 'decimal', autocomplete: 'off', value: fmtCred(t.targets[reg][k]) });
      return field(label, inputs[reg][k], id);
    })));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `Target del triennio ${t.start} - ${t.end}`),
      t.targets.own ? '' : h('p', { class: 'hint' }, 'Proposti quelli del triennio prima.'),
      group('cndcec', 'Regolamento CNDCEC'), group('mef', 'Regolamento MEF'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const read = (reg) => Object.fromEntries(Object.entries(inputs[reg]).map(([k, el]) => [k, el.value]));
    const { targets, errors } = F.validateTargets({ cndcec: read('cndcec'), mef: read('mef') }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      await saveYearRow(t.start, { fpc_targets: targets });
      dlg.close();
      say(`Target del triennio ${t.start} - ${t.end} salvati.`);
      await reload();
    } catch (e) {
      error.textContent = 'Target non salvati: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  inputs.cndcec.year.focus();
}

const FPC = { year: null, query: '' };   // filtri dell'elenco dei corsi (restano finché la pagina è aperta)

function coursesCard() {
  const years = [...new Set(S.courses.map((x) => Number(String(x.course_date).slice(0, 4))))].sort((a, b) => b - a);
  const yearSel = h('select', { 'aria-label': 'Anno dei corsi' }, h('option', { value: '' }, 'Tutti gli anni'), ...years.map((y) => h('option', { value: String(y) }, String(y))));
  yearSel.value = FPC.year && years.includes(FPC.year) ? String(FPC.year) : '';
  const search = h('input', { type: 'search', placeholder: 'Cerca titolo, ente, note…', 'aria-label': 'Cerca tra i corsi', value: FPC.query });
  const body = h('div');
  const paint = () => {
    const list = F.courseList(S.courses, Number(yearSel.value) || null, search.value);
    const sum = (k) => list.reduce((s, x) => s + Number(x[k] ?? 0), 0);
    const n = (v) => (Number(v) ? fmtCred(Math.round(Number(v) * 100) / 100) : '');
    body.replaceChildren(list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list fpc-list' },
      h('thead', null,
        h('tr', null, h('th', { colspan: 3 }, ''), h('th', { colspan: 2, class: 'fpc-grp' }, 'CNDCEC'), h('th', { colspan: 4, class: 'fpc-grp' }, 'MEF'), h('th', null, '')),
        h('tr', null, h('th', null, 'Data'), h('th', null, 'Corso'), h('th', null, 'Ente'),
          h('th', { class: 'num' }, 'Crediti'), h('th', { class: 'num' }, 'obbl.'),
          ...Object.entries(F.MEF_SUBJECTS).map(([k, t]) => h('th', { class: 'num', title: t }, k.toUpperCase())), h('th', null, ''))),
      h('tbody', null, list.map((x) => h('tr', null,
        h('td', { class: 'nowrap' }, fmtDate(x.course_date)),
        h('td', null, x.title, x.note ? h('div', { class: 'muted small' }, x.note) : ''),
        h('td', { class: 'muted' }, x.provider ?? ''),
        h('td', { class: 'num strong' }, n(x.cndcec)), h('td', { class: 'num' }, n(x.cndcec_mandatory)),
        h('td', { class: 'num' }, n(x.mef_a)), h('td', { class: 'num' }, n(x.mef_b)), h('td', { class: 'num' }, n(x.mef_c)), h('td', { class: 'num' }, n(x.mef_d)),
        h('td', { class: 'act' },
          h('button', { type: 'button', class: 'icon-btn', title: 'Duplica', 'aria-label': `Duplica il corso ${x.title}`, onclick: () => openCourse({ ...x, id: undefined }) }, '⧉'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica il corso ${x.title}`, onclick: () => openCourse(x) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina il corso ${x.title}`, onclick: () => removeCourse(x) }, '✕')))),
        h('tr', { class: 'total' }, h('td', { colspan: 3 }, `Totale (${list.length} ${list.length === 1 ? 'corso' : 'corsi'})`),
          ...['cndcec', 'cndcec_mandatory', 'mef_a', 'mef_b', 'mef_c', 'mef_d'].map((k) => h('td', { class: 'num strong' }, fmtCred(Math.round(sum(k) * 100) / 100))), h('td', null, '')))))
      : h('p', { class: 'muted' }, S.courses.length ? 'Nessun corso con questi filtri.' : 'Nessun corso: aggiungi il primo.'));
  };
  yearSel.addEventListener('change', () => { FPC.year = Number(yearSel.value) || null; paint(); });
  search.addEventListener('input', () => { FPC.query = search.value; paint(); });
  paint();
  return h('section', { class: 'card piva-fpc fpc-courses' },
    h('div', { class: 'tcg-head' }, h('h2', null, 'Corsi'), h('button', { type: 'button', class: 'push', onclick: () => openCourse(null) }, 'Aggiungi corso')),
    h('div', { class: 'piva-tools' }, yearSel, search), body);
}

// Corso nuovo o da modificare (c con id) o da duplicare (c senza id)
function openCourse(c) {
  const editing = Boolean(c?.id);
  const date = dateField('fc-date', c?.course_date ?? S.today);
  const txt = (id, v, attrs = {}) => h('input', { id, autocomplete: 'off', value: v ?? '', ...attrs });
  const cr = (id, v) => txt(id, v && Number(v) ? fmtCred(Number(v)) : '', { inputmode: 'decimal', placeholder: '0' });
  const title = txt('fc-title', c?.title, { maxlength: 300 });
  const provider = txt('fc-provider', c?.provider, { maxlength: 200 });
  const cnd = cr('fc-cnd', c?.cndcec), mand = cr('fc-mand', c?.cndcec_mandatory);
  const subj = { a: cr('fc-a', c?.mef_a), b: cr('fc-b', c?.mef_b), c: cr('fc-c', c?.mef_c), d: cr('fc-d', c?.mef_d) };
  const note = txt('fc-note', c?.note, { maxlength: 500 });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, editing ? 'Salva' : 'Aggiungi');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, editing ? 'Modifica corso' : 'Nuovo corso'),
      h('div', { class: 'home-form-grid' },
        field('Data', date.el, 'fc-date'), field('Corso', title, 'fc-title'), field('Ente', provider, 'fc-provider')),
      h('fieldset', { class: 'fpc-targets' }, h('legend', null, 'Crediti CNDCEC'),
        h('div', { class: 'home-form-grid' }, field('Crediti', cnd, 'fc-cnd'), field('di cui obbligatori', mand, 'fc-mand'))),
      h('fieldset', { class: 'fpc-targets' }, h('legend', null, 'Crediti MEF per materia'),
        h('div', { class: 'home-form-grid fpc-subjects' }, Object.entries(F.MEF_SUBJECTS).map(([k, label]) => field(label, subj[k], 'fc-' + k))),
        h('p', { class: 'hint' }, 'Al netto dei crediti oltre i limiti del programma, che non si possono contare.')),
      field('Note', note, 'fc-note'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = F.validateCourse({ date: date.input.value, title: title.value, provider: provider.value, cndcec: cnd.value, cndcecMand: mand.value,
      a: subj.a.value, b: subj.b.value, c: subj.c.value, d: subj.d.value, note: note.value }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('piva_training_courses').update(row).eq('id', c.id));
      else await rows(sb.from('piva_training_courses').insert(row));
      dlg.close();
      say(`Corso «${row.title}» ${editing ? 'modificato' : 'aggiunto'}.`);
      await reload();
    } catch (e) {
      error.textContent = 'Corso non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  (editing || c ? title : date.input).focus();
}

async function removeCourse(c) {
  if (!await confirmBox({ title: 'Eliminare il corso?', lines: [`«${c.title}» del ${fmtDate(c.course_date)}`], ok: 'Elimina', danger: true })) return;
  try {
    await rows(sb.from('piva_training_courses').delete().eq('id', c.id));
    say(`Corso «${c.title}» eliminato.`);
    await reload();
  } catch (e) {
    say('Corso non eliminato: ' + e.message + '.', true);
  }
}

// ── CNPADC: contributi alla Cassa dei dottori commercialisti ────────────────

const CNPADC_STATUS = { ...STAMP_STATUS, 'in-corso': { label: 'stimato', cls: 'muted' } };

function drawCnpadc() {
  const years = C.cnpadcYears(S.invoices, S.params, S.cnpadcPayments, S.today);
  const alerts = C.cnpadcAlerts(years);
  page(h('h1', null, 'CNPADC'),
    alerts.length ? h('div', { class: 'alert-summary', role: 'status' }, alerts.map((a) => h('p', null,
      a.status === 'scaduto' ? 'Scaduta il ' : 'Da versare entro il ', h('b', null, fmtDate(a.deadline)), ': ', h('b', null, fmtEuro(a.residual)),
      ` (contributi ${a.year}, ${a.label.toLowerCase()}).`))) : '',
    ...years.map(cnpadcYearCard));
}

function cnpadcYearCard(y) {
  const p = y.params, d = y.due;
  const badges = [
    y.regular ? h('span', { class: 'badge ok', title: 'Tutte le rate versate entro la scadenza' }, 'Versamenti regolari') : '',
    p.exempt ? h('span', { class: 'badge muted' }, 'esonero minimali') : '',
    p.missing.length ? h('span', { class: 'badge warn', title: 'Mancano ' + p.missing.join(', ') }, 'parametri mancanti') : '',
  ];
  const { body, card } = yearSection(y.year, 'cnpadc.chiusi', badges,
    `Dovuto ${fmtEuro(y.total)} · versato ${fmtEuro(y.paid)}` + (y.residual > 0 ? ` · da versare ${fmtEuro(y.residual)}` : ''));
  const opt = (v) => (v === null ? '—' : fmtEuro(v));
  const paramsLine = h('div', { class: 'piva-params' },
    h('span', null, `Aliquota soggettiva ${pctTxt(p.rate)} · integrativa ${pctTxt(p.intRate)} · coefficiente ${y.incomeYear} ${pctTxt(p.coefficient)}`),
    h('span', null, p.exempt ? 'esonero dai minimi' : `minimi ${opt(p.minSogg)} + ${opt(p.minInt)}`, ` · maternità ${opt(p.maternity)}`,
      p.cap !== null ? ` · massimale ${fmtEuro(p.cap)}` : '', p.split ? ' · eccedenze in 4 rate' : ''),
    h('button', { type: 'button', class: 'quiet piva-pay', onclick: () => openCnpadcParams(y) }, 'Parametri'));
  const row = (label, base, rate, calc, min, due, cls) => h('tr', { class: cls ?? null },
    h('td', null, label), h('td', { class: 'num' }, base), h('td', { class: 'num' }, rate), h('td', { class: 'num' }, calc),
    h('td', { class: 'num' }, min), h('td', { class: 'num strong' }, due));
  const matDue = y.installments.find((r) => r.code === 'MAT');
  const calc = h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list piva-calc' },
    h('thead', null, h('tr', null, h('th', null, 'Contributo'), h('th', { class: 'num' }, 'Base'), h('th', { class: 'num' }, 'Aliquota'),
      h('th', { class: 'num' }, 'Calcolato'), h('th', { class: 'num' }, 'Minimo'), h('th', { class: 'num' }, 'Dovuto'))),
    h('tbody', null,
      row(h('span', { title: `Compensi incassati nel ${y.incomeYear} ${fmtEuro(y.bases.income)} × coefficiente ${pctTxt(p.coefficient)}` }, 'Soggettivo (sul reddito)'),
        fmtAmount(d.capped ? d.soggBase : d.reddito) + (d.capped ? ' (massimale)' : ''), pctTxt(p.rate), fmtAmount(d.soggCalc), p.exempt ? 'esonero' : fmtAmount(d.minSogg), fmtAmount(d.sogg)),
      row(h('span', { title: `Imponibile delle fatture emesse nel ${y.incomeYear}` }, 'Integrativo (sul volume d\'affari)'),
        fmtAmount(y.bases.volume), pctTxt(p.intRate), fmtAmount(d.intCalc), p.exempt ? 'esonero' : fmtAmount(d.minInt), fmtAmount(d.integ)),
      d.minimi ? row(`Minimi versati nel ${y.year}`, '', '', '', '', '− ' + fmtAmount(d.minimi)) : '',
      row(`Eccedenze (20/12/${y.year})`, '', '', '', '', fmtAmount(d.balance), 'total'),
      row(matDue ? `Maternità (${fmtDate(matDue.legal)})` : 'Maternità', '', '', '', '', fmtAmount(d.maternity)),
      row('Totale dovuto', '', '', '', '', fmtAmount(d.total), 'total'))));
  const basis = h('p', { class: 'hint' }, `Contributi ${y.year} sul reddito e sul volume d'affari del ${y.incomeYear}. `,
    `Reddito ${y.incomeYear}: compensi incassati ${fmtEuro(y.bases.income)} × ${pctTxt(p.coefficient)} = ${fmtEuro(d.reddito)}. `,
    `Volume d'affari ${y.incomeYear}: ${fmtEuro(y.bases.volume)}.`,
    y.bases.withPlanned ? ` Stima con ${y.bases.withPlanned === 1 ? 'la fattura prevista' : `le ${y.bases.withPlanned} fatture previste`}.` : '');
  const planned = y.planned ? h('p', { class: 'piva-planned' }, `Con ${y.bases.planned === 1 ? 'la fattura prevista' : `le ${y.bases.planned} fatture previste`}: `,
    `reddito ${fmtEuro(y.planned.reddito)}, volume d'affari ${fmtEuro(y.bases.plannedVolume)}, dovuto ${fmtEuro(y.planned.total)}, eccedenze ${fmtEuro(y.planned.balance)}.`) : '';
  const warn = p.missing.length ? h('p', { class: 'hint warn' }, `Mancano ${p.missing.join(', ')} del ${y.year}: scrivili nei parametri.`) : '';
  const tbody = h('tbody');
  for (const r of y.installments) {
    const st = CNPADC_STATUS[r.status];
    const moved = r.deadline !== r.legal;
    tbody.append(h('tr', null,
      h('td', null, r.label),
      h('td', { title: moved ? `Scadenza: ${fmtDate(r.legal)}; slitta al primo giorno lavorativo` : null }, fmtDate(r.deadline) + (moved ? ' *' : '')),
      h('td', { class: 'num', title: r.interest ? `di cui interessi ${fmtEuro(r.interest)}` : null }, fmtAmount(r.amount) + (r.interest ? ' *' : '')),
      h('td', { class: 'num' }, h('span', { class: 'piva-paid' }, r.paid ? fmtAmount(r.paid) : '',
        r.residual > 0 ? h('button', { type: 'button', class: 'quiet piva-pay', 'aria-label': `Registra il versamento: ${r.label}, ${y.year}`,
          title: `Registra il versamento di ${fmtEuro(r.residual)}`, onclick: () => openInstPayment('cnpadc', y, r) }, 'Versa') : '')),
      h('td', { class: 'num' + (r.status === 'scaduto' ? ' bad' : '') }, r.residual > 0 ? fmtAmount(r.residual) : ''),
      h('td', null, h('span', { class: 'badge ' + st.cls, title: r.status === 'in-corso' ? `Stima: il ${y.incomeYear} non è ancora finito` : r.paidOn ? `Versato il ${fmtDate(r.paidOn)}; scadenza ${fmtDate(r.deadline)}` : null }, st.label))));
  }
  const schedule = y.installments.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list piva-sched' },
    h('thead', null, h('tr', null, h('th', null, 'Rata'), h('th', null, 'Scadenza'), h('th', { class: 'num' }, 'Importo'),
      h('th', { class: 'num' }, 'Versato'), h('th', { class: 'num' }, 'Da versare'), h('th', null, 'Stato'))), tbody))
    : h('p', { class: 'muted' }, 'Nessuna rata.');
  body.append(paramsLine, warn, calc, basis, planned, h('h3', { class: 'piva-sub' }, 'Rate'), schedule, paymentList('cnpadc', y));
  return card;
}

// Parametri CNPADC dell'anno; se l'anno non li ha ancora si propongono quelli dell'anno prima
function openCnpadcParams(y) {
  const own = S.params.find((r) => Number(r.year) === y.year);
  const prev = own ? null : [...S.params].filter((r) => Number(r.year) < y.year).sort((a, b) => b.year - a.year)[0];
  const src = own ?? prev ?? {};
  const val = (v, pctField) => (v === null || v === undefined ? '' : pctField ? String(Number(v)).replace('.', ',') : fmtAmount(v));
  const inp = (id, v, ph) => h('input', { id, inputmode: 'decimal', autocomplete: 'off', placeholder: ph ?? '', value: v });
  const rate = inp('pc-rate', val(src.cnpadc_rate, true), '12');
  const intRate = inp('pc-int', val(src.cnpadc_int_rate, true), '4');
  const minSogg = inp('pc-minsogg', val(src.cnpadc_min_sogg), '0,00');
  const minInt = inp('pc-minint', val(src.cnpadc_min_int), '0,00');
  const maternity = inp('pc-mat', val(src.cnpadc_maternity), '0,00');
  const cap = inp('pc-cap', val(src.cnpadc_cap), 'nessuno');
  const exempt = h('input', { type: 'checkbox', class: 'switch', id: 'pc-exempt', checked: Boolean(own?.cnpadc_exempt) });
  const split = h('input', { type: 'checkbox', class: 'switch', id: 'pc-split', checked: Boolean(own?.cnpadc_split) });
  const ints = [0, 1, 2, 3].map((i) => inp('pc-i' + i, val((own?.cnpadc_interest ?? [])[i] || null), '0,00'));
  const intBox = h('div', { class: 'home-form-grid', hidden: !split.checked }, ints.map((el, i) => field(`Interessi ${i + 1}ª rata`, el, el.id)));
  split.addEventListener('change', () => { intBox.hidden = !split.checked; });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `Parametri CNPADC ${y.year}`),
      prev ? h('p', { class: 'hint' }, `Proposti quelli del ${prev.year}: controllali prima di salvare.`) : '',
      h('div', { class: 'home-form-grid' },
        field('Aliquota soggettiva %', rate, 'pc-rate', h('p', { class: 'hint' }, 'Vuota = 12%.')),
        field('Aliquota integrativa %', intRate, 'pc-int', h('p', { class: 'hint' }, 'Vuota = 4%.')),
        field('Massimale del reddito', cap, 'pc-cap', h('p', { class: 'hint' }, 'Facoltativo.')),
        field('Minimo soggettivo', minSogg, 'pc-minsogg'),
        field('Minimo integrativo', minInt, 'pc-minint'),
        field('Contributo di maternità', maternity, 'pc-mat')),
      h('label', { class: 'piva-issued' }, exempt, h('span', null, 'Esonero minimali')),
      h('label', { class: 'piva-issued' }, split, h('span', null, 'Eccedenze in 4 rate'),
        h('span', { class: 'hint' }, ` 20/12/${y.year}, 31/3, 30/6 e 30/9/${y.year + 1}`)),
      intBox, error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = C.validateCnpadcParams({ rate: rate.value, intRate: intRate.value, minSogg: minSogg.value, minInt: minInt.value,
      maternity: maternity.value, cap: cap.value, exempt: exempt.checked, split: split.checked, interest: ints.map((el) => el.value) }, parseAmount);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      await saveYearRow(y.year, row);
      dlg.close();
      say(`Parametri CNPADC del ${y.year} salvati.`);
      await reload();
    } catch (e) {
      error.textContent = 'Parametri non salvati: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  rate.focus();
}

// Versamenti per rata di CNPADC e Imposte
const PAY_KINDS = {
  cnpadc: { table: 'piva_cnpadc_payments', names: C.INSTALLMENTS, label: 'CNPADC' },
  tax: { table: 'piva_tax_payments', names: T.INSTALLMENTS, label: 'Imposta' },
};

function paymentList(kind, y) {
  const K = PAY_KINDS[kind];
  return y.payments.length ? h('div', { class: 'piva-pays' }, h('h3', null, 'Versamenti'),
    h('ul', null, y.payments.map((x) => h('li', null,
      h('span', { class: 'nowrap' }, fmtDate(x.paid_date)), h('b', { class: 'num' }, fmtEuro(x.amount)),
      h('span', { class: 'muted' }, K.names[x.installment] ?? '', x.note ? ' · ' + x.note : ''),
      x.credit ? h('span', { class: 'act' }) : h('span', { class: 'act' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica il versamento del ${fmtDate(x.paid_date)}`, onclick: () => openInstPayment(kind, y, null, x) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina il versamento del ${fmtDate(x.paid_date)}`, onclick: () => removeInstPayment(kind, x) }, '✕')))))) : '';
}

// Versamento di una rata (r) o modifica di un versamento (pay): data (proposta la scadenza), importo (proposto il
// da versare) e note
function openInstPayment(kind, y, r, pay = null) {
  const K = PAY_KINDS[kind];
  const code = pay?.installment ?? r.code;
  const inst = y.installments.find((x) => x.code === code);
  const date = dateField('cp-date', pay?.paid_date ?? inst?.deadline ?? S.today);   // proposta la scadenza (deciso con Mattia)
  const amount = h('input', { id: 'cp-amount', inputmode: 'decimal', autocomplete: 'off', value: fmtAmount(pay ? pay.amount : r.residual) });
  const note = h('input', { id: 'cp-note', maxlength: 200, autocomplete: 'off', value: pay?.note ?? '' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, pay ? 'Salva' : 'Registra');
  const dlg = h('dialog', { class: 'sheet' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, `${K.label} ${y.year}: ${(K.names[code] ?? '').toLowerCase()}`),
      inst ? h('p', null, 'Importo della rata: ', h('b', null, fmtEuro(inst.amount)), ` · scadenza ${fmtDate(inst.deadline)}`) : '',
      field('Data del versamento', date.el, 'cp-date'),
      field('Importo versato', amount, 'cp-amount'),
      field('Note (facoltative)', note, 'cp-note'),
      error,
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateStampPayment({ year: y.year, paid_date: date.input.value, amount: amount.value, note: note.value });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (pay) await rows(sb.from(K.table).update(row).eq('id', pay.id));
      else await rows(sb.from(K.table).insert({ ...row, installment: code }));
      dlg.close();
      say(`Versamento ${kind === 'tax' ? 'delle imposte' : 'CNPADC'} di ${fmtEuro(row.amount)} del ${fmtDate(row.paid_date)} ${pay ? 'modificato' : 'registrato'}.`);
      await reload();
    } catch (e) {
      error.textContent = 'Versamento non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
  date.input.focus();
}

async function removeInstPayment(kind, x) {
  const K = PAY_KINDS[kind];
  const ok = await confirmBox({ title: 'Eliminare il versamento?', ok: 'Elimina', danger: true,
    lines: [`${fmtDate(x.paid_date)} · ${fmtEuro(x.amount)} · ${K.label} ${x.year}, ${(K.names[x.installment] ?? '').toLowerCase()}`] });
  if (!ok) return;
  try {
    await rows(sb.from(K.table).delete().eq('id', x.id));
    say('Versamento eliminato.');
    await reload();
  } catch (e) {
    say('Versamento non eliminato: ' + e.message + '.', true);
  }
}

// ── Fatture ──────────────────────────────────────────────────────────────────

function drawInvoices() {
  const all = S.invoices;
  const years = [...new Set(all.map(M.invoiceYear))].sort((a, b) => b - a);
  const thisYear = Number(S.today.slice(0, 4));
  let year = recall('anno', '');
  if (year !== 'tutti' && !years.includes(Number(year))) year = String(years.includes(thisYear) || !years.length ? thisYear : years[0]);
  const search = h('input', { type: 'search', placeholder: 'Cerca numero, cliente, data, importo…', 'aria-label': 'Cerca tra le fatture', value: recall('cerca', '') });
  const yearSel = h('select', { 'aria-label': 'Anno' },
    h('option', { value: 'tutti' }, 'Tutti gli anni'),
    ...[...new Set([thisYear, ...years])].sort((a, b) => b - a).map((y) => h('option', { value: String(y) }, String(y))));
  yearSel.value = year;
  const chips = h('div', { class: 'home-chips' });
  const body = h('div');

  function paint() {
    const y = yearSel.value;
    const list = M.sortInvoices(all.filter((i) => (y === 'tutti' || M.invoiceYear(i) === Number(y)) && M.matchInvoice(i, search.value)));
    // totali delle sole emesse; le previste a parte
    const issued = list.filter(M.isIssued);
    const planned = list.filter((i) => !M.isIssued(i));
    const sum = (f, l = issued) => l.reduce((s, i) => s + f(i), 0);
    const open = issued.filter((i) => !i.paid_date);
    chips.replaceChildren(
      h('span', { class: 'chip' }, 'Emesse ', h('b', null, String(issued.length))),
      h('span', { class: 'chip' }, 'Imponibile ', h('b', null, fmtAmount(sum((i) => Number(i.taxable))))),
      h('span', { class: 'chip' }, 'Cassa ', h('b', null, fmtAmount(sum((i) => Number(i.cassa))))),
      h('span', { class: 'chip total' }, 'Totale ', h('b', null, fmtAmount(sum(M.invoiceTotal)))),
      open.length ? h('span', { class: 'chip warn' }, 'Da incassare ', h('b', null, `${fmtAmount(sum(M.invoiceTotal, open))} (${open.length})`)) : '',
      planned.length ? h('span', { class: 'chip planned', title: 'Fatture previste, non ancora emesse' }, 'Previste ', h('b', null, `${fmtAmount(sum(M.invoiceTotal, planned))} (${planned.length})`)) : '');
    body.replaceChildren(list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list piva-list' },
      h('thead', null, h('tr', null,
        h('th', null, 'Numero'), h('th', null, 'Data'), h('th', { title: 'Data di emissione della fattura elettronica' }, 'Data FTE'), h('th', null, 'Cliente'),
        h('th', { class: 'num' }, 'Imponibile'), h('th', { class: 'num' }, 'Cassa 4%'), h('th', { class: 'num' }, 'Totale'),
        h('th', { title: 'Imposta di bollo: E elettronico, C cartaceo (2 €, a tuo carico, fuori dal totale)' }, 'Bollo'), h('th', null, 'Incasso'), h('th', null, ''))),
      h('tbody', null, list.map((i) => h('tr', { class: M.isIssued(i) ? (i.paid_date ? null : 'open') : 'planned', title: M.isIssued(i) ? null : 'Prevista: non ancora emessa' },
        h('td', { class: 'nowrap' }, i.number ?? ''),
        h('td', { class: 'nowrap' }, fmtDate(i.invoice_date)),
        h('td', { class: 'nowrap muted' }, fmtDate(i.fte_date)),
        h('td', null, i.client),
        h('td', { class: 'num' }, fmtAmount(i.taxable)),
        h('td', { class: 'num' }, fmtAmount(i.cassa)),
        h('td', { class: 'num strong' }, fmtAmount(M.invoiceTotal(i))),
        h('td', null, i.stamp ? h('span', { class: 'badge', title: M.stampLabel(i.stamp) }, i.stamp) : ''),
        h('td', { class: 'nowrap' }, i.paid_date ? fmtDate(i.paid_date) : M.isIssued(i) ? h('span', { class: 'badge warn' }, 'da incassare') : ''),
        h('td', { class: 'act' },
          M.isIssued(i) ? '' : h('button', { type: 'button', class: 'quiet piva-pay', title: 'Segna come emessa, controllando i dati',
            'aria-label': `Emetti la fattura ${invLabel(i)}`, onclick: () => openInvoice(i, { issue: true }) }, 'Emetti'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': `Modifica la fattura ${invLabel(i)}`, onclick: () => openInvoice(i) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': `Elimina la fattura ${invLabel(i)}`, onclick: () => removeInvoice(i) }, '✕')))))))
      : h('p', { class: 'muted' }, all.length ? 'Nessuna fattura con questi filtri.' : 'Nessuna fattura: aggiungine una o carica lo storico da un file.'));
  }
  yearSel.addEventListener('change', () => { remember('anno', yearSel.value); paint(); });
  search.addEventListener('input', () => { remember('cerca', search.value); paint(); });
  paint();

  page(
    h('div', { class: 'tcg-head' }, h('h1', null, 'Fatture'),
      h('button', { type: 'button', class: 'push', onclick: () => openInvoice(null) }, 'Nuova fattura')),
    h('div', { class: 'piva-tools' }, yearSel, search),
    chips, body,
    importBox());
}

// Numero da mostrare: le previste possono non averlo
const invLabel = (i) => i.number || `prevista del ${fmtDate(i.invoice_date)}`;

// Finestra della fattura (nuova o in modifica); issue: si apre da «Emetti» con «Emessa» già spuntata
function openInvoice(inv, { issue = false } = {}) {
  const src = inv ?? {};
  const yearOf = (iso) => Number(String(iso).slice(0, 4)) || Number(S.today.slice(0, 4));
  // emessa: quella salvata; per una nuova, sì se la data non è futura (finché non la si sceglie a mano)
  const wasPlanned = Boolean(inv) && !M.isIssued(inv);
  const issuedNow = inv ? (issue || M.isIssued(inv)) : true;
  const issuedBox = h('input', { type: 'checkbox', class: 'switch', id: 'pi-issued', checked: issuedNow });
  let issuedTouched = Boolean(inv);
  // il numero proposto dall'app (vuoto per le previste) segue anno e stato finché non lo si scrive a mano
  let numberAuto = !src.number;
  // si emette oggi: «Emetti» su una prevista porta a oggi la data della fattura (e la FTE, sotto); si possono cambiare
  const firstDate = issue && src.invoice_date ? S.today : src.invoice_date ?? S.today;
  const number = h('input', { id: 'pi-number', maxlength: 40, autocomplete: 'off',
    value: src.number ?? (issuedNow ? M.nextNumber(S.invoices, yearOf(firstDate)) : '') });
  const date = dateField('pi-date', firstDate);
  const fte = dateField('pi-fte', src.fte_date ?? (issuedNow && (!inv || issue) ? S.today : ''));
  const listId = 'pi-clients';
  const client = h('input', { id: 'pi-client', maxlength: 120, autocomplete: 'off', list: listId, value: src.client ?? '' });
  const clients = h('datalist', { id: listId }, M.knownClients(S.invoices).map((c) => h('option', { value: c })));
  const taxable = h('input', { id: 'pi-taxable', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: src.taxable == null ? '' : fmtAmount(src.taxable) });
  const cassa = h('input', { id: 'pi-cassa', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: src.cassa == null ? '' : fmtAmount(src.cassa) });
  // la cassa segue il 4% dell'imponibile finché non la si cambia a mano
  let cassaAuto = !inv || Math.abs(Number(src.cassa) - M.cassaOf(src.taxable)) <= 0.01;
  const total = h('output', { class: 'piva-total', for: 'pi-taxable pi-cassa' });
  const stamp = seg('Imposta di bollo', [{ code: '', label: 'Nessuno' }, ...M.STAMP_TYPES], src.stamp ?? '', () => { stampTouched = true; sync(); });
  let stampTouched = Boolean(inv);
  const paid = dateField('pi-paid', src.paid_date ?? '');
  const warn = h('p', { class: 'hint warn', hidden: true });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });

  const draft = () => ({ id: src.id, number: number.value, invoice_date: date.input.value, fte_date: fte.input.value, client: client.value,
    taxable: taxable.value, cassa: cassa.value, stamp: stamp.get(), paid_date: paid.input.value, issued: issuedBox.checked });
  const title = h('h2');
  const paintIssued = () => {
    title.textContent = !inv ? (issuedBox.checked ? 'Nuova fattura' : 'Nuova fattura prevista')
      : issue ? 'Emetti la fattura' : issuedBox.checked ? `Fattura ${src.number || ''}`.trim() : 'Fattura prevista';
  };
  issuedBox.addEventListener('change', () => {
    issuedTouched = true;
    if (issuedBox.checked) {
      if (wasPlanned && date.input.value === src.invoice_date) date.input.value = S.today;
      if (!number.value.trim()) { number.value = M.nextNumber(S.invoices, yearOf(date.input.value)); numberAuto = true; }
      if (!fte.input.value || fte.input.value < date.input.value) fte.input.value = date.input.value > S.today ? date.input.value : S.today;
    } else if (numberAuto) number.value = '';
    paintIssued();
    sync();
  });
  function sync() {
    const t = parseAmount(taxable.value);
    if (cassaAuto) cassa.value = t > 0 ? fmtAmount(M.cassaOf(t)) : '';
    const c = parseAmount(cassa.value);
    const tot = t > 0 && c >= 0 ? t + c : null;
    total.textContent = tot == null ? '—' : fmtEuro(Math.round(tot * 100) / 100);
    if (!stampTouched && tot != null) stamp.set(M.proposedStamp(tot, recall('bollo', 'E')));
    const { row, errors } = M.validateInvoice(draft(), S.invoices);
    const w = errors.length ? [] : M.invoiceWarnings(row);
    warn.textContent = w.length ? 'Attenzione: ' + w.join('; ') + '.' : '';
    warn.hidden = !w.length;
  }
  taxable.addEventListener('input', sync);
  cassa.addEventListener('input', () => { cassaAuto = cassa.value.trim() === ''; sync(); });
  for (const el of [number, date.input, fte.input, paid.input]) el.addEventListener('input', sync);
  number.addEventListener('input', () => { numberAuto = !number.value.trim(); });
  date.input.addEventListener('input', () => {
    const y = Number(date.input.value.slice(0, 4));
    if (!y) return;
    // fattura nuova con una data futura: prevista, finché «Emessa» non si sceglie a mano
    if (!issuedTouched) {
      const want = date.input.value <= S.today;
      if (want !== issuedBox.checked) {
        issuedBox.checked = want;
        if (!want && fte.input.value === S.today) fte.input.value = '';
        if (want && !fte.input.value) fte.input.value = S.today;
        paintIssued();
      }
    }
    if (numberAuto) number.value = issuedBox.checked ? M.nextNumber(S.invoices, y) : '';
    sync();
  });

  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      title,
      h('label', { class: 'piva-issued' }, issuedBox, h('span', null, 'Emessa'),
        h('span', { class: 'hint' }, ' spenta = prevista: non conta nel fatturato, negli incassi e nel bollo')),
      h('div', { class: 'home-form-grid' },
        field('Numero', number, 'pi-number', h('p', { class: 'hint' }, 'Facoltativo per le previste.')),
        field('Data', date.el, 'pi-date'),
        field('Data emissione FTE', fte.el, 'pi-fte'),
        h('div', { class: 'field' }, h('label', { for: 'pi-client' }, 'Cliente'), client, clients),
        field('Imponibile', taxable, 'pi-taxable'),
        field('Cassa previdenza 4%', cassa, 'pi-cassa', h('p', { class: 'hint' }, 'Si calcola da sola; cambiala solo se in fattura è diversa.')),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Totale fattura'), total),
        field('Data incasso', paid.el, 'pi-paid', h('p', { class: 'hint' }, 'Vuota finché non è incassata.')),
        h('div', { class: 'field wide' }, h('span', { class: 'label' }, 'Imposta di bollo (2 €, a tuo carico)'), stamp.el)),
      warn, error,
      h('div', { class: 'actions' }, save,
        h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateInvoice(draft(), S.invoices);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    error.hidden = true;
    try {
      if (inv) await rows(sb.from('piva_invoices').update(row).eq('id', inv.id));
      else await rows(sb.from('piva_invoices').insert(row));
      if (row.stamp) remember('bollo', row.stamp);
      remember('anno', String(M.invoiceYear(row)));
      dlg.close();
      say(!row.issued ? `Fattura ${invLabel(row)} salvata.` : wasPlanned ? `Fattura ${row.number} emessa.`
        : inv ? `Fattura ${row.number} modificata.` : `Fattura ${row.number} salvata.`);
      await reload();
    } catch (e) {
      error.textContent = 'Fattura non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  paintIssued();
  sync();
  dlg.showModal();
  (inv ? taxable : client).focus();
}

async function removeInvoice(inv) {
  const ok = await confirmBox({ title: `Eliminare la fattura ${invLabel(inv)}?`, ok: 'Elimina', danger: true,
    lines: [`${fmtDate(inv.invoice_date)} · ${inv.client} · ${fmtEuro(M.invoiceTotal(inv))}`] });
  if (!ok) return;
  try {
    await rows(sb.from('piva_invoices').delete().eq('id', inv.id));
    say(`Fattura ${invLabel(inv)} eliminata.`);
    await reload();
  } catch (e) {
    say('Fattura non eliminata: ' + e.message + '.', true);
  }
}

// ── Caricamento dello storico da Excel o CSV ─────────────────────────────────

const TEMPLATE = '\ufeff' + M.TEMPLATE_HEADERS.join(';') + '\n' +
  '1/2018;15/01/2018;;Studio Rossi;1000,00;40,00;1040,00;C;10/02/2018;sì\n' +
  '2/2018;28/02/2018;;Bianchi srl;500,00;20,00;520,00;C;;sì\n' +
  ';30/06/2018;;Bianchi srl;800,00;32,00;832,00;E;;no\n';

function importBox() {
  const box = h('details', { class: 'card piva-import' }, h('summary', null, 'Carica le fatture da Excel o CSV'));
  const picker = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls,.csv', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: '0', role: 'button', 'aria-label': 'Trascina qui il file delle fatture, oppure premi per sceglierlo' },
    h('strong', null, 'Trascina qui il file delle fatture'),
    h('span', null, 'oppure clicca per sceglierlo (.xlsx o .csv)'));
  const example = h('button', { type: 'button', class: 'link', onclick: () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' })), download: 'fatture-esempio.csv' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } }, 'Scarica un file di esempio');
  const out = h('div');
  const take = async (file) => {
    picker.value = '';
    if (!file) return;
    out.replaceChildren(h('p', { class: 'muted' }, 'Leggo ' + file.name + '…'));
    try {
      preview(out, file.name, M.parseInvoiceImport(await readFile(file), S.invoices));
    } catch (e) {
      out.replaceChildren(h('p', { class: 'form-error' }, 'File non letto: ' + e.message + '.'));
    }
  };
  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); picker.click(); } });
  picker.addEventListener('change', () => take(picker.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); take(ev.dataTransfer.files[0]); });
  box.append(
    h('p', { class: 'hint' }, 'Prima riga con le intestazioni: ', h('b', null, M.TEMPLATE_HEADERS.join(', ')),
      '. Cassa e Totale sono facoltativi (la cassa vuota è il 4%), Bollo è C, E o vuoto, Emessa è sì o no (vuota = sì; le previste possono non avere il numero). ', example, '.'),
    drop, picker, out);
  return box;
}

function preview(out, name, res) {
  if (res.missing.length) {
    out.replaceChildren(h('p', { class: 'form-error' }, `Nel file ${name} mancano le colonne ${res.missing.join(', ')} nella prima riga.`));
    return;
  }
  const take = new Set(res.items.filter((i) => !i.duplicate).map((i) => i.line));
  const count = h('strong');
  const go = h('button', { type: 'button' });
  const paintCount = () => {
    count.textContent = String(take.size);
    go.textContent = `Carica ${take.size} ${take.size === 1 ? 'fattura' : 'fatture'}`;
    go.disabled = !take.size;
  };
  go.addEventListener('click', async () => {
    const list = res.items.filter((i) => take.has(i.line)).map((i) => i.row);
    go.disabled = true;
    try {
      for (let k = 0; k < list.length; k += 500) await rows(sb.from('piva_invoices').insert(list.slice(k, k + 500)));
      say(`Caricate ${list.length} fatture da ${name}.`);
      remember('anno', 'tutti');
      await reload();
    } catch (e) {
      out.prepend(h('p', { class: 'form-error' }, 'Fatture non caricate: ' + e.message + '.' + SQL_HINT));
      go.disabled = false;
    }
  });
  const dups = res.items.filter((i) => i.duplicate).length;
  out.replaceChildren(
    h('p', null, `${name}: ${res.items.length} ${res.items.length === 1 ? 'fattura valida' : 'fatture valide'}`,
      res.errors.length ? `, ${res.errors.length} ${res.errors.length === 1 ? 'riga' : 'righe'} da correggere` : '',
      dups ? `, ${dups} ${dups === 1 ? 'già presente (esclusa: spuntala' : 'già presenti (escluse: spuntale'} per caricarle comunque)` : '', '.'),
    res.errors.length ? h('div', { class: 'piva-errors' }, h('strong', null, 'Righe da correggere nel file (non si caricano):'),
      h('ul', null, res.errors.map((e) => h('li', null, `riga ${e.line}: ${e.message}`)))) : '',
    res.items.length ? h('div', { class: 'table-wrap piva-preview' }, h('table', { class: 'list piva-list' },
      h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Riga'), h('th', null, 'Numero'), h('th', null, 'Data'), h('th', null, 'Data FTE'),
        h('th', null, 'Cliente'), h('th', { class: 'num' }, 'Imponibile'), h('th', { class: 'num' }, 'Cassa'), h('th', { class: 'num' }, 'Totale'),
        h('th', null, 'Bollo'), h('th', null, 'Incasso'), h('th', null, 'Avvisi'))),
      h('tbody', null, res.items.map((i) => {
        const box = h('input', { type: 'checkbox', checked: take.has(i.line), 'aria-label': `Carica la riga ${i.line}` });
        box.addEventListener('change', () => { if (box.checked) take.add(i.line); else take.delete(i.line); paintCount(); });
        return h('tr', { class: i.duplicate ? 'dup' : i.row.issued ? null : 'planned', title: i.row.issued ? null : 'Prevista: non ancora emessa' },
          h('td', null, box), h('td', { class: 'muted' }, String(i.line)), h('td', { class: 'nowrap' }, i.row.number ?? ''),
          h('td', { class: 'nowrap' }, fmtDate(i.row.invoice_date)), h('td', { class: 'nowrap' }, fmtDate(i.row.fte_date)), h('td', null, i.row.client),
          h('td', { class: 'num' }, fmtAmount(i.row.taxable)), h('td', { class: 'num' }, fmtAmount(i.row.cassa)),
          h('td', { class: 'num' }, fmtAmount(M.invoiceTotal(i.row))), h('td', null, i.row.stamp ?? ''),
          h('td', { class: 'nowrap' }, fmtDate(i.row.paid_date)),
          h('td', { class: 'hint warn' }, [i.duplicate ? 'già presente' : '', ...i.warnings].filter(Boolean).join('; ')));
      })))) : '',
    h('div', { class: 'actions' }, go, h('span', { class: 'muted' }, 'selezionate: ', count)));
  paintCount();
}
