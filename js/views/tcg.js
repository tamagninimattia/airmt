// TCG (deciso con Mattia): la collezione di carte collezionabili, sezione dell'app accanto ad AirTM ed Eureka.
// Una scheda per categoria (#/tcg/<scheda>). Carte singole Raw: elenco con ricerca, finestra per aggiungere,
// modificare ed eliminare (tabella tcg_raw), importazione da Excel e foto da TCGdex. Le altre schede sono ancora vuote.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import * as M from '../tcg-model.js';
import { loadXlsx, readFile } from '../import-view.js';
import * as D from '../tcgdex.js';

export const TCG_TABS = {
  raw: 'Carte singole Raw',
  gradate: 'Carte singole gradate',
  sealed: 'Prodotti sealed',
  mastersets: 'Mastersets'
};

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
      h('p', { class: 'form-error' }, 'Non riesco a leggere le carte: ' + e.message +
        '. Se la tabella tcg_raw non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.')));
    return;
  }
  // photos: id della carta -> foto trovata o motivo per cui manca; groups: ricerche dell'espansione in corso
  // ordine delle espansioni: senza la tabella (SQL non eseguito) vale l'ordine alfabetico
  let order = [];
  try { order = await rows(sb.from('tcg_set_order').select('set_name, sort_order')); } catch { order = []; }
  R = { root, cards, order, query: '', photos: new Map(), waits: new Map(), groups: new Map(), thumbs: new Map() };
  drawRaw();
}

