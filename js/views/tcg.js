// TCG (deciso con Mattia): la collezione di carte collezionabili, sezione dell'app accanto ad AirTM ed Eureka.
// Una scheda per categoria (#/tcg/<scheda>). Carte singole Raw e gradate: elenco a raccoglitore con ricerca, finestra per
// aggiungere, modificare ed eliminare (tabelle tcg_raw e tcg_graded), foto da TCGdex, pokeos e indirizzo, e foto «mie» nello spazio foto.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox, groupDialog } from '../ui.js';
import { FAVORITE_COLORS } from '../journal-model.js';
import * as M from '../tcg-model.js';
import * as D from '../tcgdex.js';
import { JP_SETS } from '../tcg-jp-sets.js';
import { JP_SPECIES } from '../tcg-jp-names.js';
import * as MS from './tcg-master.js';
import * as SL from './tcg-sealed.js';
import * as P from '../photo-store.js';
import * as PS from '../tcg-photo-save.js';
import * as PK from '../tcg-pokeos.js';
import { pokeosImage } from '../tcg-master-model.js';
import * as PV from '../tcg-preview.js';

export const TCG_TABS = {
  raw: 'Carte singole Raw',
  gradate: 'Carte singole gradate',
  sealed: 'Prodotti sealed',
  mastersets: 'Mastersets'
};

const SQL_HINT = ' Se mancano tabelle o colonne, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';

export async function render(root, { params }) {
  const tab = params[0];
  // senza scheda (o con una che non c'è) si apre la prima
  if (!TCG_TABS[tab]) {
    location.replace('#/tcg/raw');
    return;
  }
  // sotto-voci dei masterset nel menu laterale (in tutte le schede di TCG)
  if (tab === 'mastersets') return MS.render(root, params[1] ?? null);
  MS.fillNav();
  if (tab === 'raw' || tab === 'gradate') return renderCards(root, tab);
  if (tab === 'sealed') return SL.render(root);
  root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, TCG_TABS[tab])));
}

// ---------------------------------------------------------------------
// Carte singole Raw e gradate (deciso con Mattia: le gradate sono come le raw, senza condizioni, con casa
// di gradazione e voto, ordinate carta per carta e mostrate come slab)
// ---------------------------------------------------------------------

let R = null;   // stato della scheda aperta

const TABLES = { raw: 'tcg_raw', gradate: 'tcg_graded' };
const graded = () => R.kind === 'gradate';

async function renderCards(root, kind) {
  let cards;
  try {
    cards = await rowsAll(() => sb.from(TABLES[kind]).select('*').order('id'));
  } catch (e) {
    root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, TCG_TABS[kind]),
      h('p', { class: 'form-error' }, 'Non riesco a leggere le carte: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  // ordine delle espansioni: senza la tabella (SQL non eseguito) vale l'ordine alfabetico
  let order = [];
  if (kind === 'raw') try { order = await rows(sb.from('tcg_set_order').select('set_name, sort_order')); } catch { order = []; }
  // collezioni delle gradate: senza la tabella (SQL non eseguito) niente gruppi
  let collections = [], colsReady = false;
  if (kind === 'gradate') try { collections = await rows(sb.from('tcg_collections').select('*')); colsReady = true; } catch { collections = []; }
  // photos: id della carta -> foto trovate (lingua della carta, altra versione, indirizzo); waits: ricerche in
  // corso; news: id -> foto comparse dall'ultima volta
  R = { root, kind, table: TABLES[kind], cards, order, collections, colsReady, query: '', photos: new Map(), waits: new Map(), thumbs: new Map(), news: new Map(), newsBox: null, mine: new Map() };
  drawRaw();
  loadMine();
}

function drawRaw() {
  const search = h('input', { type: 'search', class: 'tcg-search', placeholder: graded() ? 'Cerca: espansione, numero, nome, lingua, casa, voto' : 'Cerca: espansione, numero, nome, lingua, condizioni',
                              'aria-label': 'Cerca tra le carte', value: R.query, autocomplete: 'off' });
  const list = h('div', { class: 'tcg-list' });
  // cercando in fondo all'elenco si torna all'inizio dei risultati, sotto la barra fissa
  search.addEventListener('input', () => {
    R.query = search.value;
    fillList(list);
    const bar = search.closest('.tcg-tools'), gap = list.getBoundingClientRect().top - (bar?.getBoundingClientRect().bottom ?? 0);
    if (gap < 0) window.scrollBy(0, gap);
  });
  R.newsBox = h('div', { class: 'alert-box tcg-news', hidden: true, role: 'status' });
  R.list = list;
  R.root.replaceChildren(h('div', { class: 'tcg' },
    h('div', { class: 'tcg-head' },
      h('h1', null, TCG_TABS[R.kind]),
      h('span', { class: 'muted tcg-count' }, R.cards.length === 1 ? '1 carta' : `${R.cards.length} carte`),
      R.unsavedBox = h('span', { class: 'tcg-unsaved', role: 'status' })),
    h('div', { class: 'tcg-body' + (graded() ? ' solo' : '') },
      h('div', { class: 'tcg-main' }, R.newsBox,
        // ricerca e «Aggiungi carta» fissi in alto mentre si scorre l'elenco (deciso con Mattia)
        h('div', { class: 'tcg-tools' }, R.cards.length ? search : '', R.cards.length ? statusSwitches(list) : '',
          R.cards.length && !graded() ? h('span', { class: 'tcg-fold', role: 'group', 'aria-label': 'Espansioni' },
            h('button', { type: 'button', class: 'quiet small', onclick: () => setAllGroups(true, list) }, 'Apri tutto'),
            h('button', { type: 'button', class: 'quiet small', onclick: () => setAllGroups(false, list) }, 'Chiudi tutto')) : '',
          graded() && R.colsReady ? h('button', { type: 'button', class: 'quiet', onclick: addCollection }, '+ Collezione') : '',
          R.cards.length ? h('button', { type: 'button', class: 'quiet', onclick: saveAll, title: 'Carica nello spazio foto le foto delle carte visibili che non sono ancora tue' }, 'Salva le foto') : '',
          h('button', { type: 'button', onclick: () => openCard(null) }, 'Aggiungi carta')),
        list),
      R.cards.length && !graded() ? setsPanel(list) : '')));
  fillList(list);
  drawUnsaved();
  drawNews();
  loadPhotos();
}

// Contatore delle carte senza foto salvata (deciso con Mattia): sparisce quando sono zero
function drawUnsaved() {
  if (!R.unsavedBox) return;
  const n = R.cards.filter((c) => !hasMine(c)).length;
  R.unsavedBox.hidden = !n;
  R.unsavedBox.textContent = n ? `${n === 1 ? '1 carta' : n + ' carte'} senza foto caricata` : '';
  R.unsavedBox.title = n ? 'Carte con il pallino rosso: salvane la foto con «Salva le foto» o dalla foto grande' : '';
}


// Stati da mostrare (deciso con Mattia): un interruttore per stato, ricordati nel browser; accesi = carte visibili
// chiave per scheda: tcg.stati (raw), tcg.gradate.stati
const statusKey = () => (graded() ? 'gradate.stati' : 'stati');
const shownStatuses = () => { try { return M.parseStatuses(localStorage.getItem('tcg.' + statusKey())); } catch { return M.parseStatuses(null); } };
function statusSwitches(list) {
  const on = shownStatuses();
  const count = (code) => R.cards.filter((c) => M.statusOf(c) === code).length;
  return h('div', { class: 'tcg-status-switches', role: 'group', 'aria-label': 'Stati da mostrare' },
    M.STATUSES.map((s) => {
      const box = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on.has(s.code) });
      box.addEventListener('change', () => {
        const now = shownStatuses();
        if (box.checked) now.add(s.code); else now.delete(s.code);
        remember(statusKey(), JSON.stringify(M.STATUSES.map((x) => x.code).filter((c) => now.has(c))));
        fillList(list);
      });
      return h('label', { class: 'check status-' + s.code }, box, ` ${s.label} `, h('span', { class: 'muted' }, `(${count(s.code)})`));
    }));
}

// Cambio di stato dallo slot, senza aprire la carta: si salva subito; se non riesce torna com'era
async function setStatus(c, status) {
  const before = c.status;
  c.status = status;
  fillList(R.list);
  try {
    await rows(sb.from(R.table).update({ status }).eq('id', c.id).select('id'));
  } catch (e) {
    c.status = before;
    fillList(R.list);
    say(`${c.card_name}: stato non salvato: ${e.message}.${SQL_HINT}`, true);
    return;
  }
  drawStatusCounts();
}
// numeri accanto agli interruttori
function drawStatusCounts() {
  for (const s of M.STATUSES) {
    const n = R.root.querySelector(`.tcg-status-switches .status-${s.code} .muted`);
    if (n) n.textContent = `(${R.cards.filter((c) => M.statusOf(c) === s.code).length})`;
  }
}
// gruppi chiusi (espansione e lingua), ricordati nel browser
const closedGroups = () => { try { return new Set(JSON.parse(recall('gruppi.chiusi', '[]'))); } catch { return new Set(); } };
// «Apri tutto» e «Chiudi tutto» (deciso con Mattia): tutti i gruppi delle espansioni insieme
function setAllGroups(open, box) {
  const keys = open ? [] : M.groupCards(R.cards, M.setOrder(R.cards, R.order).map((s) => s.set_name)).map((g) => g.key);
  remember('gruppi.chiusi', JSON.stringify(keys));
  fillList(box);
}

// Elenco a raccoglitore (deciso con Mattia): un gruppo per espansione e lingua, che si chiude e si apre con un
// clic sul titolo; dentro, una griglia di slot (4 colonne, 2 sul telefono) con la foto grande e sotto nome,
// espansione e numero, lingua e condizioni. Con una ricerca i gruppi con risultati restano aperti.
function fillList(box) {
  if (!R.cards.length && !(graded() && R.collections?.length)) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta: aggiungi la prima con «Aggiungi carta».'));
    return;
  }
  R.thumbs.clear();
  const on = shownStatuses();
  const visible = (c) => on.has(M.statusOf(c)) && M.matchCard(c, R.query);
  if (graded()) return fillSlabs(box, visible, on);
  const setNames = M.setOrder(R.cards, R.order).map((s) => s.set_name);
  const groups = M.groupCards(R.cards.filter(visible), setNames);
  if (!groups.length) {
    box.replaceChildren(emptyText(on));
    return;
  }
  const closed = closedGroups();
  const searching = Boolean(R.query.trim());
  const toggle = (key) => {
    const set = closedGroups();
    if (set.has(key)) set.delete(key); else set.add(key);
    remember('gruppi.chiusi', JSON.stringify([...set]));
    fillList(box);
  };
  box.replaceChildren(...groups.map((g) => {
    const open = searching || !closed.has(g.key);
    const n = g.cards.length;
    return h('section', { class: 'tcg-group' + (open ? ' open' : '') },
      h('button', { type: 'button', class: 'tcg-group-head', 'aria-expanded': String(open), onclick: () => toggle(g.key) },
        h('span', { class: 'chev', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
        g.set_code ? h('span', { class: 'set-code-inline' }, g.set_code) : '',
        h('span', { class: 'tcg-group-name' }, g.set_name),
        h('span', { class: 'tcg-group-lang' }, M.languageLabel(g.language)),
        h('span', { class: 'muted tcg-group-count' }, n === 1 ? '1 carta' : `${n} carte`)),
      open ? h('ul', { class: 'tcg-binder' }, g.cards.map(slot)) : '');
  }));
}

// Slot del raccoglitore: foto grande (apre la foto con la scelta), nome (apre la modifica), espansione e
// numero (fuori serie in verde), lingua, condizioni, stato (menu: si salva subito), modifica ed eliminazione
function slot(c) {
  const status = M.statusOf(c);
  const sel = h('select', { class: 'tcg-slot-status', 'aria-label': 'Stato di ' + c.card_name, title: 'Stato' },
    M.STATUSES.map((s) => h('option', { value: s.code, selected: s.code === status }, s.label)));
  sel.addEventListener('change', () => setStatus(c, sel.value));
  return h('li', { class: 'tcg-slot status-' + status, 'data-id': c.id, title: status === 'owned' ? null : M.statusLabel(status) },
    thumb(c, true),
    h('div', { class: 'tcg-slot-info' },
      h('button', { type: 'button', class: 'tcg-slot-name', title: 'Modifica', onclick: () => openCard(c) }, c.card_name),
      h('span', { class: 'tcg-slot-set' }, c.set_name, ' · ',
        h('span', { class: M.isSecret(c) ? 'secret' : null, title: M.isSecret(c) ? 'Fuori serie' : null }, M.formatNumber(c))),
      h('span', { class: 'tcg-slot-foot' },
        h('span', { class: 'tcg-slot-lang' }, M.languageLabel(c.language)),
        condBadge(c.condition),
        sel,
        h('span', { class: 'tcg-slot-act' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Modifica ' + c.card_name, title: 'Modifica', onclick: () => openCard(c) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Elimina ' + c.card_name, title: 'Elimina', onclick: () => removeCard(c) }, '✕')))));
}

// elenco vuoto per stati spenti o ricerca senza risultati
function emptyText(on) {
  return h('p', { class: 'muted' }, !on.size ? 'Accendi almeno uno stato (Owned, Delivering, Wish) per vedere le carte.'
    : R.query.trim() ? 'Nessuna carta corrisponde alla ricerca.' : 'Nessuna carta con gli stati accesi.');
}

