// Interessi (voce del menu): stima degli interessi attivi di un conto remunerato, giorno per giorno,
// con tassi per periodo, imposte al 26% e liquidazione il 1° del mese dopo. La stima netta alimenta il
// budget della voce degli interessi (su richiesta, con conferma). Regole in js/interest-model.js.
import { sb, rows } from '../db.js';
import { h, say, busy, confirmBox, noYear, alertsMark } from '../ui.js';
import { loadYear, yearList, pickYear, loadProvisional } from '../data.js';
import { computeBudget } from '../engine/year.js';
import { GROUPS, sortByOrder } from '../settings-model.js';
import { interestPlan, interestBudgetChanges, validateRates, liquidationEntry, TAX_RATE } from '../interest-model.js';
import { MONTHS, fmtAmount, fmtDay, parseAmount, isoDate, round2 } from '../format.js';

let S = null;

export async function render(root, { session, params }) {
  const years = await yearList();
  if (!years.length) return noYear(root, 'Interessi');
  const year = pickYear(years, params[0], +isoDate().slice(0, 4));
  const [data, provisional] = await Promise.all([loadYear(year), loadProvisional(year)]);
  let settings, rates;
  try {
    [settings, rates] = await Promise.all([
      rows(sb.from('interest_accounts').select('account_id, income_account_id')),
      rows(sb.from('interest_rates').select('id, account_id, valid_from, valid_to, rate').order('valid_from'))
    ]);
  } catch (e) {
    root.replaceChildren(h('div', { class: 'narrow' }, h('h1', null, 'Interessi'),
      h('p', null, 'Mancano le tabelle degli interessi nel database: esegui nel SQL Editor di Supabase la parte ' +
        '«interest_accounts» e «interest_rates» di contabilita_schema.sql, poi ricarica la pagina.'),
      h('p', { class: 'hint' }, 'Dettaglio: ' + e.message)));
    return;
  }
  const patrimonial = data.accounts.filter((a) => a.type === 'patrimoniale');
  const account = patrimonial.find((a) => a.id === params[1])
    ?? patrimonial.find((a) => a.id === settings[0]?.account_id)
    ?? sortByOrder(patrimonial.filter((a) => a.grp === 'disponibilita'))[0] ?? patrimonial[0];
  const next = years.includes(year + 1) ? await loadNextJanuary(year + 1, account) : null;
  S = { root, session, years, data, provisional, settings, rates, account, next, open: new Set() };
  compute();
  draw();
}

// Gennaio dell'anno dopo (se è già stato creato): lì si liquidano gli interessi di dicembre.
// Mese chiuso, budget delle voci e movimenti in entrata sul conto (registrati e provvisori).
async function loadNextJanuary(year, account) {
  const [months, budget, entries] = await Promise.all([
    rows(sb.from('months').select('month, closed').eq('year', year).eq('month', 1)),
    rows(sb.from('budget_accounts').select('account_id, amount').eq('year', year).eq('month', 1)),
    rows(sb.from('entries').select('credit_account_id, amount').eq('debit_account_id', account.id)
      .gte('entry_date', `${year}-01-01`).lt('entry_date', `${year}-02-01`))
  ]);
  return { year, closed: Boolean(months[0]?.closed), budget, entries };
}

const href = (year, account) => '#/interessi/' + year + '/' + encodeURIComponent(account.id);

function compute() {
  const { data, account } = S;
  const incomeId = S.settings.find((s) => s.account_id === account.id)?.income_account_id;
  S.income = data.accounts.find((a) => a.id === incomeId) ?? null;
  S.budget = computeBudget(data);
  S.accountRates = S.rates.filter((r) => r.account_id === account.id);
  const nextJanuary = S.next && S.income ? {
    closed: S.next.closed,
    budget: Number(S.next.budget.find((b) => b.account_id === S.income.id)?.amount ?? 0),
    registered: round2(S.next.entries.filter((e) => e.credit_account_id === S.income.id).reduce((t, e) => t + Number(e.amount), 0))
  } : null;
  S.plan = interestPlan({
    year: data.year, account, income: S.income, opening: data.openings[account.id] ?? 0,
    entries: [...data.entries.map((e) => ({ ...e, provisional: false })), ...S.provisional.map((e) => ({ ...e, provisional: true }))],
    causali: data.causali, budget: S.budget, rates: S.accountRates, today: isoDate(), nextJanuary
  });
  const current = S.income ? S.budget.econ.get(S.income.id) ?? new Array(12).fill(0) : null;
  S.current = current;
  S.changes = S.income ? interestBudgetChanges(S.plan, current, new Set(data.months.filter((m) => m.closed).map((m) => m.month))) : [];
}

