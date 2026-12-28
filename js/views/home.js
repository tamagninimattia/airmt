// Home (deciso con Mattia, dicembre 2026): spese della casa, bollette, conto corrente comune e cassa contanti.
// Schede: Panoramica, Spese, Bollette, Conti (#/home/<scheda>). Le spese escono da conto o cassa alla loro data,
// le bollette dal conto alla scadenza; versamenti e giroconti muovono conto e cassa. Date future = previste.
// Regole pure in js/home-model.js, lettura dei PDF in js/home-bill-parse.js e js/home-pdf.js.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import { fmtEuro, fmtAmount, isoDate, monthLabel, parseAmount } from '../format.js';
import * as M from '../home-model.js';
import { parseBillText } from '../home-bill-parse.js';
import * as DOC from '../home-docs.js';

const SQL_HINT = ' Se le tabelle di Home non ci sono ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
const TITLES = { panoramica: 'Panoramica', spese: 'Spese', bollette: 'Bollette', conti: 'Conti' };
const VIEWS = { panoramica: drawOverview, spese: drawExpenses, bollette: drawBills, conti: drawAccounts };

let S = null;   // { root, tab, query, today, data: { expenses, transfers, bills, readings } }

const recall = (k, d) => { try { return localStorage.getItem('home.' + k) ?? d; } catch { return d; } };
const remember = (k, v) => { try { localStorage.setItem('home.' + k, v); } catch { /* niente */ } };
const fmtDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const fmtQty = (n, max = 3) => (n == null ? '' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: max }));
const signed = (n) => (n > 0 ? '+' : '') + fmtAmount(n);