// Gradate (deciso con Mattia): nell'ordine scelto carta per carta (trascinando la maniglia ⠿; con ricerca o stati
// spenti si spostano tra le visibili, le altre restano al loro posto). Con le collezioni, un gruppo per
// ciascuna (chiuso o aperto, ricordato nel browser; riordinabili trascinandone la maniglia; ⋯ per nome, colore,
// eliminazione) e le carte si spostano da un gruppo all'altro trascinandole, anche sull'intestazione di uno chiuso.
const closedCols = () => { try { return new Set(JSON.parse(recall('gradate.chiusi', '[]'))); } catch { return new Set(); } };
function fillSlabs(box, _visible, on) {
  const names = new Map(R.collections.map((c) => [c.id, c.name]));
  const visible = (c) => on.has(M.statusOf(c)) && M.matchCard({ ...c, collection_name: names.get(c.collection_id) }, R.query);
  if (!R.collections.length) {
    const all = M.sortGraded(R.cards);
    const shown = all.filter(visible);
    if (!shown.length) return box.replaceChildren(emptyText(on));
    const ul = h('ul', { class: 'tcg-binder tcg-slabs', 'data-collection': 'none', 'aria-label': 'Carte gradate' }, shown.map(slab));
    box.replaceChildren(ul);
    R.slabMove = (order, moved) => moveCards(order, moved, [{ key: 'none', cards: all }]);
    return sortableOnce(box);
  }
  const groups = M.groupGraded(R.cards, R.collections);
  const filtering = Boolean(R.query.trim()) || on.size < M.STATUSES.length;
  const parts = groups.map((g) => ({ ...g, shown: g.cards.filter(visible) })).filter((g) => !filtering || g.shown.length);
  if (!parts.length) return box.replaceChildren(emptyText(on));
  const closed = closedCols();
  const toggle = (key) => {
    const set = closedCols();
    if (set.has(key)) set.delete(key); else set.add(key);
    remember('gradate.chiusi', JSON.stringify([...set]));
    fillList(box);
  };
  box.replaceChildren(...parts.map((g) => {
    const open = filtering || !closed.has(g.key);
    const col = g.collection;
    const n = g.cards.length;
    const color = col && FAVORITE_COLORS.some((x) => x.key === col.color) ? ' cat-' + col.color : '';
    return h('section', { class: 'tcg-group slab-group' + (open ? ' open' : '') + color, 'data-key': g.key },
      h('div', { class: 'tcg-group-bar' },
        col ? h('span', { class: 'set-grip col-grip', tabindex: '0', role: 'button', title: 'Trascina per spostare (o usa le frecce)',
                          'aria-label': `Sposta la collezione ${col.name} (frecce su e giù)` }, '⠿') : '',
        h('button', { type: 'button', class: 'tcg-group-head', 'aria-expanded': String(open), onclick: () => toggle(g.key) },
          h('span', { class: 'chev', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
          h('span', { class: 'tcg-group-name' }, col ? col.name : 'Senza collezione'),
          h('span', { class: 'muted tcg-group-count' }, n === 1 ? '1 carta' : `${n} carte`)),
        col ? h('button', { type: 'button', class: 'icon-btn', title: 'Nome, colore, elimina', 'aria-label': 'Modifica la collezione ' + col.name,
                            onclick: () => editCollection(col, n) }, '⋯') : ''),
      open ? h('ul', { class: 'tcg-binder tcg-slabs', 'data-collection': g.key, 'aria-label': col ? col.name : 'Senza collezione' },
        g.shown.length ? g.shown.map(slab) : h('li', { class: 'slab-empty' }, 'Nessuna carta: trascinane qui una o sceglila nella finestra della carta.'))
        : '');
  }));
  R.slabMove = (order, moved) => moveCards(order, moved, groups);
  sortableOnce(box);
}

// trascinamento agganciato una volta sola al contenitore, che resta lo stesso a ogni ridisegno
function sortableOnce(box) {
  if (box.dataset.sortable) return;
  box.dataset.sortable = '1';
  gridSortable(box, (order, moved) => R.slabMove(order, moved));
  groupSortable(box);
}

// Slab: case trasparente con l'etichetta in alto (espansione e numero, nome, lingua; casa di gradazione e voto)
// e la carta nella finestra; sotto stato, maniglia per spostarla, modifica ed eliminazione
function slab(c) {
  const status = M.statusOf(c);
  const sel = h('select', { class: 'tcg-slot-status', 'aria-label': 'Stato di ' + c.card_name, title: 'Stato' },
    M.STATUSES.map((s) => h('option', { value: s.code, selected: s.code === status }, s.label)));
  sel.addEventListener('change', () => setStatus(c, sel.value));
  return h('li', { class: 'tcg-slot tcg-slab-slot status-' + status, 'data-id': c.id, title: status === 'owned' ? null : M.statusLabel(status) },
    slabCase(c, thumb(c, true), true),
    h('div', { class: 'tcg-slot-foot slab-foot' },
      h('span', { class: 'set-grip slab-grip', tabindex: '0', role: 'button', title: 'Trascina per spostare (o usa le frecce)',
                  'aria-label': `Sposta ${c.card_name} (frecce)` }, '⠿'),
      sel,
      h('span', { class: 'tcg-slot-act' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Modifica ' + c.card_name, title: 'Modifica', onclick: () => openCard(c) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Elimina ' + c.card_name, title: 'Elimina', onclick: () => removeCard(c) }, '✕'))));
}


// Case dello slab: etichetta (la foto caricata, se c'è, o quella disegnata) e la carta nella finestra. Nell'elenco
// l'etichetta caricata apre l'anteprima; nell'anteprima (grid = false) è solo una foto.
function slabCase(c, inner, grid) {
  // foto dell'etichetta caricata (deciso con Mattia): prende il posto dell'etichetta disegnata; la carta resta sotto
  const labelUrl = c.label_path ? R.mine.get(c.label_path) : null;
  const labelImg = labelUrl ? h('img', { src: labelUrl, alt: grid ? '' : `Etichetta di ${c.card_name}`, loading: grid ? 'lazy' : null, decoding: 'async' }) : '';
  const label = !c.label_path ? slabLabel(c)
    : grid ? h('button', { type: 'button', class: 'label-photo' + (labelUrl ? '' : ' loading'), 'aria-label': 'Etichetta di ' + c.card_name, onclick: () => openPreview(c.id) }, labelImg)
    : h('div', { class: 'label-photo' + (labelUrl ? '' : ' loading') }, labelImg);
  return h('div', { class: 'slab-case' + (grid ? '' : ' pv-card') }, label, h('div', { class: 'slab-window' }, inner));
}


// Etichetta dello slab (deciso con Mattia, dagli esempi di PSA, GRAAD, AiGrading e Beckett; Collect Aura a
// tentativo): stessi pezzi per tutte le case, disposti dal CSS della casa (label-<casa>). Loghi in icons/graders.
const GRADER_LOGOS = { PSA: 'psa', GRAAD: 'graad', AiGrading: 'aigrading', 'Collect Aura': 'collectaura', BGS: 'bgs' };
function slabLabel(c) {
  const slug = GRADER_LOGOS[c.grader] ?? 'psa';
  const grade = Number(c.grade);
  return h('div', { class: `slab-label label-${slug}` + (c.grader === 'BGS' && grade >= 9.5 ? ' gold' : '') },
    h('img', { class: 'lb-logo', src: `icons/graders/${slug}.png?v=2`, alt: c.grader, title: c.grader }),
    h('span', { class: 'lb-set' }, c.set_code ? h('b', null, c.set_code, ' ') : '', c.set_name),
    h('button', { type: 'button', class: 'lb-name', title: 'Modifica', onclick: () => openCard(c) }, c.card_name),
    h('span', { class: 'lb-lang', title: M.languageLabel(c.language) }, slug === 'graad' ? c.language : M.languageLabel(c.language)),
    h('span', { class: 'lb-num' + (M.isSecret(c) ? ' secret' : '') }, '#' + M.formatNumber(c)),
    h('span', { class: 'lb-grade' }, M.formatGrade(c.grade)),
    h('span', { class: 'lb-desc' }, M.gradeName(c.grader, c.grade)),
    c.cert_number ? h('span', { class: 'lb-cert', title: 'Codice di certificazione' }, c.cert_number) : '',
    slug === 'psa' ? h('span', { class: 'lb-bar', 'aria-hidden': 'true' }) : '',
    slug === 'aigrading' ? h('span', { class: 'lb-line', 'aria-hidden': 'true' }) : '');
}
// Griglia riordinabile (una o più, una per gruppo): si trascina dalla maniglia (mouse e dito; vicino ai bordi la
// pagina scorre), da tastiera con le frecce sulla maniglia. Sopra un'altra carta ne prende il posto, anche in un
// altro gruppo; sopra un gruppo vuoto ci entra; sull'intestazione di un gruppo chiuso ci finisce in fondo.
// onDone(id visibili in ordine | null, { id, from, to }) solo se qualcosa è cambiato.
function gridSortable(box, onDone) {
  const ids = () => [...box.querySelectorAll('ul.tcg-slabs > li[data-id]')].map((li) => li.dataset.id);
  const keyOf = (el) => el.closest('ul.tcg-slabs')?.dataset.collection;
  box.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.slab-grip');
    if (!grip || e.button > 0) return;
    e.preventDefault();
    const li = grip.closest('li');
    const before = ids().join(), from = keyOf(li);
    const pointer = e.pointerId;
    let dropOn = null;   // gruppo chiuso sotto il puntatore
    li.classList.add('dragging');
    document.body.classList.add('sorting');
    const mark = (sec) => {
      if (dropOn === sec) return;
      dropOn?.classList.remove('drop');
      dropOn = sec;
      sec?.classList.add('drop');
    };
    // eventi su tutta la pagina: spostando la carta il browser smette di mandarli alla maniglia (e il rilascio
    // non arriverebbe, così l'ordine non si salvava)
    const move = (ev) => {
      if (ev.pointerId !== pointer) return;
      if (ev.clientY < 70) window.scrollBy(0, -14);
      else if (ev.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      if (!el || !box.contains(el)) return mark(null);
      const sec = el.closest('section.slab-group');
      if (sec && !sec.querySelector('ul.tcg-slabs')) return mark(sec);   // gruppo chiuso
      mark(null);
      const over = el.closest('ul.tcg-slabs > li');
      if (!over || over === li) return;
      if (over.classList.contains('slab-empty')) { over.replaceWith(li); return; }
      // prende il posto della carta sotto il puntatore
      const ul = over.parentElement;
      const kids = [...ul.children];
      ul.insertBefore(li, li.parentElement === ul && kids.indexOf(li) < kids.indexOf(over) ? over.nextSibling : over);
    };
    const up = (ev) => {
      if (ev.pointerId !== pointer) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      li.classList.remove('dragging');
      document.body.classList.remove('sorting');
      const target = dropOn?.dataset.key;
      mark(null);
      if (target && target !== from) return onDone(null, { id: li.dataset.id, from, to: target });
      const to = keyOf(li);
      if (ids().join() !== before || to !== from) onDone(ids(), { id: li.dataset.id, from, to });
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  box.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.slab-grip');
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!grip || !step) return;
    e.preventDefault();
    const li = grip.closest('li');
    const sib = step < 0 ? li.previousElementSibling : li.nextElementSibling;
    if (!sib) return;
    li.parentElement.insertBefore(li, step < 0 ? sib : sib.nextSibling);
    grip.focus();
    onDone(ids(), { id: li.dataset.id, from: keyOf(li), to: keyOf(li) });
  });
}

// Carte spostate: nuovo ordine (le nascoste dalla ricerca restano al loro posto, vedi mergeOrder) e, se la carta
// è passata a un altro gruppo, la sua collezione; su un gruppo chiuso va in fondo a quel gruppo
async function moveCards(order, moved, groups) {
  const card = R.cards.find((c) => String(c.id) === moved.id);
  const all = groups.flatMap((g) => g.cards.map((c) => String(c.id)));
  const patch = moved.to !== moved.from ? { collection_id: moved.to === 'none' ? null : moved.to } : null;
  let full;
  if (order) full = M.mergeOrder(all, order);
  else {
    // in fondo al gruppo di arrivo: subito dopo la sua ultima carta (o in fondo a tutto)
    const rest = all.filter((id) => id !== moved.id);
    const last = groups.find((g) => g.key === moved.to)?.cards.at(-1);
    const at = last ? rest.indexOf(String(last.id)) + 1 : rest.length;
    full = [...rest.slice(0, at), moved.id, ...rest.slice(at)];
  }
  await saveCardOrder(full, card && patch ? { id: card.id, ...patch } : null);
  if (patch || !order) fillList(R.list);
}

// Salva il nuovo ordine delle gradate (solo le carte che cambiano posto) e la collezione della carta spostata
async function saveCardOrder(order, patch = null) {
  const changes = M.sortOrderChanges(order, R.cards.map((c) => ({ ...c, id: String(c.id) })));
  const pos = new Map(order.map((id, i) => [id, i + 1]));
  for (const c of R.cards) c.sort_order = pos.get(String(c.id)) ?? c.sort_order;
  const updates = new Map(changes.map((r) => [r.id, { sort_order: r.sort_order }]));
  if (patch) {
    const card = R.cards.find((c) => c.id === patch.id);
    card.collection_id = patch.collection_id;
    updates.set(String(patch.id), { ...(updates.get(String(patch.id)) ?? {}), collection_id: patch.collection_id });
  }
  if (!updates.size) return;
  try {
    await Promise.all([...updates].map(([id, u]) => rows(sb.from(R.table).update(u).eq('id', id).select('id'))));
  } catch (e) {
    say('Ordine delle carte non salvato: ' + e.message + '.' + SQL_HINT, true);
  }
}

