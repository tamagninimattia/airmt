// TCG, Prodotti sealed (deciso con Mattia, dicembre 2026): tipo (ETB, Box, Bundle, Collezione, Tin, Minitin,
// Booster Pack), espansione (facoltativa, dall'elenco di TCGdex), lingua, descrizione, quantità, stato e foto
// caricata sullo spazio foto di Supabase (dal telefono anche con la fotocamera, o copiata da un indirizzo).
// Elenco raggruppato per tipo, con ricerca, interruttori degli stati e «Aggiungi prodotto»; nel gruppo i prodotti
// si riordinano trascinando la maniglia ⠿ (come le gradate, deciso con Mattia).
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import * as M from '../tcg-model.js';
import * as X from '../tcg-sealed-model.js';
import * as P from '../photo-store.js';
import * as D from '../tcgdex.js';
import { setPicker, unsavedDot } from './tcg.js';

const SQL_HINT = ' Se mancano tabelle o colonne, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
const remember = (key, value) => { try { localStorage.setItem('tcg.' + key, value); } catch { /* ignorato */ } };
const recall = (key, fallback) => { try { return localStorage.getItem('tcg.' + key) || fallback; } catch { return fallback; } };
const statusKey = 'sealed.stati';
const shownStatuses = () => { try { return M.parseStatuses(localStorage.getItem('tcg.' + statusKey)); } catch { return M.parseStatuses(null); } };
const closedKey = 'sealed.chiusi';
const closedGroups = () => { try { return new Set(JSON.parse(recall(closedKey, '[]'))); } catch { return new Set(); } };

let S = null;

export async function render(root) {
  let items;
  try {
    items = await rowsAll(() => sb.from('tcg_sealed').select('*').order('id'));
  } catch (e) {
    root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, 'Prodotti sealed'),
      h('p', { class: 'form-error' }, 'Non riesco a leggere i prodotti: ' + e.message + '.' + SQL_HINT)));
    return;
  }
  S = { root, items, query: '', urls: new Map() };
  draw();
  loadPhotos();
}

// indirizzi firmati delle foto caricate; intanto gli slot mostrano il tipo
async function loadPhotos() {
  const mine = S;
  try {
    const urls = await P.photoUrls(S.items.map((p) => p.photo_path));
    if (S !== mine) return;
    S.urls = urls;
    fill();
  } catch (e) {
    if (S === mine) say('Foto non caricate: ' + e.message, true);
  }
}

function draw() {
  const search = h('input', { type: 'search', class: 'tcg-search', placeholder: 'Cerca: tipo, espansione, lingua, descrizione', 'aria-label': 'Cerca tra i prodotti', value: S.query });
  search.addEventListener('input', () => { S.query = search.value; fill(); });
  S.count = h('span', { class: 'muted tcg-count' });
  S.switches = h('div', { class: 'tcg-status-switches', role: 'group', 'aria-label': 'Stati da mostrare' });
  S.list = h('div', { class: 'tcg-list' });
  S.root.replaceChildren(h('div', { class: 'tcg' },
    h('div', { class: 'tcg-head' }, h('h1', null, 'Prodotti sealed'), S.count, S.unsaved = h('span', { class: 'tcg-unsaved', role: 'status' })),
    h('div', { class: 'tcg-tools' }, search, S.switches,
      h('button', { type: 'button', onclick: () => openProduct(null) }, 'Aggiungi prodotto')),
    S.list));
  sortable(S.list);
  fill();
}

