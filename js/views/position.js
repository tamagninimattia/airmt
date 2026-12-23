// Situazione patrimoniale: saldi di fine mese di tutti i conti patrimoniali, posizione e quadratura
import { h, noYear, alertsMark, say } from '../ui.js';
import { loadYear, yearList, pickYear, loadProvisional } from '../data.js';
import { computeActual, computeBudget } from '../engine/year.js';
import { currentMonth, provisionalMarks } from '../budget-model.js';
import { positionRows, negativeBudgets } from '../accounts-model.js';
import { loadExpanded, saveExpanded, readGrid, fitToWindow } from '../grid.js';
import { MONTHS, isoDate, fmtEuro, fmtDay } from '../format.js';
import { sb, rows, rowsAll } from '../db.js';
import { dossierMismatches, dossierMatch, linkOf, airtmEntries, costLedger } from '../eureka-link-model.js';

let S = null;

export async function render(root, { params }) {
  const years = await yearList();
  if (!years.length) return noYear(root, 'Situazione patrimoniale');
  const year = pickYear(years, params[0], +isoDate().slice(0, 4));
  // i movimenti provvisori non sono nei dati dell'anno: si leggono a parte, solo per il Progr. a richiesta
  const [data, provisional, eureka] = await Promise.all([loadYear(year), loadProvisional(year), loadEureka()]);
  const cur = currentMonth(data.months);
  S = { root, years, data, cur, provisional, eureka,
        result: { actual: computeActual(data), budget: computeBudget(data) },
        withProv: computeActual({ ...data, entries: [...data.entries, ...provisional] }),
        showProv: loadShowProv(),
        showZero: false,
        expanded: loadExpanded(year, cur) };
  draw();
}

// Movimenti di Eureka dei dossier collegati ad AirTM, per la quadratura del Dossier titoli. Se le tabelle
// non rispondono (o mancano le colonne del collegamento) il controllo semplicemente non c'è.
async function loadEureka() {
  try {
    // tutte le colonne: servono anche il collegamento e entry_id per l'incrocio dei movimenti
    const dossiers = await rowsAll(() => sb.from('dossier').select('*').order('id'));
    if (!dossiers.some((d) => d.airtm_account_id)) return null;
    const [acquisti, vendite] = await Promise.all([
      rowsAll(() => sb.from('acquisti').select('*').order('id')),
      rowsAll(() => sb.from('vendite').select('*').order('id'))]);
    return { dossiers, acquisti, vendite };
  } catch (e) {
    console.warn('Eureka non disponibile per la quadratura del Dossier titoli', e);
    return null;
  }
}

// Saldo del Dossier titoli a fine mese contro capitale investito di Eureka alla stessa data (deciso con
// Mattia): mese di oggi per l'anno in corso, dicembre per quelli passati, niente per quelli futuri
function dossierChecks(data, actual, eureka) {
  if (!eureka) return [];
  const today = isoDate();
  const y = +today.slice(0, 4);
  if (data.year > y) return [];
  const m = data.year === y ? +today.slice(5, 7) - 1 : 11;
  const until = new Date(Date.UTC(data.year, m + 1, 0)).toISOString().slice(0, 10);
  const balances = new Map([...actual.closing].map(([id, s]) => [id, s[m]]));
  return dossierMismatches(eureka.dossiers, eureka.acquisti, eureka.vendite, until, balances)
    .map((x) => ({ ...x, month: m, account: data.accounts.find((a) => a.id === x.account_id) }))
    .filter((x) => x.account);
}

// La scelta "mostra i provvisori" si ricorda nel browser
function loadShowProv() {
  try { return localStorage.getItem('patrimonio.provvisori') === '1'; } catch { return false; }
}
function saveShowProv(on) {
  try { localStorage.setItem('patrimonio.provvisori', on ? '1' : '0'); } catch { /* ignorato */ }
}