// Gruppi riordinabili: si trascina la maniglia ⠿ dell'intestazione (mouse e dito), da tastiera con le frecce su e
// giù; «Senza collezione» resta in fondo. Con alcuni gruppi nascosti dalla ricerca gli altri restano al loro posto.
function groupSortable(box) {
  const secs = () => [...box.querySelectorAll(':scope > section.slab-group')].filter((s) => s.dataset.key !== 'none');
  const keys = () => secs().map((s) => s.dataset.key);
  const done = (before) => { if (keys().join() !== before) saveCollectionOrder(keys()); };
  box.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.col-grip');
    if (!grip || e.button > 0) return;
    e.preventDefault();
    const sec = grip.closest('section');
    const before = keys().join(), pointer = e.pointerId;
    sec.classList.add('dragging');
    document.body.classList.add('sorting');
    const move = (ev) => {
      if (ev.pointerId !== pointer) return;
      if (ev.clientY < 70) window.scrollBy(0, -14);
      else if (ev.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      const others = secs().filter((s) => s !== sec);
      const at = others.find((s) => { const r = s.getBoundingClientRect(); return ev.clientY < r.top + Math.min(r.height, 80) / 2; })
        ?? box.querySelector(':scope > section[data-key="none"]');
      if (at !== sec.nextElementSibling) box.insertBefore(sec, at);
    };
    const up = (ev) => {
      if (ev.pointerId !== pointer) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      sec.classList.remove('dragging');
      document.body.classList.remove('sorting');
      done(before);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  box.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.col-grip');
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!grip || !step) return;
    e.preventDefault();
    const sec = grip.closest('section'), before = keys().join();
    const list = secs(), i = list.indexOf(sec), sib = list[i + step];
    if (!sib) return;
    box.insertBefore(sec, step < 0 ? sib : sib.nextElementSibling);
    grip.focus();
    done(before);
  });
}

// Salva l'ordine delle collezioni (shown: id visibili nel nuovo ordine)
async function saveCollectionOrder(shown) {
  const all = M.sortCollections(R.collections).map((c) => c.id);
  const order = M.mergeOrder(all, shown);
  const changes = order.map((id, i) => ({ id, sort_order: i + 1 })).filter((r) => R.collections.find((c) => c.id === r.id)?.sort_order !== r.sort_order);
  for (const r of changes) R.collections.find((c) => c.id === r.id).sort_order = r.sort_order;
  if (!changes.length) return;
  try {
    await Promise.all(changes.map((r) => rows(sb.from('tcg_collections').update({ sort_order: r.sort_order }).eq('id', r.id).select('id'))));
  } catch (e) {
    say('Ordine delle collezioni non salvato: ' + e.message + '.' + SQL_HINT, true);
  }
}

// Nuova collezione (dalla barra o dalla finestra della carta): restituisce quella creata o null
async function createCollection(name, color = null) {
  const err = M.collectionNameError(name, R.collections);
  if (err) { say(err, true); return null; }
  const rec = { name: name.trim(), color, sort_order: Math.max(0, ...R.collections.map((c) => c.sort_order ?? 0)) + 1 };
  try {
    const [saved] = await rows(sb.from('tcg_collections').insert(rec).select('*'));
    R.collections = [...R.collections, saved];
    return saved;
  } catch (e) {
    say('Collezione non creata: ' + e.message + '.' + SQL_HINT, true);
    return null;
  }
}
async function addCollection() {
  const res = await groupDialog({ title: 'Nuova collezione', ok: 'Crea collezione', colors: FAVORITE_COLORS });
  if (!res) return;
  clearMsg();
  const col = await createCollection(res.name, res.color);
  if (!col) return;
  fillList(R.list);
  say(`Collezione «${col.name}» creata: trascinaci dentro le carte o sceglila nella finestra della carta.`);
}
// ⋯ di una collezione: nome e colore; «Elimina» solo se è vuota
async function editCollection(col, count) {
  const res = await groupDialog({ title: `Collezione «${col.name}»`, name: col.name, color: col.color ?? null, ok: 'Salva',
                                  colors: FAVORITE_COLORS, canDelete: count === 0 });
  if (!res) return;
  clearMsg();
  try {
    if (res.remove) {
      await rows(sb.from('tcg_collections').delete().eq('id', col.id));
      R.collections = R.collections.filter((c) => c.id !== col.id);
      say(`Collezione «${col.name}» eliminata.`);
    } else {
      const err = M.collectionNameError(res.name, R.collections, col.id);
      if (err) return say(err, true);
      const [saved] = await rows(sb.from('tcg_collections').update({ name: res.name, color: res.color }).eq('id', col.id).select('*'));
      R.collections = R.collections.map((c) => (c.id === col.id ? saved : c));
    }
  } catch (e) {
    return say('Collezione non salvata: ' + e.message + '.' + SQL_HINT, true);
  }
  fillList(R.list);
}

export function condBadge(code) {
  return h('span', { class: 'cond cond-' + code, title: M.conditionLabel(code) }, code);
}

// lingua, condizioni ed espansione dell'ultima carta salvata, proposte nella successiva
const remember = (key, value) => { try { localStorage.setItem('tcg.' + key, value); } catch { /* ignorato */ } };
const recall = (key, fallback) => { try { return localStorage.getItem('tcg.' + key) || fallback; } catch { return fallback; } };

// Nome della lingua di TCGdex (it -> Italiano)
const DEX_LABEL = { it: 'Italiano', en: 'Inglese', fr: 'Francese', de: 'Tedesco', es: 'Spagnolo', pt: 'Portoghese',
                    ja: 'Giapponese', ko: 'Coreano', 'zh-tw': 'Cinese' };
// Lingue di TCGdex con cui si leggono le espansioni di una famiglia ('int' = occidentali: nomi in inglese, poi in italiano)
const familyLangs = (family) => (family === 'int' ? ['en', 'it'] : [family]);

// Espansioni di una famiglia, dalla più recente; le giapponesi con il nome inglese della tabella (deciso con Mattia)
const setsCache = new Map();
function familySets(family) {
  if (!setsCache.has(family)) {
    const p = Promise.all(familyLangs(family).map((l) => D.setList(l))).then((lists) => M.mergeSetLists(lists).map((s) =>
      (family !== 'int' && JP_SETS[s.id] ? { ...s, name: JP_SETS[s.id], names: [JP_SETS[s.id], ...s.names] } : s)));
    p.catch(() => setsCache.delete(family));
    setsCache.set(family, p);
  }
  return setsCache.get(family);
}

// Espansione dal codice: identificativo di TCGdex (SV2a, sv03.5) o, per le occidentali, sigla ufficiale (MEW); null se non c'è
async function setByCode(code, family) {
  const c = String(code ?? '').trim();
  if (!c) return null;
  const all = await familySets(family);
  const exact = all.find((s) => s.id.toLowerCase() === c.toLowerCase());
  if (exact || family !== 'int') return exact ?? null;
  const id = await D.byCode(c.toUpperCase()).catch(() => null);
  return all.find((s) => s.id === id) ?? null;
}

/**
 * Scelta di un'espansione dall'elenco ufficiale di TCGdex (deciso con Mattia: sempre dall'elenco, così non si
 * sbaglia): campo di ricerca per nome, id o sigla (MEW) con l'elenco sotto. used: espansioni già nella
 * collezione ({ id, name }), proposte per prime. onPick(set o null).
 */
export function setPicker({ id, family, current, used = [], onPick }) {
  let sets = null, chosen = current ?? null, run = 0;
  const label = (s) => `${s.name} · ${s.id}`;
  const input = h('input', { id, type: 'search', autocomplete: 'off', placeholder: 'Cerca per nome o sigla (151, MEW, sv03.5…)',
                             value: chosen ? label(chosen) : '' });
  const ul = h('ul', { class: 'tcg-sets tcg-set-drop', hidden: true });
  // ↻ riscarica l'elenco da TCGdex (deciso con Mattia: per un'espansione appena aggiunta, senza aspettare i 7 giorni)
  const status = h('p', { class: 'hint tcg-set-status', role: 'status', hidden: true });
  const refresh = h('button', { type: 'button', class: 'quiet small tcg-set-refresh', title: 'Aggiorna l\'elenco delle espansioni da TCGdex',
    'aria-label': 'Aggiorna l\'elenco delle espansioni', onclick: async () => {
      refresh.disabled = true;
      status.hidden = false;
      status.textContent = 'Aggiorno l\'elenco da TCGdex…';
      const before = sets?.length ?? (await load().catch(() => null))?.length ?? null;
      D.forgetSetLists();
      setsCache.clear();
      sets = null;
      try {
        const all = await load();
        const added = before == null ? 0 : all.length - before;
        status.textContent = `Elenco aggiornato: ${all.length} espansioni` + (added > 0 ? ` (${added} nuove).` : '.');
        if (document.activeElement === input) fill();
      } catch (e) {
        status.textContent = 'Elenco non aggiornato: ' + e.message + '.';
      } finally { refresh.disabled = false; }
    } }, '↻');
  const load = async () => {
    sets ??= await familySets(family);
    return sets;
  };
  async function fill() {
    const mine = ++run;
    ul.hidden = false;
    let all;
    try { all = await load(); } catch (e) {
      ul.replaceChildren(h('li', { class: 'muted' }, 'Espansioni non caricate: ' + e.message + '.'));
      return;
    }
    let q = input.value.trim();
    if (chosen && q === label(chosen)) q = '';
    const byId = new Map(all.map((s) => [s.id, s]));
    let shown = q ? M.rankSets(all, q)
      : [...used.map((u) => byId.get(u.id)).filter(Boolean), ...all];
    // sigla ufficiale (MEW): solo per le espansioni occidentali, che la hanno
    if (family === 'int' && /^[a-z0-9]{2,5}$/i.test(q)) {
      const hit = await D.byCode(q.toUpperCase()).catch(() => null);
      if (hit && byId.has(hit)) shown = [byId.get(hit), ...shown];
    }
    if (mine !== run) return;
    shown = [...new Set(shown)].slice(0, 60);
    ul.replaceChildren(...(shown.length ? shown.map((s) => h('li', null,
      h('button', { type: 'button', class: s.id === chosen?.id ? 'on' : null, onmousedown: (ev) => ev.preventDefault(), onclick: () => pick(s) },
        h('strong', null, s.name), h('span', { class: 'muted' }, ` · ${s.id}${s.official ? ' · ' + s.official + ' carte' : ''}`),
        s.names.length > 1 ? h('span', { class: 'muted' }, ` · ${s.names.slice(1).join(' · ')}`) : '')))
      : [h('li', { class: 'muted' }, 'Nessuna espansione: prova con meno parole.')]));
  }
  function pick(s) {
    chosen = s;
    input.value = label(s);
    ul.hidden = true;
    onPick(s);
  }
  input.addEventListener('focus', fill);
  input.addEventListener('input', () => {
    if (!input.value.trim() && chosen) { chosen = null; onPick(null); }
    fill();
  });
  input.addEventListener('blur', () => { ul.hidden = true; if (chosen) input.value = label(chosen); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !ul.hidden) { ev.preventDefault(); ev.stopPropagation(); ul.hidden = true; }
    if (ev.key === 'ArrowDown' && !ul.hidden) { ev.preventDefault(); ul.querySelector('button')?.focus(); }
  });
  ul.addEventListener('keydown', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const items = [...ul.querySelectorAll('button')];
    const i = items.indexOf(b);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[i + 1]?.focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); (items[i - 1] ?? input).focus(); }
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ul.hidden = true; input.focus(); }
  });
  ul.addEventListener('focusout', (ev) => { if (!ul.contains(ev.relatedTarget) && ev.relatedTarget !== input) ul.hidden = true; });
  return {
    el: h('div', { class: 'tcg-set-pick' }, h('div', { class: 'tcg-set-row' }, input, refresh), ul, status),
    input,
    get: () => chosen,
    // scelta fatta da fuori (ricerca per nome)
    select(s) { pick(s); },
    // scelta tolta senza avvisare (la versione occidentale si cerca di nuovo)
    clear() { chosen = null; input.value = ''; },
    // cambio di famiglia (lingua della carta da occidentale ad asiatica o il contrario): si sceglie di nuovo
    setFamily(f) {
      if (f === family) return;
      family = f; sets = null;
      if (chosen) { chosen = null; input.value = ''; onPick(null); }
    }
  };
}

