// TCG (deciso con Mattia): la collezione di carte collezionabili, sezione dell'app accanto ad AirTM ed Eureka.
// Una scheda per categoria (#/tcg/<scheda>). Carte singole Raw: elenco con ricerca, finestra per aggiungere,
// modificare ed eliminare (tabella tcg_raw), importazione da Excel e foto da TCGdex. Le altre schede sono ancora vuote.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import * as M from '../tcg-model.js';
import { loadXlsx, readFile } from '../import-view.js';
import * as D from '../tcgdex.js';
import { JP_SETS } from '../tcg-jp-sets.js';
import { JP_SPECIES } from '../tcg-jp-names.js';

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
  if (tab === 'raw') return renderRaw(root);
  root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, TCG_TABS[tab])));
}

// ---------------------------------------------------------------------
// Carte singole Raw
// ---------------------------------------------------------------------

let R = null;   // stato della scheda aperta

async function renderRaw(root) {
  let cards;
  try {
    cards = await rowsAll(() => sb.from('tcg_raw').select('*').order('id'));
  } catch (e) {
    root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, TCG_TABS.raw),
      h('p', { class: 'form-error' }, 'Non riesco a leggere le carte: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  // ordine delle espansioni: senza la tabella (SQL non eseguito) vale l'ordine alfabetico
  let order = [];
  try { order = await rows(sb.from('tcg_set_order').select('set_name, sort_order')); } catch { order = []; }
  // photos: id della carta -> foto trovate (lingua della carta, altra versione, indirizzo); waits: ricerche in
  // corso; news: id -> foto comparse dall'ultima volta
  R = { root, cards, order, query: '', photos: new Map(), waits: new Map(), thumbs: new Map(), news: new Map(), newsBox: null };
  drawRaw();
}

function drawRaw() {
  const search = h('input', { type: 'search', class: 'tcg-search', placeholder: 'Cerca: espansione, numero, nome, lingua, condizioni',
                              'aria-label': 'Cerca tra le carte', value: R.query, autocomplete: 'off' });
  const list = h('div', { class: 'tcg-list' });
  search.addEventListener('input', () => { R.query = search.value; fillList(list); });
  R.newsBox = h('div', { class: 'alert-box tcg-news', hidden: true, role: 'status' });
  R.root.replaceChildren(h('div', { class: 'tcg' },
    h('div', { class: 'tcg-head' },
      h('h1', null, TCG_TABS.raw),
      h('span', { class: 'muted tcg-count' }, R.cards.length === 1 ? '1 carta' : `${R.cards.length} carte`),
      h('button', { type: 'button', class: 'quiet push', onclick: openImport }, 'Importa da Excel'),
      h('button', { type: 'button', onclick: () => openCard(null) }, 'Aggiungi carta')),
    h('div', { class: 'tcg-body' },
      h('div', { class: 'tcg-main' }, R.newsBox, R.cards.length ? search : '', list),
      R.cards.length ? setsPanel(list) : '')));
  fillList(list);
  drawNews();
  loadPhotos();
}

function fillList(box) {
  if (!R.cards.length) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta: aggiungi la prima con «Aggiungi carta».'));
    return;
  }
  R.thumbs.clear();
  const shown = M.sortCards(R.cards, M.setOrder(R.cards, R.order).map((s) => s.set_name)).filter((c) => M.matchCard(c, R.query));
  if (!shown.length) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta corrisponde alla ricerca.'));
    return;
  }
  box.replaceChildren(h('div', { class: 'card tcg-table-wrap' }, h('table', { class: 'list tcg-table' },
    h('thead', null, h('tr', null,
      h('th', null, 'Espansione'), h('th', { class: 'num' }, 'Numero'),
      h('th', null, 'Carta'), h('th', null, 'Lingua'), h('th', null, 'Condizioni'), h('th', { class: 'act' }))),
    h('tbody', null, shown.map((c) => h('tr', null,
      h('td', { class: 'c-set', 'data-num': (c.set_code ? c.set_code + ' ' : '') + M.formatNumber(c) }, c.set_code ? h('span', { class: 'set-code-inline' }, c.set_code) : null, c.set_name),
      h('td', { class: 'num c-num' + (M.isSecret(c) ? ' secret' : ''), title: M.isSecret(c) ? 'Fuori serie' : null }, M.formatNumber(c)),
      h('td', { class: 'c-name' }, h('div', { class: 'c-name-in' }, thumb(c), h('button', { type: 'button', class: 'link-plain tcg-name', title: 'Modifica', onclick: () => openCard(c) }, c.card_name))),
      h('td', { class: 'c-lang', title: M.languageLabel(c.language) }, c.language),
      h('td', { class: 'c-cond' }, condBadge(c.condition)),
      h('td', { class: 'act' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Modifica ' + c.card_name, title: 'Modifica', onclick: () => openCard(c) }, '✎'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Elimina ' + c.card_name, title: 'Elimina', onclick: () => removeCard(c) }, '✕'))))))));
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
function setPicker({ id, family, current, used = [], onPick }) {
  let sets = null, chosen = current ?? null, run = 0;
  const label = (s) => `${s.name} · ${s.id}`;
  const input = h('input', { id, type: 'search', autocomplete: 'off', placeholder: 'Cerca per nome o sigla (151, MEW, sv03.5…)',
                             value: chosen ? label(chosen) : '' });
  const ul = h('ul', { class: 'tcg-sets tcg-set-drop', hidden: true });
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
    el: h('div', { class: 'tcg-set-pick' }, input, ul),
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
function openCard(card) {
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
    const titles = { own: 'Lingua della carta', alt: 'Altra versione', url: 'Indirizzo' };
    const sub = (s) => {
      if (!p) return 'scegli prima la carta';
      const x = p[s];
      if (x?.src) return sourceText(s, x).replace(/^Foto /, '');
      if (x?.error) return 'TCGdex non risponde';
      if (s === 'own') return x?.missing === 'foto' ? 'TCGdex ha la carta ma non la foto' : 'TCGdex non ha la carta in questa lingua';
      if (s === 'alt') return x?.missing === 'none' ? 'indica l\'altra versione qui sotto' : 'nessuna foto';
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
      radio('', 'Automatica', 'la prima disponibile: lingua della carta, altra versione, indirizzo', true, null),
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
      card_name: name.value, language: language.value, condition, tcgdex_set: s?.id,
      alt_set: a?.id, alt_set_name: a ? (a.name ?? a.id) : '', alt_number: altNumber.value }, { needDex: true });
    // codice come stampato (SV2a), non tutto maiuscolo
    if (chosenCode && row.set_code === chosenCode.toUpperCase()) row.set_code = chosenCode;
    row.photo_url = photoUrl || null;
    row.photo_choice = choice || null;
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      if (!name.value.trim() || !setName.value.trim()) more.open = true;
      return;
    }
    try {
      if (card) {
        // carta diversa: le foto si cercano di nuovo e quelle trovate non contano come «nuove»
        const changed = ['tcgdex_set', 'card_number', 'language', 'alt_set', 'alt_number'].some((k) => (card[k] ?? null) !== (row[k] ?? null));
        if (changed) row.photo_seen = null;
        R.photos.delete(card.id);
        R.news.delete(card.id);
        const [saved] = await rows(sb.from('tcg_raw').update(row).eq('id', card.id).select('*'));
        R.cards = R.cards.map((c) => (c.id === card.id ? saved : c));
      } else {
        const [saved] = await rows(sb.from('tcg_raw').insert(row).select('*'));
        R.cards = [...R.cards, saved];
      }
    } catch (e) {
      error.textContent = 'Carta non salvata: ' + e.message + '.' + SQL_HINT;
      error.hidden = false;
      return;
    }
    remember('espansione', JSON.stringify({ family: M.dexFamily(row.language), id: row.tcgdex_set, set_name: row.set_name,
                                            set_code: row.set_code, official }));
    remember('lingua', row.language);
    remember('condizioni', row.condition);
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
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Condizioni'), condBox)),
      preview),
    more,
    error,
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, 'Salva'),
      !card && h('button', { type: 'button', class: 'quiet', onclick: () => save(true) }, 'Salva e aggiungi un\'altra'),
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
      card && h('button', { type: 'button', class: 'danger quiet push', onclick: async () => { dlg.close(); await removeCard(card); } }, 'Elimina')));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); save(false); });
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => dlg.remove());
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
    lines: [`${card.card_name}, ${card.set_name} ${M.formatNumber(card)}, ${M.languageLabel(card.language)}, ${card.condition}.`] });
  if (!ok) return;
  try {
    await rows(sb.from('tcg_raw').delete().eq('id', card.id));
  } catch (e) {
    say('Carta non eliminata: ' + e.message + '.', true);
    return;
  }
  R.cards = R.cards.filter((c) => c.id !== card.id);
  R.news.delete(card.id);
  drawRaw();
  say(`${card.card_name} eliminata.`);
}