function drawRaw() {
  const search = h('input', { type: 'search', class: 'tcg-search', placeholder: 'Cerca: espansione, numero, nome, lingua, condizioni',
                              'aria-label': 'Cerca tra le carte', value: R.query, autocomplete: 'off' });
  const list = h('div', { class: 'tcg-list' });
  search.addEventListener('input', () => { R.query = search.value; fillList(list); });
  R.root.replaceChildren(h('div', { class: 'tcg' },
    h('div', { class: 'tcg-head' },
      h('h1', null, TCG_TABS.raw),
      h('span', { class: 'muted tcg-count' }, R.cards.length === 1 ? '1 carta' : `${R.cards.length} carte`),
      h('button', { type: 'button', class: 'quiet push', onclick: openImport }, 'Importa da Excel'),
      h('button', { type: 'button', onclick: () => openCard(null) }, 'Aggiungi carta')),
    h('div', { class: 'tcg-body' },
      h('div', { class: 'tcg-main' }, R.cards.length ? search : null, list),
      R.cards.length ? setsPanel(list) : null)));
  fillList(list);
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

// lingua e condizioni dell'ultima carta salvata, proposte nella successiva
const remember = (key, value) => { try { localStorage.setItem('tcg.' + key, value); } catch { /* ignorato */ } };
const recall = (key, fallback) => { try { return localStorage.getItem('tcg.' + key) || fallback; } catch { return fallback; } };

// Finestra per aggiungere (card null) o modificare una carta. «Salva e aggiungi un'altra» tiene espansione,
// codice, lingua e condizioni e svuota numero e nome, per inserire di seguito le carte dello stesso set.
function openCard(card) {
  clearMsg();
  const sets = M.knownSets(R.cards);
  const listId = 'tcg-sets';
  const field = (id, label, input, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), input, hint);
  const setName = h('input', { id: 'tcg-set', list: listId, autocomplete: 'off', value: card?.set_name ?? recall('set', '') });
  const setCode = h('input', { id: 'tcg-code', autocomplete: 'off', value: card?.set_code ?? (card ? '' : sets.get(setName.value)?.code ?? '') });
  const number = h('input', { id: 'tcg-num', autocomplete: 'off', placeholder: '103/120', value: card ? M.formatNumber(card) : '' });
  const totalHint = h('p', { class: 'hint' });
  const name = h('input', { id: 'tcg-name', autocomplete: 'off', value: card?.card_name ?? '' });
  const language = h('select', { id: 'tcg-lang' }, M.LANGUAGES.map((l) =>
    h('option', { value: l.code, selected: (card?.language ?? recall('lingua', 'IT')) === l.code }, l.label)));
  let condition = card?.condition ?? recall('condizioni', 'NM');
  const condBox = h('div', { class: 'cond-pick', role: 'radiogroup', 'aria-label': 'Condizioni' });
  const drawConds = () => condBox.replaceChildren(...M.CONDITIONS.map((c) => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(c.code === condition), title: c.label,
                            class: 'cond cond-' + c.code + (c.code === condition ? ' on' : ''),
                            onclick: () => { condition = c.code; drawConds(); } }, c.code);
    return b;
  }));
  drawConds();
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });

  // espansione nota: codice e totale del set proposti
  const syncSet = () => {
    const s = sets.get(setName.value.trim());
    if (s?.code && !setCode.value.trim()) setCode.value = s.code;
    totalHint.textContent = s?.total ? `Carte del set: ${s.total}. Basta scrivere il numero, il totale si aggiunge da solo.` : '';
  };
  setName.addEventListener('change', syncSet);
  syncSet();

  async function save(again) {
    error.hidden = true;
    // solo il numero e un set con il totale noto: il totale si aggiunge
    const known = sets.get(setName.value.trim());
    const raw = number.value.trim();
    const numText = raw && !raw.includes('/') && known?.total ? `${raw}/${known.total}` : raw;
    const { errors, row } = M.validateCard({ set_name: setName.value, set_code: setCode.value, number: numText,
      card_name: name.value, language: language.value, condition });
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }
    try {
      if (card) {
        // espansione o famiglia di lingue cambiata: l'abbinamento a TCGdex si rifà
        if ('tcgdex_set' in card && groupKey(card) !== groupKey(row)) row.tcgdex_set = null;
        if ('tcgdex_west' in card && groupKey(card) !== groupKey(row)) row.tcgdex_west = null;
        // carta scelta a mano: vale finché espansione, numero e lingua restano quelli
        if ('tcgdex_card' in card && card.tcgdex_card && (card.set_name !== row.set_name || card.card_number !== row.card_number
          || card.set_total !== row.set_total || card.language !== row.language)) row.tcgdex_card = null;
        R.photos.delete(card.id);
        const [saved] = await rows(sb.from('tcg_raw').update(row).eq('id', card.id).select('*'));
        R.cards = R.cards.map((c) => (c.id === card.id ? saved : c));
      } else {
        const [saved] = await rows(sb.from('tcg_raw').insert(row).select('*'));
        R.cards = [...R.cards, saved];
      }
    } catch (e) {
      error.textContent = 'Carta non salvata: ' + e.message + '.';
      error.hidden = false;
      return;
    }
    remember('set', row.set_name);
    remember('lingua', row.language);
    remember('condizioni', row.condition);
    drawRaw();
    if (again) {
      number.value = '';
      name.value = '';
      sets.set(row.set_name, { code: row.set_code, total: row.set_total ?? sets.get(row.set_name)?.total ?? null });
      syncSet();
      say(`${row.card_name} aggiunta. Scrivi la prossima carta.`);
      number.focus();
    } else {
      dlg.close();
      say(card ? `${row.card_name}: modifiche salvate.` : `${row.card_name} aggiunta.`);
    }
  }

  const form = h('form', { method: 'dialog', novalidate: true },
    h('h2', null, card ? 'Modifica carta' : 'Aggiungi carta'),
    h('datalist', { id: listId }, [...sets.keys()].sort().map((s) => h('option', { value: s }))),
    h('div', { class: 'tcg-form' },
      field('tcg-set', 'Nome espansione', setName),
      field('tcg-code', 'Codice espansione', setCode),
      field('tcg-num', 'Numero', number, totalHint),
      field('tcg-name', 'Nome carta', name),
      field('tcg-lang', 'Lingua', language),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Condizioni'), condBox)),
    error,
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, 'Salva'),
      !card && h('button', { type: 'button', class: 'quiet', onclick: () => save(true) }, 'Salva e aggiungi un\'altra'),
      h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'),
      card && h('button', { type: 'button', class: 'danger quiet push', onclick: async () => { dlg.close(); await removeCard(card); } }, 'Elimina')));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); save(false); });
  const dlg = h('dialog', { class: 'sheet' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  (card ? name : setName.value ? number : setName).focus();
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
  drawRaw();
  say(`${card.card_name} eliminata.`);
}

// ---------------------------------------------------------------------
// Importazione da Excel (deciso con Mattia): file di esempio, file trascinato, anteprima con gli errori
// per riga e le copie già in collezione, poi inserimento delle righe spuntate
// ---------------------------------------------------------------------

// File di esempio .xlsx: foglio «Carte» da compilare (colonna Numero in formato testo, così Excel non
// trasforma 1/12 in una data) e foglio «Valori» con lingue e condizioni ammesse
export function exampleWorkbook(XLSX) {
  const cards = XLSX.utils.aoa_to_sheet([M.IMPORT_COLUMNS, ...M.IMPORT_EXAMPLE]);
  const numCol = M.IMPORT_COLUMNS.indexOf('Numero');
  for (let r = 1; r <= 1000; r++) {
    const ref = XLSX.utils.encode_cell({ r, c: numCol });
    cards[ref] ??= { t: 's', v: '' };
    cards[ref].z = '@';
  }
  cards['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 1000, c: M.IMPORT_COLUMNS.length - 1 } });
  cards['!cols'] = [{ wch: 28 }, { wch: 10 }, { wch: 10 }, { wch: 28 }, { wch: 10 }, { wch: 12 }];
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
      preview(file.name, items);
    } catch (e) {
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
    body.replaceChildren(
      h('p', null, h('strong', null, name), good.length === 1 ? ' · 1 carta da importare' : ` · ${good.length} carte da importare`,
        bad ? h('span', { class: 'neg' }, bad === 1 ? ' · 1 riga con errori (non si importa)' : ` · ${bad} righe con errori (non si importano)`) : null,
        dups ? h('span', { class: 'warn-text' }, ` · ${dups} già in collezione (togli la spunta se non sono copie in più)`) : null),
      h('div', { class: 'card tcg-import-list' }, h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th'), h('th', { class: 'num' }, 'Riga'), h('th', null, 'Espansione'),
          h('th', { class: 'num' }, 'Numero'), h('th', null, 'Carta'), h('th', null, 'Lingua'), h('th', null, 'Condizioni'), h('th', null, 'Note'))),
        h('tbody', null, items.map((x) => {
          const box = h('input', { type: 'checkbox', checked: !x.errors.length, disabled: Boolean(x.errors.length),
                                   'aria-label': 'Importa la riga ' + x.line });
          box.addEventListener('change', () => { box.checked ? picked.add(x) : picked.delete(x); count(); });
          return h('tr', { class: x.errors.length ? 'bad' : x.dup ? 'dup' : null },
            h('td', null, box), h('td', { class: 'num muted' }, x.line),
            h('td', null, x.row.set_name + (x.row.set_code ? ` (${x.row.set_code})` : '')),
            h('td', { class: 'num' }, x.row.card_number ? M.formatNumber(x.row) : ''),
            h('td', null, x.row.card_name),
            h('td', null, x.row.language || ''),
            h('td', null, x.row.condition ? condBadge(x.row.condition) : ''),
            h('td', { class: 'tcg-note' }, x.errors.length ? x.errors.join(' ')
              : x.dup ? (x.dup === 1 ? 'già in collezione' : `già in collezione (${x.dup})`) : ''));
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
      error.textContent = `Importazione interrotta dopo ${saved.length} carte: ${e.message}.`;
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
      ' (colonne Espansione, Codice, Numero, Carta, Lingua, Condizioni; il codice si può lasciare vuoto)'),
    body, error, actions);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ---------------------------------------------------------------------
// Foto da TCGdex (deciso con Mattia: solo le foto). Le carte con la stessa espansione e famiglia di lingue
// (internazionale, giapponese, coreano, cinese) condividono l'espansione di TCGdex, trovata da sola (codice,
// poi nome) e salvata in tcg_raw.tcgdex_set; se manca o è sbagliata si sceglie dalla foto grande.
// ---------------------------------------------------------------------

const groupKey = (c) => M.setKey(c.set_name) + '|' + M.dexFamily(c.language);

// Miniatura accanto al nome: si aggiorna da sola quando la foto arriva
function thumb(c) {
  const b = h('button', { type: 'button', class: 'tcg-thumb', 'aria-label': 'Foto di ' + c.card_name, onclick: () => openPhoto(c) });
  R.thumbs.set(c.id, b);
  paintThumb(c.id);
  return b;
}
function paintThumb(id) {
  const b = R.thumbs.get(id);
  if (!b) return;
  const p = R.photos.get(id);
  b.className = 'tcg-thumb' + (!p || p.loading ? ' loading' : p.image ? (p.western ? ' west' : '') : ' none');
  b.title = !p || p.loading ? 'Cerco la foto…' : p.image ? (p.western ? 'Foto della versione occidentale' : 'Foto') : 'Foto non trovata';
  // una foto che non si carica (pokemontcg.io non ce l'ha): la carta resta senza foto
  const broken = () => { R.photos.set(id, { ...p, image: null, broken: true, western: false, ptcg: false, missing: p.missing ?? 'foto' }); paintThumb(id); };
  b.replaceChildren(p?.image ? h('img', { src: M.dexImage(p.image, 'low'), alt: '', loading: 'lazy', decoding: 'async', onerror: broken,
    onload: (ev) => { if (M.isPlaceholder(ev.target)) broken(); } }) : p && !p.loading ? '?' : '');
}

// Espansione di TCGdex di un gruppo: quella salvata (la più usata nel gruppo), altrimenti cercata e salvata.
// field: tcgdex_set (l'espansione della carta) o tcgdex_west (gemella occidentale di un'espansione asiatica)
function groupSet(key, cards, field = 'tcgdex_set') {
  const counts = new Map();
  for (const c of cards) if (c[field]) counts.set(c[field], (counts.get(c[field]) ?? 0) + 1);
  if (counts.size) return Promise.resolve([...counts].sort((a, b) => b[1] - a[1])[0][0]);
  const k = key + '|' + field;
  if (!R.groups.has(k)) {
    const find = field === 'tcgdex_west' ? D.findWestSet : D.findSet;
    R.groups.set(k, find(cards).then(async (id) => {
      if (id) await linkGroup(cards, id, field).catch(() => {});   // senza la colonna (SQL non eseguito) si ricerca ogni volta
      return id;
    }));
    R.groups.get(k).catch(() => R.groups.delete(k));
  }
  return R.groups.get(k);
}

// Salva l'espansione di TCGdex sulle carte del gruppo che non l'hanno o l'hanno diversa
async function linkGroup(cards, id, field = 'tcgdex_set') {
  const ids = cards.filter((c) => c[field] !== id).map((c) => c.id);
  if (!ids.length) return;
  await rows(sb.from('tcg_raw').update({ [field]: id }).in('id', ids));
  for (const c of R.cards) if (ids.includes(c.id)) c[field] = id;
}

// Carte giapponesi, coreane e cinesi senza foto: la foto della gemella occidentale, se c'è
async function westernPhoto(c, key, group, own) {
  if (!M.isAsian(c.language) || own.image || own.error) return own;
  let westId;
  try { westId = await groupSet(key, group, 'tcgdex_west'); } catch { return own; }
  if (!westId) return { ...own, westMissing: 'espansione' };
  try {
    const t = await D.findTwin(c, westId);
    if (!t.image) return { ...own, westId, westMissing: 'gemella', westSetName: t.setName };
    return { ...own, image: t.image, western: true, westId, westSetName: t.setName, twin: t.twin, ptcg: t.ptcg };
  } catch {
    return own;
  }
}

// Cerca le foto delle carte che non le hanno ancora
async function loadPhotos() {
  const todo = R.cards.filter((c) => !R.photos.has(c.id));
  if (!todo.length) return;
  const groups = new Map();
  for (const c of R.cards) {
    const k = groupKey(c);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  for (const c of todo) {
    R.photos.set(c.id, { loading: true });
    let done;
    R.waits.set(c.id, new Promise((r) => { done = r; }));
    R.waits.get(c.id).done = done;
  }
  const finish = (c, res) => {
    R.photos.set(c.id, res);
    paintThumb(c.id);
    R.waits.get(c.id)?.done?.(res);
  };
  await Promise.all([...new Set(todo.map(groupKey))].map(async (k) => {
    let setId;
    try { setId = await groupSet(k, groups.get(k)); } catch { setId = undefined; }
    for (const c of todo.filter((x) => groupKey(x) === k)) {
      const chosen = await chosenPhoto(c);
      if (chosen) { finish(c, chosen); continue; }
      let own;
      if (setId === undefined) own = { error: true };
      else if (!setId) own = { missing: 'espansione' };
      else {
        try {
          const r = await D.findPhoto(c, setId);
          own = { ...r, setId, missing: r.missing ?? (r.image ? undefined : 'foto') };
        } catch {
          own = { error: true, setId };
        }
      }
      finish(c, await westernPhoto(c, k, groups.get(k), own));
    }
  }));
}

// Foto grande con i dati della carta; se manca, il motivo e la scelta dell'espansione
async function openPhoto(c) {
  clearMsg();
  const box = h('div', { class: 'tcg-photo' });
  const dlg = h('dialog', { class: 'sheet wide' }, box);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  box.replaceChildren(h('p', { class: 'muted' }, 'Cerco la foto…'));
  let p = R.photos.get(c.id);
  if (!p || p.loading) p = await (R.waits.get(c.id) ?? Promise.resolve({ error: true }));
  const why = {
    espansione: `Non trovo l'espansione «${c.set_name}» su TCGdex: sceglila dall'elenco.`,
    numero: `Nell'espansione ${p.setName ?? p.setId ?? ''} di TCGdex non c'è la carta numero ${c.card_number}: controlla il numero o scegli un'altra espansione.`,
    foto: 'TCGdex ha la carta ma non ancora la sua foto.'
  };
  const lang = M.languageLabel(c.language).toLowerCase();
  const asian = M.isAsian(c.language);
  // gemella occidentale: il motivo per cui manca la foto della carta diventa un'informazione, non un errore
  const ownWhy = p.missing && why[p.missing];
  const westWhy = {
    espansione: `Non trovo nemmeno l'espansione occidentale di «${c.set_name}»: sceglila con «Espansione occidentale».`,
    gemella: `Nell'espansione occidentale ${p.westSetName ?? p.westId ?? ''} non trovo la carta «${c.card_name}» con la foto: controlla il nome (scritto come in occidente) o scegli un'altra espansione occidentale.`
  };
  box.replaceChildren(
    p.image
      ? h('a', { class: 'tcg-photo-img', href: M.dexImage(p.image, 'high'), target: '_blank', rel: 'noopener', title: 'Apri la foto' },
          h('img', { src: M.dexImage(p.image, 'high'), alt: `${c.card_name}, ${c.set_name} ${M.formatNumber(c)}`,
            onerror: (ev) => ev.target.closest('a')?.replaceWith(h('div', { class: 'tcg-photo-img empty', title: 'Foto non disponibile' }, '?')),
            onload: (ev) => { if (M.isPlaceholder(ev.target)) ev.target.closest('a')?.replaceWith(h('div', { class: 'tcg-photo-img empty', title: 'Foto non disponibile' }, '?')); } }))
      : h('div', { class: 'tcg-photo-img empty' }, '?'),
    h('div', { class: 'tcg-photo-info' },
      h('h2', null, c.card_name),
      h('p', null, `${c.set_name}${c.set_code ? ' (' + c.set_code + ')' : ''} · ${M.formatNumber(c)}`),
      h('p', null, M.languageLabel(c.language), ' · ', condBadge(c.condition)),
      p.image && p.setName && !p.western && !p.chosen ? h('p', { class: 'muted' }, `Su TCGdex: ${p.setName}`) : null,
      p.chosen ? h('p', { class: 'hint chosen-note' }, `Carta scelta a mano: ${p.setName ?? M.setIdOf(p.chosenId)}, n. ${p.chosenNum}.`) : null,
      p.fallback && !p.ptcg ? h('p', { class: 'hint' }, `Foto in inglese: in ${lang} TCGdex non ce l'ha.`) : null,
      p.ptcg && !p.western ? h('p', { class: 'hint' }, 'Foto in inglese da pokemontcg.io: TCGdex ha la carta ma non la foto.') : null,
      p.western ? h('p', { class: 'hint west-note' }, `Foto della versione occidentale (${p.westSetName ?? p.westId}, n. ${p.twin}), ` +
        `indicativa: TCGdex non ha la foto della carta in ${lang}.`) : null,
      p.western && p.missing === 'espansione' ? h('p', { class: 'hint' }, `Espansione ${lang} non trovata su TCGdex: se c'è, sceglila con «Espansione ${lang}».`) : null,
      p.error ? h('p', { class: 'form-error' }, 'TCGdex non risponde: controlla la connessione e riprova più tardi.') : null,
      p.missing && !p.western ? h('p', { class: 'form-error' }, ownWhy) : null,
      p.westMissing ? h('p', { class: 'form-error' }, westWhy[p.westMissing]) : null,
      h('div', { class: 'actions' }, p.chosen
        ? [h('button', { type: 'button', class: 'quiet', onclick: () => chooseCard(c, box, dlg) }, 'Cambia carta'),
           h('button', { type: 'button', class: 'quiet', onclick: () => setChosen(c, null, dlg) }, 'Torna all\'abbinamento automatico')]
        : [h('button', { type: 'button', class: p.missing === 'espansione' && !p.western ? '' : 'quiet', onclick: () => chooseSet(c, box, dlg) },
            asian ? 'Espansione ' + lang : 'Cambia espansione'),
          asian ? h('button', { type: 'button', class: p.westMissing === 'espansione' ? '' : 'quiet', onclick: () => chooseSet(c, box, dlg, 'tcgdex_west') },
            'Espansione occidentale') : null,
          h('button', { type: 'button', class: 'quiet', onclick: () => chooseCard(c, box, dlg) }, 'Cambia carta')],
        h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi')),
      h('p', { class: 'hint' }, 'Foto: ', p.ptcg
        ? h('a', { href: 'https://pokemontcg.io', target: '_blank', rel: 'noopener' }, 'pokemontcg.io')
        : h('a', { href: 'https://tcgdex.dev', target: '_blank', rel: 'noopener' }, 'TCGdex'))));
}

// Elenco delle espansioni di TCGdex (le più recenti prima) per abbinarne una a tutte le carte con la stessa
// espansione e famiglia di lingue. field: tcgdex_set (nella lingua della carta) o tcgdex_west (espansione
// occidentale della gemella di una carta asiatica, con i nomi in italiano)
async function chooseSet(c, box, dlg, field = 'tcgdex_set') {
  const west = field === 'tcgdex_west';
  box.replaceChildren(h('p', { class: 'muted' }, 'Carico le espansioni di TCGdex…'));
  let sets;
  try {
    sets = [...(await D.setList(west ? 'it' : M.dexLang(c.language)))].reverse();
  } catch (e) {
    box.replaceChildren(h('p', { class: 'form-error' }, 'Espansioni non caricate: ' + e.message + '.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Chiudi')));
    return;
  }
  const group = R.cards.filter((x) => groupKey(x) === groupKey(c));
  const current = c[field] ?? R.photos.get(c.id)?.[west ? 'westId' : 'setId'] ?? null;
  const search = h('input', { type: 'search', placeholder: 'Cerca per nome o sigla (sv03.5, swsh12…)', 'aria-label': 'Cerca un\'espansione',
                              value: c.set_name, autocomplete: 'off' });
  const list = h('ul', { class: 'tcg-sets' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const fill = () => {
    const words = M.setKey(search.value).split(' ').filter(Boolean);
    const shown = sets.filter((s) => words.every((w) => M.setKey(s.name + ' ' + s.id).includes(w))).slice(0, 80);
    list.replaceChildren(...(shown.length ? shown.map((s) => h('li', null,
      h('button', { type: 'button', class: s.id === current ? 'on' : null, onclick: () => pick(s) },
        h('strong', null, s.name), h('span', { class: 'muted' }, ` · ${s.id}${s.cardCount?.official ? ' · ' + s.cardCount.official + ' carte' : ''}`))))
      : [h('li', { class: 'muted' }, 'Nessuna espansione: prova con meno parole.')]));
  };
  search.addEventListener('input', fill);
  async function pick(s) {
    error.hidden = true;
    try {
      await linkGroup(group.map((x) => ({ ...x, [field]: null })), s.id, field);
    } catch (e) {
      error.textContent = 'Espansione non salvata: ' + e.message +
        '. Se la colonna ' + field + ' non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
      error.hidden = false;
      return;
    }
    R.groups.delete(groupKey(c) + '|' + field);
    for (const x of group) R.photos.delete(x.id);
    dlg.close();
    const n = group.length;
    say(`${s.name} abbinata a ${n === 1 ? '1 carta' : n + ' carte'} di «${c.set_name}».`);
    drawRaw();
  }
  box.replaceChildren(h('div', { class: 'tcg-choose' },
    h('h2', null, west ? 'Espansione occidentale su TCGdex' : 'Espansione su TCGdex'),
    h('p', { class: 'hint' }, west
      ? `Vale per ${group.length === 1 ? 'questa carta' : 'le ' + group.length + ' carte'} di «${c.set_name}» in ${M.languageLabel(c.language).toLowerCase()}: quando TCGdex non ne ha la foto, si usa quella della versione occidentale, cercata per nome.`
      : `Vale per ${group.length === 1 ? 'questa carta' : 'le ' + group.length + ' carte'} di «${c.set_name}» in ${M.isAsian(c.language) ? M.languageLabel(c.language).toLowerCase() : 'lingue occidentali'}.`),
    search, list, error,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  fill();
  search.focus();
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

// ---------------------------------------------------------------------
// Carta scelta a mano (deciso con Mattia): quando l'abbinamento sbaglia (una promo, un'altra versione) si
// cerca la carta per nome in tutte le espansioni di TCGdex; vale solo per quella carta (tcg_raw.tcgdex_card)
// ---------------------------------------------------------------------

// Foto della carta scelta a mano; null se non c'è o non si trova (allora vale l'abbinamento automatico)
async function chosenPhoto(c) {
  const ref = M.parseCardRef(c.tcgdex_card);
  if (!ref) return null;
  try {
    const x = await D.cardById(ref.lang, ref.id);
    if (!x) return null;
    // senza foto su TCGdex (molte promo): quella di pokemontcg.io, in inglese
    return x.image ? { image: x.image, setName: x.setName, chosen: true, chosenNum: x.localId, chosenId: ref.id }
      : { image: M.ptcgImage(ref.id), ptcg: true, setName: x.setName, chosen: true, chosenNum: x.localId, chosenId: ref.id };
  } catch {
    return null;
  }
}

// Salva la scelta (ref null = torna all'abbinamento automatico) e ridisegna
async function setChosen(c, ref, dlg, error) {
  try {
    await rows(sb.from('tcg_raw').update({ tcgdex_card: ref }).eq('id', c.id));
  } catch (e) {
    const text = 'Carta non salvata: ' + e.message +
      '. Se la colonna tcgdex_card non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
    if (error) { error.textContent = text; error.hidden = false; } else say(text, true);
    return;
  }
  for (const x of R.cards) if (x.id === c.id) x.tcgdex_card = ref;
  R.photos.delete(c.id);
  dlg.close();
  say(ref ? `${c.card_name}: carta abbinata.` : `${c.card_name}: torna l'abbinamento automatico.`);
  drawRaw();
}

// Ricerca per nome in tutte le espansioni (promo comprese) con le miniature; un clic sceglie la carta
async function chooseCard(c, box, dlg) {
  const langs = [['it', 'Italiano'], ['en', 'Inglese'], ...(M.isAsian(c.language) ? [[M.dexLang(c.language), M.languageLabel(c.language)]] : [])];
  const name = h('input', { type: 'search', value: c.card_name, autocomplete: 'off', 'aria-label': 'Nome della carta' });
  const lang = h('select', { 'aria-label': 'Lingua di TCGdex' }, langs.map(([v, l]) =>
    h('option', { value: v, selected: v === (c.language === 'EN' ? 'en' : 'it') }, l)));
  const results = h('div', { class: 'tcg-card-results' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const current = M.parseCardRef(c.tcgdex_card)?.id ?? null;
  let run = 0;
  async function search() {
    const text = name.value.trim();
    if (text.length < 2) { results.replaceChildren(h('p', { class: 'muted' }, 'Scrivi almeno due lettere del nome.')); return; }
    const mine = ++run;
    results.replaceChildren(h('p', { class: 'muted' }, 'Cerco…'));
    let found, sets;
    try {
      // su TCGdex la parola più lunga, poi il nome intero senza spazi e trattini («Charizard-ex» = «Charizard ex»)
      const word = text.split(/[\s'’-]+/).sort((a, b) => b.length - a.length)[0];
      [found, sets] = await Promise.all([D.searchCards(lang.value, word), D.setList(lang.value).catch(() => [])]);
      found = found.filter((x) => M.nameKey(x.name).includes(M.nameKey(text)));
    } catch (e) {
      if (mine === run) results.replaceChildren(h('p', { class: 'form-error' }, 'Ricerca non riuscita: ' + e.message + '.'));
      return;
    }
    if (mine !== run) return;
    const setName = new Map(sets.map((s) => [s.id, s.name]));
    const list = M.cardResults(found, sets.map((s) => s.id));
    if (!list.length) { results.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta con la foto: prova un altro nome o un\'altra lingua.')); return; }
    const shown = list.slice(0, 120);
    results.replaceChildren(
      h('ul', { class: 'tcg-cards' }, shown.map((x) => h('li', null,
        h('button', { type: 'button', class: x.id === current ? 'on' : null, title: `${x.name} · ${setName.get(M.setIdOf(x.id)) ?? M.setIdOf(x.id)} · ${x.localId}`,
                      onclick: () => setChosen(c, M.cardRef(lang.value, x.id), dlg, error) },
          h('img', { src: x.image ? M.dexImage(x.image, 'low') : M.ptcgImage(x.id), alt: '', loading: 'lazy', decoding: 'async',
                     onerror: dropResult,
                     onload: (ev) => { if (M.isPlaceholder(ev.target)) dropResult(ev); } }),
          h('span', { class: 'tcg-card-cap' }, h('strong', null, x.localId), ' ', setName.get(M.setIdOf(x.id)) ?? M.setIdOf(x.id)))))),
      list.length > shown.length ? h('p', { class: 'hint' }, `Mostro le prime ${shown.length} di ${list.length}: scrivi il nome più preciso.`) : '');
  }
  const go = h('button', { type: 'button', onclick: search }, 'Cerca');
  name.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); search(); } });
  lang.addEventListener('change', search);
  box.replaceChildren(h('div', { class: 'tcg-choose' },
    h('h2', null, 'Scegli la carta su TCGdex'),
    h('p', { class: 'hint' }, `Solo per questa carta (${c.set_name} ${M.formatNumber(c)}): cerca per nome in tutte le espansioni, promo comprese, e scegli la versione giusta.`),
    h('div', { class: 'tcg-card-search' }, name, lang, go),
    results, error,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dlg.close() }, 'Annulla'))));
  dlg.classList.add('xwide');
  name.focus();
  search();
}

// Risultato senza foto vera (errore o segnaposto): sparisce; senza più risultati, un messaggio
function dropResult(ev) {
  const li = ev.target.closest('li');
  const ul = li?.parentNode;
  li?.remove();
  if (ul && !ul.children.length) ul.replaceWith(h('p', { class: 'muted' }, 'Nessuna versione con la foto: prova un altro nome o un\'altra lingua.'));
}