export async function render(root, { params, query }) {
  const tab = VIEWS[params[0]] ? params[0] : 'panoramica';
  root.replaceChildren(h('div', { class: 'home' }, h('h1', null, TITLES[tab]), h('p', { class: 'muted' }, 'Carico…')));
  let data;
  try {
    data = await load();
  } catch (e) {
    root.replaceChildren(h('div', { class: 'home' }, h('h1', null, TITLES[tab]),
      h('p', { class: 'form-error' }, 'Non riesco a leggere i dati di Home: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  S = { root, tab, query: query ?? new URLSearchParams(), today: isoDate(), data };
  draw();
}

async function load() {
  const read = (table, col) => rowsAll(() => sb.from(table).select('*').order(col).order('id'));
  const [expenses, transfers, bills, readings] = await Promise.all([
    read('home_expenses', 'expense_date'), read('home_transfers', 'transfer_date'),
    read('home_bills', 'due_date'), read('home_readings', 'reading_date')]);
  return { expenses, transfers, bills, readings };
}

function draw() {
  if (!S || !S.root.isConnected) return;
  VIEWS[S.tab]();
}
async function reload() {
  S.data = await load();
  draw();
}
const movs = () => M.movements(S.data, S.today);

// ── pezzi comuni ──────────────────────────────────────────────────────────────

// Scelta a pulsanti (conto/contanti, categoria…): { el, get, set, onchange }
function seg(name, options, value, onchange = () => {}) {
  const el = h('div', { class: 'home-seg', role: 'radiogroup' });
  let current = value;
  const paint = () => { for (const b of el.children) b.setAttribute('aria-checked', String(b.dataset.v === current)); };
  for (const o of options) {
    el.append(h('button', { type: 'button', role: 'radio', 'data-v': o.code, 'aria-checked': 'false',
      onclick: () => { current = o.code; paint(); onchange(current); } }, o.label));
  }
  el.setAttribute('aria-label', name);
  paint();
  return { el, get: () => current, set: (v) => { current = v; paint(); } };
}

function dateField(id, value) {
  const input = h('input', { id, type: 'date', value: value ?? '', required: true });
  const today = h('button', { type: 'button', class: 'quiet today', onclick: () => { input.value = S.today; } }, 'Oggi');
  return { input, el: h('div', { class: 'date-row' }, input, today) };
}

const field = (label, control, id, hint) => h('div', { class: 'field' }, h('label', id ? { for: id } : null, label), control, hint ?? '');

function page(...children) {
  S.root.replaceChildren(h('div', { class: 'home home-' + S.tab }, ...children));
}

function balanceCards() {
  const list = movs();
  return h('div', { class: 'home-balances' }, M.CHANNELS.map((c) => {
    const now = M.balanceAt(list, c.code, S.today);
    const after = M.balanceAt(list, c.code);
    return h('a', { class: 'card home-balance', href: '#/home/conti?canale=' + c.code },
      h('span', { class: 'muted' }, c.label),
      h('strong', { class: now < 0 ? 'neg' : null }, fmtEuro(now)),
      after !== now ? h('span', { class: 'hint' + (after < 0 ? ' neg' : '') }, 'dopo le uscite previste: ' + fmtEuro(after)) : '');
  }));
}

// ── Panoramica ────────────────────────────────────────────────────────────────

function drawOverview() {
  const ym = S.today.slice(0, 7);
  const totals = M.monthTotals(S.data.expenses, ym);
  const list = movs();
  const horizon = isoDate(new Date(Date.now() + 60 * 86400000));
  const coming = list.filter((m) => m.planned && m.amount < 0 && m.date <= horizon);
  const year = S.today.slice(0, 4);
  const billsYear = M.groupBills(S.data.bills.filter((b) => b.due_date.startsWith(year)));
  page(
    h('h1', null, 'Panoramica'),
    balanceCards(),
    h('div', { class: 'home-grid' },
      h('section', { class: 'card' },
        h('h2', null, 'Spese di ' + monthLabel(Number(ym.slice(0, 4)), Number(ym.slice(5)))),
        h('table', { class: 'list' }, h('tbody', null,
          totals.items.map((i) => h('tr', null, h('td', null, i.label), h('td', { class: 'num' }, fmtAmount(i.total)))),
          h('tr', { class: 'total' }, h('th', null, 'Totale'), h('th', { class: 'num' }, fmtAmount(totals.total))))),
        h('p', null, h('a', { href: '#/home/spese' }, 'Apri le spese'))),
      h('section', { class: 'card' },
        h('h2', null, 'Prossime uscite'),
        coming.length ? h('table', { class: 'list' }, h('tbody', null, coming.map((m) => h('tr', null,
          h('td', { class: 'nowrap' }, fmtDate(m.date)),
          h('td', null, m.label, m.note ? h('span', { class: 'muted' }, ' · ' + m.note) : ''),
          h('td', { class: 'muted' }, M.channelLabel(m.channel, true)),
          h('td', { class: 'num' }, fmtAmount(-m.amount))))))
          : h('p', { class: 'muted' }, 'Nessuna uscita prevista nei prossimi 60 giorni.')),
      h('section', { class: 'card' },
        h('h2', null, 'Bollette del ' + year),
        billsYear.length ? h('table', { class: 'list' }, h('tbody', null, billsYear.map((g) => h('tr', null,
          h('td', null, g.label), h('td', { class: 'muted' }, g.items.length === 1 ? '1 bolletta' : g.items.length + ' bollette'),
          h('td', { class: 'num' }, fmtAmount(g.items.reduce((s, b) => s + M.billAmount(b, S.data.readings), 0)))))))
          : h('p', { class: 'muted' }, 'Nessuna bolletta con scadenza nel ' + year + '.'),
        h('p', null, h('a', { href: '#/home/bollette' }, 'Apri le bollette')))));
}

// ── Spese ─────────────────────────────────────────────────────────────────────

function drawExpenses() {
  const qMonth = S.query.get('mese');
  S.month = /^\d{4}-\d{2}$/.test(qMonth ?? '') ? qMonth : S.month ?? S.today.slice(0, 7);
  S.query.delete('mese');
  const [y, m] = S.month.split('-').map(Number);
  const shift = (d) => {
    const dt = new Date(Date.UTC(y, m - 1 + d, 1));
    S.month = dt.toISOString().slice(0, 7);
    drawExpenses();
  };
  const totals = M.monthTotals(S.data.expenses, S.month);
  const items = S.data.expenses.filter((e) => e.expense_date.startsWith(S.month))
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date) || String(b.created_at).localeCompare(String(a.created_at)));
  const form = expenseForm(null);
  page(
    h('h1', null, 'Spese'),
    form.el,
    h('div', { class: 'home-month' },
      h('button', { type: 'button', class: 'quiet small', 'aria-label': 'Mese prima', onclick: () => shift(-1) }, '‹'),
      h('strong', null, monthLabel(y, m)),
      h('button', { type: 'button', class: 'quiet small', 'aria-label': 'Mese dopo', onclick: () => shift(1) }, '›'),
      S.month !== S.today.slice(0, 7) ? h('button', { type: 'button', class: 'link', onclick: () => { S.month = S.today.slice(0, 7); drawExpenses(); } }, 'Questo mese') : ''),
    h('div', { class: 'home-chips' }, totals.items.map((i) => h('span', { class: 'chip cat-' + i.code }, i.label + ' ', h('b', null, fmtAmount(i.total)))),
      h('span', { class: 'chip total' }, 'Totale ', h('b', null, fmtAmount(totals.total)))),
    items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list home-list' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Categoria'), h('th', null, 'Note'), h('th', null, 'Pagata con'), h('th', { class: 'num' }, 'Importo'), h('th', null, ''))),
      h('tbody', null, items.map((e) => h('tr', { class: e.expense_date > S.today ? 'planned' : null },
        h('td', { class: 'nowrap' }, fmtDate(e.expense_date), e.expense_date > S.today ? h('span', { class: 'badge prov' }, 'prevista') : ''),
        h('td', null, h('span', { class: 'cat-dot cat-' + e.category }), M.categoryLabel(e.category)),
        h('td', null, e.note ?? ''),
        h('td', { class: 'muted' }, M.channelLabel(e.channel, true)),
        h('td', { class: 'num' }, fmtAmount(e.amount)),
        h('td', { class: 'act' },
          h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': 'Modifica la spesa', onclick: () => { form.edit(e); } }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': 'Elimina la spesa', onclick: () => removeExpense(e) }, '✕')))))))
      : h('p', { class: 'muted' }, 'Nessuna spesa in questo mese.'));
}