// ---------------------------------------------------------------------
// Importazione da Excel (deciso con Mattia): file di esempio, file trascinato, anteprima con gli errori
// per riga e le copie già in collezione, poi inserimento delle righe spuntate. Le espansioni (e quelle
// dell'altra versione) si cercano su TCGdex dal codice o dal nome: se non si trovano la carta entra lo
// stesso, senza foto finché non si sceglie l'espansione modificandola.
// ---------------------------------------------------------------------

// File di esempio .xlsx: foglio «Carte» da compilare (colonne dei numeri in formato testo, così Excel non
// trasforma 1/12 in una data) e foglio «Valori» con lingue e condizioni ammesse
export function exampleWorkbook(XLSX) {
  const cards = XLSX.utils.aoa_to_sheet([M.IMPORT_COLUMNS, ...M.IMPORT_EXAMPLE]);
  const numCols = [M.IMPORT_COLUMNS.indexOf('Numero'), M.IMPORT_COLUMNS.indexOf('Numero altra versione')];
  for (let r = 1; r <= 1000; r++) {
    for (const c of numCols) {
      const ref = XLSX.utils.encode_cell({ r, c });
      cards[ref] ??= { t: 's', v: '' };
      cards[ref].z = '@';
    }
  }
  cards['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 1000, c: M.IMPORT_COLUMNS.length - 1 } });
  cards['!cols'] = [{ wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 28 }, { wch: 28 }, { wch: 22 }, { wch: 22 }];
  const values = XLSX.utils.aoa_to_sheet([
    ['Lingua', 'Sigla', '', 'Condizioni', 'Sigla'],
    ...Array.from({ length: Math.max(M.LANGUAGES.length, M.CONDITIONS.length) }, (_, i) => [
      M.LANGUAGES[i]?.label ?? '', M.LANGUAGES[i]?.code ?? '', '', M.CONDITIONS[i]?.label ?? '', M.CONDITIONS[i]?.code ?? ''])]);
  values['!cols'] = [{ wch: 14 }, { wch: 8 }, { wch: 3 }, { wch: 14 }, { wch: 8 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, cards, 'Carte');
  XLSX.utils.book_append_sheet(wb, values, 'Valori');
  return wb;
}

async function downloadExample() {
  try {
    const XLSX = await loadXlsx();
    XLSX.writeFile(exampleWorkbook(XLSX), 'carte-raw-esempio.xlsx');
  } catch (e) {
    say('File di esempio non creato: ' + e.message + '.', true);
  }
}

// Famiglia di espansioni -> lingua di una carta finta per findSet (occidentali: nomi in italiano e in inglese)
const FAMILY_LANG = { int: 'IT', ja: 'JP', ko: 'KO', 'zh-tw': 'ZH' };

// Espansione dal codice (identificativo o sigla) o, se non si trova, dal nome; null se nessuna
async function resolveSet(code, name, family, total) {
  let s = code ? await setByCode(code, family).catch(() => null) : null;
  if (!s && name) {
    const id = await D.findSet([{ set_name: name, set_code: null, set_total: total, language: FAMILY_LANG[family] ?? 'IT' }]).catch(() => null);
    if (id) s = (await familySets(family).catch(() => [])).find((x) => x.id === id) ?? null;
  }
  return s;
}

// Nome inglese di un'espansione: occidentale da TCGdex, asiatica dalla tabella JP_SETS o da una carta già in
// collezione; null se non c'è (allora va scritto)
function englishSetName(s, family) {
  if (family === 'int' || JP_SETS[s.id]) return s.name;
  return R.cards.find((c) => c.tcgdex_set === s.id && M.dexFamily(c.language) === family && c.set_name)?.set_name ?? null;
}

// Nome inglese di una carta: occidentale dalla stessa carta in inglese; asiatica dall'altra versione se c'è,
// altrimenti dal numero del Pokédex (westName); null se non si trova (allenatori ed energie senza altra versione)
async function englishCardName({ language, set, number, altSet, altNumber }) {
  const lang = M.dexLang(language);
  if (!M.isAsian(language)) {
    const x = await D.cardIn('en', set, number).catch(() => null) ?? (lang !== 'en' ? await D.cardIn(lang, set, number).catch(() => null) : null);
    return x?.name ?? null;
  }
  if (altSet && altNumber) {
    for (const l of ['en', 'it']) {
      const x = await D.cardIn(l, altSet, altNumber).catch(() => null);
      if (x) return x.name;
    }
  }
  const x = await D.cardIn(lang, set, number).catch(() => null);
  if (!x) return null;
  const dex = await D.cardDex(lang, x.id).catch(() => null);
  const species = dex?.dexId ? await D.speciesName(dex.dexId).catch(() => null) : null;
  return M.westName(x.name, species);
}

// Righe importate completate da TCGdex (deciso con Mattia: nel file bastano codice e numero): espansione,
// nome inglese dell'espansione e della carta se mancano, totale ufficiale, sigla stampata, altra versione.
// Quello che non si trova diventa un errore della riga (i nomi servono) o un avviso (espansione senza foto).
async function linkImported(items, progress = () => {}) {
  const good = items.filter((i) => !i.errors.length);
  const memo = new Map();
  const once = (k, fn) => { if (!memo.has(k)) memo.set(k, fn()); return memo.get(k); };
  let done = 0;
  const one = async (x) => {
    const r = x.row;
    const code = r.set_code;
    const fam = M.dexFamily(r.language);
    const s = await once(`o|${fam}|${code ?? ''}|${M.setKey(r.set_name)}`, () => resolveSet(code, r.set_name, fam, r.set_total));
    if (s) {
      r.tcgdex_set = s.id;
      if (!r.set_name) r.set_name = englishSetName(s, fam) ?? '';
      if (!r.set_total && s.official) r.set_total = String(s.official);
      r.set_code = M.isAsian(r.language) ? s.id
        : await once(`c|${s.id}`, () => D.setCards('en', s.id).then((d) => d?.code ?? null).catch(() => null)) ?? code ?? s.id.toUpperCase();
    }
    if (r.alt_set_name) {
      const af = M.altFamily(r.language);
      const a = await once(`a|${af}|${r.alt_set_name}`, () => resolveSet(r.alt_set_name, r.alt_set_name, af, null));
      if (a) { r.alt_set = a.id; r.alt_set_name = englishSetName(a, af) ?? r.alt_set_name; }
    }
    // senza altra versione nel file: trovata dai dati di gioco (deciso con Mattia), per le carte asiatiche
    // l'occidentale (findWestern), per le occidentali la giapponese (findJapanese)
    let westWarn = '';
    if (s && !r.alt_set_name) {
      const asian = M.isAsian(r.language), lang = M.dexLang(r.language);
      const card = await D.cardIn(lang, s.id, r.card_number).catch(() => null)
        ?? (asian ? null : await D.cardIn('en', s.id, r.card_number).catch(() => null));
      const w = card ? await once(`w|${card.id}|${asian}`, () => (asian ? D.findWestern(lang, card.id) : D.findJapanese(lang, card.id)).catch(() => null)) : null;
      const what = asian ? 'occidentale' : 'giapponese';
      if (w?.sure) {
        r.alt_set = M.setIdOf(w.best.id);
        r.alt_number = w.best.localId;
        r.alt_set_name = (await familySets(M.altFamily(r.language)).catch(() => [])).find((x) => x.id === r.alt_set)?.name ?? r.alt_set;
      } else if (card) {
        westWarn = w?.matches.length === 1 ? `possibile versione ${what} da confermare dalla carta`
          : w?.matches.length ? `${w.matches.length} versioni ${asian ? 'occidentali' : 'giapponesi'} possibili: sceglila dalla carta` : `versione ${what} non trovata in automatico`;
      }
    }
    if (!r.card_name && r.tcgdex_set) {
      r.card_name = await englishCardName({ language: r.language, set: r.tcgdex_set, number: r.card_number,
                                            altSet: r.alt_set, altNumber: r.alt_number }) ?? '';
    }
    if (!s && !r.set_name) x.errors.push(`Codice «${code}» non trovato su TCGdex: controllalo o scrivi il nome nella colonna Espansione.`);
    else if (!r.set_name) x.errors.push('Nome inglese dell\'espansione non in tabella: scrivilo nella colonna Espansione.');
    if (!r.card_name && (s || r.set_name)) x.errors.push('Nome della carta non trovato su TCGdex: scrivilo nella colonna Carta.');
    x.warn = [s ? '' : r.set_name ? 'espansione non trovata su TCGdex (niente foto finché non la scegli dalla carta)' : '',
              r.alt_set_name && !r.alt_set ? 'altra versione non trovata su TCGdex' : '', westWarn].filter(Boolean).join('; ');
    x.dup = x.errors.length ? 0 : M.dupCount(r, R.cards);
    progress(++done, good.length);
  };
  const queue = [...good];
  await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));
}