function draw() {
  const { data, account } = S;
  const picker = h('select', { 'aria-label': 'Conto' },
    GROUPS.map((g) => {
      const list = sortByOrder(data.accounts.filter((a) => a.type === 'patrimoniale' && a.grp === g.value));
      return list.length ? h('optgroup', { label: g.label },
        list.map((a) => h('option', { value: a.id, selected: a.id === account.id }, a.name))) : null;
    }));
  picker.addEventListener('change', () => { location.hash = href(data.year, { id: picker.value }); });

  S.root.replaceChildren(h('div', { class: 'dash interest' },
    h('div', { class: 'budget-head' },
      h('h1', null, 'Interessi'),
      alertsMark(S.plan.warnings.map((w) => h('li', { class: 'warn' }, w))),
      S.years.length > 1 && h('nav', { class: 'tabs', 'aria-label': 'Anni' },
        S.years.map((y) => h('a', { href: href(y, account), 'aria-current': y === data.year ? 'page' : null }, y))),
      picker),
    h('div', { class: 'dash-cols' },
      h('section', { class: 'card', 'aria-labelledby': 'int-set' }, settingsCard()),
      h('section', { class: 'card', 'aria-labelledby': 'int-sum' }, summaryCard())),
    h('section', { class: 'card', 'aria-labelledby': 'int-months' }, monthsCard())));
}

// ---------------------------------------------------------------------
// Voce degli interessi e tassi per periodo
// ---------------------------------------------------------------------

function settingsCard() {
  const { data, account } = S;
  const incomes = sortByOrder(data.accounts.filter((a) => a.type === 'economico' && a.kind === 'ricavo'));
  const voce = h('select', { id: 'int-voce' },
    h('option', { value: '' }, 'Scegli la voce'),
    incomes.map((a) => h('option', { value: a.id, selected: a.id === S.income?.id }, a.name)));
  voce.addEventListener('change', async () => {
    try {
      await rows(sb.from('interest_accounts').upsert({ user_id: S.session.user.id, account_id: account.id,
        income_account_id: voce.value || null }, { onConflict: 'user_id,account_id' }));
      S.settings = S.settings.filter((s) => s.account_id !== account.id)
        .concat({ account_id: account.id, income_account_id: voce.value || null });
      compute();
      draw();
      say('Voce degli interessi salvata.');
    } catch (e) {
      say('Salvataggio della voce non riuscito: ' + e.message + '.', true);
    }
  });

  const body = h('tbody');
  const list = [...S.accountRates];
  const addRow = (r) => body.append(rateRow(r));
  list.forEach(addRow);
  const add = h('button', { type: 'button', class: 'quiet small' }, '+ Tasso');
  add.addEventListener('click', () => {
    const last = S.accountRates.at(-1);
    addRow({ id: null, account_id: account.id, valid_from: last?.valid_to ? nextDay(last.valid_to) : '', valid_to: null, rate: '' });
    body.lastElementChild.querySelector('input')?.focus();
  });

  return [
    h('h2', { id: 'int-set' }, 'Voce e tassi'),
    h('div', { class: 'field' }, h('label', { for: 'int-voce' }, 'Voce degli interessi (al netto delle imposte)'), voce),
    // senza scorrimento orizzontale: colonne fisse, i campi si adattano (deciso con Mattia)
    h('div', { class: 'table-wrap rates-wrap' }, h('table', { class: 'list rates' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Dal'), h('th', { scope: 'col' }, 'Al'),
        h('th', { scope: 'col', class: 'num rate' }, 'Tasso %'), h('th', { scope: 'col', class: 'act' }, h('span', { class: 'sr-only' }, 'Elimina')))),
      body)),
    h('div', { class: 'actions tight' }, add)
  ];
}

