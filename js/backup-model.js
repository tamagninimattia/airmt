// Backup di tutti i dati in un file .json e ripristino: regole pure (tabelle, ordine, controlli del file).
// Il file non contiene user_id: al ripristino ogni riga prende l'utente collegato.

export const BACKUP_APP = 'AirTM';
export const BACKUP_VERSION = 1;

// Tabelle nell'ordine di inserimento (prima quelle a cui le altre puntano); per ognuna l'ordinamento
// stabile per la lettura a pagine e il nome mostrato nell'anteprima del ripristino
export const BACKUP_TABLES = [
  { name: 'accounts',            order: ['id'],                                   label: 'conti' },
  { name: 'causali',             order: ['id'],                                   label: 'causali' },
  { name: 'years',               order: ['year'],                                 label: 'anni' },
  { name: 'months',              order: ['year', 'month'],                        label: 'mesi' },
  { name: 'opening_balances',    order: ['year', 'account_id'],                   label: 'saldi iniziali' },
  { name: 'budget_accounts',     order: ['year', 'month', 'account_id'],          label: 'budget delle voci' },
  { name: 'budget_causali',      order: ['year', 'month', 'causale_id'],          label: 'budget delle causali' },
  { name: 'channel_adjustments', order: ['year', 'month', 'causale_id'],          label: 'righe Var +/-' },
  { name: 'reconciliations',     order: ['year', 'month', 'account_id'],          label: 'saldi per controllo' },
  { name: 'imports',             order: ['id'],                                   label: 'importazioni' },
  { name: 'entries',             order: ['id'],                                   label: 'registrazioni' },
  { name: 'favorite_groups',     order: ['id'],                                   label: 'categorie dei preferiti' },
  { name: 'favorites',           order: ['id'],                                   label: 'preferiti' }
];

// Contenuto del file: intestazione e righe di ogni tabella senza user_id
export function buildBackup(tables, now = new Date()) {
  const out = { app: BACKUP_APP, version: BACKUP_VERSION, exported_at: now.toISOString(), tables: {} };
  for (const t of BACKUP_TABLES) {
    out.tables[t.name] = (tables[t.name] ?? []).map(({ user_id, ...rest }) => rest);
  }
  return out;
}

export const backupFileName = (now = new Date()) =>
  `airtm-backup-${now.toISOString().slice(0, 10)}.json`;

// Righe per tabella, nell'ordine di BACKUP_TABLES: [{ name, label, count }]
export const backupCounts = (backup) =>
  BACKUP_TABLES.map((t) => ({ name: t.name, label: t.label, count: backup.tables?.[t.name]?.length ?? 0 }));

/**
 * Controlla un file di backup prima del ripristino. Restituisce gli errori (vuoto = si può ripristinare).
 * Verifica intestazione, tabelle e che ogni riferimento a conti, causali, anni e importazioni
 * punti a righe presenti nel file: così il ripristino non si ferma a metà.
 */
export function validateBackup(b) {
  if (!b || typeof b !== 'object' || b.app !== BACKUP_APP || !b.tables || typeof b.tables !== 'object') {
    return ['Il file non è un backup di AirTM.'];
  }
  if (b.version !== BACKUP_VERSION) return [`Versione del backup non supportata (${b.version}).`];
  const errors = [];
  for (const t of BACKUP_TABLES) {
    if (b.tables[t.name] != null && !Array.isArray(b.tables[t.name])) errors.push(`La tabella ${t.name} non è un elenco.`);
  }
  if (errors.length) return errors;

  const T = (name) => b.tables[name] ?? [];
  const accounts = new Set(T('accounts').map((r) => r.id));
  const causali = new Set(T('causali').map((r) => r.id));
  const years = new Set(T('years').map((r) => String(r.year)));
  const imports = new Set(T('imports').map((r) => r.id));
  if (!accounts.size) errors.push('Il backup non contiene conti.');

  const check = (table, field, set, what, optional = false) => {
    const key = (v) => (field === 'year' ? String(v) : v);
    const bad = T(table).filter((r) => (optional && r[field] == null ? false : !set.has(key(r[field])))).length;
    if (bad) errors.push(`${bad} righe di ${table} puntano a ${what} che non sono nel file.`);
  };
  check('accounts', 'standard_causale_id', causali, 'causali', true);
  check('causali', 'debit_account_id', accounts, 'conti', true);
  check('causali', 'credit_account_id', accounts, 'conti', true);
  for (const t of ['months', 'opening_balances', 'budget_accounts', 'budget_causali', 'channel_adjustments', 'reconciliations']) {
    check(t, 'year', years, 'anni');
  }
  for (const t of ['opening_balances', 'budget_accounts', 'reconciliations']) check(t, 'account_id', accounts, 'conti');
  for (const t of ['budget_causali', 'channel_adjustments']) check(t, 'causale_id', causali, 'causali');
  check('entries', 'causale_id', causali, 'causali');
  check('entries', 'debit_account_id', accounts, 'conti');
  check('entries', 'credit_account_id', accounts, 'conti');
  check('entries', 'import_id', imports, 'importazioni', true);
  check('favorites', 'causale_id', causali, 'causali');
  check('favorites', 'economic_account_id', accounts, 'conti', true);
  check('favorites', 'group_id', new Set(T('favorite_groups').map((r) => r.id)), 'categorie dei preferiti', true);
  return errors;
}

// Righe da inserire per una tabella, con l'utente collegato; i conti entrano prima senza canale
// standard (che punta alle causali, non ancora inserite) e lo ricevono in un secondo passaggio
export function restoreRows(backup, name, userId) {
  return (backup.tables[name] ?? []).map((r) => ({
    ...r, user_id: userId, ...(name === 'accounts' ? { standard_causale_id: null } : {})
  }));
}

// Divide un elenco in blocchi (gli inserimenti si mandano a pezzi)
export function chunks(list, size = 500) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