function openImport() {
  clearMsg();
  const body = h('div', { class: 'tcg-import' });
  const picker = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls,.csv', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: '0', role: 'button',
                          'aria-label': 'Trascina qui il file Excel, oppure premi per sceglierlo' },
    h('strong', null, 'Trascina qui il file Excel'),
    h('span', null, 'oppure clicca per sceglierlo (.xlsx o .csv)'));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const closeBtn = h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi');
  const actions = h('div', { class: 'actions' }, closeBtn);

  async function take(file) {
    if (!file) return;
    error.hidden = true;
    drop.classList.add('busy');
    try {
      const { error: err, items } = M.importItems(await readFile(file), R.cards);
      if (err) throw new Error(err);
      const status = h('p', { class: 'muted' }, 'Cerco espansioni e nomi su TCGdex…');
      body.replaceChildren(status);
      await linkImported(items, (d, n) => { status.textContent = `Cerco espansioni e nomi su TCGdex… ${d} di ${n}`; });
      preview(file.name, items);
    } catch (e) {
      body.replaceChildren(drop, picker);
      error.textContent = 'File non letto: ' + e.message + '.';
      error.hidden = false;
    } finally {
      drop.classList.remove('busy');
      picker.value = '';
    }
  }
  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); picker.click(); } });
  picker.addEventListener('change', () => take(picker.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); take(ev.dataTransfer.files[0]); });

  // anteprima: righe valide spuntate, con errori non importabili; le copie già in collezione restano spuntate
  function preview(name, items) {
    const good = items.filter((x) => !x.errors.length);
    const bad = items.length - good.length;
    const picked = new Set(good);
    const go = h('button', { type: 'button' });
    const count = () => {
      go.textContent = picked.size === 1 ? 'Importa 1 carta' : `Importa ${picked.size} carte`;
      go.disabled = !picked.size;
    };
    go.addEventListener('click', () => save([...picked].map((x) => x.row), name));
    const dups = good.filter((x) => x.dup).length;
    const lost = good.filter((x) => !x.row.tcgdex_set).length;
    body.replaceChildren(
      h('p', null, h('strong', null, name), good.length === 1 ? ' · 1 carta da importare' : ` · ${good.length} carte da importare`,
        bad ? h('span', { class: 'neg' }, bad === 1 ? ' · 1 riga con errori (non si importa)' : ` · ${bad} righe con errori (non si importano)`) : '',
        dups ? h('span', { class: 'warn-text' }, ` · ${dups} già in collezione (togli la spunta se non sono copie in più)`) : '',
        lost ? h('span', { class: 'warn-text' }, ` · ${lost} senza espansione di TCGdex (niente foto finché non la scegli)`) : ''),
      h('div', { class: 'card tcg-import-list' }, h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th'), h('th', { class: 'num' }, 'Riga'), h('th', null, 'Espansione'), h('th', null, 'TCGdex'),
          h('th', { class: 'num' }, 'Numero'), h('th', null, 'Carta'), h('th', null, 'Lingua'), h('th', null, 'Condizioni'),
          h('th', null, 'Altra versione'), h('th', null, 'Note'))),
        h('tbody', null, items.map((x) => {
          const box = h('input', { type: 'checkbox', checked: !x.errors.length, disabled: Boolean(x.errors.length),
                                   'aria-label': 'Importa la riga ' + x.line });
          box.addEventListener('change', () => { box.checked ? picked.add(x) : picked.delete(x); count(); });
          return h('tr', { class: x.errors.length ? 'bad' : x.dup ? 'dup' : null },
            h('td', null, box), h('td', { class: 'num muted' }, x.line),
            h('td', null, (x.row.set_code ? x.row.set_code + ' · ' : '') + (x.row.set_name || '')),
            h('td', { class: x.row.tcgdex_set ? 'muted' : 'warn-text' }, x.errors.length ? '' : x.row.tcgdex_set ?? 'non trovata'),
            h('td', { class: 'num' }, x.row.card_number ? M.formatNumber(x.row) : ''),
            h('td', null, x.row.card_name),
            h('td', null, x.row.language || ''),
            h('td', null, x.row.condition ? condBadge(x.row.condition) : ''),
            h('td', null, x.row.alt_set_name ? `${x.row.alt_set_name}${x.row.alt_set ? ' (' + x.row.alt_set + ')' : ''} n. ${x.row.alt_number}` : ''),
            h('td', { class: 'tcg-note' }, x.errors.length ? x.errors.join(' ')
              : [x.dup ? (x.dup === 1 ? 'già in collezione' : `già in collezione (${x.dup})`) : '', x.warn ?? ''].filter(Boolean).join('; ')));
        })))));
    count();
    actions.replaceChildren(go,
      h('button', { type: 'button', class: 'quiet', onclick: () => { body.replaceChildren(drop, picker); actions.replaceChildren(closeBtn); } }, 'Scegli un altro file'),
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'));
  }

  async function save(list, name) {
    error.hidden = true;
    const saved = [];
    try {
      for (let i = 0; i < list.length; i += 500) {
        saved.push(...await rows(sb.from('tcg_raw').insert(list.slice(i, i + 500)).select('*')));
      }
    } catch (e) {
      R.cards = [...R.cards, ...saved];
      drawRaw();
      error.textContent = `Importazione interrotta dopo ${saved.length} carte: ${e.message}.` + SQL_HINT;
      error.hidden = false;
      return;
    }
    R.cards = [...R.cards, ...saved];
    dlg.close();
    drawRaw();
    say(saved.length === 1 ? `Importata 1 carta da ${name}.` : `Importate ${saved.length} carte da ${name}.`);
  }

  body.replaceChildren(drop, picker);
  const dlg = h('dialog', { class: 'sheet xwide' },
    h('h2', null, 'Importa da Excel'),
    h('p', { class: 'hint' },
      h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); downloadExample(); } }, 'Scarica il file di esempio'),
      ' (bastano Codice, Numero, Lingua e Condizioni: i nomi in inglese si compilano da TCGdex; Espansione e Carta servono solo per correggerli, Codice e Numero altra versione sono facoltativi)'),
    body, error, actions);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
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

