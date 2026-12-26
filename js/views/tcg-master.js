// TCG, Mastersets (deciso con Mattia, dicembre 2026): un'espansione in una lingua con tutte le sue carte e le
// varianti scelte (categorie: carta base, reverse Poké Ball…), generate dall'app da TCGdex e separate dalle Raw.
// #/tcg/mastersets: elenco con il completamento e «Nuovo masterset»; #/tcg/mastersets/<id>: le carte in slot piccoli,
// per numero con le varianti vicine, con stato Owned, Delivering o Wish (di base Wish), selezione di più carte per
// cambiarne lo stato insieme, foto con le solite regole (lingua della carta, pokeos, altra lingua occidentale,
// indirizzo) e foto «mie» salvate nello spazio foto (photo_path), anche tutte insieme con «Salva le foto».
// Ogni masterset è una sotto-voce di «Mastersets» nel menu laterale (#nav-master).
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox, promptBox } from '../ui.js';
import * as M from '../tcg-model.js';
import * as X from '../tcg-master-model.js';
import * as D from '../tcgdex.js';
import { JP_SETS } from '../tcg-jp-sets.js';
import { JP_SPECIES } from '../tcg-jp-names.js';
import { setPicker, urlPhoto, unsavedDot } from './tcg.js';
import * as P from '../photo-store.js';
import * as PS from '../tcg-photo-save.js';
import * as PK from '../tcg-pokeos.js';

