// Giornale: registrazioni del mese con l'Alert di canale, movimenti provvisori e preferiti.
// Pensato per il telefono.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox, promptBox } from '../ui.js';
import * as J from '../journal-model.js';
import { sortByOrder, groupBy } from '../settings-model.js';
import { fmtAmount, fmtDay, parseAmount, isoDate, monthLabel } from '../format.js';

const KIND_GROUPS = [
  { kind: 'costo', label: 'Costi' },
  { kind: 'ricavo', label: 'Ricavi' },
  { kind: 'finanziaria', label: 'Finanziarie' }
];

export async function render(root, { params, query = new URLSearchParams() }) {
  const [accounts, causali, years, months] = await Promise.all([
    rows(sb.from('accounts').select('*')),
    rows(sb.from('causali').select('*')),
    rows(sb.from('years').select('year, status').order('year')),
    rows(sb.from('months').select('year, month, closed'))
  ]);
  const today = isoDate();
  const view = J.parseMonthParam(params[0]) ?? J.defaultMonth(years, months, today);
  if (!view) {
    root.replaceChildren(h('div', { class: 'narrow' },
      h('h1', null, 'Giornale'),
      h('p', null, 'Non hai ancora creato nessun anno. ', h('a', { href: '#/avvio' }, 'Crea il primo anno'), '.')));
    return;
  }

  const ctx = {
    root, view, today, years: years.map((y) => y.year),
    accounts, causali,
    account: (id) => accounts.find((a) => a.id === id),
    causale: (id) => causali.find((c) => c.id === id),
    entries: [], list: h('ul', { class: 'entries' }), summary: h('p', { class: 'alert-summary', hidden: true }),
    matured: h('div', { class: 'alert-summary matured', role: 'status', hidden: true }),
    favorites: [], favGroups: [], groupsReady: false, favList: h('div', { class: 'fav-list' }), favAdd: h('span'),
    showAll: loadShowAll(), search: '',
    form: null
  };

  const closed = months.some((m) => m.year === view.year && m.month === view.month && m.closed);
  ctx.form = entryForm(ctx);

  // due colonne sugli schermi larghi: a sinistra inserimento e registrazioni, a destra i preferiti;
  // sul telefono i preferiti stanno sotto il mese, prima del form
  const favCard = h('section', { class: 'card fav-card', 'aria-labelledby': 'fav-title' },
    h('div', { class: 'fav-head' }, h('h2', { id: 'fav-title' }, 'Preferiti'), ctx.favAdd),
    ctx.favList);
  const side = h('aside', { class: 'journal-side' });
  const left = h('div', { class: 'journal' },
    h('nav', { class: 'month-nav', 'aria-label': 'Mese' },
      h('a', { href: '#/giornale/' + J.monthParam(J.shiftMonth(view, -1)), 'aria-label': 'Mese precedente' }, '‹'),
      h('span', null, monthLabel(view.year, view.month), closed && h('span', { class: 'badge muted' }, 'chiuso')),
      h('a', { href: '#/giornale/' + J.monthParam(J.shiftMonth(view, 1)), 'aria-label': 'Mese successivo' }, '›')),
    ctx.matured,
    ctx.form.el,
    ctx.summary,
    listHead(ctx),
    ctx.list);
  root.replaceChildren(h('div', { class: 'journal-cols' }, left, side));
  const placeFavorites = () => {
    if (WIDE.matches) side.append(favCard);
    else left.insertBefore(favCard, ctx.form.el);
    if (ctx.favLoaded) drawFavorites(ctx);   // aperte/chiuse cambiano tra telefono e schermo largo
  };
  placeFavorites();
  WIDE.onchange = placeFavorites;

  await Promise.all([loadEntries(ctx), loadMatured(ctx), loadFavorites(ctx)]);

  // arrivo dal "+" del Budget: si compila il form e si toglie la richiesta dall'indirizzo,
  // così ricaricando la pagina non si ricompila (replaceState non fa scattare il router)
  if (query.has('modifica')) {
    // arrivo dal Partitario: si apre in modifica la registrazione cliccata
    history.replaceState(null, '', '#/giornale/' + J.monthParam(view));
    const id = query.get('modifica');
    const e = ctx.entries.find((x) => x.id === id)
      ?? (await rows(sb.from('entries_enriched').select('*').eq('id', id)))[0];
    if (e) ctx.form.edit(e);
    else say('Non trovo la registrazione: forse è stata eliminata.', true);
  } else if ([...query.keys()].length) {
    history.replaceState(null, '', '#/giornale/' + J.monthParam(view));
    const p = J.prefillFromQuery(query, accounts, causali);
    if (p) ctx.form.applyPrefill(p);
    else say('Non trovo la voce da registrare: forse è stata eliminata. Compila la registrazione a mano.', true);
  }
}

// La scelta "tutti i mesi" si ricorda nel browser
function loadShowAll() {
  try { return localStorage.getItem('giornale.tutti') === '1'; } catch { return false; }
}
function saveShowAll(on) {
  try { localStorage.setItem('giornale.tutti', on ? '1' : '0'); } catch { /* ignorato */ }
}

// Intestazione dell'elenco: titolo, interruttore "tutti i mesi" e ricerca
function listHead(ctx) {
  const title = h('h2', null);
  const setTitle = () => { title.textContent = ctx.showAll ? 'Tutte le registrazioni' : 'Registrazioni del mese'; };
  setTitle();
  const all = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: ctx.showAll });
  all.addEventListener('change', async () => {
    ctx.showAll = all.checked;
    saveShowAll(all.checked);
    setTitle();
    await loadEntries(ctx);
  });
  const search = h('input', { type: 'search', class: 'entry-search', placeholder: 'Cerca: voce, conto, note, importo…',
                              'aria-label': 'Cerca una registrazione', autocomplete: 'off' });
  search.addEventListener('input', () => { ctx.search = search.value; drawList(ctx); });
  return h('div', { class: 'list-head' },
    h('div', { class: 'list-title' }, title,
      h('label', { class: 'check' }, all, ' Tutti i mesi')),
    search);
}

async function loadEntries(ctx) {
  const ordered = (q) => q.order('entry_date', { ascending: false }).order('created_at', { ascending: false }).order('id');
  if (ctx.showAll) {
    ctx.entries = await rowsAll(() => ordered(sb.from('entries_enriched').select('*')));
  } else {
    const { from, to } = J.monthBounds(ctx.view.year, ctx.view.month);
    ctx.entries = await rows(ordered(sb.from('entries_enriched').select('*').gte('entry_date', from).lt('entry_date', to)));
  }
  drawList(ctx);
}

const entryTitle = (ctx, e) => e.economic_account_name || ctx.causale(e.causale_id)?.description || e.causale_code;
const entrySign = (e) => (e.causale_kind === 'ricavo' ? '+' : e.causale_kind === 'costo' ? '−' : '');