// Espansioni già nella collezione per una famiglia: [{ id, name }], le più usate prima
function usedSets(field, family) {
  const count = new Map();
  for (const c of R.cards) {
    const id = c[field];
    if (!id) continue;
    const fam = field === 'tcgdex_set' ? M.dexFamily(c.language) : M.altFamily(c.language);
    if (fam !== family) continue;
    count.set(id, (count.get(id) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([id]) => ({ id }));
}
// Carte di un'espansione in una lingua, comprese le sotto-espansioni (Galleria Galar): [[localId, image, nome, setId]]
async function allCards(lang, setId) {
  const main = await D.setCards(lang, setId);
  const out = (main?.cards ?? []).map((c) => [...c, setId]);
  for (const id of M.subsetIds(setId, await D.setList(lang).catch(() => []))) {
    const sub = await D.setCards(lang, id).catch(() => null);
    out.push(...(sub?.cards ?? []).map((c) => [...c, id]));
  }
  return out;
}

// Finestra per aggiungere (card null) o modificare una carta (deciso con Mattia): lingua, espansione (ricerca
// nell'elenco di TCGdex), carta (ricerca per numero o nome occidentale tra le carte dell'espansione in quella
// lingua) e condizioni; a destra l'anteprima della foto che si vedrà. Se non è quella giusta, «Non è lei?»
// apre sotto foto da mostrare, altra versione, indirizzo della foto e nomi. «Salva e aggiungi un'altra» tiene
// espansione, lingua e condizioni.
// onClose: chiamata quando la finestra si chiude, salvo con «Elimina» (dall'anteprima si torna all'anteprima)
function openCard(card, onClose = null) {
  let removing = false;
  clearMsg();
  const field = (id, label, input, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), input, hint ?? '');
  let last = null;
  try { last = card ? null : JSON.parse(recall('espansione', 'null')); } catch { last = null; }
  const language = h('select', { id: 'tcg-lang' }, M.LANGUAGES.map((l) =>
    h('option', { value: l.code, selected: (card?.language ?? recall('lingua', 'IT')) === l.code }, l.label)));
  const family = () => M.dexFamily(language.value);
  const altFam = () => M.altFamily(language.value);
  const fromLast = last && last.family === family();
  let official = card ? card.set_total : fromLast ? last.official : null;
  let chosenCode = card?.set_code ?? (fromLast ? last.set_code ?? null : null);   // codice stampato (SV2a, MEW)
  const setName = h('input', { id: 'tcg-set', autocomplete: 'off', value: card?.set_name ?? (fromLast ? last.set_name : '') });
  const name = h('input', { id: 'tcg-name', autocomplete: 'off', value: card?.card_name ?? '' });
  const altNumber = h('input', { id: 'tcg-alt-num', autocomplete: 'off', placeholder: '199', value: card?.alt_number ?? '' });
  const altHint = h('p', { class: 'hint' });
  const setHint = h('p', { class: 'hint' });
  const cardHint = h('p', { class: 'hint' });
  let condition = card?.condition ?? recall('condizioni', 'NM');
  const condBox = h('div', { class: 'cond-pick', role: 'radiogroup', 'aria-label': 'Condizioni' });
  const drawConds = () => condBox.replaceChildren(...M.CONDITIONS.map((c) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(c.code === condition), title: c.label,
                  class: 'cond cond-' + c.code + (c.code === condition ? ' on' : ''),
                  onclick: () => { condition = c.code; drawConds(); } }, c.code)));
  drawConds();
  // stato (Owned, Delivering, Wish): nuove carte con quello dell'ultima salvata
  // gradate: casa di gradazione (proposta quella dell'ultima salvata) e voto
  const graderSel = h('select', { id: 'tcg-grader' }, M.GRADERS.map((g) => h('option', { value: g }, g)));
  graderSel.value = card?.grader ?? recall('casa', 'PSA');
  const gradeInput = h('input', { id: 'tcg-grade', inputmode: 'decimal', autocomplete: 'off', placeholder: '10', class: 'tcg-grade-input',
                                   value: card?.grade != null ? M.formatGrade(card.grade) : '' });
  const certInput = h('input', { id: 'tcg-cert', autocomplete: 'off', placeholder: '42955796', value: card?.cert_number ?? '' });
  // foto dell'etichetta (gradate, deciso con Mattia): solo da file, caricata nello spazio foto con «Salva»; se c'è,
  // nell'elenco prende il posto dell'etichetta disegnata
  let labelBlob = null, dropLabel = false;
  const labelPreview = h('div', { class: 'label-upload-preview' });
  const labelHint = h('p', { class: 'hint' });
  const labelDrop = h('button', { type: 'button', class: 'quiet danger', onclick: () => {
    labelBlob = null; dropLabel = true; labelHint.textContent = 'La foto dell\'etichetta si toglie con «Salva».'; showLabel(); } }, 'Togli');
  const showLabel = () => {
    const src = labelBlob ? URL.createObjectURL(labelBlob) : !dropLabel && card?.label_path ? R.mine.get(card.label_path) ?? null : null;
    labelPreview.replaceChildren(src ? h('img', { src, alt: 'Foto dell\'etichetta' }) : h('span', { class: 'muted' }, 'Nessuna: si vede l\'etichetta disegnata'));
    labelDrop.hidden = !src;
  };
  const pickLabel = async () => {
    const f = await PS.pickFile();
    if (!f) return;
    labelHint.textContent = 'Preparo la foto…';
    try {
      labelBlob = await P.prepareImage(f, { trim: PS.trimOn(), max: 1200 });
      dropLabel = false;
      labelHint.textContent = `Foto pronta (${Math.round(labelBlob.size / 1024)} KB): si carica con «Salva».`;
    } catch (e) {
      labelHint.textContent = 'Foto non usata: ' + e.message + '.';
    }
    showLabel();
  };
  if (graded()) showLabel();
  // collezione (gradate): una esistente, nessuna o «Nuova collezione…» con il nome; proposta l'ultima usata
  const colSel = h('select', { id: 'tcg-col' },
    h('option', { value: '' }, 'Nessuna'),
    M.sortCollections(R.collections ?? []).map((c) => h('option', { value: c.id }, c.name)),
    h('option', { value: 'new' }, 'Nuova collezione…'));
  const lastCol = recall('gradate.sottocollezione', '');
  colSel.value = card ? (card.collection_id ?? '') : (R.collections?.some((c) => c.id === lastCol) ? lastCol : '');
  if (colSel.value === 'new') colSel.value = '';
  const colName = h('input', { id: 'tcg-col-name', autocomplete: 'off', maxlength: 40, placeholder: 'Nome della collezione', hidden: true });
  colSel.addEventListener('change', () => { colName.hidden = colSel.value !== 'new'; if (!colName.hidden) colName.focus(); });
  const statusSel = h('select', { id: 'tcg-status' }, M.STATUSES.map((s) => h('option', { value: s.code }, s.label)));
  statusSel.value = card ? M.statusOf(card) : M.statusOf({ status: recall('stato', 'owned') });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  // foto: indirizzo scritto a mano e scelta di quella da mostrare (vuota = automatica)
  let photoUrl = card?.photo_url ?? '';
  let choice = card?.photo_choice ?? '';

  // espansione scelta: nome inglese (per le giapponesi dalla tabella JP_SETS; se manca, quello già usato in
  // collezione o da scrivere), codice stampato e totale; poi l'elenco delle sue carte
  const own = setPicker({ id: 'tcg-dex', family: family(), used: usedSets('tcgdex_set', family()),
    current: card?.tcgdex_set ? { id: card.tcgdex_set, name: card.set_name, names: [card.set_name] }
      : fromLast ? { id: last.id, name: last.set_name, names: [last.set_name] } : null,
    onPick: async (s) => {
      setHint.textContent = '';
      clearCard();
      if (!s) { official = null; chosenCode = null; return; }
      const asian = M.isAsian(language.value);
      const mine = R.cards.find((c) => c.tcgdex_set === s.id && M.dexFamily(c.language) === family());
      if (!asian || JP_SETS[s.id]) setName.value = s.name;
      else {
        setName.value = mine?.set_name ?? '';
        if (!setName.value) setHint.textContent = 'Nome inglese non in tabella: scrivilo, varrà per le prossime carte di questa espansione.';
      }
      official = s.official ? String(s.official) : mine?.set_total ?? null;
      chosenCode = asian ? s.id : mine?.set_code ?? null;
      if (!chosenCode && !asian) {
        const det = await D.setCards('en', s.id).catch(() => null) ?? await D.setCards('it', s.id).catch(() => null);
        if (own.get()?.id !== s.id) return;
        chosenCode = det?.code ?? s.id.toUpperCase();
      }
      cardInput.focus();
    } });

  // ---- carta: ricerca per numero o nome tra le carte dell'espansione nella lingua della carta ----
  let setRows = null, rowsKey = null, rowsLoad = null;
  let picked = card?.card_number ? { localId: card.card_number, name: card.card_name, setId: card.tcgdex_set } : null;
  const label = (r) => `${r.localId} · ${r.name}`;
  const cardInput = h('input', { id: 'tcg-card', type: 'search', autocomplete: 'off', placeholder: 'Numero o nome (65, Gyarados…)',
                                 value: card ? `${M.formatNumber(card)} · ${card.card_name}` : '' });
  const cardList = h('ul', { class: 'tcg-sets tcg-set-drop', hidden: true });
  // nome proposto in inglese: si sostituisce solo se è vuoto o se l'aveva proposto l'app
  let autoName = null;
  const fillName = (v) => {
    if (!v || (name.value.trim() && name.value !== autoName)) return;
    name.value = v;
    autoName = v;
  };
  function loadRows() {
    const s = own.get();
    if (!s) return Promise.resolve([]);
    const key = `${language.value}|${s.id}`;
    if (rowsKey === key && rowsLoad) return rowsLoad;
    rowsKey = key;
    const lang = M.dexLang(language.value);
    rowsLoad = (async () => {
      let list;
      if (M.isAsian(language.value)) {
        const ownCards = await allCards(lang, s.id);
        list = M.cardRows(ownCards, null, (n) => M.jpEnglishName(n, JP_SPECIES)).map((r, i) => ({ ...r, setId: ownCards[i][3] }));
      } else {
        const [ownCards, en] = await Promise.all([allCards(lang, s.id), lang === 'en' ? null : allCards('en', s.id).catch(() => [])]);
        const base = ownCards.length ? ownCards : en ?? [];
        list = M.cardRows(ownCards, en, (n) => n).map((r, i) => ({ ...r, setId: base[i][3] }));
      }
      if (rowsKey === key) setRows = list;
      return list;
    })();
    rowsLoad.catch(() => { if (rowsKey === key) { rowsKey = null; rowsLoad = null; } });
    return rowsLoad;
  }
  let listRun = 0;
  async function fillList() {
    const mine = ++listRun;
    if (!own.get()) { cardList.hidden = false; cardList.replaceChildren(h('li', { class: 'muted' }, 'Scegli prima l\'espansione.')); return; }
    cardList.hidden = false;
    if (!setRows) cardList.replaceChildren(h('li', { class: 'muted' }, 'Carico le carte dell\'espansione…'));
    let all;
    try { all = await loadRows(); } catch (e) {
      if (mine === listRun) cardList.replaceChildren(h('li', { class: 'muted' }, 'Carte non caricate: ' + e.message + '.'));
      return;
    }
    if (mine !== listRun) return;
    let q = cardInput.value.trim();
    if (picked && q === label(picked)) q = '';
    if (card && q === `${M.formatNumber(card)} · ${card.card_name}`) q = '';
    const shown = all.filter((r) => M.matchCardRow(r, q)).slice(0, 80);
    cardList.replaceChildren(...(shown.length ? shown.map((r) => h('li', null,
      h('button', { type: 'button', class: picked && M.localKey(r.localId) === M.localKey(picked.localId) ? 'on' : null,
                    onmousedown: (ev) => ev.preventDefault(), onclick: () => pickCard(r) },
        h('strong', null, r.localId), ' ', r.name, r.orig ? h('span', { class: 'muted' }, ` · ${r.orig}`) : '')))
      : [h('li', { class: 'muted' }, all.length ? 'Nessuna carta: prova con il numero.' : 'TCGdex non ha le carte di questa espansione.')]));
  }
  function pickCard(r) {
    picked = r;
    cardInput.value = label(r);
    cardList.hidden = true;
    const asian = M.isAsian(language.value);
    cardHint.textContent = r.only ? 'Su TCGdex questa espansione c\'è solo in inglese: nome e foto vengono dalla carta inglese.' : '';
    if (!asian || r.orig) fillName(r.name);
    else if (!name.value.trim() || name.value === autoName) {
      name.value = '';
      autoName = null;
    }
    if (altAuto) findAlt({ id: `${r.setId}-${r.localId}` });
    else refreshPreview();
  }
  function clearCard() {
    picked = null;
    setRows = null; rowsKey = null; rowsLoad = null;
    cardInput.value = '';
    cardHint.textContent = '';
    if (name.value === autoName) { name.value = ''; autoName = null; }
    if (altAuto) { alt.clear(); altNumber.value = ''; altHint.textContent = ''; altResults.replaceChildren(); }
    refreshPreview();
  }
  cardInput.addEventListener('focus', fillList);
  cardInput.addEventListener('input', () => { if (!cardInput.value.trim()) { picked = null; refreshPreview(); } fillList(); });
  cardInput.addEventListener('blur', () => { cardList.hidden = true; if (picked) cardInput.value = label(picked); });
  cardInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !cardList.hidden) {
      ev.preventDefault();
      cardList.querySelector('button')?.click();
    }
    if (ev.key === 'Escape' && !cardList.hidden) { ev.preventDefault(); ev.stopPropagation(); cardList.hidden = true; }
    if (ev.key === 'ArrowDown' && !cardList.hidden) { ev.preventDefault(); cardList.querySelector('button')?.focus(); }
  });
  cardList.addEventListener('keydown', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const items = [...cardList.querySelectorAll('button')];
    const i = items.indexOf(b);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[i + 1]?.focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); (items[i - 1] ?? cardInput).focus(); }
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cardList.hidden = true; cardInput.focus(); }
  });
  cardList.addEventListener('focusout', (ev) => { if (!cardList.contains(ev.relatedTarget) && ev.relatedTarget !== cardInput) cardList.hidden = true; });
  // numero con il totale ufficiale dell'espansione
  const numberText = () => {
    if (!picked) return '';
    if (card && picked.localId === card.card_number && M.localKey(picked.setId ?? '') === M.localKey(card.tcgdex_set ?? '')) return M.formatNumber(card);
    return official ? `${picked.localId}/${official}` : picked.localId;
  };

  // ---- altra versione: trovata da sola (findWestern o findJapanese) finché non la si sceglie a mano ----
  const alt = setPicker({ id: 'tcg-alt', family: altFam(), used: usedSets('alt_set', altFam()),
    current: card?.alt_set ? { id: card.alt_set, name: card.alt_set_name ?? card.alt_set, names: [card.alt_set_name ?? card.alt_set] } : null,
    onPick: () => { if (!autoPicking) { altAuto = false; altNote = ''; } lookupAlt(); } });
  let altAuto = !card?.alt_set, autoPicking = false, altNote = '';
  const altResults = h('div', { class: 'tcg-card-results' });
  let westRun = 0, altRun = 0;
  async function findAlt(x) {
    const mine = ++westRun;
    const asian = M.isAsian(language.value), lang = M.dexLang(language.value);
    const what = asian ? 'versione occidentale' : 'versione giapponese';
    alt.clear();
    altNumber.value = '';
    altNote = '';
    altResults.replaceChildren();
    altHint.textContent = `Cerco la ${what}…`;
    refreshPreview();
    const r = await (asian ? D.findWestern(lang, x.id) : D.findJapanese(lang, x.id)).catch(() => null);
    if (mine !== westRun || !altAuto) return;
    if (!r?.matches.length) {
      altHint.textContent = `${what[0].toUpperCase() + what.slice(1)} non trovata in automatico: indicala a mano${asian ? ' o cerca per nome' : ''}.`;
      if (asian && !name.value.trim()) more.open = true;
      return;
    }
    if (r.sure) { await setAltFrom(r.best, 'Trovata in automatico.'); return; }
    altHint.textContent = r.matches.length === 1 ? `Possibile ${what} (dati incompleti su TCGdex): sceglila se è quella giusta.`
      : `${r.matches.length} versioni possibili: scegli quella giusta.`;
    showWestChoices(r.matches);
    if (asian) more.open = true;
  }
  async function setAltFrom(e, note) {
    const sid = M.setIdOf(e.id);
    const set = (await familySets(altFam()).catch(() => [])).find((s) => s.id === sid) ?? { id: sid, name: sid, names: [sid] };
    altNote = note;
    altNumber.value = e.localId;
    autoPicking = true;
    alt.select(set);
    autoPicking = false;
    altResults.replaceChildren();
  }
  async function showWestChoices(list) {
    const names = new Map((await familySets(altFam()).catch(() => [])).map((s) => [s.id, s.name]));
    altResults.replaceChildren(h('ul', { class: 'tcg-cards' }, list.slice(0, 24).map((e) => {
      const sname = names.get(M.setIdOf(e.id)) ?? M.setIdOf(e.id);
      const none = () => h('span', { class: 'tcg-card-none' }, '?');
      // pokemontcg.io ha solo carte inglesi: per una giapponese senza foto il suo indirizzo darebbe un'altra
      // carta (neo3 23 è Skarmory, non lo Shining Gyarados giapponese neo3 023)
      const src = e.image ? M.dexImage(e.image, 'low') : altFam() === 'int' ? M.ptcgImage(e.id) : null;
      return h('li', null, h('button', { type: 'button', title: `${e.name} · ${sname} · ${e.localId}`,
                                          onclick: () => { altAuto = false; setAltFrom(e, 'Scelta tra le possibili.'); } },
        src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async',
                         onerror: (ev) => ev.target.replaceWith(none()),
                         onload: (ev) => { if (M.isPlaceholder(ev.target)) ev.target.replaceWith(none()); } }) : none(),
        h('span', { class: 'tcg-card-cap' }, h('strong', null, e.localId), ' ', sname, e.rarity ? ` · ${e.rarity}` : '',
          altFam() === 'ja' ? h('span', { class: 'muted' }, ` · ${e.name}`) : '')));
    })));
  }
  async function lookupAlt() {
    const mine = ++altRun;
    refreshPreview();
    const s = alt.get(), n = M.parseNumber(altNumber.value).number;
    if (!s || !n) { if (!altAuto || !s) altHint.textContent = altNote; return; }
    altHint.textContent = 'Cerco la carta su TCGdex…';
    let x = null;
    for (const l of familyLangs(altFam())) {
      x = await D.cardIn(l, s.id, n).catch(() => null);
      if (x) break;
    }
    if (mine !== altRun) return;
    altHint.textContent = (altNote ? altNote + ' ' : '') + (x ? `Su TCGdex: ${x.name}, n. ${x.localId}.` : `Su TCGdex il numero ${n} non c'è in questa espansione.`);
    // carta asiatica: il nome inglese esatto è quello della versione occidentale
    if (x && M.isAsian(language.value)) fillName(x.name);
  }
  const later = (fn) => { let t = null; return () => { clearTimeout(t); t = setTimeout(fn, 350); }; };
  altNumber.addEventListener('input', () => { altAuto = false; altNote = ''; });
  altNumber.addEventListener('input', later(lookupAlt));
  const altSearchBtn = h('button', { type: 'button', class: 'quiet', hidden: !M.isAsian(language.value),
                                     onclick: () => searchAlt(name.value || picked?.name, altResults, (x, setInfo) => {
                                       altAuto = false;
                                       altNote = '';
                                       altNumber.value = x.localId;
                                       alt.select({ id: setInfo.id, name: setInfo.name, names: [setInfo.name] });
                                       altResults.replaceChildren();
                                     }) }, 'Cerca per nome');

  // ---- anteprima: la foto che si vedrà (lingua della carta, altra versione, indirizzo; vedi photoPlan) ----
  const preview = h('div', { class: 'tcg-add-preview' });
  const choicesBox = h('div');
  let photos = null, previewRun = 0;
  const draft = () => ({ language: language.value, tcgdex_set: own.get()?.id ?? null, card_number: picked?.localId ?? null,
                         alt_set: alt.get()?.id ?? null, alt_number: M.parseNumber(altNumber.value).number ?? null,
                         photo_url: photoUrl || null, photo_choice: choice || null });
  const sourceText = (s, x) => {
    if (s === 'own') return `Foto in ${M.languageLabel(language.value).toLowerCase()}${x.ptcg ? ' (pokemontcg.io)' : ''}`;
    if (s === 'alt') return `Foto ${(DEX_LABEL[x.lang] ?? x.lang).toLowerCase()}${x.same ? ' della stessa carta' : `: ${x.setName} n. ${x.number}`}${x.ptcg ? ' (pokemontcg.io)' : ''}`;
    if (s === 'pokeos') return 'Foto da pokeos';
    return 'Foto dal tuo indirizzo';
  };
  async function refreshPreview() {
    const mine = ++previewRun;
    const d = draft();
    if (!d.tcgdex_set || !d.card_number) {
      photos = null;
      preview.replaceChildren(h('div', { class: 'tcg-add-img empty' }, '?'), h('p', { class: 'muted' }, 'Scegli espansione e carta: qui vedrai la foto.'));
      drawChoices();
      return;
    }
    preview.replaceChildren(h('div', { class: 'tcg-add-img empty loading' }, ''), h('p', { class: 'muted' }, 'Cerco la foto…'));
    let p;
    try { p = await resolvePhotos(d); } catch { p = null; }
    if (mine !== previewRun) return;
    photos = p;
    const shown = p ? M.shownSource(p.avail, choice || null) : null;
    const img = shown ? p[shown] : null;
    preview.replaceChildren(
      img ? h('img', { class: 'tcg-add-img', src: img.big, alt: 'Anteprima della carta', onerror: (ev) => { ev.target.src = img.src; } })
        : h('div', { class: 'tcg-add-img empty' }, '?'),
      h('p', { class: img ? 'muted' : 'hint' }, img ? sourceText(shown, img)
        : p?.error ? 'TCGdex non risponde: riprova più tardi.' : 'Nessuna foto: scegline un\'altra con «Non è lei?».'),
      img && shown === 'alt' && M.isAsian(language.value) === false && !img.same ? h('p', { class: 'hint' }, 'Manca la foto occidentale: questa è la versione giapponese.') : '');
    drawChoices();
  }
  function drawChoices() {
    const p = photos;
    const titles = { own: 'Lingua della carta', pokeos: 'pokeos', alt: 'Altra versione', url: 'Indirizzo' };
    const sub = (s) => {
      if (!p) return 'scegli prima la carta';
      const x = p[s];
      if (x?.src) return sourceText(s, x).replace(/^Foto /, '');
      if (x?.error) return 'TCGdex non risponde';
      if (s === 'own') return x?.missing === 'foto' ? 'TCGdex ha la carta ma non la foto' : 'TCGdex non ha la carta in questa lingua';
      if (s === 'alt') return x?.missing === 'none' ? 'indica l\'altra versione qui sotto' : 'nessuna foto';
      if (s === 'pokeos') return x?.missing === 'none' ? 'nessuna pagina di pokeos per questa espansione (si indica dalla foto grande)' : 'pokeos non ha la foto';
      return photoUrl ? 'l\'immagine non si carica da questo indirizzo' : 'scrivi l\'indirizzo qui sotto';
    };
    const radio = (value, title, text, enabled, mini) => {
      const r = h('input', { type: 'radio', name: 'tcg-add-shown', value, checked: choice === value, disabled: !enabled });
      r.addEventListener('change', () => { choice = value; refreshPreview(); });
      return h('label', { class: 'tcg-choice' + (enabled ? '' : ' off') }, r,
        mini ? h('img', { src: mini, alt: '', class: 'tcg-choice-img' }) : h('span', { class: value ? 'tcg-choice-img none' : 'tcg-choice-img' }, value ? '?' : ''),
        h('span', null, h('strong', null, title), h('br'), h('span', { class: 'muted' }, text)));
    };
    choicesBox.replaceChildren(h('fieldset', { class: 'tcg-choices' },
      h('legend', null, 'Foto da mostrare'),
      radio('', 'Automatica', 'la prima disponibile: lingua della carta, pokeos, altra versione, indirizzo', true, null),
      ...M.PHOTO_SOURCES.map((s) => radio(s, titles[s], sub(s), Boolean(p?.avail[s]), p?.[s]?.src ?? null))));
  }
  // indirizzo della foto scritto a mano: si prova prima di usarlo
  const urlInput = h('input', { id: 'tcg-url', type: 'url', placeholder: 'https://…', value: photoUrl, autocomplete: 'off' });
  const urlHint = h('p', { class: 'hint' });
  async function useUrl() {
    const u = M.validUrl(urlInput.value);
    if (!urlInput.value.trim()) { photoUrl = ''; if (choice === 'url') choice = ''; urlHint.textContent = ''; refreshPreview(); return; }
    if (!u) { urlHint.textContent = 'Scrivi un indirizzo che inizia con http:// o https://.'; return; }
    urlHint.textContent = 'Provo l\'indirizzo…';
    if (!await probe(u)) {
      urlHint.textContent = 'L\'immagine non si carica da questo indirizzo: serve il link diretto all\'immagine (tasto destro sulla foto, «Copia indirizzo immagine»), e alcuni siti non permettono di mostrarla altrove.';
      return;
    }
    photoUrl = u;
    choice = 'url';
    urlHint.textContent = '';
    refreshPreview();
  }
  urlInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); useUrl(); } });

  language.addEventListener('change', () => {
    own.setFamily(family());
    alt.setFamily(altFam());
    altSearchBtn.hidden = !M.isAsian(language.value);
    // stessa famiglia (italiano e inglese): la carta resta, si cercano nomi e foto nella nuova lingua
    const keep = picked;
    setRows = null; rowsKey = null; rowsLoad = null;
    if (keep && own.get()) {
      loadRows().then((list) => {
        const r = list.find((x) => M.localKey(x.localId) === M.localKey(keep.localId));
        if (r) pickCard(r); else clearCard();
      }).catch(() => refreshPreview());
    } else clearCard();
  });

  async function save(again) {
    error.hidden = true;
    const s = own.get(), a = alt.get();
    if (!picked) {
      error.textContent = 'Scegli la carta dall\'elenco.';
      error.hidden = false;
      return;
    }
    const { errors, row } = M.validateCard({ set_name: setName.value, set_code: chosenCode ?? '', number: numberText(),
      card_name: name.value, language: language.value, condition, grader: graderSel.value, grade: gradeInput.value, cert_number: certInput.value, tcgdex_set: s?.id,
      alt_set: a?.id, alt_set_name: a ? (a.name ?? a.id) : '', alt_number: altNumber.value }, { needDex: true, graded: graded() });
    // codice come stampato (SV2a), non tutto maiuscolo
    if (chosenCode && row.set_code === chosenCode.toUpperCase()) row.set_code = chosenCode;
    row.photo_url = photoUrl || null;
    row.photo_choice = choice || null;
    row.status = statusSel.value;
    if (graded() && R.colsReady && colSel.value === 'new') {
      const err = M.collectionNameError(colName.value, R.collections);
      if (err) errors.push(err);
    }
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      if (!name.value.trim() || !setName.value.trim()) more.open = true;
      return;
    }
    // collezione: «Nuova collezione…» la crea adesso
    if (graded() && R.colsReady) {
      let colId = colSel.value || null;
      if (colId === 'new') {
        const made = await createCollection(colName.value);
        if (!made) return;
        colId = made.id;
      }
      row.collection_id = colId;
      remember('gradate.sottocollezione', colId ?? '');
    }
    // foto dell'etichetta: si carica prima di salvare la carta
    let newLabel = null;
    if (graded() && labelBlob) {
      try { newLabel = await P.uploadPhoto('label', labelBlob); } catch (e) {
        error.textContent = 'Foto dell\'etichetta non caricata: ' + e.message;
        error.hidden = false;
        return;
      }
      row.label_path = newLabel;
    } else if (graded() && dropLabel) row.label_path = null;
    const oldLabel = card?.label_path ?? null;
    try {
      if (card) {
        // carta diversa: le foto si cercano di nuovo e quelle trovate non contano come «nuove»
        const changed = ['tcgdex_set', 'card_number', 'language', 'alt_set', 'alt_number'].some((k) => (card[k] ?? null) !== (row[k] ?? null));
        if (changed) row.photo_seen = null;
        R.photos.delete(card.id);
        R.news.delete(card.id);
        const [saved] = await rows(sb.from(R.table).update(row).eq('id', card.id).select('*'));
        R.cards = R.cards.map((c) => (c.id === card.id ? saved : c));
      } else {
        // gradate: la nuova in fondo all'ordine scelto
        if (graded()) row.sort_order = Math.max(R.cards.length, ...R.cards.map((c) => c.sort_order ?? 0)) + 1;
        const [saved] = await rows(sb.from(R.table).insert(row).select('*'));
        R.cards = [...R.cards, saved];
      }
    } catch (e) {
      if (newLabel) P.removePhotos([newLabel]);
      error.textContent = 'Carta non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    if (oldLabel && (newLabel || dropLabel)) P.removePhotos([oldLabel]);
    labelBlob = null;
    dropLabel = false;
    if (newLabel) loadMine([newLabel]);
    remember('espansione', JSON.stringify({ family: M.dexFamily(row.language), id: row.tcgdex_set, set_name: row.set_name,
                                            set_code: row.set_code, official }));
    remember('lingua', row.language);
    if (graded()) remember('casa', row.grader); else remember('condizioni', row.condition);
    remember('stato', row.status);
    drawRaw();
    if (again) {
      picked = null;
      cardInput.value = '';
      cardHint.textContent = '';
      name.value = '';
      autoName = null;
      altAuto = true;
      altNote = '';
      alt.clear();
      altNumber.value = '';
      altHint.textContent = '';
      altResults.replaceChildren();
      gradeInput.value = '';
      certInput.value = '';
      labelHint.textContent = '';
      if (graded()) showLabel();
      photoUrl = '';
      urlInput.value = '';
      choice = '';
      more.open = false;
      refreshPreview();
      say(`${row.card_name} aggiunta. Scegli la prossima carta.`);
      cardInput.focus();
    } else {
      dlg.close();
      say(card ? `${row.card_name}: modifiche salvate.` : `${row.card_name} aggiunta.`);
    }
  }

  const more = h('details', { class: 'tcg-more' },
    h('summary', null, 'Non è lei? Scegli un\'altra immagine'),
    choicesBox,
    h('fieldset', { class: 'tcg-alt' },
      h('legend', null, 'Altra versione'),
      h('div', { class: 'tcg-form' },
        h('div', { class: 'field wide' }, h('label', { for: 'tcg-alt' }, 'Espansione'), alt.el),
        field('tcg-alt-num', 'Numero', altNumber, altHint),
        h('div', { class: 'field tcg-alt-search' }, altSearchBtn)),
      altResults),
    h('div', { class: 'tcg-form' },
      h('div', { class: 'field wide' }, h('label', { for: 'tcg-url' }, 'Indirizzo della foto (se non c\'è altrove)'),
        h('div', { class: 'tcg-url' }, urlInput, h('button', { type: 'button', class: 'quiet', onclick: useUrl }, 'Usa')), urlHint),
      field('tcg-name', 'Nome della carta (in inglese)', name),
      field('tcg-set', 'Nome dell\'espansione (in inglese)', setName, setHint)));
  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, card ? 'Modifica carta' : 'Aggiungi carta'),
    h('div', { class: 'tcg-add' },
      h('div', { class: 'tcg-add-fields' },
        field('tcg-lang', 'Lingua', language),
        h('div', { class: 'field' }, h('label', { for: 'tcg-dex' }, 'Espansione'), own.el),
        h('div', { class: 'field' }, h('label', { for: 'tcg-card' }, 'Carta'),
          h('div', { class: 'tcg-set-pick' }, cardInput, cardList), cardHint),
        graded() ? h('div', { class: 'tcg-grade-fields' },
          field('tcg-grader', 'Casa di gradazione', graderSel), field('tcg-grade', 'Voto', gradeInput),
          h('div', { class: 'field wide' }, h('label', { for: 'tcg-cert' }, 'Codice di certificazione'), certInput),
          h('div', { class: 'field wide label-upload' }, h('span', { class: 'label' }, 'Foto dell\'etichetta (facoltativa)'),
            h('div', { class: 'label-upload-row' }, labelPreview,
              h('div', { class: 'label-upload-actions' },
                h('button', { type: 'button', class: 'quiet', onclick: pickLabel }, 'Carica foto'), labelDrop, PS.trimSwitch()))
            , labelHint),
          R.colsReady ? h('div', { class: 'field wide' }, h('label', { for: 'tcg-col' }, 'Collezione'), colSel, colName) : '')
          : h('div', { class: 'field' }, h('span', { class: 'label' }, 'Condizioni'), condBox),
        h('div', { class: 'field' }, h('label', { for: 'tcg-status' }, 'Stato'), statusSel)),
      preview),
    more,
    error,
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, 'Salva'),
      !card && h('button', { type: 'button', class: 'quiet', onclick: () => save(true) }, 'Salva e aggiungi un\'altra'),
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
      card && h('button', { type: 'button', class: 'danger quiet push', onclick: async () => { removing = true; dlg.close(); await removeCard(card); } }, 'Elimina')));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); save(false); });
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => { dlg.remove(); if (!removing) onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  refreshPreview();
  if (card) lookupAlt();
  (own.get() ? cardInput : own.input).focus();
}