function expenseForm() {
  let editing = null;
  const date = dateField('he-date', S.today);
  const cat = seg('Categoria', M.EXPENSE_CATEGORIES, recall('categoria', 'spesa'), () => syncNote());
  const amount = h('input', { id: 'he-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00' });
  const channel = seg('Pagata con', M.CHANNELS, recall('canale', 'conto'));
  const note = h('input', { id: 'he-note', maxlength: 200, autocomplete: 'off' });
  const noteLabel = h('label', { for: 'he-note' }, 'Note');
  const syncNote = () => { noteLabel.textContent = cat.get() === 'altro' ? 'Note (di che spesa si tratta)' : 'Note (facoltative)'; };
  syncNote();
  const repeat = h('input', { type: 'checkbox', class: 'switch', role: 'switch' });
  const every = h('select', { 'aria-label': 'Ogni quanto' },
    h('option', { value: 'week' }, 'ogni settimana'), h('option', { value: '2weeks' }, 'ogni 2 settimane'), h('option', { value: 'month' }, 'ogni mese'));
  const until = h('input', { type: 'date', 'aria-label': 'Fino al', value: S.today.slice(0, 4) + '-12-31' });
  const repeatBox = h('div', { class: 'home-repeat', hidden: true }, every, h('span', null, 'fino al'), until);
  repeat.addEventListener('change', () => { repeatBox.hidden = !repeat.checked; });
  const repeatRow = h('div', { class: 'field' }, h('label', { class: 'check' }, repeat, ' Si ripete (ad esempio le pulizie)'), repeatBox);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const title = h('h2', null, 'Nuova spesa');
  const save = h('button', { type: 'submit' }, 'Registra');
  const cancel = h('button', { type: 'button', class: 'quiet', hidden: true, onclick: () => reset() }, 'Annulla');
  const form = h('form', { class: 'card home-form', novalidate: true },
    title,
    h('div', { class: 'home-form-grid' },
      field('Data', date.el, 'he-date'),
      field('Importo', amount, 'he-amount'),
      h('div', { class: 'field wide' }, h('span', { class: 'label' }, 'Categoria'), cat.el),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Pagata con'), channel.el),
      h('div', { class: 'field' }, noteLabel, note)),
    repeatRow, error,
    h('div', { class: 'actions' }, save, cancel));
  function reset() {
    editing = null;
    title.textContent = 'Nuova spesa';
    save.textContent = 'Registra';
    cancel.hidden = true;
    repeatRow.hidden = false;
    amount.value = '';
    note.value = '';
    error.hidden = true;
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateExpense({ expense_date: date.input.value, category: cat.get(), amount: amount.value, channel: channel.get(), note: note.value });
    const dates = !editing && repeat.checked ? M.repeatDates(row.expense_date, every.value, until.value) : [];
    if (!editing && repeat.checked && !dates.length) errors.push('Per ripeterla scegli una data «fino al» dopo la data della spesa.');
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('home_expenses').update(row).eq('id', editing.id));
      else await rows(sb.from('home_expenses').insert([row, ...dates.map((d) => ({ ...row, expense_date: d }))]));
      remember('categoria', row.category);
      remember('canale', row.channel);
      say(editing ? 'Spesa modificata.' : dates.length ? `Spesa registrata, con ${dates.length} ripetizioni previste.` : 'Spesa registrata.');
      S.month = row.expense_date.slice(0, 7);
      await reload();
    } catch (e) {
      error.textContent = 'Spesa non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
  return {
    el: form,
    edit(e) {
      editing = e;
      title.textContent = 'Modifica spesa';
      save.textContent = 'Salva';
      cancel.hidden = false;
      repeatRow.hidden = true;
      date.input.value = e.expense_date;
      cat.set(e.category);
      syncNote();
      amount.value = fmtAmount(e.amount);
      channel.set(e.channel);
      note.value = e.note ?? '';
      error.hidden = true;
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      amount.focus();
    },
  };
}

async function removeExpense(e) {
  const ok = await confirmBox({ title: 'Eliminare la spesa?', ok: 'Elimina', danger: true,
    lines: [`${fmtDate(e.expense_date)} · ${M.categoryLabel(e.category)} · ${fmtEuro(e.amount)}${e.note ? ' · ' + e.note : ''}`] });
  if (!ok) return;
  try {
    await rows(sb.from('home_expenses').delete().eq('id', e.id));
    say('Spesa eliminata.');
    await reload();
  } catch (err) {
    say('Spesa non eliminata: ' + err.message + '.', true);
  }
}

// ── Conti ─────────────────────────────────────────────────────────────────────