const nextDay = (iso) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
// Icona del cestino: simbolo SVG di index.html
function trashIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-cestino');
  svg.append(use);
  return svg;
}
const fmtRate = (v) => (v === '' || v == null ? '' : Number(v).toLocaleString('it-IT', { maximumFractionDigits: 4 }));

// Una riga dei tassi: si salva da sola quando i campi sono validi; "al" vuoto = in corso
function rateRow(r) {
  const from = h('input', { type: 'date', value: r.valid_from || '', 'aria-label': 'Dal' });
  const to = h('input', { type: 'date', value: r.valid_to || '', 'aria-label': 'Al (vuoto = in corso)' });
  const rate = h('input', { class: 'amount', inputmode: 'decimal', autocomplete: 'off', value: fmtRate(r.rate), 'aria-label': 'Tasso lordo %' });
  const del = h('button', { type: 'button', class: 'icon-del', title: 'Elimina', 'aria-label': 'Elimina il tasso' }, trashIcon());
  const tr = h('tr', null, h('td', null, from), h('td', null, to), h('td', { class: 'num' }, rate), h('td', { class: 'act' }, del));

  const save = async () => {
    if (!from.value || rate.value.trim() === '') return;   // riga ancora da completare
    const value = parseAmount(rate.value.replace('%', ''));
    const row = { ...r, valid_from: from.value, valid_to: to.value || null, rate: Number.isFinite(value) ? value : '' };
    const others = S.rates.filter((x) => x.account_id === S.account.id && x.id !== r.id);
    const errors = validateRates([...others, row]);
    if (errors.length) { say(errors[0], true); return; }
    try {
      const payload = { user_id: S.session.user.id, account_id: S.account.id, valid_from: row.valid_from,
                        valid_to: row.valid_to, rate: row.rate };
      const saved = r.id
        ? await rows(sb.from('interest_rates').update(payload).eq('id', r.id).select('id, account_id, valid_from, valid_to, rate'))
        : await rows(sb.from('interest_rates').insert(payload).select('id, account_id, valid_from, valid_to, rate'));
      S.rates = S.rates.filter((x) => x.id !== r.id).concat(saved).sort((a, b) => a.valid_from.localeCompare(b.valid_from));
      compute();
      draw();
      say('Tasso salvato: interessi ricalcolati.');
    } catch (e) {
      say('Salvataggio del tasso non riuscito: ' + e.message + '.', true);
    }
  };
  for (const el of [from, to, rate]) el.addEventListener('change', save);

  del.addEventListener('click', async () => {
    if (!r.id) { tr.remove(); return; }
    const ok = await confirmBox({ title: 'Eliminare questo tasso?', ok: 'Elimina', danger: true,
      lines: [`Dal ${r.valid_from}${r.valid_to ? ' al ' + r.valid_to : ' (in corso)'}: ${fmtRate(r.rate)}%.`] });
    if (!ok) return;
    busy(del, 'Eliminazione del tasso', async () => {
      await rows(sb.from('interest_rates').delete().eq('id', r.id));
      S.rates = S.rates.filter((x) => x.id !== r.id);
      compute();
      draw();
      say('Tasso eliminato: interessi ricalcolati.');
    });
  });
  return tr;
}

// ---------------------------------------------------------------------
// Riepilogo dell'anno e scrittura del budget
// ---------------------------------------------------------------------

function summaryCard() {
  const ms = S.plan.months;
  const sum = (k) => round2(ms.reduce((t, x) => t + (x[k] ?? 0), 0));
  const write = h('button', { type: 'button', disabled: !S.changes.length },
    S.changes.length ? `Scrivi nel budget (${S.changes.length} ${S.changes.length === 1 ? 'mese' : 'mesi'})` : 'Budget già allineato');
  write.addEventListener('click', () => writeBudget(write));
  const line = (label, v) => h('tr', null, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, fmtAmount(v)));
  return [
    h('h2', { id: 'int-sum' }, 'Anno'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'list' }, h('tbody', null,
      line('Interessi lordi maturati', sum('gross')),
      line(`Imposte (${Math.round(TAX_RATE * 100)}%)`, sum('tax')),
      line('Interessi netti', sum('net')),
      line('Già liquidati (registrati)', sum('paid')),
      line('Arrotondamenti', sum('rounding'))))),
    S.income && h('div', { class: 'actions tight' }, write)
  ];
}