function draw() {
  const { data, result } = S;
  const closed = new Set(data.months.filter((m) => m.closed).map((m) => m.month - 1));
  const href = (a) => '#/partitario/' + data.year + '/' + encodeURIComponent(a.id);
  // con i provvisori cambia solo il Progr. (in lilla dove cambia); controlli e quadrature restano sul confermato
  // righe a zero tutto l'anno nascoste, salvo «Mostra anche le righe a zero»; per il confronto con i
  // provvisori le righe confermate ci sono tutte
  const opts = { hrefFor: href, showZero: S.showZero };
  const confirmedRows = positionRows(data, result, S.showProv ? { hrefFor: href } : opts);
  const rows = S.showProv ? positionRows(data, { ...result, actual: S.withProv }, opts) : confirmedRows;
  const marks = S.showProv ? provisionalMarks(rows, confirmedRows) : null;
  const negatives = negativeBudgets(data, result.budget);
  const dossier = dossierChecks(data, result.actual, S.eureka);
  const grid = readGrid({ rows, expanded: S.expanded, cur: S.cur, closed, label: 'Conto', marks,
    onToggle: (m) => {
      if (S.expanded.has(m)) S.expanded.delete(m); else S.expanded.add(m);
      saveExpanded(data.year, S.expanded);
      draw();
    } });

  const prov = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: S.showProv });
  prov.addEventListener('change', () => { S.showProv = prov.checked; saveShowProv(prov.checked); draw(); });
  const showZero = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: S.showZero });
  showZero.addEventListener('change', () => { S.showZero = showZero.checked; draw(); });

  const months = (s) => s.map((v, m) => (v !== 0 ? MONTHS[m] : null)).filter(Boolean).join(', ');
  // solo gli avvisi: se è tutto a posto non si vede nulla
  const check = (label, s) => s.some((v) => v !== 0) &&
    h('li', { class: 'warn' }, `${label}: diversa da 0 in ${months(s)}. Controlla i conti economici senza canale e le Var.`);

  S.root.replaceChildren(h('div', { class: 'budget' },
    h('div', { class: 'budget-head' },
      h('h1', null, 'Situazione patrimoniale'),
      alertsMark([
        check('Quadratura del consuntivo', result.actual.quadratura),
        check('Quadratura del budget', result.budget.quadratura),
        // un conto che a budget va sotto zero anche in un solo mese va segnalato
        negatives.map(({ account, months: ms }) => h('li', { class: 'warn' },
          h('a', { href: href(account) }, account.name), ': budget negativo a fine ' +
          (ms.length === 12 ? 'di tutti i mesi' : ms.map((m) => MONTHS[m]).join(', ')) + '.')),
        dossier.map((x) => h('li', { class: 'warn' },
          h('a', { href: href(x.account) }, x.account.name), `: saldo a fine ${MONTHS[x.month]} ${fmtEuro(x.balance)}, ` +
          `capitale investito in Eureka ${fmtEuro(x.capital)}: differenza ${fmtEuro(x.diff)}. `,
          h('button', { type: 'button', class: 'link', onclick: () => openMatch(x) }, 'Incrocia i movimenti')))]),
      S.years.length > 1 && h('nav', { class: 'tabs', 'aria-label': 'Anni' },
        S.years.map((y) => h('a', { href: '#/patrimonio/' + y, 'aria-current': y === data.year ? 'page' : null }, y))),
      h('div', { class: 'head-checks' },
        h('label', { class: 'check' }, showZero, ' Mostra anche le righe a zero'),
        h('label', { class: 'check' }, prov, ` Mostra i movimenti provvisori (${S.provisional.length})`))),
    h('div', { class: 'grid-wrap' }, grid)));
  fitToWindow(S.root.querySelector('.grid-wrap'));
}

// ── Incrocio dei movimenti tra Eureka e il conto in AirTM (deciso con Mattia) ──
// Per il conto della quadratura: movimenti di Eureka e registrazioni di AirTM uno accanto all'altro,
// abbinati da dossierMatch, con l'effetto di ognuno sulla differenza e le azioni per sistemarla.
const MATCH_STATUS = {
  ok: 'abbinati', provvisorio: 'da confermare in AirTM', importo: 'importo diverso',
  'solo-eureka': 'manca in AirTM', 'solo-airtm': 'manca in Eureka'
};
const HOW = { collegata: 'registrazione collegata', 'data e importo': 'stessa data e importo',
              importo: 'stesso importo, data vicina', data: 'stessa data' };