function drawAccounts() {
  const q = S.query.get('canale');
  S.channel = M.CHANNELS.some((c) => c.code === q) ? q : S.channel ?? 'conto';
  S.query.delete('canale');
  const form = transferForm();
  const list = M.ledger(movs(), S.channel);
  const pick = seg('Movimenti di', M.CHANNELS, S.channel, (v) => { S.channel = v; drawAccounts(); });
  const transfers = new Map(S.data.transfers.map((t) => [t.id, t]));
  page(
    h('h1', null, 'Conti'),
    balanceCards(),
    form.el,
    h('div', { class: 'home-month' }, h('strong', null, 'Movimenti'), pick.el),
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list home-list' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Movimento'), h('th', { class: 'num' }, 'Importo'), h('th', { class: 'num' }, 'Saldo'), h('th', null, ''))),
      h('tbody', null, list.map((m) => h('tr', { class: m.planned ? 'planned' : null },
        h('td', { class: 'nowrap' }, fmtDate(m.date), m.planned ? h('span', { class: 'badge prov' }, 'previsto') : ''),
        h('td', null, m.label, m.note ? h('span', { class: 'muted' }, ' · ' + m.note) : ''),
        h('td', { class: 'num ' + (m.amount < 0 ? 'neg' : 'pos') }, signed(m.amount)),
        h('td', { class: 'num' + (m.balance < 0 ? ' neg' : '') }, fmtAmount(m.balance)),
        h('td', { class: 'act' },
          m.kind === 'versamento' || m.kind === 'giroconto'
            ? [h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': 'Modifica il movimento', onclick: () => form.edit(transfers.get(m.id)) }, '✎'),
               h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': 'Elimina il movimento', onclick: () => removeTransfer(transfers.get(m.id)) }, '✕')]
            : h('a', { class: 'icon-btn', title: 'Apri', href: m.kind === 'spesa' ? '#/home/spese?mese=' + m.date.slice(0, 7) : '#/home/bollette' }, '↗')))))))
      : h('p', { class: 'muted' }, 'Nessun movimento: registra il primo versamento.'));
}

function transferForm() {
  let editing = null;
  const kind = seg('Tipo', [{ code: 'versamento', label: 'Versamento' }, { code: 'giroconto', label: 'Giroconto' }], 'versamento', () => syncKind());
  const where = seg('Dove', [{ code: 'conto', label: 'Conto corrente' }, { code: 'cassa', label: 'Contanti' }], S.channel ?? 'conto');
  const whereLabel = h('span', { class: 'label' });
  const syncKind = () => { whereLabel.textContent = kind.get() === 'giroconto' ? 'Verso (i soldi escono dall\'altro)' : 'Dove'; };
  syncKind();
  const date = dateField('ht-date', S.today);
  const amount = h('input', { id: 'ht-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00' });
  const note = h('input', { id: 'ht-note', maxlength: 200, autocomplete: 'off', placeholder: 'ad esempio: versamento di dicembre' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const title = h('h2', null, 'Nuovo movimento');
  const save = h('button', { type: 'submit' }, 'Registra');
  const cancel = h('button', { type: 'button', class: 'quiet', hidden: true, onclick: () => reset() }, 'Annulla');
  const form = h('form', { class: 'card home-form', novalidate: true }, title,
    h('div', { class: 'home-form-grid' },
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Tipo'), kind.el),
      h('div', { class: 'field' }, whereLabel, where.el),
      field('Data', date.el, 'ht-date'),
      field('Importo', amount, 'ht-amount'),
      h('div', { class: 'field wide' }, h('label', { for: 'ht-note' }, 'Note (facoltative)'), note)),
    error, h('div', { class: 'actions' }, save, cancel));
  function reset() {
    editing = null;
    title.textContent = 'Nuovo movimento';
    save.textContent = 'Registra';
    cancel.hidden = true;
    amount.value = '';
    note.value = '';
    error.hidden = true;
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    const { row, errors } = M.validateTransfer({ transfer_date: date.input.value, kind: kind.get(), channel: where.get(), amount: amount.value, note: note.value });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('home_transfers').update(row).eq('id', editing.id));
      else await rows(sb.from('home_transfers').insert(row));
      say(editing ? 'Movimento modificato.' : 'Movimento registrato.');
      await reload();
    } catch (e) {
      error.textContent = 'Movimento non salvato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
  return {
    el: form,
    edit(t) {
      if (!t) return;
      editing = t;
      title.textContent = 'Modifica movimento';
      save.textContent = 'Salva';
      cancel.hidden = false;
      kind.set(t.kind);
      syncKind();
      where.set(t.channel);
      date.input.value = t.transfer_date;
      amount.value = fmtAmount(t.amount);
      note.value = t.note ?? '';
      error.hidden = true;
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      amount.focus();
    },
  };
}

async function removeTransfer(t) {
  if (!t) return;
  const what = t.kind === 'giroconto' ? 'Giroconto verso ' + M.channelLabel(t.channel, true).toLowerCase() : 'Versamento su ' + M.channelLabel(t.channel, true).toLowerCase();
  const ok = await confirmBox({ title: 'Eliminare il movimento?', ok: 'Elimina', danger: true,
    lines: [`${fmtDate(t.transfer_date)} · ${what} · ${fmtEuro(t.amount)}`] });
  if (!ok) return;
  try {
    await rows(sb.from('home_transfers').delete().eq('id', t.id));
    say('Movimento eliminato.');
    await reload();
  } catch (e) {
    say('Movimento non eliminato: ' + e.message + '.', true);
  }
}

// ── Bollette ──────────────────────────────────────────────────────────────────

function drawBills() {
  const readings = S.data.readings;
  const picker = h('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: '0', role: 'button', 'aria-label': 'Trascina qui la bolletta in PDF, oppure premi per sceglierla' },
    h('strong', null, 'Trascina qui la bolletta'),
    h('span', null, 'oppure clicca per sceglierla (PDF; anche una foto, ma i dati li scrivi tu)'));
  const take = (file) => { picker.value = ''; if (file) fromFile(file); };
  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); picker.click(); } });
  picker.addEventListener('change', () => take(picker.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); take(ev.dataTransfer.files[0]); });

  const groups = M.groupBills(S.data.bills);
  page(
    h('div', { class: 'tcg-head' }, h('h1', null, 'Bollette'),
      h('button', { type: 'button', class: 'quiet push', onclick: () => openBill(null) }, 'Aggiungi a mano')),
    drop, picker,
    groups.length ? groups.map((g) => {
      const unit = g.unit;
      return h('section', { class: 'card home-bills' },
        h('h2', null, g.label, h('span', { class: 'muted' }, ' · ' + (g.items.length === 1 ? '1 bolletta' : g.items.length + ' bollette'))),
        h('div', { class: 'table-wrap' }, h('table', { class: 'list home-list' },
          h('thead', null, h('tr', null, h('th', null, 'Periodo'), unit ? h('th', { class: 'num' }, 'Consumo') : '', h('th', { class: 'num' }, 'Importo'),
            unit ? h('th', { class: 'num' }, '€/' + unit) : '', h('th', null, 'Scadenza'), h('th', null, ''))),
          h('tbody', null, g.items.map((b) => {
            const amt = M.billAmount(b, readings);
            const q = M.billConsumption(b, readings);
            const uc = M.unitCost(b, readings);
            const due = b.due_date > S.today;
            return h('tr', { class: due ? 'planned' : null },
              h('td', null, b.period_from ? `${fmtDate(b.period_from)} – ${fmtDate(b.period_to)}` : h('span', { class: 'muted' }, '—'),
                b.supplier ? h('span', { class: 'muted' }, ' · ' + b.supplier) : ''),
              unit ? h('td', { class: 'num' }, q == null ? '—' : fmtQty(q) + ' ' + unit) : '',
              h('td', { class: 'num' }, fmtAmount(amt), b.extra_amount ? h('span', { class: 'muted', title: 'di cui non della fornitura (canone TV)' }, ` (${fmtAmount(b.extra_amount)})`) : ''),
              unit ? h('td', { class: 'num' }, uc == null ? '—' : uc.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 })) : '',
              h('td', { class: 'nowrap' }, fmtDate(b.due_date), due ? h('span', { class: 'badge prov' }, 'da pagare') : ''),
              h('td', { class: 'act' },
                b.file_path ? h('button', { type: 'button', class: 'icon-btn', title: 'Apri il documento', 'aria-label': 'Apri il documento', onclick: () => openDoc(b.file_path) }, '📄') : '',
                h('button', { type: 'button', class: 'icon-btn', title: 'Modifica', 'aria-label': 'Modifica la bolletta', onclick: () => openBill(b) }, '✎'),
                h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': 'Elimina la bolletta', onclick: () => removeBill(b) }, '✕')));
          })))));
    }) : h('p', { class: 'muted' }, 'Nessuna bolletta: trascina qui sopra il PDF della prima.'),
    readingsCard());
}