// Ricerca per nome nelle espansioni occidentali (inglese, poi italiano), con le miniature: un clic sceglie
// la carta come altra versione. Solo carte fisiche, espansioni più recenti prima.
async function searchAlt(text, box, onPick) {
  text = String(text ?? '').trim();
  if (text.length < 2) { box.replaceChildren(h('p', { class: 'hint' }, 'Scrivi prima il nome della carta (in italiano o in inglese).')); return; }
  box.replaceChildren(h('p', { class: 'muted' }, 'Cerco…'));
  const word = text.split(/[\s'’-]+/).sort((a, b) => b.length - a.length)[0];
  let found = [], sets = [];
  try {
    for (const lang of ['en', 'it']) {
      const [list, s] = await Promise.all([D.searchCards(lang, word), D.setList(lang).catch(() => [])]);
      found = list.filter((x) => M.nameKey(x.name).includes(M.nameKey(text)));
      sets = s;
      if (found.length) break;
    }
  } catch (e) {
    box.replaceChildren(h('p', { class: 'form-error' }, 'Ricerca non riuscita: ' + e.message + '.'));
    return;
  }
  const setName = new Map(sets.map((s) => [s.id, s.name]));
  const list = M.cardResults(found, sets.map((s) => s.id)).slice(0, 60);
  if (!list.length) { box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta con questo nome: scegli espansione e numero dall\'elenco.')); return; }
  box.replaceChildren(h('ul', { class: 'tcg-cards' }, list.map((x) => {
    const sid = M.setIdOf(x.id);
    const sname = setName.get(sid) ?? sid;
    return h('li', null, h('button', { type: 'button', title: `${x.name} · ${sname} · ${x.localId}`,
                                       onclick: () => onPick(x, { id: sid, name: sname }) },
      h('img', { src: x.image ? M.dexImage(x.image, 'low') : M.ptcgImage(x.id), alt: '', loading: 'lazy', decoding: 'async',
                 onerror: (ev) => ev.target.replaceWith(h('span', { class: 'tcg-card-none' }, '?')),
                 onload: (ev) => { if (M.isPlaceholder(ev.target)) ev.target.replaceWith(h('span', { class: 'tcg-card-none' }, '?')); } }),
      h('span', { class: 'tcg-card-cap' }, h('strong', null, x.localId), ' ', sname)));
  })));
}