// Riordino nel gruppo del tipo (deciso con Mattia, come le gradate): si trascina la maniglia ⠿ (mouse e dito; vicino
// ai bordi la pagina scorre), da tastiera con le frecce. Un prodotto resta nel suo tipo: il tipo si cambia nella
// finestra. Con ricerca o stati spenti si sposta tra i visibili e gli altri restano al loro posto (mergeOrder).
function sortable(box) {
  const visibleIds = () => [...box.querySelectorAll('ul.sealed-grid > li[data-id]')].map((li) => li.dataset.id);
  box.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.sealed-grip');
    if (!grip || e.button > 0) return;
    e.preventDefault();
    const li = grip.closest('li');
    const ul = li.parentElement;
    const before = visibleIds().join();
    const pointer = e.pointerId;
    li.classList.add('dragging');
    document.body.classList.add('sorting');
    const move = (ev) => {
      if (ev.pointerId !== pointer) return;
      if (ev.clientY < 70) window.scrollBy(0, -14);
      else if (ev.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('ul.sealed-grid > li');
      if (!over || over === li || over.parentElement !== ul) return;
      const kids = [...ul.children];
      ul.insertBefore(li, kids.indexOf(li) < kids.indexOf(over) ? over.nextSibling : over);
    };
    const up = (ev) => {
      if (ev.pointerId !== pointer) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      li.classList.remove('dragging');
      document.body.classList.remove('sorting');
      if (visibleIds().join() !== before) saveOrder(visibleIds());
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  box.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.sealed-grip');
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!grip || !step) return;
    e.preventDefault();
    const li = grip.closest('li');
    const sib = step < 0 ? li.previousElementSibling : li.nextElementSibling;
    if (!sib) return;
    li.parentElement.insertBefore(li, step < 0 ? sib : sib.nextSibling);
    grip.focus();
    saveOrder(visibleIds());
  });
}

// Salva il nuovo ordine (solo i prodotti che cambiano posto): posizioni su tutto l'elenco, tipo per tipo
async function saveOrder(shown) {
  const all = X.sortSealed(S.items).map((p) => String(p.id));
  const order = M.mergeOrder(all, shown);
  const changes = M.sortOrderChanges(order, S.items.map((p) => ({ ...p, id: String(p.id) })));
  const pos = new Map(order.map((id, i) => [id, i + 1]));
  for (const p of S.items) p.sort_order = pos.get(String(p.id)) ?? p.sort_order;
  if (!changes.length) return;
  try {
    await Promise.all(changes.map((r) => rows(sb.from('tcg_sealed').update({ sort_order: r.sort_order }).eq('id', r.id).select('id'))));
  } catch (e) {
    say('Ordine dei prodotti non salvato: ' + e.message + '.' + SQL_HINT, true);
  }
}

function drawHead() {
  const pieces = S.items.reduce((s, p) => s + (Number(p.quantity) || 0), 0);
  S.count.textContent = `${S.items.length === 1 ? '1 prodotto' : S.items.length + ' prodotti'} · ${pieces === 1 ? '1 pezzo' : pieces + ' pezzi'}`;
  // contatore dei prodotti senza foto caricata (deciso con Mattia): sparisce quando sono zero
  const noPhoto = S.items.filter((p) => !p.photo_path).length;
  S.unsaved.hidden = !noPhoto;
  S.unsaved.textContent = noPhoto ? `${noPhoto === 1 ? '1 prodotto' : noPhoto + ' prodotti'} senza foto caricata` : '';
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
      h('span', { class: 'muted' }, `(${S.items.filter((p) => M.statusOf(p) === s.code).length})`));
  }));
}