async function openDoc(path) {
  const win = window.open('', '_blank');   // aperta subito: Safari blocca le finestre aperte dopo un'attesa
  try {
    const url = await DOC.docUrl(path);
    if (win) win.location = url; else location.href = url;
  } catch (e) {
    win?.close();
    say('Documento non aperto: ' + e.message + '.', true);
  }
}

async function fromFile(file) {
  clearMsg();
  const bad = DOC.docError(file);
  if (bad) { say('File non usato: ' + bad + '.', true); return; }
  let parsed = null;
  if (file.type === 'application/pdf') {
    say('Leggo la bolletta…');
    try {
      const { pdfText } = await import('../home-pdf.js');
      const text = await pdfText(file);
      parsed = text.trim() ? { ...parseBillText(text), text } : { found: [], scanned: true };
    } catch (e) {
      parsed = { found: [], failed: e.message };
    }
    clearMsg();
  }
  // stessa fattura già caricata?
  const twin = parsed?.invoice_number && S.data.bills.find((b) => b.invoice_number === parsed.invoice_number);
  if (twin) {
    const go = await confirmBox({ title: 'Bolletta già caricata?', ok: 'Caricala lo stesso',
      lines: [`La fattura n. ${twin.invoice_number} (${M.billType(twin.bill_type).label}, scadenza ${fmtDate(twin.due_date)}) è già tra le bollette.`] });
    if (!go) return;
  }
  openBill(null, { file, parsed });
}

const PARSED_LABELS = { bill_type: 'tipo', supplier: 'fornitore', invoice_number: 'numero', issue_date: 'emissione', period_from: 'periodo', period_to: 'periodo',
                        consumption: 'consumo', amount: 'importo', extra_amount: 'canone TV', due_date: 'scadenza' };