// Le tre foto di una carta e quali ci sono
async function resolvePhotos(c) {
  const plan = M.photoPlan(c);
  const [own, alt, url] = await Promise.all([trySource(plan.own), trySource(plan.alt),
    c.photo_url ? probe(c.photo_url).then((ok) => (ok ? { src: c.photo_url, big: c.photo_url } : { missing: 'url' })) : { missing: 'none' }]);
  return { own, alt, url, avail: { own: Boolean(own.src), alt: Boolean(alt.src), url: Boolean(url.src) }, error: Boolean(own.error || alt.error) };
}

// Miniatura accanto al nome: si aggiorna da sola quando le foto arrivano
function thumb(c) {
  const b = h('button', { type: 'button', class: 'tcg-thumb', 'aria-label': 'Foto di ' + c.card_name, onclick: () => openPhoto(c.id) });
  R.thumbs.set(c.id, b);
  paintThumb(c.id);
  return b;
}
function paintThumb(id) {
  const b = R.thumbs.get(id);
  if (!b) return;
  const p = R.photos.get(id);
  const c = R.cards.find((x) => x.id === id);
  if (!p || p.loading || !c) {
    b.className = 'tcg-thumb loading';
    b.title = 'Cerco la foto…';
    b.replaceChildren('');
    return;
  }
  const src = M.shownSource(p.avail, c.photo_choice);
  const news = R.news.has(id);
  b.className = 'tcg-thumb' + (src ? '' : ' none') + (src === 'alt' ? ' alt' : '') + (news ? ' news' : '');
  b.title = (src === 'alt' ? 'Foto dell\'altra versione' : src === 'url' ? 'Foto dal tuo indirizzo' : src ? 'Foto' : 'Foto non trovata')
    + (news ? ' · nuova foto disponibile' : '');
  b.replaceChildren(src ? h('img', { src: p[src].src, alt: '', loading: 'lazy', decoding: 'async' }) : '?');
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
    try { await rows(sb.from('tcg_raw').update({ photo_seen: text }).in('id', ids)); } catch { /* colonna mancante: si riprova la volta dopo */ }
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
      try { res = await resolvePhotos(c); } catch { res = { own: { error: true }, alt: { error: true }, url: { missing: 'none' }, avail: {}, error: true }; }
      R.photos.set(c.id, res);
      if (!res.error) {
        const news = M.newSources(res.avail, c.photo_seen, res.alt.lang);
        if (c.photo_seen == null) queueSeen(c, M.seenAfter(res.avail, null, res.alt.lang));
        else if (news.length) R.news.set(c.id, news);
      }
      paintThumb(c.id);
      R.waits.get(c.id)?.done?.(res);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  drawNews();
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
  const [saved] = await rows(sb.from('tcg_raw').update(patch).eq('id', c.id).select('*'));
  R.cards = R.cards.map((x) => (x.id === c.id ? saved : x));
  return saved;
}