async function removeCard(card) {
  const ok = await confirmBox({ title: 'Eliminare la carta?', ok: 'Elimina', danger: true,
    lines: [`${card.card_name}, ${card.set_name} ${M.formatNumber(card)}, ${M.languageLabel(card.language)}, ${card.grader ? card.grader + ' ' + M.formatGrade(card.grade) : card.condition}.`] });
  if (!ok) return;
  try {
    await rows(sb.from(R.table).delete().eq('id', card.id));
  } catch (e) {
    say('Carta non eliminata: ' + e.message + '.', true);
    return;
  }
  P.removePhotos([card.photo_path, card.label_path]);
  R.cards = R.cards.filter((c) => c.id !== card.id);
  R.news.delete(card.id);
  drawRaw();
  say(`${card.card_name} eliminata.`);
}

// ---------------------------------------------------------------------
// Foto (deciso con Mattia): tre foto possibili per carta, lingua della carta, altra versione e indirizzo
// scritto a mano (vedi photoPlan); si mostra quella scelta (photo_choice) o la prima disponibile. Una foto
// conta solo se si carica davvero (pokemontcg.io manda il retro della carta al posto di quelle che non ha).
// ---------------------------------------------------------------------

// Prova di caricamento di un'immagine: true se c'è (in memoria per la sessione)
const probes = new Map();
function probe(src) {
  if (!probes.has(src)) {
    probes.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(!M.isPlaceholder(img));
      img.onerror = () => resolve(false);
      img.src = src;
    }));
  }
  return probes.get(src);
}

// Foto da indirizzo senza il bordo bianco attorno alla carta (vedi trimBox): se il sito permette di leggerne i
// pixel si ritaglia in un'immagine in memoria, altrimenti resta com'è. { src, big } o { missing: 'url' }.
const trims = new Map();
export function urlPhoto(u) {
  if (!trims.has(u)) {
    trims.set(u, probe(u).then((ok) => (ok ? new Promise((resolve) => {
      const same = { src: u, big: u };
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onerror = () => resolve(same);
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = img.naturalWidth;
          cv.height = img.naturalHeight;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const box = M.trimBox(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
          if (!box) return resolve(same);
          const out = document.createElement('canvas');
          out.width = box.w;
          out.height = box.h;
          out.getContext('2d').drawImage(img, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
          const src = out.toDataURL('image/webp', 0.92);
          resolve({ src, big: src });
        } catch { resolve(same); }   // pixel non leggibili (il sito non lo permette)
      };
      img.src = u;
    }) : { missing: 'url' })));
  }
  return trims.get(u);
}

// Prima foto che si carica tra i tentativi: { src, big, lang, same, setName, number, name, ptcg } oppure
// { missing: 'none' | 'numero' | 'foto' } o { error: true } se TCGdex non risponde
async function trySource(attempts) {
  if (!attempts.length) return { missing: 'none' };
  let missing = 'numero', error = false;
  for (const a of attempts) {
    let hit;
    try { hit = await D.cardIn(a.lang, a.set, a.number); } catch { error = true; continue; }
    if (!hit) continue;
    missing = 'foto';
    const cands = [];
    if (hit.image) cands.push({ src: M.dexImage(hit.image, 'low'), big: M.dexImage(hit.image, 'high') });
    const p = a.ptcg ? M.ptcgImage(hit.id) : null;
    if (p) cands.push({ src: p, big: M.dexImage(p, 'high'), ptcg: true });
    for (const x of cands) {
      if (await probe(x.src)) return { ...x, lang: a.lang, same: Boolean(a.same), setName: hit.setName, number: hit.localId, name: hit.name };
    }
  }
  return error && missing === 'numero' ? { error: true } : { missing };
}

// Foto da pokeos (deciso con Mattia): dalla pagina indicata per l'espansione e la lingua della carta
async function pokeosPhoto(c) {
  try {
    const path = await PK.pokeosOf(c.tcgdex_set, c.language);
    if (!path || !c.card_number) return { missing: 'none' };
    const u = pokeosImage(path, c.card_number);
    return (await probe(u)) ? { src: u, big: u } : { missing: 'foto' };
  } catch { return { missing: 'none' }; }   // un problema di pokeos non toglie le altre foto
}

// Le foto di una carta e quali ci sono
async function resolvePhotos(c) {
  const plan = M.photoPlan(c);
  const [own, pokeos, alt, url] = await Promise.all([trySource(plan.own), pokeosPhoto(c), trySource(plan.alt),
    c.photo_url ? urlPhoto(c.photo_url) : { missing: 'none' }]);
  return { own, pokeos, alt, url, avail: { own: Boolean(own.src), pokeos: Boolean(pokeos.src), alt: Boolean(alt.src), url: Boolean(url.src) },
           error: Boolean(own.error || alt.error) };
}

// Foto «mie» (deciso con Mattia): indirizzi firmati delle foto caricate nello spazio foto (photo_path)
async function loadMine(paths = R.cards.flatMap((c) => [c.photo_path, c.label_path])) {
  const mine = R;
  const list = paths.filter(Boolean);
  if (!list.length) return;
  try {
    const urls = await P.photoUrls(list);
    if (R !== mine) return;
    for (const [k, v] of urls) R.mine.set(k, v);
    for (const c of R.cards) if (c.photo_path && urls.has(c.photo_path)) paintThumb(c.id);
    // foto delle etichette: al posto dell'etichetta disegnata
    for (const c of R.cards) {
      if (!c.label_path || !urls.has(c.label_path)) continue;
      const b = R.list?.querySelector(`li[data-id="${c.id}"] .label-photo`);
      if (b) { b.classList.remove('loading'); b.replaceChildren(h('img', { src: urls.get(c.label_path), alt: '', decoding: 'async' })); }
    }
  } catch (e) {
    if (R === mine) say('Foto salvate non caricate: ' + e.message, true);
  }
}
const mineUrl = (c) => (c.photo_path ? R.mine.get(c.photo_path) ?? null : null);