function drawList(ctx) {
  // l'avviso delle Var riguarda sempre il mese in testa, anche quando l'elenco mostra tutti i mesi
  const month = J.monthParam(ctx.view);
  const alerts = ctx.entries.filter((e) => e.channel_alert && e.entry_date.startsWith(month)).length;
  ctx.summary.hidden = !alerts;
  ctx.summary.textContent = alerts === 1
    ? '1 registrazione fuori canale o storno questo mese: ricorda le Var +/- nel Budget.'
    : `${alerts} registrazioni fuori canale o storni questo mese: ricorda le Var +/- nel Budget.`;

  const list = ctx.entries.filter((e) => J.matchEntry(e, ctx.search, ctx));
  if (!list.length) {
    ctx.list.replaceChildren(h('li', { class: 'empty' }, ctx.search.trim() ? 'Nessuna registrazione trovata.'
      : ctx.showAll ? 'Nessuna registrazione.' : 'Nessuna registrazione in questo mese.'));
    return;
  }
  // con tutti i mesi, un'intestazione a ogni cambio di mese (l'elenco va dal più recente)
  let last = null;
  ctx.list.replaceChildren(...list.flatMap((e) => {
    const title = entryTitle(ctx, e);
    const cls = 'entry ' + e.causale_kind + (e.provisional ? ' provisional' : '') +
      (e.id === ctx.form.editingId() ? ' editing' : '');
    const ym = e.entry_date.slice(0, 7);
    const head = ctx.showAll && ym !== last
      ? h('li', { class: 'month-head' }, monthLabel(+ym.slice(0, 4), +ym.slice(5, 7))) : null;
    last = ym;
    return [head, h('li', { class: cls },
      h('button', { type: 'button', class: 'entry-open', 'aria-label': 'Modifica ' + title + ' del ' + fmtDay(e.entry_date) +
                      (e.provisional ? ' (provvisorio)' : ''),
                    onclick: () => ctx.form.edit(e) },
        h('span', { class: 'day' }, fmtDay(e.entry_date)),
        h('span', { class: 'what' },
          h('strong', null, title),
          // sotto la voce la descrizione della causale (senza codice); se il titolo è già la causale, solo le note
          h('small', null, [e.economic_account_name && ctx.causale(e.causale_id)?.description, e.note]
            .filter(Boolean).join(' · '))),
        h('span', { class: 'amt' }, entrySign(e) + fmtAmount(e.amount)),
        e.provisional
          ? h('span', { class: 'badge prov' }, 'provvisorio')
          : e.channel_alert && h('span', { class: 'badge alert' }, 'Alert')),
      // conferma: solo per i provvisori, toglie la spunta "provvisorio" subito, senza aprirlo
      e.provisional && h('button', { type: 'button', class: 'entry-dup entry-ok', title: 'Conferma',
                    'aria-label': 'Conferma ' + title + ' del ' + fmtDay(e.entry_date), onclick: () => ctx.form.confirm(e) },
        icon('i-conferma')),
      // duplica: stessa registrazione come nuova, da modificare prima di registrare
      h('button', { type: 'button', class: 'entry-dup', title: 'Duplica',
                    'aria-label': 'Duplica ' + title + ' del ' + fmtDay(e.entry_date), onclick: () => ctx.form.duplicate(e) },
        icon('i-copia')),
      // elimina direttamente, dopo la conferma
      h('button', { type: 'button', class: 'entry-dup entry-del', title: 'Elimina',
                    'aria-label': 'Elimina ' + title + ' del ' + fmtDay(e.entry_date), onclick: () => ctx.form.remove(e) },
        icon('i-cestino')))].filter(Boolean);
  }));
}

// Movimenti provvisori con data ormai raggiunta, di qualsiasi mese: si aprono in modifica
// per togliere la spunta (o eliminarli)
async function loadMatured(ctx) {
  const list = J.maturedProvisional(await rows(sb.from('entries_enriched').select('*')
    .eq('provisional', true).lte('entry_date', ctx.today).order('entry_date')), ctx.today);
  ctx.matured.hidden = !list.length;
  if (!list.length) return ctx.matured.replaceChildren();
  ctx.matured.replaceChildren(
    h('p', null, list.length === 1
      ? '1 movimento provvisorio è arrivato alla sua data. Aprilo e togli la spunta «Movimento provvisorio» per confermarlo, oppure eliminalo.'
      : `${list.length} movimenti provvisori sono arrivati alla loro data. Aprili e togli la spunta «Movimento provvisorio» per confermarli, oppure eliminali.`),
    h('ul', null, list.map((e) => h('li', null,
      h('button', { type: 'button', class: 'link', onclick: () => ctx.form.edit(e) },
        fmtDay(e.entry_date) + '/' + e.entry_date.slice(0, 4) + ' · ' + entryTitle(ctx, e) + ' · ' + entrySign(e) + fmtAmount(e.amount) + ' €')))));
}

// --- Preferiti ---

async function loadFavorites(ctx) {
  const [favorites, groups] = await Promise.all([
    rows(sb.from('favorites').select('*').order('name')),
    // le categorie arrivano con contabilita_schema.sql: senza la tabella non ce ne sono
    rows(sb.from('favorite_groups').select('*').order('name')).then((g) => { ctx.groupsReady = true; return g; },
                                                                  () => { ctx.groupsReady = false; return []; })
  ]);
  ctx.favorites = J.sortFavorites(favorites);
  ctx.favLoaded = true;
  ctx.favGroups = J.sortFavorites(groups);
  drawFavorites(ctx);
}

// Schermo largo: due colonne, preferiti a destra (stesso limite del CSS)
const WIDE = window.matchMedia('(min-width: 64rem)');

// Categorie aperte o chiuse, ricordate nel browser ('' = Senza categoria). Sugli schermi larghi si
// ricordano le chiuse (di base tutte aperte); sul telefono le aperte (di base tutte chiuse).
const groupStateKey = () => (WIDE.matches ? 'preferiti.chiusi' : 'preferiti.aperti.telefono');
function loadGroupState() {
  try { return new Set(JSON.parse(localStorage.getItem(groupStateKey())) || []); } catch { return new Set(); }
}
function saveGroupState(set) {
  try { localStorage.setItem(groupStateKey(), JSON.stringify([...set])); } catch { /* ignorato */ }
}
const isGroupOpen = (set, key) => (WIDE.matches ? !set.has(key) : set.has(key));

// Disposizione a schermo: per ogni elenco la categoria e i preferiti nell'ordine mostrato
const favLayout = (box) => [...box.querySelectorAll('ul.favs')]
  .map((ul) => ({ groupId: ul.dataset.group || null, ids: [...ul.children].map((li) => li.dataset.id) }));

