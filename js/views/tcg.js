// TCG (deciso con Mattia): la collezione di carte collezionabili, sezione dell'app accanto ad AirTM ed Eureka.
// Una scheda per categoria (#/tcg/<scheda>). Carte singole Raw: elenco con ricerca, finestra per aggiungere,
// modificare ed eliminare (tabella tcg_raw). Le altre schede sono ancora vuote.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import * as M from '../tcg-model.js';
import { loadXlsx, readFile } from '../import-view.js';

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
  R = { root, cards, query: '' };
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
    R.cards.length ? search : null,
    list));
  fillList(list);
}

function fillList(box) {
  if (!R.cards.length) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta: aggiungi la prima con «Aggiungi carta».'));
    return;
  }
  const shown = M.sortCards(R.cards).filter((c) => M.matchCard(c, R.query));
  if (!shown.length) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Nessuna carta corrisponde alla ricerca.'));
    return;
  }
  box.replaceChildren(h('div', { class: 'card tcg-table-wrap' }, h('table', { class: 'list tcg-table' },
    h('thead', null, h('tr', null,
      h('th', null, 'Espansione'), h('th', null, 'Codice'), h('th', { class: 'num' }, 'Numero'),
      h('th', null, 'Carta'), h('th', null, 'Lingua'), h('th', null, 'Condizioni'), h('th', { class: 'act' }))),
    h('tbody', null, shown.map((c) => h('tr', null,
      h('td', { class: 'c-set', 'data-num': (c.set_code ? c.set_code + ' ' : '') + M.formatNumber(c) }, c.set_name),
      h('td', { class: 'muted c-code' }, c.set_code || ''),
      h('td', { class: 'num c-num' + (M.isSecret(c) ? ' secret' : ''), title: M.isSecret(c) ? 'Fuori serie' : null }, M.formatNumber(c)),
      h('td', { class: 'c-name' }, h('button', { type: 'button', class: 'link-plain tcg-name', title: 'Modifica', onclick: () => openCard(c) }, c.card_name)),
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