// Miniatura accanto al nome: si aggiorna da sola quando le foto arrivano
// Anteprima (deciso con Mattia, js/tcg-preview.js): toccando la foto si apre la carta in grande (le gradate con lo slab
// intero), con «Foto» (la foto grande con la scelta della foto e «La tua foto»), ✎ (la modifica) e ✕; dopo «Foto» e ✎
// si torna all'anteprima. Si scorre tra le carte visibili nell'ordine della griglia (gruppi chiusi esclusi).
// foto grande: la tua, altrimenti quella mostrata nello slot (undefined: ancora da cercare)
function bigPhoto(c) {
  if (c.photo_path) { const u = mineUrl(c); return u ? { src: u } : undefined; }
  const p = R.photos.get(c.id);
  if (!p || p.loading) return undefined;
  const s = M.shownSource(p.avail, c.photo_choice);
  return s ? { src: p[s].big ?? p[s].src, small: p[s].src } : null;
}
function openPreview(id) {
  const card = (x) => R.cards.find((c) => String(c.id) === x);
  PV.openPreview({
    start: id,
    ids: () => [...(R.list?.querySelectorAll('li[data-id]') ?? [])].map((li) => li.dataset.id),
    show: (x, redraw) => {
      const c = card(x);
      const p = bigPhoto(c);
      if (p === undefined && !c.photo_path) R.waits.get(c.id)?.then?.(redraw);   // foto ancora da cercare
      const img = PV.bigImage(p, `${c.card_name}, ${c.set_name} ${M.formatNumber(c)}`,
        [h('strong', null, c.card_name), h('span', null, `${c.set_name} · ${M.formatNumber(c)}`)]);
      return graded() ? slabCase(c, img, false) : img;
    },
    caption: (x) => {
      const c = card(x);
      return [c.card_name, `${c.set_name} ${M.formatNumber(c)}`, M.languageLabel(c.language),
        graded() ? `${c.grader} ${M.formatGrade(c.grade)}` : c.condition].filter(Boolean).join(' · ');
    },
    preload: (x) => bigPhoto(card(x))?.src ?? null,
    actions: [
      { text: 'Foto', label: 'Foto della carta', run: (x, reopen) => { const c = card(x); if (c) openPhoto(c.id, reopen); } },
      { text: '✎', label: 'Modifica la carta', round: true, run: (x, reopen) => { const c = card(x); if (c) openCard(c, reopen); } }],
    kind: graded() ? 'pv-slab' : '',
  });
}

function thumb(c, big = false) {
  const b = h('button', { type: 'button', class: 'tcg-thumb', 'data-big': big ? '1' : null, 'aria-label': 'Foto di ' + c.card_name, onclick: () => openPreview(c.id) });
  R.thumbs.set(c.id, b);
  paintThumb(c.id);
  return b;
}
// Miniatura con il pallino rosso se la foto non è ancora salvata nello spazio foto (deciso con Mattia)
export const unsavedDot = () => h('span', { class: 'unsaved-dot', title: 'Foto non ancora caricata nello spazio foto', 'aria-hidden': 'true' });
// foto caricata nello spazio foto (l'etichetta delle gradate non conta: non mostra la carta)
const hasMine = (c) => Boolean(c.photo_path);
function paintThumb(id) {
  paintThumbBase(id);
  const c = R.cards.find((x) => x.id === id);
  if (c && !hasMine(c)) R.thumbs.get(id)?.append(unsavedDot());
}
function paintThumbBase(id) {
  const b = R.thumbs.get(id);
  if (!b) return;
  const p = R.photos.get(id);
  const c = R.cards.find((x) => x.id === id);
  const base = 'tcg-thumb' + (b.dataset.big ? ' big' : '');
  // foto salvata: vale sempre, senza aspettare le altre fonti
  if (c?.photo_path) {
    const u = mineUrl(c);
    b.className = base + (u ? ' mine' : ' loading');
    b.title = u ? 'La tua foto' : 'Carico la tua foto…';
    b.replaceChildren(u ? h('img', { src: u, alt: '', loading: 'lazy', decoding: 'async' }) : '');
    return;
  }
  if (!p || p.loading || !c) {
    b.className = base + ' loading';
    b.title = 'Cerco la foto…';
    b.replaceChildren('');
    return;
  }
  const src = M.shownSource(p.avail, c.photo_choice);
  const news = R.news.has(id);
  b.className = base + (src ? '' : ' none') + (src === 'alt' ? ' alt' : '') + (news ? ' news' : '');
  b.title = (src === 'alt' ? 'Foto dell\'altra versione' : src === 'url' ? 'Foto dal tuo indirizzo' : src ? 'Foto' : 'Foto non trovata')
    + (news ? ' · nuova foto disponibile' : '');
  b.replaceChildren(src ? h('img', { src: (b.dataset.big ? p[src].big ?? p[src].src : p[src].src), alt: '', loading: 'lazy', decoding: 'async' }) : (b.dataset.big ? h('span', { class: 'tcg-thumb-none' }, 'Foto non trovata') : '?'));
}

// Foto già viste da salvare (prima volta: senza avviso), raccolte e scritte insieme
const seenQueue = new Map();
let seenTimer = null;
function queueSeen(c, text) {
  if (c.photo_seen === text) return;
  c.photo_seen = text;
  seenQueue.set(c.id, text);
  clearTimeout(seenTimer);
  seenTimer = setTimeout(flushSeen, 800);
}
async function flushSeen() {
  const byText = new Map();
  for (const [id, text] of seenQueue) {
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text).push(id);
  }
  seenQueue.clear();
  for (const [text, ids] of byText) {
    try { await rows(sb.from(R.table).update({ photo_seen: text }).in('id', ids)); } catch { /* colonna mancante: si riprova la volta dopo */ }
  }
}