// Salva posizione e categoria dei preferiti spostati (solo le righe che cambiano)
async function saveFavoriteLayout(ctx, layout) {
  const changes = J.favoriteLayoutChanges(layout, ctx.favorites);
  if (!changes.length) return;
  try {
    await Promise.all(changes.map((x) => {
      const f = ctx.favorites.find((y) => y.id === x.id);
      const rec = { sort_order: x.sort_order };
      if ((f.group_id ?? null) !== x.group_id) rec.group_id = x.group_id;
      return rows(sb.from('favorites').update(rec).eq('id', x.id));
    }));
    for (const x of changes) Object.assign(ctx.favorites.find((f) => f.id === x.id), x);
    ctx.favorites = J.sortFavorites(ctx.favorites);
    drawFavorites(ctx);
  } catch (e) {
    say('Preferiti non spostati: ' + e.message + '. Hai eseguito contabilita_schema.sql?', true);
    await loadFavorites(ctx);
  }
}

// Salva il nuovo ordine delle categorie
async function saveGroupOrder(ctx, ids) {
  const changes = J.orderChanges(ids, ctx.favGroups);
  if (!changes.length) return;
  try {
    await Promise.all(changes.map((x) => rows(sb.from('favorite_groups').update({ sort_order: x.sort_order }).eq('id', x.id))));
    for (const x of changes) ctx.favGroups.find((g) => g.id === x.id).sort_order = x.sort_order;
    ctx.favGroups = J.sortFavorites(ctx.favGroups);
  } catch (e) {
    say('Ordine delle categorie non salvato: ' + e.message + '.', true);
    await loadFavorites(ctx);
  }
}

// Trascinamento con il puntatore: dalla maniglia ⠿ parte subito (anche col dito); col mouse anche da
// tutto il riquadro, ma solo dopo qualche pixel di movimento, così un clic resta un clic. Movimento e
// rilascio si ascoltano sulla pagina (spostando l'elemento il browser smetterebbe di mandarglieli).
// start(ev) prepara e restituisce { move(e), end() }.
function dragFrom(box, ev, start) {
  const pointer = ev.pointerId;
  const x0 = ev.clientX, y0 = ev.clientY;
  let drag = ev.target.closest('.fav-grip, .grp-grip') ? start(ev) : null;
  if (!drag && ev.pointerType !== 'mouse') return;
  document.body.classList.add('sorting');
  const move = (e) => {
    if (e.pointerId !== pointer) return;
    if (!drag) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
      drag = start(ev);
      box.dataset.dragged = '1';   // il clic che segue il rilascio non deve aprire nulla
    }
    drag.move(e);
  };
  const up = (e) => {
    if (e.pointerId !== pointer) return;
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    document.body.classList.remove('sorting');
    drag?.end();
    setTimeout(() => { delete box.dataset.dragged; }, 0);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
}

// Casella più vicina al puntatore tra quelle fissate all'inizio: con le posizioni ferme non rimbalza
const nearest = (slots, e, scrollY0) => {
  const py = e.clientY + window.scrollY - scrollY0;
  const dist = (s) => Math.hypot(s.x - e.clientX, s.y - py);
  return slots.reduce((a, s) => (dist(s) < dist(a) ? s : a));
};
const centerOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

// Preferiti: riordino e cambio di categoria. Ogni elenco ha una casella "in fondo"; le categorie chiuse
// ricevono il preferito sulla loro intestazione.
function sortFavoritesIn(ctx, box) {
  const slotsOf = () => {
    const out = [];
    for (const ul of box.querySelectorAll('ul.favs')) {
      const details = ul.closest('details');
      if (details && !details.open) { out.push({ ul, index: Infinity, ...centerOf(details.querySelector('summary')) }); continue; }
      const items = [...ul.children];
      items.forEach((li, index) => out.push({ ul, index, ...centerOf(li) }));
      const u = ul.getBoundingClientRect();
      if (!items.length) { out.push({ ul, index: 0, ...centerOf(ul) }); continue; }
      // casella dopo l'ultimo: accanto, se l'ultimo è nella colonna di sinistra, altrimenti sotto
      const r = items.at(-1).getBoundingClientRect();
      const left = r.left - u.left < u.width / 4;
      out.push({ ul, index: items.length,
                 x: left ? r.right + r.width / 2 + 8 : u.left + r.width / 2,
                 y: left ? r.top + r.height / 2 : r.bottom + r.height / 2 + 8 });
    }
    return out;
  };
  return (ev) => {
    const li = ev.target.closest('li.fav');
    const before = JSON.stringify(favLayout(box));
    li.classList.add('dragging');
    let slots = slotsOf();
    let scrollY0 = window.scrollY;
    return {
      move(e) {
        const best = nearest(slots, e, scrollY0);
        const others = [...best.ul.children].filter((x) => x !== li);
        const at = others[Math.min(best.index, others.length)] ?? null;
        const changedList = li.parentNode !== best.ul;
        if (changedList || (at !== li.nextSibling && at !== li)) best.ul.insertBefore(li, at);
        if (changedList) { slots = slotsOf(); scrollY0 = window.scrollY; }
      },
      end() {
        li.classList.remove('dragging');
        const after = favLayout(box);
        if (JSON.stringify(after) !== before) saveFavoriteLayout(ctx, after);
      }
    };
  };
}

// Categorie: riordino trascinandone l'intestazione ("Senza categoria" resta sempre in fondo)
function sortGroupsIn(ctx, box) {
  return (ev) => {
    const det = ev.target.closest('details.fav-group');
    const groups = () => [...box.querySelectorAll('details.fav-group[data-group]:not([data-group=""])')];
    const last = box.querySelector('details.fav-group[data-group=""]');
    const before = groups().map((d) => d.dataset.group).join();
    const slots = groups().map((d, index) => ({ index, ...centerOf(d.querySelector('summary')) }));
    const scrollY0 = window.scrollY;
    det.classList.add('dragging');
    return {
      move(e) {
        const best = nearest(slots, e, scrollY0);
        const others = groups().filter((d) => d !== det);
        const at = others[best.index] ?? last;
        if (at !== det.nextSibling && at !== det) box.insertBefore(det, at);
      },
      end() {
        det.classList.remove('dragging');
        const ids = groups().map((d) => d.dataset.group);
        if (ids.join() !== before) saveGroupOrder(ctx, ids);
      }
    };
  };
}