function matchFor(x) {
  const { data, eureka } = S;
  const until = new Date(Date.UTC(data.year, x.month + 1, 0)).toISOString().slice(0, 10);
  const entries = [...data.entries, ...S.provisional.map((e) => ({ ...e, provisional: true }))];
  return dossierMatch({ accountId: x.account_id, dossiers: eureka.dossiers, acquisti: eureka.acquisti,
    vendite: eureka.vendite, entries, year: data.year, until, opening: data.openings[x.account_id] ?? 0 });
}

// dopo una correzione: dati di nuovo, pagina ridisegnata; restituisce il controllo aggiornato del conto
async function reload(accountId) {
  const [data, provisional, eureka] = await Promise.all([loadYear(S.data.year), loadProvisional(S.data.year), loadEureka()]);
  Object.assign(S, { data, provisional, eureka, result: { actual: computeActual(data), budget: computeBudget(data) },
    withProv: computeActual({ ...data, entries: [...data.entries, ...provisional] }) });
  draw();
  return dossierChecks(data, S.result.actual, eureka).find((c) => c.account_id === accountId) ?? null;
}

function openMatch(x) {
  let onlyIssues = true;
  let check = x;
  const body = h('div', { class: 'match-body' });
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const dlg = h('dialog', { class: 'sheet xwide' },
    h('h2', null, 'Incrocio con Eureka: ' + x.account.name), body, err,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi')));
  dlg.addEventListener('close', () => dlg.remove());

  const act = async (button, fn) => {
    button.disabled = true;
    err.hidden = true;
    try {
      const msg = await fn();
      check = await reload(x.account_id);
      if (msg) say(msg);
      paint();
    } catch (e) {
      button.disabled = false;
      err.textContent = 'Non riuscito: ' + (e.message || e) + '.';
      err.hidden = false;
    }
  };
  const confirmEntries = (ids) => rows(sb.from('entries').update({ provisional: false }).in('id', ids));

  // crea in AirTM le registrazioni provvisorie del movimento di Eureka e le collega alla sua riga
  async function create(m) {
    const d = S.eureka.dossiers.find((k) => String(k.id) === String(m.row.dossier_id));
    const link = linkOf(d);
    if (!link) throw new Error('il dossier di Eureka non ha conto titoli e conto di regolamento');
    const saleCost = costLedger(S.eureka.acquisti, S.eureka.vendite).saleCost;
    const want = airtmEntries(m.table, m.row, { link, accounts: S.data.accounts, causali: S.data.causali, saleCost });
    if (want.error) throw new Error(want.error);
    const ids = {};
    if (want.main) ids.entry_id = (await rows(sb.from('entries').insert(want.main).select('id')))[0].id;
    if (want.result) ids.result_entry_id = (await rows(sb.from('entries').insert(want.result).select('id')))[0].id;
    if (Object.keys(ids).length) await rows(sb.from(m.table).update(ids).eq('id', m.row.id));
    return 'Registrazione provvisoria creata in AirTM: confermala nel Giornale quando corrisponde all\'estratto conto.';
  }

  function paint() {
    if (!check) {
      body.replaceChildren(h('p', null, 'Il saldo del conto ora coincide con il capitale investito di Eureka.'));
      return;
    }
    const r = matchFor(check);
    const fix = r.rows.filter((m) => m.status !== 'ok');
    const shown = onlyIssues ? fix : r.rows;
    const rest = Math.round((check.diff - r.total) * 100) / 100;
    const toConfirm = fix.filter((m) => m.status === 'provvisorio').map((m) => m.airtm.entry.id);
    const entryLink = (e) => h('a', { href: '#/giornale/' + e.entry_date.slice(0, 7) + '?modifica=' + encodeURIComponent(e.id),
      onclick: () => dlg.close() }, 'Apri');
    const actions = (m) => [
      m.status === 'provvisorio' && h('button', { type: 'button', class: 'small',
        onclick: (ev) => act(ev.currentTarget, async () => { await confirmEntries([m.airtm.entry.id]); return 'Registrazione confermata.'; }) }, 'Conferma'),
      m.status === 'solo-eureka' && h('button', { type: 'button', class: 'small',
        onclick: (ev) => act(ev.currentTarget, () => create(m.eureka)) }, 'Crea in AirTM'),
      m.airtm && entryLink(m.airtm.entry)];
    const sw = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: onlyIssues });
    sw.addEventListener('change', () => { onlyIssues = sw.checked; paint(); });
    const amountCell = (v) => h('td', { class: 'num' + (v < 0 ? ' neg' : '') }, fmtEuro(v));

    body.replaceChildren(
      h('p', null, `Differenza a fine ${MONTHS[check.month]}: `, h('strong', null, fmtEuro(check.diff)),
        ` (saldo in AirTM ${fmtEuro(check.balance)}, capitale investito in Eureka ${fmtEuro(check.capital)}).`,
        Math.abs(rest) >= 0.01 ? ` Le righe qui sotto ne spiegano ${fmtEuro(r.total)}; ${fmtEuro(rest)} sono arrotondamenti.` : ''),
      h('div', { class: 'head-checks' },
        h('label', { class: 'check' }, sw, ` Solo le righe da sistemare (${fix.length + (r.opening.effect ? 1 : 0)})`),
        toConfirm.length > 1 && h('button', { type: 'button', class: 'small',
          onclick: (ev) => act(ev.currentTarget, async () => { await confirmEntries(toConfirm); return `${toConfirm.length} registrazioni confermate.`; }) },
          `Conferma le ${toConfirm.length} da confermare`)),
      h('div', { class: 'match-wrap' }, h('table', { class: 'list match' },
        h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', null, 'Eureka'), h('th', { class: 'num' }, 'Importo'),
          h('th', null, 'AirTM'), h('th', { class: 'num' }, 'Importo'), h('th', null, 'Esito'),
          h('th', { class: 'num', title: 'Effetto sulla differenza: AirTM confermato − Eureka' }, 'Effetto'), h('th'))),
        h('tbody', null,
          (r.opening.effect || !onlyIssues) && h('tr', null,
            h('td', null, '01/01'), h('td', null, `Capitale al 31/12/${S.data.year - 1}`), amountCell(r.opening.eureka),
            h('td', null, `Saldo iniziale ${S.data.year}`), amountCell(r.opening.airtm),
            h('td', { class: r.opening.effect ? 'warn' : 'muted' }, r.opening.effect ? 'saldo iniziale diverso' : 'abbinati'),
            r.opening.effect ? amountCell(r.opening.effect) : h('td', { class: 'num muted' }, '—'),
            h('td', { class: 'act' }, r.opening.effect ? h('a', { href: '#/apertura/' + S.data.year, onclick: () => dlg.close() }, 'Saldi iniziali') : null)),
          shown.map((m) => h('tr', { class: m.airtm?.provisional ? 'prov' : null },
            h('td', null, fmtDay(m.date)),
            h('td', null, m.eureka ? m.eureka.label : h('span', { class: 'muted' }, '—')),
            m.eureka ? amountCell(m.eureka.amount) : h('td'),
            h('td', null, m.airtm ? [m.airtm.entry.note || h('span', { class: 'muted' }, 'senza note'),
              m.airtm.date !== m.date ? h('span', { class: 'muted' }, ' · ' + fmtDay(m.airtm.date)) : null,
              m.airtm.provisional ? h('span', { class: 'badge prov' }, 'provvisorio') : null] : h('span', { class: 'muted' }, '—')),
            m.airtm ? amountCell(m.airtm.amount) : h('td'),
            h('td', { class: m.status === 'ok' ? 'muted' : 'warn', title: m.how ? 'Abbinati per ' + HOW[m.how] : null }, MATCH_STATUS[m.status]),
            m.effect ? amountCell(m.effect) : h('td', { class: 'num muted' }, '—'),
            h('td', { class: 'act' }, h('span', { class: 'match-act' }, actions(m))))),
          !shown.length && !r.opening.effect && h('tr', null, h('td', { colspan: 8, class: 'muted' }, 'Nessuna riga da sistemare.'))))));
  }
  paint();
  document.body.append(dlg);
  dlg.showModal();
}