// Cerca le foto delle carte che non le hanno ancora (al massimo 6 carte alla volta)
async function loadPhotos() {
  const todo = R.cards.filter((c) => !R.photos.has(c.id));
  if (!todo.length) return;
  for (const c of todo) {
    R.photos.set(c.id, { loading: true });
    let done;
    const wait = new Promise((r) => { done = r; });
    wait.done = done;
    R.waits.set(c.id, wait);
  }
  const queue = [...todo];
  const worker = async () => {
    while (queue.length) {
      const c = queue.shift();
      let res;
      try { res = await resolvePhotos(c); } catch { res = { own: { error: true }, pokeos: { missing: 'none' }, alt: { error: true }, url: { missing: 'none' }, avail: {}, error: true }; }
      R.photos.set(c.id, res);
      if (!res.error) {
        const news = M.newSources(res.avail, c.photo_seen, res.alt.lang);
        if (c.photo_seen == null) queueSeen(c, M.seenAfter(res.avail, null, res.alt.lang));
        else if (news.length && !c.photo_path) R.news.set(c.id, news);   // con la foto salvata niente avvisi
      }
      paintThumb(c.id);
      R.waits.get(c.id)?.done?.(res);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  drawNews();
}

// «Salva le foto» (deciso con Mattia): le carte visibili (ricerca e stati: Owned, Delivering e Wish) senza foto
// salvata prendono come «mia» la foto che mostrano (o, se non si scarica, la successiva disponibile)
async function saveAll() {
  clearMsg();
  const on = shownStatuses();
  const names = new Map((R.collections ?? []).map((c) => [c.id, c.name]));
  const visible = R.cards.filter((c) => on.has(M.statusOf(c)) && M.matchCard({ ...c, collection_name: names.get(c.collection_id) }, R.query));
  const todo = visible.filter((c) => !hasMine(c));
  if (!todo.length) return say(visible.length ? 'Le carte visibili hanno già tutte la loro foto salvata.' : 'Nessuna carta visibile.');
  say('Cerco le foto delle carte…');
  const found = [];
  for (const c of todo) {
    let p = R.photos.get(c.id);
    if (!p || p.loading) p = await (R.waits.get(c.id) ?? Promise.resolve(null));
    const urls = p && !p.loading ? M.saveOrder(p.avail, M.shownSource(p.avail, c.photo_choice)).flatMap((s) => [p[s].big, p[s].src]) : [];
    if (urls.length) found.push({ c, urls });
  }
  clearMsg();
  const none = todo.length - found.length;
  if (!found.length) return say(`Nessuna delle ${todo.length} carte senza foto salvata ha una foto da salvare: caricale da file dalla foto grande.`, true);
  const yes = await confirmBox({ title: 'Salva le foto', ok: 'Salva', lines: [
    `${found.length === 1 ? '1 carta visibile prende come sua la foto che mostra' : found.length + ' carte visibili prendono come loro la foto che mostrano'} (circa ${Math.max(1, Math.round(found.length * 0.12))} MB nello spazio foto).`,
    none ? `${none === 1 ? '1 carta non ha' : none + ' carte non hanno'} una foto da salvare e restano com'erano.` : '',
    `Bordo: ${PS.trimOn() ? 'si toglie' : 'resta'} (si cambia con «Togli il bordo» nella foto grande).`].filter(Boolean) });
  if (!yes) return;
  const res = await PS.bulkSave(found, async ({ c, urls }) => {
    const path = await PS.saveFromUrls(urls, R.kind);
    try { await savePhoto(c, { photo_path: path }); } catch (e) { P.removePhotos([path]); throw e; }
    R.news.delete(c.id);
  });
  await loadMine();
  drawNews();
  const err = res.failed[0]?.error?.message;
  say([`${res.done === 1 ? '1 foto salvata' : res.done + ' foto salvate'}.`, res.stopped ? 'Interrotto: le altre restano da salvare.' : '',
    res.failed.length ? `${res.failed.length} non riuscite (${err}): riprova o caricale da file.` : ''].filter(Boolean).join(' '), res.failed.length > 0);
}

// Avviso in cima: carte con una foto comparsa dall'ultima volta
function drawNews() {
  const box = R.newsBox;
  if (!box) return;
  const list = R.cards.filter((c) => R.news.has(c.id));
  box.hidden = !list.length;
  if (!list.length) { box.replaceChildren(); return; }
  box.replaceChildren(
    h('p', null, list.length === 1 ? 'C\'è una foto nuova per 1 carta: aprila per sceglierla.'
      : `Ci sono foto nuove per ${list.length} carte: aprile per sceglierle.`),
    h('ul', null, list.slice(0, 30).map((c) => h('li', null,
      h('button', { type: 'button', class: 'link', onclick: () => openPhoto(c.id) },
        `${c.card_name} · ${c.set_name} ${M.formatNumber(c)} · ${R.news.get(c.id).map((s) => (s === 'own' ? 'lingua della carta' : 'altra versione')).join(' e ')}`)))),
    h('button', { type: 'button', class: 'quiet', onclick: () => { for (const c of list) markSeen(c); drawNews(); } }, 'Segna come viste'));
}

// Le foto nuove di una carta diventano viste
function markSeen(c) {
  const p = R.photos.get(c.id);
  R.news.delete(c.id);
  if (p && !p.loading) queueSeen(c, M.seenAfter(p.avail, c.photo_seen, p.alt?.lang));
  paintThumb(c.id);
}

// Salva la foto scelta (o l'indirizzo) e ridisegna miniatura e finestra
async function savePhoto(c, patch) {
  const [saved] = await rows(sb.from(R.table).update(patch).eq('id', c.id).select('*'));
  R.cards = R.cards.map((x) => (x.id === c.id ? saved : x));
  drawUnsaved();
  return saved;
}

// Foto grande con i dati della carta e la scelta della foto da mostrare
// onClose: chiamata quando la finestra si chiude (dall'anteprima si torna all'anteprima)
async function openPhoto(id, onClose = null) {
  clearMsg();
  const box = h('div', { class: 'tcg-photo' });
  const dlg = h('dialog', { class: 'sheet wide' }, box);
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  box.replaceChildren(h('p', { class: 'muted' }, 'Cerco le foto…'));
  let p = R.photos.get(id);
  if (!p || p.loading) p = await (R.waits.get(id) ?? Promise.resolve(null));
  let c = R.cards.find((x) => x.id === id);
  if (!c || !p) { box.replaceChildren(h('p', { class: 'form-error' }, 'Carta non trovata.')); return; }
  const isNew = new Set(R.news.get(id) ?? []);
  if (isNew.size) { markSeen(c); drawNews(); }
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const busy = h('p', { class: 'hint', role: 'status' });

  function draw() {
    const shown = M.shownSource(p.avail, c.photo_choice);
    const lang = M.languageLabel(c.language).toLowerCase();
    const img = shown ? p[shown] : null;
    const why = (s) => {
      const x = p[s];
      if (x.error) return 'TCGdex non risponde: riprova più tardi.';
      if (s === 'own') return { none: 'espansione non scelta dall\'elenco di TCGdex: modifica la carta',
                                numero: `su TCGdex il numero ${c.card_number} non c'è in questa espansione`,
                                foto: `TCGdex ha la carta ma non la foto in ${lang}` }[x.missing];
      if (s === 'alt') return { none: 'non indicata: aggiungila modificando la carta',
                                numero: 'su TCGdex il numero non c\'è in quell\'espansione',
                                foto: 'TCGdex ha la carta ma non la foto' }[x.missing];
      if (s === 'pokeos') return !c.tcgdex_set ? 'espansione non scelta dall\'elenco di TCGdex: modifica la carta'
        : x.missing === 'none' ? 'nessuna pagina di pokeos per questa espansione: indicala con «Pagina pokeos»' : 'pokeos non ha la foto di questa carta';
      return x.missing === 'url' ? 'l\'immagine non si carica da questo indirizzo' : 'nessun indirizzo';
    };
    const detail = (s) => {
      const x = p[s];
      if (s === 'own') return x.src ? `${M.languageLabel(c.language)}${x.ptcg ? ', da pokemontcg.io' : ''}` : why(s);
      if (s === 'alt') return x.src ? `${DEX_LABEL[x.lang] ?? x.lang}, ${x.same ? 'stessa carta' : `${x.setName} n. ${x.number}`}${x.ptcg ? ', da pokemontcg.io' : ''}` : why(s);
      if (s === 'pokeos') return x.src ? 'dalla pagina dell\'espansione su pokeos.com' : why(s);
      return x.src ? 'dal tuo indirizzo' : why(s);
    };
    const titles = { own: 'Lingua della carta', pokeos: 'pokeos', alt: 'Altra versione', url: 'Indirizzo' };
    // foto salvata (deciso con Mattia): si mostra sempre al posto delle altre
    const mine = mineUrl(c);
    const big = mine ? { src: mine, big: mine } : img;
    const mineBox = h('div', { class: 'tcg-mine' },
      h('p', null, h('strong', null, 'La tua foto'), h('br'), h('span', { class: 'muted' }, c.photo_path
        ? 'salvata nello spazio foto: si vede al posto delle altre'
        : img ? 'salva la foto che vedi, così resta tua anche se la fonte cambia o sparisce' : 'nessuna foto da salvare: caricane una da file')),
      h('div', { class: 'tcg-mine-actions' },
        !c.photo_path && img ? h('button', { type: 'button', onclick: () => saveMine(() => PS.saveFromUrls(M.saveOrder(p.avail, shown).flatMap((s) => [p[s].big, p[s].src]), R.kind)) }, 'Salva come mia') : '',
        h('button', { type: 'button', class: 'quiet', onclick: async () => { const f = await PS.pickFile(); if (f) saveMine(() => PS.saveFromFile(f, R.kind)); } }, c.photo_path ? 'Sostituisci da file' : 'Carica da file'),
        c.photo_path ? h('button', { type: 'button', class: 'quiet danger', onclick: dropMine }, 'Togli la foto salvata') : '',
        PS.trimSwitch()),
      busy);
    const choice = (value, label, sub, enabled, mini) => {
      const radio = h('input', { type: 'radio', name: 'tcg-shown', value, checked: (c.photo_choice ?? '') === value, disabled: !enabled });
      radio.addEventListener('change', () => choose(value || null));
      return h('label', { class: 'tcg-choice' + (enabled ? '' : ' off') }, radio,
        mini ? h('img', { src: mini, alt: '', class: 'tcg-choice-img' }) : h('span', { class: value ? 'tcg-choice-img none' : 'tcg-choice-img' }, value ? '?' : ''),
        h('span', null, h('strong', null, label), isNew.has(value) ? h('span', { class: 'badge new' }, 'nuova') : '', h('br'), h('span', { class: 'muted' }, sub)));
    };
    const urlInput = h('input', { type: 'url', placeholder: 'https://…', value: c.photo_url ?? '', 'aria-label': 'Indirizzo della foto', autocomplete: 'off' });
    const useUrl = async () => {
      error.hidden = true;
      const u = M.validUrl(urlInput.value);
      if (!u) { error.textContent = 'Scrivi un indirizzo che inizia con http:// o https://.'; error.hidden = false; return; }
      if (!await probe(u)) {
        error.textContent = 'L\'immagine non si carica da questo indirizzo: serve il link diretto all\'immagine (tasto destro sulla foto, «Copia indirizzo immagine»), e alcuni siti non permettono di mostrarla altrove.';
        error.hidden = false;
        return;
      }
      await update({ photo_url: u, photo_choice: 'url' }, await urlPhoto(u));
    };
    urlInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); useUrl(); } });
    const altLine = c.alt_set ? `${c.alt_set_name ?? c.alt_set} (${c.alt_set}) n. ${c.alt_number}` : null;
    box.replaceChildren(
      big ? h('a', { class: 'tcg-photo-img', href: big.big, target: '_blank', rel: 'noopener', title: 'Apri la foto' },
              h('img', { src: big.big, alt: `${c.card_name}, ${c.set_name} ${M.formatNumber(c)}`,
                         onerror: (ev) => { if (ev.target.src !== big.src) ev.target.src = big.src; } }))
        : h('div', { class: 'tcg-photo-img empty' }, '?'),
      h('div', { class: 'tcg-photo-info' },
        h('h2', null, c.card_name),
        h('p', null, `${c.set_name}${c.set_code ? ' (' + c.set_code + ')' : ''} · ${M.formatNumber(c)}`),
        h('p', null, M.languageLabel(c.language), ' · ', c.grader ? `${c.grader} ${M.formatGrade(c.grade)}` : condBadge(c.condition)),
        altLine ? h('p', { class: 'muted' }, 'Altra versione: ' + altLine) : '',
        mineBox,
        h('fieldset', { class: 'tcg-choices' + (c.photo_path ? ' dim' : '') },
          h('legend', null, c.photo_path ? 'Foto delle fonti (si vede la tua)' : 'Foto da mostrare'),
          choice('', 'Automatica', 'la prima disponibile: lingua della carta, pokeos, altra versione, indirizzo', true, null),
          ...M.PHOTO_SOURCES.map((s) => choice(s, titles[s], detail(s), p.avail[s], p[s].src ?? null)),
          h('div', { class: 'tcg-url' }, urlInput,
            h('button', { type: 'button', class: 'quiet', onclick: useUrl }, 'Usa'),
            c.photo_url ? h('button', { type: 'button', class: 'quiet', onclick: () => update({ photo_url: null, photo_choice: c.photo_choice === 'url' ? null : c.photo_choice }, { missing: 'none' }) }, 'Togli') : '')),
        error,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'quiet', onclick: () => { dlg.close(); openCard(c); } }, 'Modifica carta'),
          h('button', { type: 'button', class: 'quiet', onclick: setPokeos, title: 'Pagina dell\'espansione su pokeos.com, per questa espansione e lingua' }, 'Pagina pokeos'),
          h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi')),
        h('p', { class: 'hint' }, 'Foto: ',
          h('a', { href: 'https://tcgdex.dev', target: '_blank', rel: 'noopener' }, 'TCGdex'), ', ',
          h('a', { href: 'https://www.pokeos.com', target: '_blank', rel: 'noopener' }, 'pokeos'), ' e ',
          h('a', { href: 'https://pokemontcg.io', target: '_blank', rel: 'noopener' }, 'pokemontcg.io'),
          shown === 'url' ? ', o il tuo indirizzo' : '')));
  }
  // carica la foto nello spazio foto e la collega alla carta (la vecchia si elimina)
  async function saveMine(getPath) {
    error.hidden = true;
    busy.textContent = 'Salvo la foto…';
    let path;
    try { path = await getPath(); } catch (e) {
      busy.textContent = '';
      error.textContent = 'Foto non salvata: ' + e.message + '.';
      error.hidden = false;
      return;
    }
    const old = c.photo_path;
    try { c = await savePhoto(c, { photo_path: path }); } catch (e) {
      P.removePhotos([path]);
      busy.textContent = '';
      error.textContent = 'Foto non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    if (old) P.removePhotos([old]);
    await loadMine([path]);
    busy.textContent = '';
    R.news.delete(id);
    drawNews();
    paintThumb(id);
    draw();
    say('Foto salvata: ora è tua.');
  }
  async function dropMine() {
    const yes = await confirmBox({ title: 'Togli la foto salvata', lines: ['La foto si elimina dallo spazio foto e la carta torna alle foto delle fonti.'], ok: 'Togli', danger: true });
    if (!yes) return;
    const old = c.photo_path;
    try { c = await savePhoto(c, { photo_path: null }); } catch (e) {
      error.textContent = 'Foto non tolta: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    P.removePhotos([old]);
    paintThumb(id);
    draw();
  }
  // pagina di pokeos dell'espansione nella lingua della carta: le foto di quelle carte si cercano di nuovo
  async function setPokeos() {
    error.hidden = true;
    if (!c.tcgdex_set) { error.textContent = 'Prima scegli l\'espansione dall\'elenco di TCGdex modificando la carta.'; error.hidden = false; return; }
    let res;
    try { res = await PK.askPokeos(c.tcgdex_set, c.language, `${c.set_name} (${M.languageLabel(c.language).toLowerCase()})`); } catch (e) {
      error.textContent = 'Pagina di pokeos non salvata: ' + e.message + '.' + (/relation|pokeos_sets/i.test(e.message) ? SQL_HINT : '');
      error.hidden = false;
      return;
    }
    if (!res) return;
    for (const x of R.cards) if (x.tcgdex_set === c.tcgdex_set && x.language === c.language) { R.photos.delete(x.id); R.waits.delete(x.id); }
    loadPhotos();
    p = (await R.waits.get(id)) ?? p;
    draw();
    say(res.value ? 'Pagina di pokeos salvata: vale per tutte le carte di questa espansione in questa lingua.' : 'Pagina di pokeos tolta.');
  }
  async function update(patch, urlRes) {
    error.hidden = true;
    try {
      c = await savePhoto(c, patch);
    } catch (e) {
      error.textContent = 'Scelta non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    if (urlRes) p = { ...p, url: urlRes, avail: { ...p.avail, url: Boolean(urlRes.src) } };
    R.photos.set(id, p);
    paintThumb(id);
    draw();
  }
  const choose = (value) => update({ photo_choice: value });
  draw();
}


// ---------------------------------------------------------------------
// Ordine delle espansioni (deciso con Mattia): elenco a destra delle carte con codice e nome, da riordinare
// trascinando (col dito dalla maniglia ⠿, col mouse da tutta la riga dopo qualche pixel, da tastiera con le
// frecce sulla maniglia). Le carte seguono quest'ordine e, nella stessa espansione, il numero.
// ---------------------------------------------------------------------

function setsPanel(listBox) {
  const sets = M.setOrder(R.cards, R.order);
  const ul = h('ul', { class: 'tcg-setlist', 'aria-label': 'Ordine delle espansioni' }, sets.map((s) =>
    h('li', { 'data-set': s.set_name },
      h('span', { class: 'set-grip', tabindex: '0', role: 'button', title: 'Trascina per spostare (o usa le frecce)',
                  'aria-label': `Sposta ${s.set_name} (frecce su e giù)` }, '⠿'),
      h('span', { class: 'set-code' }, s.code ?? ''),
      h('span', { class: 'set-name', title: s.set_name }, s.set_name),
      h('span', { class: 'set-count muted', title: s.count === 1 ? '1 carta' : s.count + ' carte' }, s.count))));
  sortableList(ul, (after) => saveSetOrder(after, listBox));
  return h('aside', { class: 'card tcg-sets-panel', 'aria-labelledby': 'tcg-sets-title' },
    h('h2', { id: 'tcg-sets-title' }, 'Espansioni'), ul);
}

// Salva il nuovo ordine e riordina le carte; se il salvataggio non riesce l'ordine resta fino al prossimo avvio
async function saveSetOrder(names, listBox) {
  const changes = M.setOrderChanges(names, R.order);
  const kept = R.order.filter((r) => !names.includes(r.set_name));
  R.order = [...kept, ...names.map((set_name, i) => ({ set_name, sort_order: i + 1 }))];
  fillList(listBox);
  if (!changes.length) return;
  try {
    await rows(sb.from('tcg_set_order').upsert(changes, { onConflict: 'user_id,set_name' }));
  } catch (e) {
    say('Ordine delle espansioni non salvato: ' + e.message +
      '. Se la tabella tcg_set_order non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.', true);
  }
}

// Elenco verticale riordinabile; onDone(nomi) dopo uno spostamento
function sortableList(ul, onDone) {
  const names = () => [...ul.children].map((li) => li.dataset.set);
  ul.addEventListener('pointerdown', (ev) => {
    const li = ev.target.closest('li[data-set]');
    if (!li || ev.button !== 0) return;
    const fromGrip = Boolean(ev.target.closest('.set-grip'));
    if (!fromGrip && ev.pointerType !== 'mouse') return;   // col dito la riga scorre, si trascina dalla maniglia
    ev.preventDefault();
    const pointer = ev.pointerId, y0 = ev.clientY, before = names().join('\n');
    let started = fromGrip, timer = null, lastY = ev.clientY;
    if (started) li.classList.add('dragging');
    const place = (y) => {
      const others = [...ul.children].filter((x) => x !== li);
      const at = others.find((x) => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; }) ?? null;
      if (at !== li.nextSibling) ul.insertBefore(li, at);
    };
    // vicino ai bordi dell'elenco che scorre, l'elenco scorre da solo
    const edge = () => {
      const r = ul.getBoundingClientRect();
      const step = lastY < r.top + 28 ? -10 : lastY > r.bottom - 28 ? 10 : 0;
      if (step) { ul.scrollTop += step; place(lastY); }
    };
    const move = (e) => {
      if (e.pointerId !== pointer) return;
      if (!started) {
        if (Math.abs(e.clientY - y0) < 6) return;
        started = true;
        li.classList.add('dragging');
      }
      lastY = e.clientY;
      place(e.clientY);
      timer ??= setInterval(edge, 30);
    };
    const up = (e) => {
      if (e.pointerId !== pointer) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      clearInterval(timer);
      li.classList.remove('dragging');
      if (names().join('\n') !== before) onDone(names());
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  ul.addEventListener('keydown', (ev) => {
    const grip = ev.target.closest('.set-grip');
    if (!grip || !['ArrowUp', 'ArrowDown'].includes(ev.key)) return;
    ev.preventDefault();
    const li = grip.closest('li');
    const sib = ev.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
    if (!sib) return;
    ul.insertBefore(li, ev.key === 'ArrowUp' ? sib : sib.nextSibling);
    grip.focus();
    onDone(names());
  });
}