async function writeBudget(button) {
  const { data } = S;
  const shown = S.changes.map((c) => `${MONTHS[c.month - 1]}${c.year !== data.year ? ' ' + c.year : ''}: ` +
    `${fmtAmount(c.from)} → ${fmtAmount(c.to)}`);
  const ok = await confirmBox({ title: `Scrivere il budget di «${S.income.name}»?`, ok: 'Scrivi nel budget',
    lines: ['Nel mese della liquidazione va la stima netta degli interessi del mese prima:', ...shown,
            'Mesi chiusi e liquidazioni già registrate restano come sono. Gli imprevisti dei mesi aperti si ricalcolano.'] });
  if (!ok) return;
  busy(button, 'Scrittura del budget', async () => {
    const list = S.changes.map((c) => ({ user_id: S.session.user.id, year: c.year, month: c.month,
                                         account_id: S.income.id, amount: c.to }));
    await rows(sb.from('budget_accounts').upsert(list, { onConflict: 'user_id,year,month,account_id' }));
    for (const c of list) {
      if (c.year !== data.year) {   // gennaio dell'anno dopo
        S.next.budget = S.next.budget.filter((b) => b.account_id !== c.account_id).concat({ account_id: c.account_id, amount: c.amount });
        continue;
      }
      const i = data.budgetAccounts.findIndex((x) => x.month === c.month && x.account_id === c.account_id);
      if (i >= 0) data.budgetAccounts[i] = { ...data.budgetAccounts[i], amount: c.amount };
      else data.budgetAccounts.push({ month: c.month, account_id: c.account_id, amount: c.amount });
    }
    compute();
    draw();
    say(`Budget di «${S.income.name}» aggiornato in ${list.length} ${list.length === 1 ? 'mese' : 'mesi'}.`);
  });
}

// ---------------------------------------------------------------------
// Mese per mese, con i movimenti del mese a richiesta
// ---------------------------------------------------------------------

function monthsCard() {
  const cols = 11;
  const body = [];
  for (const x of S.plan.months) {
    const m = x.month - 1;
    const open = S.open.has(m);
    const toggle = h('button', { type: 'button', class: 'link-plain', 'aria-expanded': String(open),
                                 title: open ? 'Nascondi i movimenti' : 'Mostra i movimenti e il saldo giorno per giorno' },
      (open ? '▾ ' : '▸ ') + MONTHS[m]);
    toggle.addEventListener('click', () => { if (open) S.open.delete(m); else S.open.add(m); draw(); });
    // budget della voce nel mese della liquidazione (dicembre: gennaio dell'anno dopo, se esiste)
    const liq = m < 11 ? { year: S.data.year, month: m + 2 } : { year: S.data.year + 1, month: 1 };
    const budgetNext = m < 11 ? S.current?.[m + 1] ?? null : S.plan.nextJanuary?.budget ?? null;
    const differs = S.changes.some((c) => c.year === liq.year && c.month === liq.month);
    body.push(h('tr', null,
      h('th', { scope: 'row' }, toggle),
      num(x.avgBalance), num(x.budgetIn || null), num(x.budgetOut ? -x.budgetOut : null),
      num(x.gross), num(x.tax ? -x.tax : 0), num(x.net, 'strong'),
      h('td', null, fmtDay(x.liquidation)),
      registerCell(x), num(x.rounding, x.rounding ? 'warn' : ''),
      h('td', { class: 'num' + (differs ? ' warn' : ''), title: differs ? 'Diverso dalla stima: «Scrivi nel budget» lo allinea' : null },
        budgetNext == null ? '–' : fmtAmount(budgetNext))));
    if (open) body.push(h('tr', { class: 'detail' }, h('td', { colspan: cols }, dayList(m))));
  }
  return [
    h('h2', { id: 'int-months' }, 'Mese per mese'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'list int-months' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, 'Mese'), h('th', { scope: 'col', class: 'num' }, 'Saldo medio'),
        h('th', { scope: 'col', class: 'num' }, 'Entrate a budget'), h('th', { scope: 'col', class: 'num' }, 'Uscite a budget'),
        h('th', { scope: 'col', class: 'num' }, 'Lordi'), h('th', { scope: 'col', class: 'num' }, 'Imposte'),
        h('th', { scope: 'col', class: 'num' }, 'Netti stimati'), h('th', { scope: 'col' }, 'Liquidazione'),
        h('th', { scope: 'col', class: 'num' }, 'Liquidati'), h('th', { scope: 'col', class: 'num' }, 'Arrotond.'),
        h('th', { scope: 'col', class: 'num', title: 'Budget della voce degli interessi nel mese della liquidazione' }, 'Budget voce'))),
      h('tbody', null, body)))
  ];
}