function fill() {
  drawHead();
  const on = shownStatuses();
  const shown = S.items.filter((p) => on.has(M.statusOf(p)) && X.matchSealed(p, S.query));
  if (!S.items.length) return S.list.replaceChildren(h('p', { class: 'muted' }, 'Nessun prodotto: aggiungi il primo con «Aggiungi prodotto».'));
  if (!shown.length) {
    return S.list.replaceChildren(h('p', { class: 'muted' }, !on.size ? 'Accendi almeno uno stato (Owned, Delivering, Wish) per vedere i prodotti.'
      : S.query.trim() ? 'Nessun prodotto corrisponde alla ricerca.' : 'Nessun prodotto con gli stati accesi.'));
  }
  const closed = closedGroups();
  const searching = Boolean(S.query.trim());
  const toggle = (key) => {
    const set = closedGroups();
    if (set.has(key)) set.delete(key); else set.add(key);
    remember(closedKey, JSON.stringify([...set]));
    fill();
  };
  S.list.replaceChildren(...X.groupSealed(shown).map((g) => {
    const open = searching || !closed.has(g.type);
    return h('section', { class: 'tcg-group' + (open ? ' open' : '') },
      h('button', { type: 'button', class: 'tcg-group-head', 'aria-expanded': String(open), onclick: () => toggle(g.type) },
        h('span', { class: 'chev', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
        h('span', { class: 'tcg-group-name' }, g.type),
        h('span', { class: 'muted tcg-group-count' }, `${g.items.length === 1 ? '1 prodotto' : g.items.length + ' prodotti'}${g.pieces !== g.items.length ? ` · ${g.pieces} pezzi` : ''}`)),
      open ? h('ul', { class: 'tcg-binder sealed-grid', 'data-type': g.type, 'aria-label': g.type }, g.items.map(slot)) : '');
  }));
}

function photoBox(p, big = false) {
  const url = S.urls.get(p.photo_path) ?? (p.photo_path ? null : p.photo_url);
  return h('span', { class: 'sealed-photo' + (big ? ' big' : '') + (url ? '' : ' none') },
    url ? h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', null, p.product_type),
    p.photo_path ? '' : unsavedDot());   // foto non ancora caricata nello spazio foto (deciso con Mattia)
}

// Slot: foto (apre il prodotto), descrizione, espansione e lingua, quantità, stato, modifica ed eliminazione
function slot(p) {
  const status = M.statusOf(p);
  const sel = h('select', { class: 'tcg-slot-status', 'aria-label': 'Stato', title: 'Stato' },
    M.STATUSES.map((s) => h('option', { value: s.code, selected: s.code === status }, s.label)));
  sel.addEventListener('change', () => setStatus(p, sel.value));
  const title = p.description || p.product_type;
  return h('li', { class: 'tcg-slot sealed-slot status-' + status, 'data-id': p.id },
    h('button', { type: 'button', class: 'sealed-open', 'aria-label': 'Modifica ' + title, onclick: () => openProduct(p) }, photoBox(p)),
    h('div', { class: 'tcg-slot-info' },
      h('button', { type: 'button', class: 'tcg-slot-name', title: 'Modifica', onclick: () => openProduct(p) }, title),
      h('span', { class: 'tcg-slot-set' }, [p.set_code, p.set_name].filter(Boolean).join(' · ') || 'Senza espansione'),
      h('span', { class: 'tcg-slot-foot' },
        h('span', { class: 'tcg-slot-lang' }, M.languageLabel(p.language)),
        h('span', { class: 'sealed-qty', title: 'Quantità' }, '× ' + p.quantity),
        h('span', { class: 'set-grip sealed-grip', tabindex: '0', role: 'button', title: 'Trascina per spostare (o usa le frecce)',
                    'aria-label': `Sposta ${title} (frecce)` }, '⠿'),
        sel,
        h('span', { class: 'tcg-slot-act' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Modifica ' + title, title: 'Modifica', onclick: () => openProduct(p) }, '✎'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Elimina ' + title, title: 'Elimina', onclick: () => removeProduct(p) }, '✕')))));
}

async function setStatus(p, status) {
  const before = p.status;
  p.status = status;
  fill();
  try {
    await rows(sb.from('tcg_sealed').update({ status }).eq('id', p.id).select('id'));
  } catch (e) {
    p.status = before;
    fill();
    say('Stato non salvato: ' + e.message + '.' + SQL_HINT, true);
  }
}

async function removeProduct(p) {
  const yes = await confirmBox({ title: 'Elimina il prodotto', lines: [`${p.product_type}${p.description ? ' «' + p.description + '»' : ''}: si elimina anche la sua foto.`], ok: 'Elimina', danger: true });
  if (!yes) return;
  try {
    await rows(sb.from('tcg_sealed').delete().eq('id', p.id));
  } catch (e) {
    say('Prodotto non eliminato: ' + e.message + '.' + SQL_HINT, true);
    return;
  }
  P.removePhotos([p.photo_path]);
  S.items = S.items.filter((x) => x.id !== p.id);
  fill();
  say('Prodotto eliminato.');
}

// ---------------------------------------------------------------------
// Finestra del prodotto
// ---------------------------------------------------------------------
function openProduct(p) {
  clearMsg();
  const last = p ? null : { type: recall('sealed.tipo', ''), lang: recall('sealed.lingua', 'IT'), status: recall('sealed.stato', 'owned') };
  const type = h('select', { id: 'sl-type' }, h('option', { value: '' }, 'Scegli…'), X.SEALED_TYPES.map((t) => h('option', { value: t }, t)));
  type.value = p?.product_type ?? last.type;
  const language = h('select', { id: 'sl-lang' }, M.LANGUAGES.map((l) => h('option', { value: l.code }, l.label)));
  language.value = p?.language ?? last.lang;
  const desc = h('input', { id: 'sl-desc', autocomplete: 'off', maxlength: 200, value: p?.description ?? '', placeholder: 'Es. Pokémon Center, artwork Sylveon' });
  const qty = h('input', { id: 'sl-qty', type: 'number', inputmode: 'numeric', min: 1, max: 999, step: 1, value: p?.quantity ?? 1 });
  const status = h('select', { id: 'sl-status' }, M.STATUSES.map((s) => h('option', { value: s.code }, s.label)));
  status.value = p ? M.statusOf(p) : last.status;

  // espansione: facoltativa, dall'elenco di TCGdex della famiglia della lingua
  let set = p?.tcgdex_set ? { id: p.tcgdex_set, name: p.set_name, code: p.set_code } : null;
  const setBox = h('div');
  const setHint = h('p', { class: 'hint' }, p?.set_name && !p.tcgdex_set ? `Espansione salvata: ${p.set_name}` : '');
  const drawSet = (keep) => {
    const cur = keep && set ? { id: set.id, name: set.name, names: [set.name] } : null;
    if (!keep) set = null;
    setBox.replaceChildren(setPicker({ id: 'sl-set', family: M.dexFamily(language.value), current: cur,
      onPick: (s) => {
        set = s ? { id: s.id, name: s.name, code: M.isAsian(language.value) ? s.id : null } : null;
        // sigla stampata delle occidentali (PRE, MEW) da TCGdex; le asiatiche usano l'identificativo (SV2a)
        const mine = set;
        if (set && !set.code) D.setCards(M.dexLang(language.value), set.id).then((x) => { if (mine === set) set.code = x?.code ?? null; }).catch(() => {});
      } }).el);
  };
  drawSet(true);
  language.addEventListener('change', () => drawSet(false));

  // foto: caricata (file o fotocamera) o copiata da un indirizzo; si carica al salvataggio
  // «Togli il bordo» (deciso con Mattia, ricordato nel browser): acceso toglie il bordo bianco o nero; riduzione e
  // conversione in WebP ci sono sempre. Si tiene il file di partenza, così cambiando la scelta la foto si rifà.
  let photoBlob = null, sourceBlob = null, dropPhoto = false;
  const retouch = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: recall('sealed.bordo', '1') === '1' });
  const preview = h('div', { class: 'sealed-preview' });
  const showPreview = () => {
    const src = photoBlob ? URL.createObjectURL(photoBlob) : !dropPhoto && p ? (S.urls.get(p.photo_path) ?? (p.photo_path ? null : p.photo_url)) : null;
    preview.replaceChildren(src ? h('img', { src, alt: 'Foto del prodotto' }) : h('span', { class: 'muted' }, 'Nessuna foto'));
    removeBtn.hidden = !src;
  };
  const photoHint = h('p', { class: 'hint' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const take = async (blob) => {
    sourceBlob = blob;
    photoHint.textContent = 'Preparo la foto…';
    try {
      photoBlob = await P.prepareImage(blob, { trim: retouch.checked });
      dropPhoto = false;
      photoHint.textContent = `Foto ${retouch.checked ? 'senza bordo' : 'con il bordo'} pronta (${Math.round(photoBlob.size / 1024)} KB): si carica con «Salva».`;
    } catch (e) {
      photoBlob = null;
      photoHint.textContent = 'Foto non usata: ' + e.message + '.';
    }
    showPreview();
  };
  retouch.addEventListener('change', () => { remember('sealed.bordo', retouch.checked ? '1' : '0'); if (sourceBlob) take(sourceBlob); });
  file.addEventListener('change', () => { if (file.files[0]) take(file.files[0]); file.value = ''; });
  const urlInput = h('input', { id: 'sl-url', type: 'url', placeholder: 'https://…', autocomplete: 'off' });
  const fromUrl = async () => {
    const u = urlInput.value.trim();
    if (!M.validUrl(u)) { photoHint.textContent = 'L\'indirizzo deve cominciare con http:// o https://.'; return; }
    photoHint.textContent = 'Scarico la foto…';
    try { await take(await P.fetchImage(u)); urlInput.value = ''; } catch (e) { photoHint.textContent = 'Foto non scaricata: ' + e.message + '.'; }
  };
  urlInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); fromUrl(); } });
  const removeBtn = h('button', { type: 'button', class: 'quiet danger small', onclick: () => { photoBlob = null; sourceBlob = null; dropPhoto = true; photoHint.textContent = 'La foto si toglie con «Salva».'; showPreview(); } }, 'Togli foto');
  showPreview();

  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const okBtn = h('button', { type: 'submit' }, 'Salva');
  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, p ? 'Modifica prodotto' : 'Aggiungi prodotto'),
    h('div', { class: 'sealed-form' },
      h('div', { class: 'sealed-fields' },
        h('div', { class: 'field' }, h('label', { for: 'sl-type' }, 'Tipo di prodotto'), type),
        h('div', { class: 'field' }, h('label', { for: 'sl-lang' }, 'Lingua'), language),
        h('div', { class: 'field' }, h('label', { for: 'sl-set' }, 'Espansione (facoltativa)'), setBox, setHint),
        h('div', { class: 'field' }, h('label', { for: 'sl-desc' }, 'Descrizione'), desc),
        h('div', { class: 'sealed-pair' },
          h('div', { class: 'field' }, h('label', { for: 'sl-qty' }, 'Quantità'), qty),
          h('div', { class: 'field' }, h('label', { for: 'sl-status' }, 'Stato'), status))),
      h('div', { class: 'sealed-photo-field' },
        preview,
        h('div', { class: 'sealed-photo-actions' },
          h('button', { type: 'button', class: 'quiet', onclick: () => file.click() }, 'Carica foto'), removeBtn, file),
        h('label', { class: 'check', title: 'Toglie il margine bianco o nero attorno al prodotto (al massimo il 12% per lato)' },
          retouch, ' Togli il bordo'),
        h('div', { class: 'field' }, h('label', { for: 'sl-url' }, 'Oppure copiala da un indirizzo'),
          h('div', { class: 'tcg-url' }, urlInput, h('button', { type: 'button', class: 'quiet', onclick: fromUrl }, 'Copia'))),
        photoHint)),
    error,
    h('div', { class: 'actions' }, okBtn,
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
      p ? h('button', { type: 'button', class: 'danger quiet push', onclick: async () => { dlg.close(); await removeProduct(p); } }, 'Elimina') : ''));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    const keepOld = !set && p && !p.tcgdex_set;   // espansione scritta prima dell'elenco: resta
    const { errors, row } = X.validateSealed({ product_type: type.value, language: language.value, quantity: qty.value, description: desc.value,
      status: status.value, set_name: set ? set.name : keepOld ? p.set_name : null,
      set_code: set ? (set.code ?? (p?.tcgdex_set === set.id ? p.set_code : null)) : keepOld ? p.set_code : null, tcgdex_set: set?.id });
    if (errors.length) { error.textContent = errors.join(' '); error.hidden = false; return; }
    okBtn.disabled = true;
    okBtn.textContent = photoBlob ? 'Carico la foto…' : 'Salvo…';
    let newPath = null;
    try {
      if (photoBlob) newPath = await P.uploadPhoto('sealed', photoBlob);
      if (newPath || dropPhoto) { row.photo_path = newPath; row.photo_url = null; }
      let saved;
      if (p) [saved] = await rows(sb.from('tcg_sealed').update(row).eq('id', p.id).select('*'));
      else [saved] = await rows(sb.from('tcg_sealed').insert(row).select('*'));
      if (p && (newPath || dropPhoto)) P.removePhotos([p.photo_path]);
      S.items = p ? S.items.map((x) => (x.id === p.id ? saved : x)) : [...S.items, saved];
    } catch (e) {
      if (newPath) P.removePhotos([newPath]);
      error.textContent = 'Prodotto non salvato: ' + e.message + (/sealed|column|relation/i.test(e.message) ? SQL_HINT : '');
      error.hidden = false;
      okBtn.disabled = false;
      okBtn.textContent = 'Salva';
      return;
    }
    if (!p) { remember('sealed.tipo', row.product_type); remember('sealed.lingua', row.language); remember('sealed.stato', row.status); }
    dlg.close();
    say(p ? 'Prodotto salvato.' : 'Prodotto aggiunto.');
    fill();
    if (newPath) loadPhotos();
  });
  const dlg = h('dialog', { class: 'sheet wide' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