function makeSortable(ctx, box) {
  const favStart = sortFavoritesIn(ctx, box);
  const groupStart = sortGroupsIn(ctx, box);
  box.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('.fav-menu')) return;
    const li = ev.target.closest('li.fav');
    const summary = ev.target.closest('details.fav-group[data-group]:not([data-group=""]) > summary');
    if (!li && !summary) return;
    if (ev.target.closest('.fav-grip, .grp-grip') || ev.pointerType === 'mouse') ev.preventDefault();
    dragFrom(box, ev, li ? favStart : groupStart);
  });
  // dopo un trascinamento il clic di rilascio non compila il form e non apre/chiude la categoria
  box.addEventListener('click', (ev) => {
    if (box.dataset.dragged) { ev.preventDefault(); ev.stopPropagation(); }
  }, true);

  box.addEventListener('keydown', (ev) => {
    const grip = ev.target.closest('.fav-grip, .grp-grip');
    if (!grip || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    const back = ev.key === 'ArrowUp' || ev.key === 'ArrowLeft';
    if (grip.classList.contains('grp-grip')) {
      const det = grip.closest('details');
      const sib = back ? det.previousElementSibling : det.nextElementSibling;
      if (!sib || sib.dataset.group === '') return;
      box.insertBefore(det, back ? sib : sib.nextSibling);
      grip.focus();
      saveGroupOrder(ctx, [...box.querySelectorAll('details.fav-group[data-group]:not([data-group=""])')].map((d) => d.dataset.group));
      return;
    }
    const li = grip.closest('li');
    const sib = back ? li.previousElementSibling : li.nextElementSibling;
    if (!sib) return;
    li.parentNode.insertBefore(li, back ? sib : sib.nextSibling);
    grip.focus();
    saveFavoriteLayout(ctx, favLayout(box));
  });
}

function favoriteDetail(ctx, f) {
  const c = ctx.causale(f.causale_id);
  return [c?.description, f.amount != null && fmtAmount(f.amount) + ' €', f.note].filter(Boolean).join(' · ');
}

function favoriteItem(ctx, f) {
  return h('li', { class: 'fav', 'data-id': f.id },
    h('span', { class: 'fav-grip', tabindex: '0', role: 'button', title: 'Trascina per riordinare o cambiare categoria',
                'aria-label': 'Sposta «' + f.name + '» (frecce per spostare)' }, '⠿'),
    h('button', { type: 'button', class: 'fav-use', title: 'Compila la registrazione con «' + f.name + '»',
                  onclick: () => ctx.form.applyFavorite(f) },
      h('strong', null, f.name),
      h('small', null, favoriteDetail(ctx, f))),
    h('button', { type: 'button', class: 'fav-menu', 'aria-label': 'Rinomina o elimina «' + f.name + '»',
                  onclick: () => manageFavorite(ctx, f) }, '⋯'));
}

// Senza categorie un solo elenco; con le categorie un riquadro espandibile per ognuna, più "Senza categoria"
function drawFavorites(ctx) {
  ctx.favAdd.replaceChildren(h('button', { type: 'button', class: 'quiet small', onclick: () => addFavoriteGroup(ctx) }, '+ Categoria'));
  if (!ctx.favorites.length && !ctx.favGroups.length) {
    ctx.favList.replaceChildren(h('p', { class: 'muted' },
      'Nessun preferito. Compila una registrazione e premi la stella ☆ per salvarla qui.'));
    return;
  }
  const list = (groupId, items) => h('ul', { class: 'favs', 'data-group': groupId ?? '' }, items.map((f) => favoriteItem(ctx, f)));
  const grouped = J.groupFavorites(ctx.favorites, ctx.favGroups);
  const box = h('div', { class: 'fav-groups' });
  if (!ctx.favGroups.length) {
    box.append(list(null, grouped[0].items));
  } else {
    const state = loadGroupState();
    for (const { group, items } of grouped) {
      const key = group?.id ?? '';
      const color = J.FAVORITE_COLORS.some((c) => c.key === group?.color) ? group.color : null;
      const details = h('details', { class: 'fav-group' + (color ? ' cat-' + color : ''), 'data-group': key, open: isGroupOpen(state, key) },
        h('summary', null,
          group && h('span', { class: 'grp-grip', tabindex: '0', role: 'button', title: 'Trascina per riordinare le categorie',
                               'aria-label': 'Sposta la categoria «' + group.name + '» (frecce per spostare)' }, '⠿'),
          h('span', { class: 'fav-group-name' }, group ? group.name : 'Senza categoria'),
          h('span', { class: 'fav-group-count' }, String(items.length)),
          group && h('button', { type: 'button', class: 'fav-menu', 'aria-label': 'Modifica la categoria «' + group.name + '»',
            onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); manageFavoriteGroup(ctx, group); } }, '⋯')),
        list(group?.id, items));
      details.addEventListener('toggle', () => {
        const set = loadGroupState();
        if (details.open === WIDE.matches) set.delete(key); else set.add(key);
        saveGroupState(set);
      });
      box.append(details);
    }
  }
  makeSortable(ctx, box);
  ctx.favList.replaceChildren(box);
}

// Finestra di una categoria: nome e colore (palette dell'app), più "Elimina" per una categoria esistente.
// Restituisce { name, color }, { remove: true } oppure null.
function groupDialog({ title, name = '', color = null, ok, canDelete = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
    const input = h('input', { id: 'grp-name', autocomplete: 'off', maxlength: 40, value: name });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'Scrivi un nome.');
    const swatch = (key, label) => h('label', { class: 'swatch-pick' + (key ? ' cat-' + key : ' none'), title: label },
      h('input', { type: 'radio', name: 'grp-color', value: key ?? '', checked: (color ?? null) === key }),
      h('span', { class: 'swatch-dot', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, label));
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, title),
      h('div', { class: 'field' }, h('label', { for: 'grp-name' }, 'Nome'), input),
      h('fieldset', { class: 'swatches' }, h('legend', null, 'Colore'),
        swatch(null, 'Nessun colore'), J.FAVORITE_COLORS.map((c) => swatch(c.key, c.label))),
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, ok),
        h('button', { type: 'button', class: 'quiet', onclick: () => finish(null) }, 'Annulla'),
        canDelete && h('button', { type: 'button', class: 'danger quiet push', onclick: () => finish({ remove: true }) }, 'Elimina')));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) { error.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      finish({ name: input.value.trim(), color: form.querySelector('input[name=grp-color]:checked')?.value || null });
    });
    const dlg = h('dialog', { class: 'sheet small' }, form);
    dlg.addEventListener('close', () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
    input.select();
  });
}

async function addFavoriteGroup(ctx) {
  if (!ctx.groupsReady) {
    say('Per le categorie dei preferiti esegui una volta contabilita_schema.sql nel SQL Editor di Supabase, poi ricarica la pagina.', true);
    return;
  }
  const res = await groupDialog({ title: 'Nuova categoria di preferiti', ok: 'Crea categoria' });
  if (!res) return;
  clearMsg();
  try {
    const rec = { name: res.name, sort_order: J.nextFavoriteOrder(ctx.favGroups) };
    if (res.color) rec.color = res.color;
    await rows(sb.from('favorite_groups').insert(rec));
    await loadFavorites(ctx);
    say('Categoria «' + res.name + '» creata: trascinaci dentro i preferiti.');
  } catch (e) {
    say('Categoria non creata: ' + e.message + '. Hai eseguito contabilita_schema.sql?', true);
  }
}