function num(v, cls = '') {
  return h('td', { class: ('num ' + cls).trim() + (v < 0 ? ' neg' : '') }, v == null ? '–' : fmtAmount(v));
}

// Movimenti del mese giorno per giorno, con il saldo di fine giornata e il tasso
function dayList(m) {
  const days = S.plan.days.filter((d) => +d.date.slice(5, 7) - 1 === m && d.flows.length);
  if (!days.length) return h('p', { class: 'hint' }, 'Nessun movimento nel mese: il saldo resta quello del mese prima.');
  const kind = { reale: 'registrato', provvisorio: 'provvisorio', budget: 'a budget', interessi: 'registrato', stima: 'stima' };
  return h('table', { class: 'list days' },
    h('thead', null, h('tr', null, h('th', null, 'Giorno'), h('th', null, 'Movimento'), h('th', null, 'Tipo'),
      h('th', { class: 'num' }, 'Importo'), h('th', { class: 'num' }, 'Saldo'), h('th', { class: 'num' }, 'Tasso'))),
    h('tbody', null, days.flatMap((d) => d.flows.map((f, i) => h('tr', { class: f.kind },
      h('td', null, i ? '' : fmtDay(d.date)),
      // la voce o il conto di contropartita dice più della causale
      h('td', null, S.data.accounts.find((a) => a.id === f.other)?.name ?? f.label, f.note ? ' · ' + f.note : ''),
      h('td', null, kind[f.kind]),
      h('td', { class: 'num' + (f.amount < 0 ? ' neg' : '') }, fmtAmount(f.amount)),
      h('td', { class: 'num' }, i === d.flows.length - 1 ? fmtAmount(d.balance) : ''),
      h('td', { class: 'num' }, i === d.flows.length - 1 && d.rate != null ? fmtRate(d.rate) + '%' : ''))))));
}

// Colonna «Liquidati»: l'importo registrato oppure, se la liquidazione è arrivata e manca, «Registra»,
// che crea nel Giornale il movimento provvisorio con la stima netta (da confermare o correggere quando
// arriva l'accredito vero). Dicembre si liquida a gennaio dell'anno dopo: solo se quell'anno esiste.
function registerCell(x) {
  if (x.paid != null) return num(x.paid);
  if (x.month === 12 && !S.next) return num(null);
  const r = liquidationEntry({ month: x, account: S.account, income: S.income, causali: S.data.causali,
                               today: isoDate(), label: 'di ' + MONTHS[x.month - 1] });
  if (!r) return num(null);
  if (r.error) return h('td', { class: 'num warn', title: r.error }, '!');
  const b = h('button', { type: 'button', class: 'link-plain',
                          title: `Registra nel Giornale la liquidazione del ${fmtDay(r.entry.entry_date)} come provvisoria: ${fmtAmount(r.entry.amount)}` },
    'Registra');
  b.addEventListener('click', () => busy(b, 'Registrazione', async () => {
    await rows(sb.from('entries').insert({ ...r.entry, user_id: S.session.user.id }).select('id'));
    say(`Liquidazione di ${MONTHS[x.month - 1]} registrata come provvisoria: confermala nel Giornale quando arriva l'accredito.`);
    await render(S.root, { session: S.session, params: [String(S.data.year), S.account.id] });
  }));
  return h('td', { class: 'num' }, b);
}