function openBill(bill, { file = null, parsed = null } = {}) {
  const src = bill ?? { bill_type: parsed?.bill_type ?? recall('bolletta.tipo', 'luce'), channel: 'conto', ...Object.fromEntries(
    Object.entries(parsed ?? {}).filter(([k, v]) => v != null && k in PARSED_LABELS)) };
  let newFile = file;
  let dropFile = false;
  const readings = S.data.readings;

  const type = h('select', { id: 'hb-type' }, M.BILL_TYPES.map((t) => h('option', { value: t.code }, t.label)));
  type.value = src.bill_type;
  const supplier = h('input', { id: 'hb-supplier', maxlength: 80, value: src.supplier ?? '' });
  const invoice = h('input', { id: 'hb-invoice', maxlength: 60, value: src.invoice_number ?? '' });
  const issue = h('input', { id: 'hb-issue', type: 'date', value: src.issue_date ?? '' });
  const from = h('input', { id: 'hb-from', type: 'date', value: src.period_from ?? '' });
  const to = h('input', { id: 'hb-to', type: 'date', 'aria-label': 'Periodo: al', value: src.period_to ?? '' });
  const consumption = h('input', { id: 'hb-cons', inputmode: 'decimal', autocomplete: 'off', value: src.consumption == null ? '' : fmtQty(src.consumption) });
  const unitLabel = h('span', { class: 'unit' });
  const amount = h('input', { id: 'hb-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: src.amount == null ? '' : fmtAmount(src.amount) });
  const extra = h('input', { id: 'hb-extra', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: src.extra_amount == null ? '' : fmtAmount(src.extra_amount) });
  const due = h('input', { id: 'hb-due', type: 'date', value: src.due_date ?? '' });
  const channel = seg('Pagata con', M.CHANNELS, src.channel ?? 'conto');
  const note = h('input', { id: 'hb-note', maxlength: 200, value: src.note ?? '' });
  // riscaldamento condominiale
  const bSmc = h('input', { id: 'hb-bsmc', inputmode: 'decimal', autocomplete: 'off', value: src.building_smc == null ? '' : fmtQty(src.building_smc) });
  const bAmount = h('input', { id: 'hb-bamount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: src.building_amount == null ? '' : fmtAmount(src.building_amount) });
  const factor = h('input', { id: 'hb-factor', inputmode: 'decimal', autocomplete: 'off', value: fmtQty(src.kwh_per_smc ?? M.KWH_PER_SMC, 4) });
  const rounding = h('input', { id: 'hb-round', autocomplete: 'off', placeholder: '0,00', value: src.rounding == null ? '' : fmtAmount(src.rounding) });
  const share = h('p', { class: 'home-share', role: 'status' });

  const consField = h('div', { class: 'field' }, h('label', { for: 'hb-cons' }, 'Consumo'), h('div', { class: 'with-unit' }, consumption, unitLabel));
  const amountField = field('Importo da pagare', amount, 'hb-amount');
  const extraField = field('di cui canone TV o altro (facoltativo)', extra, 'hb-extra', h('p', { class: 'hint' }, 'Si paga con la bolletta ma non è un costo della luce: resta fuori dal costo per kWh.'));
  const heatBox = h('div', { class: 'home-heat' },
    h('p', { class: 'hint' }, 'La tua quota = i tuoi Smc del periodo (letture in kWh ÷ fattore) × importo ÷ Smc della bolletta condominiale, più l\'eventuale arrotondamento (negativo se va tolto).'),
    h('div', { class: 'home-form-grid' },
      field('Smc totali della bolletta', bSmc, 'hb-bsmc'),
      field('Importo totale della bolletta', bAmount, 'hb-bamount'),
      field('kWh per Smc', factor, 'hb-factor'),
      field('Arrotondamento (+ o −, facoltativo)', rounding, 'hb-round')),
    share);

  function heatingDraft() {
    return { period_from: from.value, period_to: to.value, building_smc: M.parseQty(bSmc.value), building_amount: parseAmount(bAmount.value),
             kwh_per_smc: M.parseQty(factor.value), rounding: roundValue() };
  }
  function roundValue() {
    const v = parseAmount(rounding.value.trim().replace(/^\+/, ''));
    return Number.isNaN(v) ? 0 : v;
  }
  function sync() {
    const t = M.billType(type.value);
    const heat = type.value === 'riscaldamento';
    consField.hidden = !t.unit || heat;
    unitLabel.textContent = t.unit ?? '';
    extraField.hidden = type.value !== 'luce';
    heatBox.hidden = !heat;
    amount.readOnly = heat;
    amountField.querySelector('label').textContent = heat ? 'La tua quota (calcolata)' : 'Importo da pagare';
    if (heat) {
      const s = M.heatingShare(heatingDraft(), readings);
      if (s.amount != null) {
        amount.value = fmtAmount(s.amount);
        share.textContent = `${fmtQty(s.kwh)} kWh = ${fmtQty(s.smc)} Smc × ${fmtQty(s.price, 4)} €/Smc = ${fmtEuro(s.computed)}`
          + (s.rounding ? ` ${s.rounding > 0 ? '+' : '−'} ${fmtEuro(Math.abs(s.rounding))} di arrotondamento = ${fmtEuro(s.amount)}` : '');
        share.classList.remove('form-error');
      } else {
        amount.value = '';
        share.textContent = 'Per calcolare la quota mancano ' + s.missing + (s.kwh != null ? ` (consumo del periodo: ${fmtQty(s.kwh)} kWh)` : '') + '.';
        share.classList.add('form-error');
      }
    }
  }
  for (const el of [type, from, to, bSmc, bAmount, factor, rounding]) el.addEventListener('input', sync);
  type.addEventListener('change', sync);

  // documento
  const docName = h('span', { class: 'muted' });
  const docPick = h('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', hidden: true });
  const docBtn = h('button', { type: 'button', class: 'quiet small', onclick: () => docPick.click() });
  const docOpen = h('button', { type: 'button', class: 'quiet small', onclick: () => openDoc(bill.file_path) }, 'Apri');
  const docDrop = h('button', { type: 'button', class: 'quiet danger small', onclick: () => { newFile = null; dropFile = true; paintDoc(); } }, 'Togli');
  function paintDoc() {
    const has = newFile || (bill?.file_path && !dropFile);
    docName.textContent = newFile ? newFile.name + ' (si carica con «Salva»)' : has ? 'Documento salvato' : dropFile ? 'Il documento si toglie con «Salva»' : 'Nessun documento';
    docBtn.textContent = has ? 'Sostituisci' : 'Carica';
    docOpen.hidden = !(bill?.file_path && !dropFile && !newFile);
    docDrop.hidden = !has;
  }
  docPick.addEventListener('change', () => {
    const f = docPick.files[0];
    docPick.value = '';
    if (!f) return;
    const bad = DOC.docError(f);
    if (bad) { say('File non usato: ' + bad + '.', true); return; }
    newFile = f;
    dropFile = false;
    paintDoc();
  });
  paintDoc();

  let parsedNote = '';
  if (parsed) {
    if (parsed.scanned) parsedNote = 'Il PDF non contiene testo (è una scansione): scrivi tu i dati.';
    else if (parsed.failed) parsedNote = 'Non sono riuscito a leggere il PDF (' + parsed.failed + '): scrivi tu i dati.';
    else if (!parsed.found.length) parsedNote = 'Non ho riconosciuto questa bolletta: scrivi tu i dati.';
    else parsedNote = 'Letti dal PDF: ' + parsed.found.filter((k) => PARSED_LABELS[k]).map((k) => PARSED_LABELS[k]).filter((v, i, a) => a.indexOf(v) === i).join(', ') + '. Controlla tutto prima di salvare.';
  }

  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const save = h('button', { type: 'submit' }, 'Salva');
  const dlg = h('dialog', { class: 'sheet wide' },
    h('form', { method: 'dialog', novalidate: true },
      h('h2', null, bill ? 'Modifica bolletta' : 'Nuova bolletta'),
      parsedNote ? h('p', { class: parsed?.found?.length ? 'hint' : 'form-error' }, parsedNote) : '',
      parsed?.text ? pdfTextBox(parsed.text) : '',
      h('div', { class: 'home-form-grid' },
        field('Tipo', type, 'hb-type'),
        field('Fornitore', supplier, 'hb-supplier'),
        field('Numero fattura', invoice, 'hb-invoice'),
        field('Data di emissione', issue, 'hb-issue'),
        h('div', { class: 'field' }, h('label', { for: 'hb-from' }, 'Periodo: dal'), from),
        h('div', { class: 'field' }, h('label', { for: 'hb-to' }, 'al'), to),
        consField),
      heatBox,
      h('div', { class: 'home-form-grid' },
        amountField, extraField,
        field('Scadenza (esce dal conto quel giorno)', due, 'hb-due'),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Pagata con'), channel.el),
        h('div', { class: 'field wide' }, h('label', { for: 'hb-note' }, 'Note (facoltative)'), note)),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Documento'),
        h('div', { class: 'home-doc' }, docName, docOpen, docBtn, docDrop, docPick)),
      error,
      h('div', { class: 'actions' }, save,
        h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.addEventListener('close', () => dlg.remove());
  sync();

  dlg.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = { bill_type: type.value, supplier: supplier.value, invoice_number: invoice.value, issue_date: issue.value,
      period_from: from.value, period_to: to.value, consumption: consumption.value, amount: amount.value, extra_amount: extra.value,
      due_date: due.value, channel: channel.get(), note: note.value, building_smc: bSmc.value, building_amount: bAmount.value, kwh_per_smc: factor.value, rounding: rounding.value };
    const { row, errors } = M.validateBill(input);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    save.disabled = true;
    error.hidden = true;
    let uploaded = null;
    try {
      if (newFile) uploaded = await DOC.uploadDoc(newFile);
      if (uploaded || dropFile) row.file_path = uploaded;
      if (bill) await rows(sb.from('home_bills').update(row).eq('id', bill.id));
      else await rows(sb.from('home_bills').insert(row));
      if (bill?.file_path && (uploaded || dropFile)) await DOC.removeDocs([bill.file_path]);
      remember('bolletta.tipo', row.bill_type);
      dlg.close();
      say(bill ? 'Bolletta modificata.' : 'Bolletta salvata.');
      await reload();
    } catch (e) {
      if (uploaded) await DOC.removeDocs([uploaded]);
      error.textContent = 'Bolletta non salvata: ' + e.message + (e.message.includes('.') ? '' : '.') + SQL_HINT;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
  document.body.append(dlg);
  dlg.showModal();
}

async function removeBill(b) {
  const ok = await confirmBox({ title: 'Eliminare la bolletta?', ok: 'Elimina', danger: true,
    lines: [`${M.billType(b.bill_type).label}${b.supplier ? ' · ' + b.supplier : ''} · scadenza ${fmtDate(b.due_date)} · ${fmtEuro(M.billAmount(b, S.data.readings))}`,
            b.file_path ? 'Si elimina anche il documento caricato.' : ''].filter(Boolean) });
  if (!ok) return;
  try {
    await rows(sb.from('home_bills').delete().eq('id', b.id));
    if (b.file_path) await DOC.removeDocs([b.file_path]);
    say('Bolletta eliminata.');
    await reload();
  } catch (e) {
    say('Bolletta non eliminata: ' + e.message + '.', true);
  }
}

// Letture del riscaldamento condominiale: a fine mese i kWh del contatore; consumo = differenza con la precedente
function readingsCard() {
  const list = [...S.data.readings].sort((a, b) => a.reading_date.localeCompare(b.reading_date));
  const date = h('input', { id: 'hr-date', type: 'date', value: M.endOfPrevMonth(S.today) });
  const kwh = h('input', { id: 'hr-kwh', inputmode: 'decimal', autocomplete: 'off', placeholder: 'ad esempio 12.345' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const form = h('form', { class: 'home-reading-form', novalidate: true },
    field('Data della lettura', date, 'hr-date'),
    h('div', { class: 'field' }, h('label', { for: 'hr-kwh' }, 'Lettura'), h('div', { class: 'with-unit' }, kwh, h('span', { class: 'unit' }, 'kWh'))),
    h('div', { class: 'field' }, h('button', { type: 'submit' }, 'Salva la lettura')));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const { row, errors } = M.validateReading({ reading_date: date.value, kwh: kwh.value }, S.data.readings);
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    try {
      await rows(sb.from('home_readings').insert(row));
      say('Lettura salvata.');
      await reload();
    } catch (e) {
      error.textContent = 'Lettura non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
    }
  });
  const rowsOut = list.map((r, i) => {
    const prev = list[i - 1];
    const d = prev ? Number(r.kwh) - Number(prev.kwh) : null;
    return { r, d };
  }).reverse();
  return h('section', { class: 'card home-readings' },
    h('h2', null, 'Letture del riscaldamento'),
    h('p', { class: 'hint' }, `Ogni fine mese i kWh del contatore del riscaldamento e dell'acqua calda. Smc = kWh ÷ ${fmtQty(M.KWH_PER_SMC)}.`),
    form, error,
    rowsOut.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'list home-list' },
      h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', { class: 'num' }, 'Lettura'), h('th', { class: 'num' }, 'Consumo'), h('th', { class: 'num' }, 'Smc'), h('th', null, ''))),
      h('tbody', null, rowsOut.map(({ r, d }) => h('tr', null,
        h('td', null, fmtDate(r.reading_date)),
        h('td', { class: 'num' }, fmtQty(r.kwh) + ' kWh'),
        h('td', { class: 'num' }, d == null ? '—' : fmtQty(d) + ' kWh'),
        h('td', { class: 'num' }, d == null ? '—' : fmtQty(d / M.KWH_PER_SMC, 2)),
        h('td', { class: 'act' }, h('button', { type: 'button', class: 'icon-btn', title: 'Elimina', 'aria-label': 'Elimina la lettura', onclick: () => removeReading(r) }, '✕')))))))
      : h('p', { class: 'muted' }, 'Nessuna lettura.'));
}

async function removeReading(r) {
  const ok = await confirmBox({ title: 'Eliminare la lettura?', ok: 'Elimina', danger: true,
    lines: [`${fmtDate(r.reading_date)} · ${fmtQty(r.kwh)} kWh`, 'Le quote del riscaldamento che la usano si ricalcolano.'] });
  if (!ok) return;
  try {
    await rows(sb.from('home_readings').delete().eq('id', r.id));
    say('Lettura eliminata.');
    await reload();
  } catch (e) {
    say('Lettura non eliminata: ' + e.message + '.', true);
  }
}

// Testo letto dal PDF, chiuso: serve quando un dato non viene riconosciuto (si copia e si manda per sistemare le regole)
function pdfTextBox(text) {
  const area = h('textarea', { readonly: true, rows: 8, 'aria-label': 'Testo letto dal PDF' });
  area.value = text;
  const copy = h('button', { type: 'button', class: 'quiet small', onclick: async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copiato'; }
    catch { area.select(); copy.textContent = 'Selezionato: copialo con Ctrl+C'; }
  } }, 'Copia il testo');
  return h('details', { class: 'home-pdftext' }, h('summary', null, 'Testo letto dal PDF'), area, h('div', null, copy));
}