const SQL_HINT = ' Se mancano tabelle o colonne, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
const remember = (key, value) => { try { localStorage.setItem('tcg.' + key, value); } catch { /* ignorato */ } };
const recall = (key, fallback) => { try { return localStorage.getItem('tcg.' + key) || fallback; } catch { return fallback; } };
const sortSets = (list) => [...list].sort((a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || String(a.name).localeCompare(String(b.name)));
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

// ---------------------------------------------------------------------
// Menu laterale: una sotto-voce per masterset sotto «Mastersets»
// ---------------------------------------------------------------------
export async function fillNav(currentId = null) {
  // menu laterale e riquadro «Mastersets» della barra volante del telefono
  const boxes = ['nav-master', 'fab-master-list'].map((id) => document.getElementById(id)).filter(Boolean);
  if (!boxes.length) return;
  let sets = [];
  try { sets = sortSets(await rows(sb.from('tcg_mastersets').select('id, name, language, sort_order'))); } catch { sets = []; }
  for (const box of boxes) box.replaceChildren(...sets.map((s) => h('a', { href: '#/tcg/mastersets/' + s.id, 'data-route': 'tcg/mastersets/' + s.id,
    'aria-current': s.id === currentId ? 'page' : null }, `${s.name} `, h('span', { class: 'muted' }, s.language))));
  if (currentId) for (const a of document.querySelectorAll('a[data-route="tcg/mastersets"]')) a.removeAttribute('aria-current');
}

export async function render(root, id) {
  fillNav(id ?? null);
  return id ? renderSet(root, id) : renderList(root);
}

// ---------------------------------------------------------------------
// Elenco dei masterset
// ---------------------------------------------------------------------
async function renderList(root) {
  let sets, cards;
  try {
    sets = sortSets(await rows(sb.from('tcg_mastersets').select('*')));
    cards = await rowsAll(() => sb.from('tcg_master_cards').select('id, masterset_id, status').order('id'));
  } catch (e) {
    root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, 'Mastersets'),
      h('p', { class: 'form-error' }, 'Non riesco a leggere i masterset: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  const by = new Map();
  for (const c of cards) (by.get(c.masterset_id) ?? by.set(c.masterset_id, []).get(c.masterset_id)).push(c);
  root.replaceChildren(h('div', { class: 'tcg' },
    h('div', { class: 'tcg-head' }, h('h1', null, 'Mastersets'),
      h('button', { type: 'button', class: 'push', onclick: () => openNew(sets) }, 'Nuovo masterset')),
    sets.length ? h('ul', { class: 'ms-list' }, sets.map((s) => {
      const p = X.progress(by.get(s.id) ?? []);
      return h('li', null, h('a', { href: '#/tcg/mastersets/' + s.id, class: 'ms-card' },
        h('span', { class: 'ms-card-name' }, s.name),
        h('span', { class: 'muted' }, `${s.set_code ? s.set_code + ' · ' : ''}${M.languageLabel(s.language)}`),
        progressBar(p)));
    })) : h('p', { class: 'muted' }, 'Nessun masterset: creane uno con «Nuovo masterset».')));
}

function progressBar(p) {
  return h('span', { class: 'ms-progress' },
    h('span', { class: 'ms-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.total), 'aria-valuenow': String(p.owned),
                'aria-label': 'Carte possedute' },
      h('span', { class: 'ms-bar-owned', style: `width:${p.total ? (p.owned / p.total) * 100 : 0}%` }),
      h('span', { class: 'ms-bar-deliv', style: `width:${p.total ? (p.delivering / p.total) * 100 : 0}%` })),
    h('span', { class: 'ms-progress-text' }, `${p.owned}/${p.total} · ${p.pct}%`,
      p.delivering ? h('span', { class: 'muted' }, ` · ${p.delivering} in arrivo`) : ''));
}

// ---------------------------------------------------------------------
// Carte di un'espansione da TCGdex, con nomi inglesi, varianti e foto
// ---------------------------------------------------------------------

// Elenchi di TCGdex della lingua della carta e, per le occidentali, dell'altra lingua (inglese, o italiano per le
// inglesi): { source (elenco da cui si prendono le carte), lang, own, other, onlyOther }
async function listings(language, setId) {
  const lang = M.dexLang(language);
  const own = await D.setCards(lang, setId);
  const other = M.isAsian(language) ? null : await D.setCards(lang === 'en' ? 'it' : 'en', setId).catch(() => null);
  const onlyOther = !own?.cards.length && Boolean(other?.cards.length);   // es. Fossil in italiano: valgono le inglesi
  return { lang, own, other, onlyOther, source: onlyOther ? other : own, sourceLang: onlyOther ? (lang === 'en' ? 'it' : 'en') : lang };
}

// Nome inglese di una carta: dall'elenco inglese per le occidentali, dal dizionario delle specie per le giapponesi
function englishName(L, language, number, name) {
  if (M.isAsian(language)) return M.jpEnglishName(name, JP_SPECIES) ?? name;
  const en = L.lang === 'en' ? L.own : L.other;
  return en?.cards.find(([n]) => M.localKey(n) === M.localKey(number))?.[2] ?? name;
}

// Tutte le carte possibili con le varianti; progress(fatte, totale) mentre legge le carte (8 alla volta)
async function readSet(language, setId, onProgress) {
  const L = await listings(language, setId);
  if (!L.source?.cards.length) throw new Error('su TCGdex questa espansione non ha l\'elenco delle carte');
  const list = L.source.cards;
  const prints = new Array(list.length);
  let done = 0, next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      prints[i] = await D.cardPrints(L.sourceLang, `${setId}-${list[i][0]}`).catch(() => null);
      onProgress?.(++done, list.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const cards = list.map(([number, , name], i) => ({ number, name: englishName(L, language, number, name), variants: X.cardVariants(prints[i]) }));
  return { L, items: X.allItems(cards), missing: prints.filter((p) => !p).length };
}

// Nome dell'espansione in inglese (le giapponesi dalla tabella JP_SETS) e sigla stampata
function setTitle(L, language, set) {
  if (M.isAsian(language)) return { name: JP_SETS[set.id] ?? set.name, code: set.id };
  const en = L.lang === 'en' ? L.own : L.other;
  return { name: en?.name ?? set.name, code: (L.own ?? L.other)?.code ?? set.id };
}

// ---------------------------------------------------------------------
// Nuovo masterset e categorie
// ---------------------------------------------------------------------
function openNew(sets) {
  clearMsg();
  const language = h('select', { id: 'ms-lang' }, M.LANGUAGES.map((l) => h('option', { value: l.code }, l.label)));
  language.value = recall('master.lingua', 'IT');
  let set = null, data = null, run = 0;
  const pickBox = h('div');
  const catsBox = h('div', { class: 'ms-cats' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const okBtn = h('button', { type: 'submit', disabled: true }, 'Crea masterset');
  const drawPicker = () => pickBox.replaceChildren(setPicker({ id: 'ms-set', family: M.dexFamily(language.value), current: null,
    onPick: (s) => { set = s; load(); } }).el);
  language.addEventListener('change', () => { set = null; data = null; catsBox.replaceChildren(); okBtn.disabled = true; drawPicker(); });
  drawPicker();

  async function load() {
    const mine = ++run;
    data = null;
    okBtn.disabled = true;
    error.hidden = true;
    if (!set) { catsBox.replaceChildren(); return; }
    if (sets.some((s) => s.tcgdex_set === set.id && s.language === language.value)) {
      catsBox.replaceChildren(h('p', { class: 'form-error' }, 'Hai già questo masterset in questa lingua.'));
      return;
    }
    const status = h('p', { class: 'muted' }, 'Leggo le carte…');
    catsBox.replaceChildren(status);
    try {
      const r = await readSet(language.value, set.id, (n, t) => { if (mine === run) status.textContent = `Leggo le carte: ${n} di ${t}…`; });
      if (mine !== run) return;
      data = r;
      catsBox.replaceChildren(...categoryChecks(r, null, () => { okBtn.textContent = `Crea masterset (${chosenCount()} carte)`; }));
      okBtn.textContent = `Crea masterset (${chosenCount()} carte)`;
      okBtn.disabled = false;
    } catch (e) {
      if (mine === run) catsBox.replaceChildren(h('p', { class: 'form-error' }, 'Carte non lette: ' + e.message + '.'));
    }
  }
  const chosen = () => [...catsBox.querySelectorAll('input[name="ms-cat"]:checked')].map((x) => x.value);
  const chosenCount = () => { const c = new Set(chosen()); return data ? data.items.filter((i) => c.has(i.category)).length : 0; };

  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, 'Nuovo masterset'),
    h('div', { class: 'tcg-form' },
      h('div', { class: 'field' }, h('label', { for: 'ms-lang' }, 'Lingua'), language),
      h('div', { class: 'field' }, h('label', { for: 'ms-set' }, 'Espansione'), pickBox)),
    catsBox, error,
    h('div', { class: 'actions' }, okBtn, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla')));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!data || !set) return;
    const cats = chosen();
    if (!cats.length) { error.textContent = 'Scegli almeno una categoria.'; error.hidden = false; return; }
    okBtn.disabled = true;
    okBtn.textContent = 'Creo il masterset…';
    const t = setTitle(data.L, language.value, set);
    try {
      const [ms] = await rows(sb.from('tcg_mastersets').insert({ name: t.name, set_code: t.code, tcgdex_set: set.id, language: language.value,
        categories: cats, sort_order: Math.max(0, ...sets.map((s) => s.sort_order ?? 0)) + 1 }).select('*'));
      const c = new Set(cats);
      const items = data.items.filter((i) => c.has(i.category)).map((i) => cardRow(ms.id, i));
      try {
        for (const part of chunks(items, 400)) await rows(sb.from('tcg_master_cards').insert(part).select('id'));
      } catch (e) {
        await rows(sb.from('tcg_mastersets').delete().eq('id', ms.id)).catch(() => {});
        throw e;
      }
      remember('master.lingua', language.value);
      dlg.close();
      say(`Masterset «${t.name}» creato con ${items.length} carte, tutte in Wish: segna quelle che hai con «Seleziona».`);
      location.hash = '#/tcg/mastersets/' + ms.id;
    } catch (e) {
      error.textContent = 'Masterset non creato: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      okBtn.disabled = false;
      okBtn.textContent = `Crea masterset (${chosenCount()} carte)`;
    }
  });
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

const cardRow = (msId, i) => ({ masterset_id: msId, card_number: i.card_number, card_name: i.card_name, variant: i.variant,
                                variant_label: i.variant_label, sort_order: i.sort_order, status: 'wish' });

// Spunte delle categorie con il numero di carte; selected = categorie già scelte (null: tutte)
function categoryChecks(r, selected, onChange) {
  const cats = X.categoriesOf(r.items);
  const sel = selected ? new Set(selected) : null;
  const notes = [];
  if (r.L.onlyOther) notes.push(h('p', { class: 'muted' }, 'Su TCGdex questa espansione non ha le carte in questa lingua: uso l\'elenco inglese, con nomi e foto inglesi.'));
  if (r.missing) notes.push(h('p', { class: 'muted' }, `Di ${r.missing} carte TCGdex non ha risposto: per loro vale solo la stampa normale. Riprova più tardi per avere le varianti.`));
  return [h('fieldset', { class: 'ms-cat-list' }, h('legend', null, 'Categorie da includere'),
    cats.map((c) => {
      const box = h('input', { type: 'checkbox', name: 'ms-cat', value: c.cat, checked: sel ? sel.has(c.cat) : true });
      box.addEventListener('change', onChange);
      return h('label', { class: 'check' }, box, ` ${c.label} `, h('span', { class: 'muted' }, `(${c.count})`));
    })), ...notes];
}

// ---------------------------------------------------------------------
// Pagina di un masterset
// ---------------------------------------------------------------------
let S = null;

async function renderSet(root, id) {
  let set, cards;
  try {
    [set] = await rows(sb.from('tcg_mastersets').select('*').eq('id', id));
    cards = set ? await rowsAll(() => sb.from('tcg_master_cards').select('*').eq('masterset_id', id).order('id')) : [];
  } catch (e) {
    root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, 'Masterset'),
      h('p', { class: 'form-error' }, 'Non riesco a leggere il masterset: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  if (!set) { location.replace('#/tcg/mastersets'); return; }
  S = { root, set, cards: X.sortMaster(cards), query: '', selecting: false, picked: new Set(), photos: null, urls: new Map(), thumbs: new Map(), mine: new Map(),
        pokeos: (await PK.pokeosOf(set.tcgdex_set, set.language)) ?? set.pokeos_set ?? null };
  draw();
  loadMine();
  // foto: elenchi di TCGdex (la lingua della carta e l'altra lingua occidentale); intanto gli slot mostrano il numero
  const mine = S;
  listings(set.language, set.tcgdex_set).then((L) => {
    if (S !== mine) return;
    const map = new Map();
    const put = (list, k) => { for (const [n, img] of list?.cards ?? []) if (img) (map.get(M.localKey(n)) ?? map.set(M.localKey(n), {}).get(M.localKey(n)))[k] = img; };
    put(L.own, 'own');
    put(L.other, 'alt');
    S.photos = map;
    S.otherLang = L.lang === 'en' ? 'it' : 'en';
    for (const id of S.thumbs.keys()) paint(id);
  }).catch(() => { if (S === mine) { S.photos = new Map(); for (const id of S.thumbs.keys()) paint(id); } });
}

const statusKey = 'master.stati';
const shownStatuses = () => { try { return M.parseStatuses(localStorage.getItem('tcg.' + statusKey)); } catch { return M.parseStatuses(null); } };

function draw() {
  const { set } = S;
  const search = h('input', { type: 'search', class: 'tcg-search', placeholder: 'Cerca: numero, nome, variante', 'aria-label': 'Cerca nel masterset', value: S.query });
  search.addEventListener('input', () => { S.query = search.value; fill(); });
  S.list = h('div', { class: 'tcg-list' });
  S.head = h('div', { class: 'ms-head-progress' });
  S.switches = h('div', { class: 'tcg-status-switches', role: 'group', 'aria-label': 'Stati da mostrare' });
  S.selBar = h('div', { class: 'ms-selbar', hidden: true });
  const selBtn = h('button', { type: 'button', class: 'quiet', 'aria-pressed': 'false' }, 'Seleziona');
  selBtn.addEventListener('click', () => setSelecting(!S.selecting, selBtn));
  S.selBtn = selBtn;
  S.root.replaceChildren(h('div', { class: 'tcg ms' },
    h('div', { class: 'tcg-head' }, h('h1', null, set.name),
      h('span', { class: 'muted' }, `${set.set_code ? set.set_code + ' · ' : ''}${M.languageLabel(set.language)}`),
      S.unsavedBox = h('span', { class: 'tcg-unsaved', role: 'status' }),
      h('span', { class: 'push' }),
      h('button', { type: 'button', class: 'quiet', onclick: openPokeos, title: S.pokeos ? 'Foto da pokeos.com: ' + S.pokeos : null }, 'Foto da pokeos'),
      h('button', { type: 'button', class: 'quiet', onclick: saveAll, title: 'Carica nello spazio foto le foto delle carte visibili che non sono ancora tue' }, 'Salva le foto'),
      h('button', { type: 'button', class: 'quiet', onclick: openCategories }, 'Categorie'),
      h('button', { type: 'button', class: 'quiet danger', onclick: removeSet }, 'Elimina masterset')),
    S.head,
    h('div', { class: 'tcg-tools' }, search, S.switches, selBtn),
    S.selBar,
    S.list));
  drawSwitches();
  drawProgress();
  fill();
}

function drawProgress() { S.head.replaceChildren(progressBar(X.progress(S.cards))); }

function drawSwitches() {
  const on = shownStatuses();
  S.switches.replaceChildren(...M.STATUSES.map((s) => {
    const box = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on.has(s.code) });
    box.addEventListener('change', () => {
      const now = shownStatuses();
      if (box.checked) now.add(s.code); else now.delete(s.code);
      remember(statusKey, JSON.stringify(M.STATUSES.map((x) => x.code).filter((c) => now.has(c))));
      fill();
    });
    return h('label', { class: 'check status-' + s.code }, box, ` ${s.label} `,
      h('span', { class: 'muted' }, `(${S.cards.filter((c) => M.statusOf(c) === s.code).length})`));
  }));
}

const visibleCards = () => {
  const on = shownStatuses();
  return S.cards.filter((c) => on.has(M.statusOf(c)) && X.matchMaster(c, S.query));
};

// Contatore delle carte senza foto salvata (deciso con Mattia): sparisce quando sono zero
function drawUnsaved() {
  if (!S.unsavedBox) return;
  const n = S.cards.filter((c) => !c.photo_path).length;
  S.unsavedBox.hidden = !n;
  S.unsavedBox.textContent = n ? `${n === 1 ? '1 carta' : n + ' carte'} senza foto caricata` : '';
}

function fill() {
  drawUnsaved();
  S.thumbs.clear();
  const on = shownStatuses();
  const shown = visibleCards();
  if (!S.cards.length) {
    S.list.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta: scegli le categorie con «Categorie».'));
  } else if (!shown.length) {
    S.list.replaceChildren(h('p', { class: 'muted' }, !on.size ? 'Accendi almeno uno stato (Owned, Delivering, Wish) per vedere le carte.'
      : S.query.trim() ? 'Nessuna carta corrisponde alla ricerca.' : 'Nessuna carta con gli stati accesi.'));
  } else {
    S.list.replaceChildren(h('ul', { class: 'tcg-binder ms-grid' + (S.selecting ? ' selecting' : '') }, shown.map(slot)));
  }
  drawSelBar();
}

// Slot piccolo: foto (apre la carta, o la seleziona), numero e nome, variante, stato
function slot(c) {
  const status = M.statusOf(c);
  const picked = S.picked.has(c.id);
  const b = h('button', { type: 'button', class: 'tcg-thumb big', 'aria-pressed': S.selecting ? String(picked) : null,
                          'aria-label': `${c.card_number} ${c.card_name} ${c.variant_label}` });
  b.addEventListener('click', () => (S.selecting ? togglePick(c) : openPreview(c.id)));
  S.thumbs.set(c.id, b);
  paint(c.id);
  const sel = h('select', { class: 'tcg-slot-status', 'aria-label': 'Stato di ' + c.card_name, title: 'Stato' },
    M.STATUSES.map((s) => h('option', { value: s.code, selected: s.code === status }, s.label)));
  sel.addEventListener('change', () => setStatus([c], sel.value));
  const badge = X.badgeOf(c.variant_label);
  return h('li', { class: 'tcg-slot ms-slot status-' + status + (picked ? ' picked' : ''), 'data-id': c.id },
    b,
    h('div', { class: 'ms-slot-info' },
      h('span', { class: 'ms-slot-name', title: `${c.card_number} · ${c.card_name}` }, h('strong', null, c.card_number), ' ', c.card_name),
      badge ? h('span', { class: 'ms-badge', title: c.variant_label }, badge) : '',
      sel));
}

// Foto di una carta: own (lingua della carta), pokeos (dalla sua espansione su pokeos, se indicata), alt (altra lingua
// occidentale), url (indirizzo scritto a mano). Una foto di pokeos vale finché non si scopre che non si carica
// (la carta può non esserci, come le energie): allora si passa alla successiva. Ordine per variante: orderOf.
const pokeosMissing = new Set();
function sources(c) {
  const p = S.photos?.get(M.localKey(c.card_number)) ?? {};
  const out = {};
  if (p.own) out.own = { src: M.dexImage(p.own, 'low'), big: M.dexImage(p.own, 'high') };
  if (S.pokeos) {
    const u = X.pokeosImage(S.pokeos, c.card_number);
    if (!pokeosMissing.has(u)) out.pokeos = { src: u, big: u, pokeos: true };
  }
  if (p.alt) out.alt = { src: M.dexImage(p.alt, 'low'), big: M.dexImage(p.alt, 'high') };
  if (c.photo_url) {
    const u = S.urls.get(c.photo_url);
    if (u === undefined) {
      S.urls.set(c.photo_url, null);
      urlPhoto(c.photo_url).then((r) => {
        S.urls.set(c.photo_url, r?.src ? r : false);
        for (const x of S.cards) if (x.photo_url === c.photo_url) paint(x.id);
      });
    } else if (u) out.url = u;
  }
  return out;
}
// ordine per variante (deciso con Mattia): reverse prima TCGdex, le altre prima pokeos
const orderOf = (c) => X.masterPhotoOrder(c.variant ?? c.variant_label);
const shownOf = (c, src) => (c.photo_choice && src[c.photo_choice] ? c.photo_choice : orderOf(c).find((k) => src[k]) ?? null);
// indirizzi da cui salvare la foto come «mia»: la mostrata, poi le altre disponibili (grande e piccola)
const saveUrls = (c, src = sources(c)) => {
  const shown = shownOf(c, src);
  return [shown, ...orderOf(c).filter((k) => k !== shown)].filter((k) => k && src[k]).flatMap((k) => [src[k].big, src[k].src]);
};

// Foto «mie»: indirizzi firmati delle foto caricate nello spazio foto
async function loadMine(paths = S.cards.map((c) => c.photo_path)) {
  const mine = S;
  const list = paths.filter(Boolean);
  if (!list.length) return;
  try {
    const urls = await P.photoUrls(list);
    if (S !== mine) return;
    for (const [k, v] of urls) S.mine.set(k, v);
    for (const c of S.cards) if (c.photo_path && urls.has(c.photo_path)) paint(c.id);
  } catch (e) {
    if (S === mine) say('Foto salvate non caricate: ' + e.message, true);
  }
}

// «Salva le foto» (deciso con Mattia): le carte visibili (ricerca e stati) senza foto salvata prendono come «mia» la
// foto che mostrano (o, se non si scarica, la successiva disponibile)
async function saveAll() {
  clearMsg();
  if (!S.photos) return say('Sto ancora cercando le foto: riprova tra qualche secondo.');
  const visible = visibleCards();
  const todo = visible.filter((c) => !c.photo_path);
  if (!todo.length) return say(visible.length ? 'Le carte visibili hanno già tutte la loro foto salvata.' : 'Nessuna carta visibile.');
  const found = todo.map((c) => ({ c, urls: saveUrls(c) })).filter((x) => x.urls.length);
  const none = todo.length - found.length;
  if (!found.length) return say(`Nessuna delle ${todo.length} carte senza foto salvata ha una foto da salvare: caricale da file aprendo la carta.`, true);
  const yes = await confirmBox({ title: 'Salva le foto', ok: 'Salva', lines: [
    `${found.length === 1 ? '1 carta visibile prende come sua la foto che mostra' : found.length + ' carte visibili prendono come loro la foto che mostrano'} (circa ${Math.max(1, Math.round(found.length * 0.12))} MB nello spazio foto).`,
    none ? `${none === 1 ? '1 carta non ha' : none + ' carte non hanno'} una foto da salvare e restano com'erano.` : '',
    `Bordo: ${PS.trimOn() ? 'si toglie' : 'resta'} (si cambia con «Togli il bordo» nella finestra della carta).`].filter(Boolean) });
  if (!yes) return;
  const res = await PS.bulkSave(found, async ({ c, urls }) => {
    const path = await PS.saveFromUrls(urls, 'master');
    try { await rows(sb.from('tcg_master_cards').update({ photo_path: path }).eq('id', c.id).select('id')); } catch (e) { P.removePhotos([path]); throw e; }
    c.photo_path = path;
  });
  await loadMine();
  fill();
  const err = res.failed[0]?.error?.message;
  say([`${res.done === 1 ? '1 foto salvata' : res.done + ' foto salvate'}.`, res.stopped ? 'Interrotto: le altre restano da salvare.' : '',
    res.failed.length ? `${res.failed.length} non riuscite (${err}): riprova o caricale da file.` : ''].filter(Boolean).join(' '), res.failed.length > 0);
}
const repaintNumber = (n) => { for (const x of S.cards) if (x.card_number === n) paint(x.id); };
const pokeosGone = (u, n) => { if (!pokeosMissing.has(u)) { pokeosMissing.add(u); repaintNumber(n); } };

// pallino rosso se la foto non è ancora salvata nello spazio foto (deciso con Mattia)
function paint(id) {
  paintBase(id);
  const c = S.cards.find((x) => x.id === id);
  if (c && !c.photo_path) S.thumbs.get(id)?.append(unsavedDot());
}
function paintBase(id) {
  const b = S.thumbs.get(id);
  const c = S.cards.find((x) => x.id === id);
  if (!b || !c) return;
  // foto salvata (deciso con Mattia): vale sempre, senza aspettare le altre fonti
  if (c.photo_path) {
    const u = S.mine.get(c.photo_path);
    b.className = 'tcg-thumb big' + (u ? ' mine' : ' loading');
    b.title = u ? 'La tua foto' : 'Carico la tua foto…';
    b.replaceChildren(u ? h('img', { src: u, alt: '', loading: 'lazy', decoding: 'async' }) : '');
    return;
  }
  if (!S.photos) { b.className = 'tcg-thumb big loading'; b.replaceChildren(''); return; }
  const src = sources(c);
  const k = shownOf(c, src);
  b.className = 'tcg-thumb big' + (k ? '' : ' none') + (k === 'alt' ? ' alt' : '');
  b.title = k === 'alt' ? 'Foto in un\'altra lingua' : k === 'pokeos' ? 'Foto da pokeos' : k === 'url' ? 'Foto dal tuo indirizzo' : k ? '' : 'Foto non trovata';
  b.replaceChildren(k ? h('img', { src: src[k].src, alt: '', loading: 'lazy', decoding: 'async', onerror: src[k].pokeos ? () => pokeosGone(src[k].src, c.card_number) : null })
    : h('span', { class: 'ms-nophoto' }, h('strong', null, c.card_number), h('span', null, c.card_name)));
}

// ---------------------------------------------------------------------
// Stato: dal menu dello slot o per più carte selezionate (deciso con Mattia)
// ---------------------------------------------------------------------
async function setStatus(list, status) {
  const before = new Map(list.map((c) => [c.id, c.status]));
  for (const c of list) c.status = status;
  refresh();
  try {
    for (const part of chunks(list.map((c) => c.id), 200)) {
      await rows(sb.from('tcg_master_cards').update({ status }).in('id', part).select('id'));
    }
  } catch (e) {
    for (const c of list) c.status = before.get(c.id);
    refresh();
    say('Stato non salvato: ' + e.message + '.' + SQL_HINT, true);
    return false;
  }
  return true;
}
function refresh() { drawSwitches(); drawProgress(); fill(); }

function setSelecting(on, btn) {
  S.selecting = on;
  S.picked.clear();
  btn.setAttribute('aria-pressed', String(on));
  btn.textContent = on ? 'Fine selezione' : 'Seleziona';
  fill();
}
function togglePick(c) {
  if (S.picked.has(c.id)) S.picked.delete(c.id); else S.picked.add(c.id);
  const li = S.list.querySelector(`li[data-id="${c.id}"]`);
  li?.classList.toggle('picked', S.picked.has(c.id));
  li?.querySelector('.tcg-thumb')?.setAttribute('aria-pressed', String(S.picked.has(c.id)));
  drawSelBar();
}
function drawSelBar() {
  S.selBar.hidden = !S.selecting;
  if (!S.selecting) return;
  const picked = S.cards.filter((c) => S.picked.has(c.id));
  const n = picked.length;
  const act = async (status) => { if (await setStatus(picked, status)) { S.picked.clear(); fill(); say(`${n === 1 ? '1 carta segnata' : n + ' carte segnate'} come ${M.statusLabel(status)}.`); } };
  S.selBar.replaceChildren(
    h('span', { class: 'ms-sel-count' }, n === 1 ? '1 selezionata' : `${n} selezionate`),
    h('button', { type: 'button', class: 'quiet small', onclick: () => { for (const c of visibleCards()) S.picked.add(c.id); fill(); } }, 'Tutte le visibili'),
    n ? h('button', { type: 'button', class: 'quiet small', onclick: () => { S.picked.clear(); fill(); } }, 'Nessuna') : '',
    h('span', { class: 'push' }),
    ...M.STATUSES.map((s) => h('button', { type: 'button', class: 'small', disabled: !n, onclick: () => act(s.code) }, s.label)),
    h('button', { type: 'button', class: 'small quiet danger', disabled: !n, onclick: () => removeCards(picked) }, 'Togli dal masterset'));
}

async function removeCards(list) {
  const n = list.length;
  if (!n) return;
  const yes = await confirmBox({ title: n === 1 ? 'Togli la carta dal masterset' : `Togli ${n} carte dal masterset`,
    lines: ['Non contano più nel completamento. Tornano solo togliendo e rimettendo la loro categoria in «Categorie».'], ok: 'Togli', danger: true });
  if (!yes) return false;
  try {
    for (const part of chunks(list.map((c) => c.id), 200)) await rows(sb.from('tcg_master_cards').delete().in('id', part));
  } catch (e) {
    say('Carte non tolte: ' + e.message + '.' + SQL_HINT, true);
    return false;
  }
  P.removePhotos(list.map((c) => c.photo_path));
  const gone = new Set(list.map((c) => c.id));
  S.cards = S.cards.filter((c) => !gone.has(c.id));
  for (const id of gone) S.picked.delete(id);
  refresh();
  say(n === 1 ? 'Carta tolta dal masterset.' : `${n} carte tolte dal masterset.`);
  return true;
}

// ---------------------------------------------------------------------
// Categorie di un masterset già creato
// ---------------------------------------------------------------------
async function openCategories() {
  clearMsg();
  const { set } = S;
  const box = h('div', { class: 'ms-cats' }, h('p', { class: 'muted' }, 'Leggo le carte…'));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const okBtn = h('button', { type: 'submit', disabled: true }, 'Salva');
  let data = null;
  const form = h('form', { method: 'dialog', novalidate: true }, h('h2', null, 'Categorie del masterset'), box, error,
    h('div', { class: 'actions' }, okBtn, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla')));
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  try {
    data = await readSet(set.language, set.tcgdex_set, (n, t) => { box.firstChild.textContent = `Leggo le carte: ${n} di ${t}…`; });
  } catch (e) {
    box.replaceChildren(h('p', { class: 'form-error' }, 'Carte non lette: ' + e.message + '.'));
    return;
  }
  box.replaceChildren(...categoryChecks(data, set.categories ?? [], () => {}));
  okBtn.disabled = false;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const cats = [...box.querySelectorAll('input[name="ms-cat"]:checked')].map((x) => x.value);
    if (!cats.length) { error.textContent = 'Scegli almeno una categoria.'; error.hidden = false; return; }
    const ch = X.categoryChanges(S.cards, data.items, set.categories ?? [], cats);
    okBtn.disabled = true;
    try {
      for (const part of chunks(ch.remove, 200)) await rows(sb.from('tcg_master_cards').delete().in('id', part));
      const added = [];
      for (const part of chunks(ch.add.map((i) => cardRow(set.id, i)), 400)) added.push(...await rows(sb.from('tcg_master_cards').insert(part).select('*')));
      await rows(sb.from('tcg_mastersets').update({ categories: cats }).eq('id', set.id).select('id'));
      const gone = new Set(ch.remove);
      P.removePhotos(S.cards.filter((c) => gone.has(c.id)).map((c) => c.photo_path));
      S.cards = X.sortMaster([...S.cards.filter((c) => !gone.has(c.id)), ...added]);
      set.categories = cats;
    } catch (e) {
      error.textContent = 'Categorie non salvate: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      okBtn.disabled = false;
      return;
    }
    dlg.close();
    refresh();
    say([`Categorie salvate: ${ch.add.length} carte aggiunte, ${ch.remove.length} tolte.`,
      ch.kept.length ? `${ch.kept.length} carte Owned o Delivering di categorie tolte restano nel masterset.` : ''].filter(Boolean).join(' '));
  });
}

async function removeSet() {
  const { set } = S;
  const yes = await confirmBox({ title: `Elimina il masterset «${set.name}»`,
    lines: [`Si eliminano anche le sue ${S.cards.length} carte e i loro stati. Le carte Raw non si toccano.`], ok: 'Elimina', danger: true });
  if (!yes) return;
  try {
    await rows(sb.from('tcg_mastersets').delete().eq('id', set.id));
  } catch (e) {
    say('Masterset non eliminato: ' + e.message + '.' + SQL_HINT, true);
    return;
  }
  P.removePhotos(S.cards.map((c) => c.photo_path));
  say(`Masterset «${set.name}» eliminato.`);
  location.hash = '#/tcg/mastersets';
}

// ---------------------------------------------------------------------
// Anteprima (deciso con Mattia): toccando una carta si apre la sua foto in grande, con solo ✎ (la finestra della
// carta, poi si torna qui) e ✕; si scorre tra le carte visibili nell'ordine della griglia con ‹ ›, con le frecce da
// tastiera e col dito; all'ultima e alla prima ci si ferma. Sotto, discreta, la posizione e la variante.
// ---------------------------------------------------------------------
// foto grande della carta: la tua, altrimenti quella mostrata nello slot
function bigPhoto(c) {
  if (c.photo_path) { const u = S.mine.get(c.photo_path); return u ? { src: u } : null; }
  if (!S.photos) return null;
  const src = sources(c);
  const k = shownOf(c, src);
  return k ? { src: src[k].big, small: src[k].src, pokeos: Boolean(src[k].pokeos) } : null;
}

// passi indietro nella cronologia chiesti chiudendo un'anteprima: il popstate che ne arriva non chiude la successiva
let pvBacks = 0, pvClose = null;
window.addEventListener('popstate', () => { if (pvBacks > 0) { pvBacks--; return; } pvClose?.(); });
function openPreview(id) {
  clearMsg();
  let cur = id;
  const stage = h('div', { class: 'ms-pv-stage' });
  const caption = h('p', { class: 'ms-pv-cap' });
  const prev = h('button', { type: 'button', class: 'ms-pv-nav prev', 'aria-label': 'Carta precedente', title: 'Precedente (←)', onclick: () => go(-1) }, '‹');
  const next = h('button', { type: 'button', class: 'ms-pv-nav next', 'aria-label': 'Carta successiva', title: 'Successiva (→)', onclick: () => go(1) }, '›');
  const edit = h('button', { type: 'button', class: 'ms-pv-btn', 'aria-label': 'Modifica la carta', title: 'Modifica', onclick: () => {
    const c = S.cards.find((x) => x.id === cur);
    if (!c) return;
    dlg.close();
    // chiusa la finestra della carta si torna all'anteprima, se la carta è ancora tra le visibili
    openCard(c, () => { if (visibleCards().some((x) => x.id === cur)) openPreview(cur); });
  } }, '✎');
  const close = h('button', { type: 'button', class: 'ms-pv-btn', 'aria-label': 'Chiudi l\'anteprima', title: 'Chiudi (Esc)', onclick: () => dlg.close() }, '✕');

  function draw() {
    const all = visibleCards();
    const i = all.findIndex((x) => x.id === cur);
    if (i < 0) { dlg.close(); return; }
    const c = all[i];
    const p = bigPhoto(c);
    if (p) {
      const img = h('img', { src: p.src, alt: `${c.card_number} ${c.card_name}`, decoding: 'async' });
      img.addEventListener('error', () => {
        if (p.pokeos) { pokeosGone(p.src, c.card_number); draw(); }   // pokeos non ha la carta: la foto dopo
        else if (p.small && img.src !== p.small) img.src = p.small;    // grande non disponibile: la piccola
      });
      stage.replaceChildren(img);
    } else {
      stage.replaceChildren(h('div', { class: 'ms-pv-none' }, h('strong', null, c.card_number), h('span', null, c.card_name),
        h('span', { class: 'muted' }, S.photos || c.photo_path ? 'Foto non trovata' : 'Cerco la foto…')));
    }
    caption.textContent = `${i + 1} / ${all.length} · ${c.card_number} ${c.card_name} · ${c.variant_label}`;
    prev.disabled = i === 0;
    next.disabled = i === all.length - 1;
    // la precedente e la successiva si caricano in anticipo
    for (const n of [all[i - 1], all[i + 1]]) { const q = n && bigPhoto(n); if (q) new Image().src = q.src; }
  }
  function go(d) {
    const all = visibleCards();
    const n = all[all.findIndex((x) => x.id === cur) + d];
    if (!n) return;
    cur = n.id;
    draw();
  }

  const dlg = h('dialog', { class: 'ms-preview-dlg', 'aria-label': 'Anteprima della carta' },
    h('div', { class: 'ms-pv-top' }, edit, close),
    h('div', { class: 'ms-pv-body' }, prev, stage, next),
    caption);
  dlg.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(-1); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); go(1); }
  });
  // un tocco fuori dalla foto e dai pulsanti chiude
  dlg.addEventListener('click', (ev) => { if (!ev.target.closest('img, button, .ms-pv-none')) dlg.close(); });
  // col dito: scorrimento orizzontale di almeno 50 px
  let touch = null;
  stage.addEventListener('touchstart', (ev) => { const t = ev.touches[0]; touch = { x: t.clientX, y: t.clientY }; }, { passive: true });
  stage.addEventListener('touchend', (ev) => {
    if (!touch) return;
    const t = ev.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  });
  // il pulsante «indietro» del telefono chiude l'anteprima invece di lasciare la pagina
  history.pushState({ msPreview: true }, '');
  pvClose = () => dlg.close();
  dlg.addEventListener('close', () => {
    pvClose = null;
    if (history.state?.msPreview) { pvBacks++; history.back(); }
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  draw();
  next.focus();
  if (next.disabled) close.focus();
}

// ---------------------------------------------------------------------
// Finestra della carta: foto grande, foto da mostrare, indirizzo, stato
// ---------------------------------------------------------------------
// onClose: chiamata quando la finestra si chiude, salvo con «Togli dal masterset» (dall'anteprima si torna all'anteprima)
function openCard(c, onClose = null) {
  clearMsg();
  let removing = false;
  let choice = c.photo_choice ?? '', url = c.photo_url ?? '';
  const preview = h('div', { class: 'tcg-add-preview ms-preview' });
  const urlInput = h('input', { id: 'ms-url', type: 'url', placeholder: 'https://…', autocomplete: 'off', value: url });
  const urlHint = h('p', { class: 'hint' });
  const status = h('select', { id: 'ms-status' }, M.STATUSES.map((s) => h('option', { value: s.code, selected: s.code === M.statusOf(c) }, s.label)));
  const choices = h('fieldset', { class: 'tcg-choices' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const otherLabel = S.otherLang === 'it' ? 'in italiano' : 'in inglese';
  const lang = M.languageLabel(S.set.language).toLowerCase();
  const mineBox = h('div', { class: 'tcg-mine' });
  const busy = h('p', { class: 'hint', role: 'status' });

  const current = () => {
    const src = sources({ ...c, photo_url: url || null });
    return { src, shown: choice && src[choice] ? choice : orderOf(c).find((k) => src[k]) ?? null };
  };
  function drawChoices() {
    const { src, shown } = current();
    const why = { own: `TCGdex non ha la foto in ${lang}`, pokeos: S.pokeos ? 'pokeos non ha la foto di questa carta' : 'indica la pagina dell\'espansione su pokeos con «Foto da pokeos»',
                  alt: M.isAsian(S.set.language) ? 'per le carte asiatiche si usa l\'indirizzo' : `TCGdex non ha la foto ${otherLabel}`,
                  url: url ? 'la foto all\'indirizzo non si carica' : 'scrivi l\'indirizzo qui sotto' };
    const opt = (k, title, sub) => h('label', { class: 'tcg-choice' + (k && !src[k] ? ' off' : '') },
      h('input', { type: 'radio', name: 'ms-shown', value: k, checked: choice === k, disabled: Boolean(k && !src[k]),
                   onchange: () => { choice = k; drawChoices(); } }),
      k && src[k] ? h('img', { src: src[k].src, alt: '', class: 'tcg-choice-img',
                           onerror: src[k].pokeos ? () => { pokeosGone(src[k].src, c.card_number); drawChoices(); } : null }) : h('span', { class: 'tcg-choice-img none' }, k ? '?' : ''),
      h('span', null, h('strong', null, title), h('br'), h('span', { class: 'muted' }, k && !src[k] ? why[k] : sub)));
    choices.replaceChildren(h('legend', null, 'Foto da mostrare'),
      opt('', 'Automatica', X.isReverseVariant(c.variant ?? c.variant_label) ? 'la prima disponibile: lingua della carta, pokeos, altra lingua, indirizzo' : 'la prima disponibile: pokeos, lingua della carta, altra lingua, indirizzo'),
      opt('own', 'Lingua della carta', `in ${lang}`),
      opt('pokeos', 'pokeos', 'dalla pagina dell\'espansione su pokeos.com'),
      opt('alt', 'Altra lingua', otherLabel),
      opt('url', 'Indirizzo', 'la foto all\'indirizzo qui sotto'));
    const mine = c.photo_path ? S.mine.get(c.photo_path) : null;
    const big = mine ?? (shown ? src[shown].big ?? src[shown].src : null);
    preview.replaceChildren(big ? h('img', { class: 'tcg-add-img', src: big, alt: 'Foto della carta' })
      : h('div', { class: 'tcg-add-img none' }, '?'),
      h('p', { class: 'muted' }, c.photo_path ? 'La tua foto' : shown === 'own' ? `Foto in ${lang}` : shown === 'alt' ? `Foto ${otherLabel}` : shown === 'pokeos' ? 'Foto da pokeos.com' : shown === 'url' ? 'Foto dal tuo indirizzo' : 'Foto non trovata'));
    // foto «mia» (deciso con Mattia): la foto che si vede o un file, caricata nello spazio foto; si vede al posto delle altre
    mineBox.replaceChildren(
      h('p', null, h('strong', null, 'La tua foto'), h('br'), h('span', { class: 'muted' }, c.photo_path
        ? 'salvata nello spazio foto: si vede al posto delle altre'
        : shown ? 'salva la foto che vedi, così resta tua anche se la fonte cambia o sparisce' : 'nessuna foto da salvare: caricane una da file')),
      h('div', { class: 'tcg-mine-actions' },
        !c.photo_path && shown ? h('button', { type: 'button', onclick: () => saveMine(() => PS.saveFromUrls(saveUrls({ ...c, photo_choice: choice || null, photo_url: url || null }, src), 'master')) }, 'Salva come mia') : '',
        h('button', { type: 'button', class: 'quiet', onclick: async () => { const f = await PS.pickFile(); if (f) saveMine(() => PS.saveFromFile(f, 'master')); } }, c.photo_path ? 'Sostituisci da file' : 'Carica da file'),
        c.photo_path ? h('button', { type: 'button', class: 'quiet danger', onclick: dropMine }, 'Togli la foto salvata') : '',
        PS.trimSwitch()),
      busy);
  }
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
    try { await rows(sb.from('tcg_master_cards').update({ photo_path: path }).eq('id', c.id).select('id')); } catch (e) {
      P.removePhotos([path]);
      busy.textContent = '';
      error.textContent = 'Foto non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    c.photo_path = path;
    if (old) P.removePhotos([old]);
    await loadMine([path]);
    busy.textContent = 'Foto salvata: ora è tua.';
    paint(c.id);
    drawUnsaved();
    drawChoices();
  }
  async function dropMine() {
    const yes = await confirmBox({ title: 'Togli la foto salvata', lines: ['La foto si elimina dallo spazio foto e la carta torna alle foto delle fonti.'], ok: 'Togli', danger: true });
    if (!yes) return;
    const old = c.photo_path;
    try { await rows(sb.from('tcg_master_cards').update({ photo_path: null }).eq('id', c.id).select('id')); } catch (e) {
      error.textContent = 'Foto non tolta: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    c.photo_path = null;
    P.removePhotos([old]);
    paint(c.id);
    drawUnsaved();
    drawChoices();
  }
  async function useUrl() {
    const u = urlInput.value.trim();
    if (u && !M.validUrl(u)) { urlHint.textContent = 'L\'indirizzo deve cominciare con http:// o https://.'; return; }
    url = u;
    if (!u) { if (choice === 'url') choice = ''; drawChoices(); urlHint.textContent = ''; return; }
    urlHint.textContent = 'Provo l\'indirizzo…';
    const r = await urlPhoto(u);
    S.urls.set(u, r?.src ? r : false);
    urlHint.textContent = r?.src ? 'La foto si carica.' : 'A questo indirizzo non c\'è una foto che si carica.';
    if (r?.src) choice = 'url';
    drawChoices();
  }
  drawChoices();
  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, `${c.card_number} · ${c.card_name}`),
    h('p', { class: 'muted ms-variant' }, c.variant_label),
    h('div', { class: 'tcg-add' },
      h('div', { class: 'tcg-add-fields' },
        h('div', { class: 'field' }, h('label', { for: 'ms-status' }, 'Stato'), status),
        mineBox,
        choices,
        h('div', { class: 'field' }, h('label', { for: 'ms-url' }, 'Indirizzo della foto (se non c\'è altrove)'),
          h('div', { class: 'tcg-url' }, urlInput,
            h('button', { type: 'button', class: 'quiet', onclick: useUrl }, 'Usa'),
            h('button', { type: 'button', class: 'quiet', onclick: () => { urlInput.value = ''; useUrl(); } }, 'Togli')),
          urlHint)),
      preview),
    error,
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, 'Salva'),
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
      h('button', { type: 'button', class: 'danger quiet push', onclick: async () => { removing = true; dlg.close(); await removeCards([c]); } }, 'Togli dal masterset')));
  urlInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); useUrl(); } });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const u = urlInput.value.trim();
    if (u && !M.validUrl(u)) { error.textContent = 'L\'indirizzo deve cominciare con http:// o https://.'; error.hidden = false; return; }
    const row = { status: status.value, photo_url: u || null, photo_choice: choice || null };
    if (!u && row.photo_choice === 'url') row.photo_choice = null;
    try {
      const [saved] = await rows(sb.from('tcg_master_cards').update(row).eq('id', c.id).select('*'));
      Object.assign(c, saved ?? row);
    } catch (e) {
      error.textContent = 'Carta non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    dlg.close();
    refresh();
  });
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => { dlg.remove(); if (!removing) onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
}

