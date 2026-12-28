// Backup (sotto-scheda di Impostazioni): esporta tutti i dati in un file .json e li ripristina da un file.
// Il ripristino sostituisce tutti i dati: prima scarica da solo un backup di quelli attuali.
import { sb, rows, rowsAll } from '../db.js';
import { h, say, clearMsg, confirmBox } from '../ui.js';
import * as B from '../backup-model.js';
import { zipStore } from '../zip.js';
import { BUCKET } from '../photo-store.js';

// tabelle aggiunte con le migrazioni: se mancano nel database il backup le lascia vuote
const OPTIONAL = new Set(['favorites', 'imports', 'favorite_groups', 'interest_accounts', 'interest_rates',
  'dossier', 'anagrafica', 'acquisti', 'cedole', 'vendite', 'costi', 'port_prices', 'port_history',
  'cash_accounts', 'cash_movements', 'rebalance_targets', 'tcg_raw', 'tcg_set_order',
  'home_expenses', 'home_transfers', 'home_bills', 'home_readings']);   // Eureka e TCG: contabilita_schema.sql

export async function render(root, { session }) {
  const userId = session.user.id;
  const status = h('p', { class: 'backup-status', role: 'status' });
  const exportBtn = h('button', { type: 'button' }, 'Scarica il backup');
  exportBtn.addEventListener('click', async () => {
    clearMsg();
    exportBtn.disabled = true;
    try {
      const backup = await readAll((t) => { status.textContent = 'Leggo ' + t.label + '…'; });
      download(backup, B.backupFileName());
      status.textContent = '';
      say('Backup scaricato: ' + summary(backup) + '.');
    } catch (e) {
      status.textContent = '';
      say('Backup non riuscito: ' + e.message + '.', true);
    } finally {
      exportBtn.disabled = false;
    }
  });

  const photosBtn = h('button', { type: 'button', class: 'quiet' }, 'Scarica le foto');
  photosBtn.addEventListener('click', async () => {
    clearMsg();
    photosBtn.disabled = true;
    try {
      const r = await downloadPhotos((text) => { status.textContent = text; });
      status.textContent = '';
      if (!r.total) say('Non ci sono foto caricate da scaricare.');
      else if (r.failed.length) say(`Foto scaricate: ${r.saved} su ${r.total}. Non scaricate (${r.failed.length}): ${r.failed.slice(0, 5).join(', ')}${r.failed.length > 5 ? '…' : ''}. Riprova più tardi.`, true);
      else say(`Foto scaricate: ${r.saved}.`);
    } catch (e) {
      status.textContent = '';
      say('Foto non scaricate: ' + e.message + '.', true);
    } finally {
      photosBtn.disabled = false;
    }
  });

  const picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: '0', role: 'button',
                          'aria-label': 'Trascina qui il file di backup, oppure premi per sceglierlo' },
    h('strong', null, 'Trascina qui il file di backup'),
    h('span', null, 'oppure clicca per sceglierlo (.json)'));
  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); picker.click(); } });
  picker.addEventListener('change', () => take(picker.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); take(ev.dataTransfer.files[0]); });

  async function take(file) {
    picker.value = '';
    if (!file) return;
    clearMsg();
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      say('File non letto: non è un file .json valido.', true);
      return;
    }
    const errors = B.validateBackup(backup);
    if (errors.length) {
      say('Backup non ripristinabile: ' + errors.join(' '), true);
      return;
    }
    const when = backup.exported_at ? new Date(backup.exported_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : '?';
    const ok = await confirmBox({ title: 'Ripristinare il backup?', ok: 'Sostituisci tutti i dati', danger: true,
      lines: [`${file.name}, salvato il ${when}: ${summary(backup)}.`,
              'Tutti i dati attuali (conti, causali, giornale, budget, chiusure, preferiti) vengono eliminati e sostituiti da quelli del file.',
              'Prima del ripristino scarico in automatico un backup dei dati attuali, per tornare indietro se serve.'] });
    if (!ok) return;
    drop.classList.add('busy');
    try {
      await restore(backup, userId, (text) => { status.textContent = text; });
      status.textContent = '';
      say('Backup ripristinato: ' + summary(backup) + '.');
    } catch (e) {
      status.textContent = '';
      say(e.message, true);
    } finally {
      drop.classList.remove('busy');
    }
  }

  root.replaceChildren(h('div', { class: 'import-page' },
    h('h1', null, 'Backup'),
    h('section', { class: 'card', 'aria-labelledby': 'bk-exp' },
      h('h2', { id: 'bk-exp' }, 'Esporta'),
      h('div', { class: 'actions tight' }, exportBtn, photosBtn)),
    h('section', { class: 'card', 'aria-labelledby': 'bk-imp' },
      h('h2', { id: 'bk-imp' }, 'Ripristina'),
      drop, picker),
    status));
}

const summary = (backup) => B.backupCounts(backup).filter((c) => c.count).map((c) => `${c.count} ${c.label}`).join(', ');