async function manageFavoriteGroup(ctx, g) {
  const res = await groupDialog({ title: 'Categoria «' + g.name + '»', name: g.name, color: g.color ?? null,
    ok: 'Salva', canDelete: true });
  if (!res) return;
  clearMsg();
  try {
    if (res.remove) {
      // la categoria è obbligatoria: si elimina solo vuota, altrimenti i preferiti resterebbero senza
      const inside = ctx.favorites.filter((f) => f.group_id === g.id).length;
      if (inside) {
        say(`«${g.name}» contiene ${inside === 1 ? '1 preferito' : inside + ' preferiti'}: spostali in un'altra categoria (trascinandoli o dal loro ⋯) oppure eliminali, poi elimina la categoria.`, true);
        return;
      }
      const ok = await confirmBox({ title: 'Eliminare la categoria?',
        lines: ['«' + g.name + '» è vuota e sparirà.'], ok: 'Elimina', danger: true });
      if (!ok) return;
      await rows(sb.from('favorite_groups').delete().eq('id', g.id));
      say('Categoria «' + g.name + '» eliminata.');
    } else {
      const rec = {};
      if (res.name !== g.name) rec.name = res.name;
      if ((res.color ?? null) !== (g.color ?? null)) rec.color = res.color;
      if (!Object.keys(rec).length) return;
      await rows(sb.from('favorite_groups').update(rec).eq('id', g.id));
      say('Categoria «' + res.name + '» aggiornata.');
    }
    await loadFavorites(ctx);
  } catch (e) {
    say('Categoria non aggiornata: ' + e.message + (/color/.test(e.message) ? '. Esegui l\'ultima versione di contabilita_schema.sql' : '') + '.', true);
  }
}

// Finestra di un preferito: nome e categoria (obbligatoria: una esistente o "Nuova categoria…" con il suo
// nome); "Elimina" per uno esistente. Senza la tabella delle categorie (migrazione non eseguita) solo il nome.
// Restituisce { name, groupId, newGroup }, { remove: true } oppure null.
function favoriteDialog(ctx, { title, lines = [], name, groupId = null, ok, canDelete = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
    const input = h('input', { id: 'fav-name', autocomplete: 'off', maxlength: 60, value: name });
    const NEW = '__nuova';
    const chosen = ctx.favGroups.some((g) => g.id === groupId) ? groupId : ctx.favGroups[0]?.id ?? NEW;
    const group = ctx.groupsReady
      ? h('select', { id: 'fav-group' },
          ctx.favGroups.map((g) => h('option', { value: g.id, selected: g.id === chosen }, g.name)),
          h('option', { value: NEW, selected: chosen === NEW }, 'Nuova categoria…'))
      : null;
    const newName = h('input', { id: 'fav-newgroup', autocomplete: 'off', maxlength: 40, placeholder: 'Es. Casa, Svago, Auto' });
    const newField = h('div', { class: 'field', hidden: !group || group.value !== NEW },
      h('label', { for: 'fav-newgroup' }, 'Nome della nuova categoria'), newName);
    group?.addEventListener('change', () => { newField.hidden = group.value !== NEW; if (!newField.hidden) newName.focus(); });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, title),
      lines.map((t) => h('p', null, t)),
      h('div', { class: 'field' }, h('label', { for: 'fav-name' }, 'Nome'), input),
      group && h('div', { class: 'field' }, h('label', { for: 'fav-group' }, 'Categoria'), group),
      newField,
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, ok),
        h('button', { type: 'button', class: 'quiet', onclick: () => finish(null) }, 'Annulla'),
        canDelete && h('button', { type: 'button', class: 'danger quiet push', onclick: () => finish({ remove: true }) }, 'Elimina')));
    const fail = (text, field) => { error.textContent = text; error.hidden = false; field.setAttribute('aria-invalid', 'true'); field.focus(); };
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) return fail('Scrivi un nome.', input);
      const isNew = group && group.value === NEW;
      if (isNew && !newName.value.trim()) return fail('Scrivi il nome della nuova categoria.', newName);
      finish({ name: input.value.trim(), groupId: group && !isNew ? group.value : null,
               newGroup: isNew ? newName.value.trim() : null });
    });
    const dlg = h('dialog', { class: 'sheet small' }, form);
    dlg.addEventListener('close', () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
    input.select();
  });
}

// Categoria scelta nella finestra: se è nuova si crea prima (in fondo all'elenco) e se ne usa l'id
async function resolveGroup(ctx, res) {
  if (!res.newGroup) return res.groupId;
  const [g] = await rows(sb.from('favorite_groups')
    .insert({ name: res.newGroup, sort_order: J.nextFavoriteOrder(ctx.favGroups) }).select('id, name, sort_order'));
  ctx.favGroups = J.sortFavorites([...ctx.favGroups, g]);
  return g.id;
}

// Ultima categoria scelta per un preferito nuovo, ricordata nel browser
function loadLastGroup() {
  try { return localStorage.getItem('preferiti.categoria') || null; } catch { return null; }
}
function saveLastGroup(id) {
  try { localStorage.setItem('preferiti.categoria', id ?? ''); } catch { /* ignorato */ }
}

// In fondo alla categoria scelta
const nextOrderIn = (ctx, groupId) =>
  J.nextFavoriteOrder(ctx.favorites.filter((f) => (f.group_id ?? null) === (groupId ?? null)));

async function manageFavorite(ctx, f) {
  const res = await favoriteDialog(ctx, { title: 'Preferito «' + f.name + '»', lines: [favoriteDetail(ctx, f)],
    name: f.name, groupId: f.group_id ?? null, ok: 'Salva', canDelete: true });
  if (!res) return;
  clearMsg();
  try {
    if (res.remove) {
      const ok = await confirmBox({ title: 'Eliminare il preferito?',
        lines: ['«' + f.name + '» sparirà dai preferiti. Le registrazioni già fatte non cambiano.'],
        ok: 'Elimina', danger: true });
      if (!ok) return;
      await rows(sb.from('favorites').delete().eq('id', f.id));
      say('Preferito «' + f.name + '» eliminato.');
    } else {
      const rec = {};
      if (res.name !== f.name) rec.name = res.name;
      const groupId = ctx.groupsReady ? await resolveGroup(ctx, res) : null;
      if (ctx.groupsReady && groupId !== (f.group_id ?? null)) {
        rec.group_id = groupId;
        rec.sort_order = nextOrderIn(ctx, groupId);
      }
      if (!Object.keys(rec).length) return;
      await rows(sb.from('favorites').update(rec).eq('id', f.id));
      say('Preferito «' + res.name + '» aggiornato.');
    }
    await loadFavorites(ctx);
  } catch (e) {
    say('Preferito non aggiornato: ' + e.message + '.', true);
  }
}