// «Foto da pokeos» (deciso con Mattia): l'indirizzo della pagina dell'espansione su pokeos.com; le foto delle carte
// si prendono da lì quando TCGdex non le ha (pokeos le pubblica a un indirizzo fisso: lingua, espansione, numero)
// La pagina vale per espansione e lingua, condivisa con Raw e gradate (tcg_pokeos_sets); la colonna pokeos_set del
// masterset resta allineata per chi non ha ancora la tabella.
async function openPokeos() {
  clearMsg();
  const { set } = S;
  let res;
  try { res = await PK.askPokeos(set.tcgdex_set, set.language, `${set.name} (${M.languageLabel(set.language).toLowerCase()})`); } catch (e) {
    say('Pagina di pokeos non salvata: ' + e.message + '.' + (/relation|pokeos_sets/i.test(e.message) ? SQL_HINT : ''), true);
    return;
  }
  if (!res) return;
  const { value } = res;
  try { await rows(sb.from('tcg_mastersets').update({ pokeos_set: value }).eq('id', set.id).select('id')); } catch { /* colonna vecchia: non importa */ }
  set.pokeos_set = value;
  S.pokeos = value;
  draw();
  say(value ? 'Foto da pokeos attive: le carte senza foto su TCGdex ora la prendono da pokeos.' : 'Foto da pokeos tolte.');
}