// Legge tutte le tabelle dell'utente collegato (le RLS mostrano solo le sue righe)
async function readAll(progress = () => {}) {
  const tables = {};
  for (const t of B.BACKUP_TABLES) {
    progress(t);
    try {
      tables[t.name] = await rowsAll(() => t.order.reduce((q, col) => q.order(col), sb.from(t.name).select('*')));
    } catch (e) {
      if (!OPTIONAL.has(t.name)) throw e;
      tables[t.name] = [];
    }
  }
  return B.buildBackup(tables);
}

function download(backup, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markBackup();
}

// data dell'ultimo backup, per il promemoria della Dashboard: se la tabella manca, pazienza
async function markBackup() {
  try {
    await rows(sb.from('user_settings').upsert({ last_backup_at: new Date().toISOString() }, { onConflict: 'user_id' }));
  } catch (e) {
    console.warn('data del backup non salvata', e);
  }
}

// Ripristino: backup dei dati attuali, eliminazione (dalle tabelle che puntano alle altre verso quelle
// a cui si punta), poi inserimento nell'ordine di BACKUP_TABLES; il canale standard dei conti alla fine.
async function restore(backup, userId, progress) {
  progress('Salvo un backup dei dati attuali…');
  const before = await readAll();
  download(before, B.backupFileName().replace('airtm-backup-', 'airtm-prima-del-ripristino-'));

  const fail = (step, e) => new Error(`Ripristino interrotto (${step}): ${e.message}. ` +
    'I dati possono essere incompleti: ripristina il file «airtm-prima-del-ripristino» appena scaricato, oppure riprova con questo backup.');

  // tutte le righe: filtro sulla prima colonna dell'ordinamento, sempre valorizzata (id, anno o conto)
  const all = (name) => sb.from(name).delete().not(B.BACKUP_TABLES.find((t) => t.name === name).order[0], 'is', null);
  for (const t of [...B.BACKUP_TABLES].reverse()) {
    progress('Elimino ' + t.label + '…');
    try {
      await rows(all(t.name));
    } catch (e) {
      if (!OPTIONAL.has(t.name)) throw fail('eliminazione di ' + t.label, e);
    }
  }

  let dossierMap = new Map();   // Eureka: i dossier ricevono id nuovi, i movimenti li seguono per nome
  for (const t of B.BACKUP_TABLES) {
    const list = B.restoreRows(backup, t.name, userId, dossierMap);
    if (!list.length) continue;
    progress(`Inserisco ${list.length} ${t.label}…`);
    try {
      if (t.name === 'dossier') {
        const created = await rows(sb.from('dossier').insert(list).select('id, nome'));
        dossierMap = B.dossierIdMap(backup.tables.dossier, created);
        continue;
      }
      for (const part of B.chunks(list)) await rows(sb.from(t.name).insert(part));
    } catch (e) {
      throw fail('inserimento di ' + t.label, e);
    }
  }
  const linked = (backup.tables.accounts ?? []).filter((a) => a.standard_causale_id)
    .map((a) => ({ ...a, user_id: userId }));
  if (linked.length) {
    progress('Collego i canali standard dei conti…');
    try {
      for (const part of B.chunks(linked)) await rows(sb.from('accounts').upsert(part));
    } catch (e) {
      throw fail('canali standard dei conti', e);
    }
  }
}

// «Scarica le foto» (deciso con Mattia): tutte le foto caricate nello spazio foto di TCG (carte, etichette,
// prodotti sealed) in un file .zip, con le cartelle dello spazio foto. L'elenco viene dai percorsi salvati nelle
// tabelle; le foto si scaricano con la sessione, 4 alla volta. Una foto che non si scarica non ferma le altre.
async function downloadPhotos(progress) {
  progress('Leggo l\'elenco delle foto…');
  const tables = {};
  for (const { table, columns } of B.PHOTO_COLUMNS) {
    try {
      tables[table] = await rowsAll(() => sb.from(table).select(['id', ...columns].join(', ')).order('id'));
    } catch {
      tables[table] = [];   // tabella o colonna non ancora nel database
    }
  }
  const list = B.photoEntries(tables);
  if (!list.length) return { total: 0, saved: 0, failed: [] };
  const files = [];
  const failed = [];
  let done = 0;
  let next = 0;
  const store = sb.storage.from(BUCKET);
  async function worker() {
    while (next < list.length) {
      const item = list[next++];
      try {
        const { data, error } = await store.download(item.path);
        if (error || !data) throw error ?? new Error('vuota');
        files.push({ name: item.name, data: new Uint8Array(await data.arrayBuffer()) });
      } catch {
        failed.push(item.name);
      }
      done++;
      progress(`Scarico le foto: ${done} di ${list.length}…`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  if (!files.length) throw new Error('nessuna foto scaricata: controlla la connessione e riprova');
  progress('Preparo il file .zip…');
  files.sort((a, b) => a.name.localeCompare(b.name));
  const url = URL.createObjectURL(new Blob([zipStore(files)], { type: 'application/zip' }));
  const a = h('a', { href: url, download: B.photosFileName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { total: list.length, saved: files.length, failed };
}