// Form di inserimento e modifica. Restituisce { el, edit(entry), applyFavorite(fav), applyPrefill(p), editingId() }.
function entryForm(ctx) {
  let editing = null;

  const causaleSel = h('select', { id: 'j-causale', name: 'causale' });
  const fixedInfo = h('p', { class: 'hint fixed' });
  const accountSel = h('select', { id: 'j-account', name: 'account' });
  const accountField = h('div', { class: 'field' }, h('label', { for: 'j-account' }, 'Conto economico'), accountSel);
  const date = h('input', { id: 'j-date', type: 'date', required: true });
  // scorciatoia per la data di oggi, più veloce del calendario
  const todayBtn = h('button', { type: 'button', class: 'quiet today', title: 'Metti la data di oggi',
                                 onclick: () => { date.value = ctx.today; syncAlert(); amount.focus(); } }, 'Oggi');
  const amount = h('input', { id: 'j-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00' });
  const note = h('input', { id: 'j-note', autocomplete: 'off' });
  const provisional = h('input', { id: 'j-prov', type: 'checkbox' });
  const provHint = h('p', { class: 'hint', hidden: true },
    'Resta nel Giornale ma non entra in Budget, Partitario, Patrimonio e Dashboard finché non togli la spunta.');
  const alertBox = h('p', { class: 'alert-box', role: 'status', hidden: true });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const title = h('h2', null);
  const star = h('button', { type: 'button', class: 'star quiet', onclick: saveFavorite,
                             title: 'Salva tra i preferiti', 'aria-label': 'Salva tra i preferiti' }, icon('i-stella'));
  const repeat = h('button', { type: 'button', class: 'star repeat quiet', onclick: () => openPeriodic(),
                               title: 'Registra ogni mese (periodica)', 'aria-label': 'Registra ogni mese (periodica)' }, icon('i-ripeti'));
  const save = h('button', { type: 'submit' });
  const cancel = h('button', { type: 'button', class: 'quiet', onclick: () => reset(true) }, 'Annulla');
  const del = h('button', { type: 'button', class: 'danger quiet push', onclick: () => remove(editing) }, 'Elimina');

  // nei menu compaiono le voci attive, più quella della registrazione in modifica
  const usable = (x, keepId) => x.active || x.id === keepId;

  function fillCausali(keepId) {
    // solo la descrizione, senza codice (deciso con Mattia)
    const list = sortByOrder(ctx.causali.filter((c) => usable(c, keepId)), 'description');
    causaleSel.replaceChildren(h('option', { value: '' }, 'Scegli la causale'),
      ...KIND_GROUPS.map((g) => h('optgroup', { label: g.label },
        list.filter((c) => c.kind === g.kind).map((c) => h('option', { value: c.id }, c.description)))));
  }

  function fillAccounts(kind, keepId) {
    const current = accountSel.value || keepId || '';
    // la voce di uno storno (di tipo opposto alla causale) resta nel menu della sua registrazione
    const list = sortByOrder(ctx.accounts.filter((a) => a.type === 'economico' && ((a.kind === kind && usable(a, keepId)) || a.id === keepId)));
    accountSel.replaceChildren(h('option', { value: '' }, 'Scegli il conto'),
      ...[...groupBy(list, (a) => a.budget_section || 'Senza sezione')].map(([section, items]) =>
        h('optgroup', { label: section }, items.map((a) => h('option', { value: a.id }, a.name)))));
    accountSel.value = list.some((a) => a.id === current) ? current : '';
  }

  // lato fisso della causale, conto economico se serve, Alert
  function sync(keepAccountId) {
    const c = ctx.causale(causaleSel.value);
    const name = (id) => ctx.account(id)?.name ?? '–';
    accountField.hidden = !J.needsEconomic(c);
    if (J.needsEconomic(c)) fillAccounts(c.kind, keepAccountId);
    fixedInfo.textContent = !c ? ''
      : c.kind === 'costo' ? 'Avere: ' + name(c.credit_account_id) + ' · Dare: il conto economico'
      : c.kind === 'ricavo' ? 'Dare: ' + name(c.debit_account_id) + ' · Avere: il conto economico'
      : 'Dare: ' + name(c.debit_account_id) + ' · Avere: ' + name(c.credit_account_id);
    syncAlert();
  }

  // i provvisori non danno Alert: non entrano nei calcoli, le Var si decidono alla conferma
  function syncAlert() {
    const c = ctx.causale(causaleSel.value);
    const a = ctx.account(accountSel.value);
    const show = J.channelAlert(c, a) && date.value && !provisional.checked;
    alertBox.hidden = !show;
    if (show) alertBox.textContent = J.alertText(a, ctx.causale(a.standard_causale_id)?.description ?? '?', date.value);
    provHint.hidden = !provisional.checked;
  }

  let pendingAccount = null;   // conto arrivato dal Budget per una voce senza canale standard
  let stornoKeep = null;       // voce di uno storno duplicato: resta valida anche con la causale di tipo opposto
  causaleSel.addEventListener('change', () => sync(pendingAccount));
  accountSel.addEventListener('change', syncAlert);
  date.addEventListener('change', syncAlert);
  provisional.addEventListener('change', syncAlert);

  function setMode(isEditing) {
    title.textContent = isEditing ? 'Modifica registrazione' : 'Nuova registrazione';
    save.textContent = isEditing ? 'Salva modifiche' : 'Registra';
    cancel.hidden = !isEditing;
    del.hidden = !isEditing;
    error.hidden = true;
  }

  // dopo un inserimento restano causale e data, per registrare di fila
  function reset(full) {
    const keep = !full && !editing ? { causale: causaleSel.value, date: date.value } : null;
    editing = null;
    pendingAccount = null;
    stornoKeep = null;
    fillCausali();
    causaleSel.value = keep?.causale ?? '';
    date.value = keep?.date || J.defaultDate(ctx.view, ctx.today);
    amount.value = '';
    note.value = '';
    accountSel.value = '';
    provisional.checked = false;
    setMode(false);
    sync();
    if (ctx.entries.length) drawList(ctx);
  }

  function edit(e) {
    editing = e;
    pendingAccount = null;
    fillCausali(e.causale_id);
    causaleSel.value = e.causale_id;
    accountSel.value = '';
    sync(e.economic_account_id);
    date.value = e.entry_date;
    amount.value = fmtAmount(e.amount);
    note.value = e.note || '';
    provisional.checked = Boolean(e.provisional);
    setMode(true);
    syncAlert();
    drawList(ctx);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    amount.focus({ preventScroll: true });
  }

  // Nuova registrazione già compilata (preferiti e "+" del Budget). Se la causale manca,
  // il conto resta in attesa e si seleziona appena la si sceglie.
  function fill({ causaleId, accountId, amount: value, note: text, date: day, prov = false }) {
    editing = null;
    pendingAccount = causaleId ? null : accountId;
    stornoKeep = null;
    fillCausali(causaleId);
    causaleSel.value = ctx.causale(causaleId) ? causaleId : '';
    accountSel.value = '';
    sync(accountId);
    date.value = day;
    amount.value = value != null ? fmtAmount(Number(value)) : '';
    note.value = text || '';
    provisional.checked = prov;
    setMode(false);
    syncAlert();
    if (ctx.entries.length) drawList(ctx);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Duplica: tutto come la registrazione di partenza (anche data e "provvisorio"), come nuova da registrare
  function duplicate(e) {
    fill({ causaleId: e.causale_id, accountId: e.economic_account_id, amount: e.amount, note: e.note,
           date: e.entry_date, prov: Boolean(e.provisional) });
    if (ctx.account(e.economic_account_id)?.kind !== ctx.causale(e.causale_id)?.kind) stornoKeep = e.economic_account_id;
    amount.focus({ preventScroll: true });
    say('Copia di «' + entryTitle(ctx, e) + '» del ' + fmtDay(e.entry_date) + ': cambia quello che serve e premi Registra.');
  }

  // Preferito: causale, conto, importo e note come salvati; la data è sempre oggi
  function applyFavorite(f) {
    fill({ causaleId: f.causale_id, accountId: f.economic_account_id, amount: f.amount, note: f.note, date: ctx.today });
    (amount.value ? save : amount).focus({ preventScroll: true });
    say('Compilata da «' + f.name + '»: controlla e premi Registra.');
  }

  // Dal "+" del Budget: voce (o causale finanziaria) e importo che manca; data e note da compilare
  function applyPrefill(p) {
    fill({ causaleId: p.causale?.id ?? null, accountId: p.account?.id ?? null, amount: p.amount, note: '', date: '' });
    (p.causale ? date : causaleSel).focus({ preventScroll: true });
    say(p.warning ?? 'Compilata dal Budget: scegli la data e premi Registra.', Boolean(p.warning));
  }

  async function saveFavorite() {
    clearMsg();
    error.hidden = true;
    const c = ctx.causale(causaleSel.value);
    const a = J.needsEconomic(c) ? ctx.account(accountSel.value) ?? null : null;
    const value = amount.value.trim() === '' ? null : parseAmount(amount.value);
    const errors = J.validateFavorite({ name: 'x', causale: c, account: a, amount: value });
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }
    const detail = [c.description, a?.name, value != null && fmtAmount(value) + ' €', note.value.trim()]
      .filter(Boolean).join(' · ');
    const res = await favoriteDialog(ctx, { title: 'Salvare tra i preferiti?',
      lines: [detail, 'La data non si salva: richiamando il preferito sarà quella di oggi.'],
      name: J.favoriteName(c, a), groupId: loadLastGroup(), ok: 'Salva preferito' });
    if (!res) return;
    try {
      const rec = J.buildFavorite(res.name, c, a?.id, value, note.value);
      // nella categoria scelta (anche nuova), in fondo (se le colonne ci sono: contabilita_schema.sql)
      const groupId = ctx.groupsReady ? await resolveGroup(ctx, res) : null;
      if (groupId) { rec.group_id = groupId; saveLastGroup(groupId); }
      if (ctx.favorites.some((f) => 'sort_order' in f) || ctx.groupsReady) rec.sort_order = nextOrderIn(ctx, groupId);
      await rows(sb.from('favorites').insert(rec));
      await loadFavorites(ctx);
      say('Preferito «' + res.name + '» salvato' + (groupId ? ' in «' + ctx.favGroups.find((g) => g.id === groupId)?.name + '»' : '') + '.');
    } catch (e) {
      error.textContent = 'Preferito non salvato: ' + e.message + '.';
      error.hidden = false;
    }
  }

  // Registrazione periodica: dai dati del form, una tabella di movimenti (uno per periodo) da rivedere
  // riga per riga (data, importo, note); nascono tutti provvisori e si confermano quando arrivano.
  function openPeriodic() {
    clearMsg();
    error.hidden = true;
    const c = ctx.causale(causaleSel.value);
    const a = J.needsEconomic(c) ? ctx.account(accountSel.value) ?? null : null;
    const value = amount.value.trim() === '' ? null : parseAmount(amount.value);
    const errors = J.validateEntry({ causale: c, account: a, date: date.value || ctx.today, amount: value ?? 1,
                                    stornoId: stornoKeep }, ctx.years);
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }

    const first = h('input', { type: 'date', value: date.value || ctx.today });
    const until = h('input', { type: 'month', value: (date.value || ctx.today).slice(0, 4) + '-12' });
    const step = h('select', null, [[1, 'ogni mese'], [2, 'ogni 2 mesi'], [3, 'ogni 3 mesi'], [6, 'ogni 6 mesi'], [12, 'ogni anno']]
      .map(([v, t]) => h('option', { value: v }, t)));
    const body = h('tbody');
    const count = h('button', { type: 'submit' });
    const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
    let lines = [];

    // la tabella si rigenera quando cambiano prima data, frequenza o "fino a"
    function generate() {
      const dates = J.periodicDates(first.value, until.value, +step.value);
      lines = dates.map((d) => ({
        on: h('input', { type: 'checkbox', checked: true, 'aria-label': 'Registra il ' + fmtDay(d) }),
        date: h('input', { type: 'date', value: d, 'aria-label': 'Data' }),
        amount: h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Importo',
                             value: value != null ? fmtAmount(value) : '' }),
        note: h('input', { autocomplete: 'off', 'aria-label': 'Note', value: note.value.trim() })
      }));
      body.replaceChildren(...(lines.length
        ? lines.map((l) => {
            const tr = h('tr', null, h('td', null, l.on), h('td', null, l.date), h('td', null, l.amount), h('td', null, l.note));
            l.on.addEventListener('change', () => { tr.classList.toggle('off', !l.on.checked); countLabel(); });
            return tr;
          })
        : [h('tr', null, h('td', { colspan: 4, class: 'muted' }, 'Nessuna data: controlla la prima data e «fino a».'))]));
      countLabel();
    }
    const countLabel = () => {
      const n = lines.filter((l) => l.on.checked).length;
      count.textContent = n === 1 ? 'Registra 1 movimento provvisorio' : `Registra ${n} movimenti provvisori`;
      count.disabled = !n;
    };
    for (const x of [first, until, step]) x.addEventListener('change', generate);

    const detail = [c.description, a?.name].filter(Boolean).join(' · ');
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, 'Registrazione periodica'),
      h('p', null, detail),
      h('div', { class: 'periodic-controls' },
        h('label', { class: 'field' }, 'Prima data', first),
        h('label', { class: 'field' }, 'Frequenza', step),
        h('label', { class: 'field' }, 'Fino a', until)),
      h('p', { class: 'hint' }, 'Nascono tutti come movimenti provvisori: non entrano nei calcoli finché non li confermi dal Giornale, quando arrivano alla loro data. Puoi cambiare data, importo e note di ogni riga, o togliere la spunta per saltarla.'),
      h('div', { class: 'table-wrap periodic-wrap' },
        h('table', { class: 'list periodic' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, ''), h('th', { scope: 'col' }, 'Data'),
            h('th', { scope: 'col' }, 'Importo (€)'), h('th', { scope: 'col' }, 'Note'))),
          body)),
      err,
      h('div', { class: 'actions' }, count,
        h('button', { type: 'button', class: 'quiet', onclick: () => { dlg.close(); } }, 'Annulla')));

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      err.hidden = true;
      const recs = [];
      const problems = [];
      for (const l of lines.filter((x) => x.on.checked)) {
        const v = parseAmount(l.amount.value);
        const e = J.validateEntry({ causale: c, account: a, date: l.date.value, amount: v, stornoId: stornoKeep }, ctx.years);
        l.date.setAttribute('aria-invalid', String(e.some((t) => /data|anno/i.test(t))));
        l.amount.setAttribute('aria-invalid', String(e.some((t) => /importo/i.test(t))));
        if (e.length) problems.push((l.date.value ? fmtDay(l.date.value) + '/' + l.date.value.slice(0, 4) : 'riga senza data') + ': ' + e.join(' '));
        else recs.push(J.buildEntry(c, a?.id ?? null, l.date.value, v, l.note.value, true));
      }
      if (problems.length) {
        err.textContent = problems.join(' · ');
        err.hidden = false;
        return;
      }
      count.disabled = true;
      try {
        await rows(sb.from('entries').insert(recs));
        dlg.close();
        reset(true);
        await Promise.all([loadEntries(ctx), loadMatured(ctx)]);
        const days = recs.map((r) => r.entry_date).sort();
        const full = (d) => fmtDay(d) + '/' + d.slice(0, 4);
        say(recs.length === 1 ? `Salvato 1 movimento provvisorio, il ${full(days[0])}.`
          : `Salvati ${recs.length} movimenti provvisori, dal ${full(days[0])} al ${full(days.at(-1))}.`);
      } catch (e2) {
        err.textContent = 'Movimenti non salvati: ' + e2.message + '.';
        err.hidden = false;
        count.disabled = false;
      }
    });

    const dlg = h('dialog', { class: 'sheet wide' }, form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    generate();
    dlg.showModal();
  }

  async function submit(ev) {
    ev.preventDefault();
    clearMsg();
    error.hidden = true;
    const c = ctx.causale(causaleSel.value);
    const a = J.needsEconomic(c) ? ctx.account(accountSel.value) : null;
    const value = parseAmount(amount.value);
    const errors = J.validateEntry({ causale: c, account: a, date: date.value, amount: value,
                                    stornoId: editing?.economic_account_id ?? stornoKeep }, ctx.years);
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }
    const rec = J.buildEntry(c, a?.id ?? null, date.value, value, note.value, provisional.checked);
    save.disabled = true;
    try {
      if (editing) await rows(sb.from('entries').update(rec).eq('id', editing.id));
      else await rows(sb.from('entries').insert(rec));
      const elsewhere = !date.value.startsWith(J.monthParam(ctx.view));
      const confirmed = Boolean(editing?.provisional && !rec.provisional);
      const what = confirmed ? 'Movimento confermato'
        : rec.provisional ? (editing ? 'Movimento provvisorio aggiornato' : 'Movimento provvisorio salvato')
        : editing ? 'Modifica salvata' : 'Registrazione salvata';
      reset(false);
      await Promise.all([loadEntries(ctx), loadMatured(ctx)]);
      say(what + (elsewhere ? ' in ' + monthLabel(+rec.entry_date.slice(0, 4), +rec.entry_date.slice(5, 7)) : '') + '.');
    } catch (e) {
      error.textContent = 'Registrazione non salvata: ' + e.message + '.';
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  }

  // e: la registrazione in modifica (pulsante Elimina del form) o una dell'elenco (cestino accanto a Duplica)
  async function remove(e) {
    const ok = await confirmBox({ title: e.provisional ? 'Eliminare il movimento provvisorio?' : 'Eliminare la registrazione?',
      lines: [fmtDay(e.entry_date) + ' · ' + entryTitle(ctx, e) + ' · ' + fmtAmount(e.amount) + ' €',
              'L\'operazione non si può annullare.'],
      ok: 'Elimina', danger: true });
    if (!ok) return;
    try {
      await rows(sb.from('entries').delete().eq('id', e.id));
      // il form si svuota solo se stava modificando proprio questa registrazione
      if (editing?.id === e.id) reset(true);
      await Promise.all([loadEntries(ctx), loadMatured(ctx)]);
      say(e.provisional ? 'Movimento provvisorio eliminato.' : 'Registrazione eliminata.');
    } catch (err) {
      say('Eliminazione non riuscita: ' + err.message + '.', true);
    }
  }

  // spunta accanto a un provvisorio dell'elenco: lo conferma subito, senza aprirlo né chiedere
  async function confirm(e) {
    try {
      await rows(sb.from('entries').update({ provisional: false }).eq('id', e.id));
      // se il form lo stava modificando, toglie anche lì la spunta (le altre modifiche restano)
      if (editing?.id === e.id) {
        editing = { ...editing, provisional: false };
        provisional.checked = false;
        syncAlert();
      }
      await Promise.all([loadEntries(ctx), loadMatured(ctx)]);
      say('Movimento confermato: ora entra nei calcoli.');
    } catch (err) {
      say('Conferma non riuscita: ' + err.message + '.', true);
    }
  }

  const el = h('form', { class: 'entry-form', novalidate: true, onsubmit: submit },
    h('div', { class: 'form-head' }, title, h('div', { class: 'head-buttons' }, repeat, star)),
    h('div', { class: 'field' }, h('label', { for: 'j-causale' }, 'Causale'), causaleSel, fixedInfo),
    accountField,
    h('div', { class: 'pair' },
      h('div', { class: 'field' }, h('label', { for: 'j-date' }, 'Data'),
        h('div', { class: 'date-row' }, date, todayBtn)),
      h('div', { class: 'field' }, h('label', { for: 'j-amount' }, 'Importo (€)'), amount)),
    h('div', { class: 'field' }, h('label', { for: 'j-note' }, 'Note'), note),
    h('label', { class: 'check prov-check', for: 'j-prov' }, provisional, ' Movimento provvisorio'),
    provHint,
    alertBox,
    error,
    h('div', { class: 'actions' }, save, cancel, del));

  reset(true);
  return { el, edit, duplicate, remove, confirm, applyFavorite, applyPrefill, editingId: () => editing?.id };
}

// Icone (stella, ripeti, copia): simboli SVG di index.html
function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}