// Foto grande con i dati della carta e la scelta della foto da mostrare
async function openPhoto(id) {
  clearMsg();
  const box = h('div', { class: 'tcg-photo' });
  const dlg = h('dialog', { class: 'sheet wide' }, box);
  dlg.addEventListener('close', () => dlg.remove());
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
      return x.missing === 'url' ? 'l\'immagine non si carica da questo indirizzo' : 'nessun indirizzo';
    };
    const detail = (s) => {
      const x = p[s];
      if (s === 'own') return x.src ? `${M.languageLabel(c.language)}${x.ptcg ? ', da pokemontcg.io' : ''}` : why(s);
      if (s === 'alt') return x.src ? `${DEX_LABEL[x.lang] ?? x.lang}, ${x.same ? 'stessa carta' : `${x.setName} n. ${x.number}`}${x.ptcg ? ', da pokemontcg.io' : ''}` : why(s);
      return x.src ? 'dal tuo indirizzo' : why(s);
    };
    const titles = { own: 'Lingua della carta', alt: 'Altra versione', url: 'Indirizzo' };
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
      await update({ photo_url: u, photo_choice: 'url' }, { src: u, big: u });
    };
    urlInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); useUrl(); } });
    const altLine = c.alt_set ? `${c.alt_set_name ?? c.alt_set} (${c.alt_set}) n. ${c.alt_number}` : null;
    box.replaceChildren(
      img ? h('a', { class: 'tcg-photo-img', href: img.big, target: '_blank', rel: 'noopener', title: 'Apri la foto' },
              h('img', { src: img.big, alt: `${c.card_name}, ${c.set_name} ${M.formatNumber(c)}`,
                         onerror: (ev) => { ev.target.src = img.src; } }))
        : h('div', { class: 'tcg-photo-img empty' }, '?'),
      h('div', { class: 'tcg-photo-info' },
        h('h2', null, c.card_name),
        h('p', null, `${c.set_name}${c.set_code ? ' (' + c.set_code + ')' : ''} · ${M.formatNumber(c)}`),
        h('p', null, M.languageLabel(c.language), ' · ', condBadge(c.condition)),
        altLine ? h('p', { class: 'muted' }, 'Altra versione: ' + altLine) : '',
        h('fieldset', { class: 'tcg-choices' },
          h('legend', null, 'Foto da mostrare'),
          choice('', 'Automatica', 'la prima disponibile: lingua della carta, altra versione, indirizzo', true, null),
          ...M.PHOTO_SOURCES.map((s) => choice(s, titles[s], detail(s), p.avail[s], p[s].src ?? null)),
          h('div', { class: 'tcg-url' }, urlInput,
            h('button', { type: 'button', class: 'quiet', onclick: useUrl }, 'Usa'),
            c.photo_url ? h('button', { type: 'button', class: 'quiet', onclick: () => update({ photo_url: null, photo_choice: c.photo_choice === 'url' ? null : c.photo_choice }, { missing: 'none' }) }, 'Togli') : '')),
        error,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'quiet', onclick: () => { dlg.close(); openCard(c); } }, 'Modifica carta'),
          h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi')),
        h('p', { class: 'hint' }, 'Foto: ',
          h('a', { href: 'https://tcgdex.dev', target: '_blank', rel: 'noopener' }, 'TCGdex'), ' e ',
          h('a', { href: 'https://pokemontcg.io', target: '_blank', rel: 'noopener' }, 'pokemontcg.io'),
          shown === 'url' ? ', o il tuo indirizzo' : '')));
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

