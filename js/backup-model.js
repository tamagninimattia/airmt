// Backup di tutti i dati in un file .json e ripristino: regole pure (tabelle, ordine, controlli del file).
// Il file non contiene user_id: al ripristino ogni riga prende l'utente collegato.

export const BACKUP_APP = 'AirTM';
export const BACKUP_VERSION = 1;

// Tabelle nell'ordine di inserimento (prima quelle a cui le altre puntano); per ognuna l'ordinamento
// stabile per la lettura a pagine e il nome mostrato nell'anteprima del ripristino
export const BACKUP_TABLES = [
  { name: 'accounts',            order: ['id'],                                   label: 'conti' },
  { name: 'causali',             order: ['id'],                                   label: 'causali' },
  { name: 'interest_accounts',   order: ['account_id'],                           label: 'conti con interessi' },
  { name: 'interest_rates',      order: ['id'],                                   label: 'tassi di interesse' },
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
  { name: 'favorites',           order: ['id'],                                   label: 'preferiti' },
  // Eureka (portafoglio titoli): id numerici generati dal database, rigenerati al ripristino
  { name: 'dossier',             order: ['id'], label: 'dossier di Eureka',        eureka: true },
  { name: 'anagrafica',          order: ['id'], label: 'titoli in anagrafica',     eureka: true },
  { name: 'acquisti',            order: ['id'], label: 'acquisti',                 eureka: true },
  { name: 'cedole',              order: ['id'], label: 'cedole e dividendi',       eureka: true },
  { name: 'vendite',             order: ['id'], label: 'vendite',                  eureka: true },
  { name: 'costi',               order: ['id'], label: 'costi del portafoglio',    eureka: true },
  { name: 'port_prices',         order: ['id'], label: 'prezzi dei titoli',        eureka: true },
  { name: 'port_history',        order: ['id'], label: 'prezzi storici dei titoli', eureka: true },
  // liquidità di Eureka: id uuid che restano uguali al ripristino (i movimenti puntano al loro conto)
  { name: 'cash_accounts',       order: ['id'], label: 'conti di liquidità di Eureka', eureka: true, keepId: true },
  { name: 'cash_movements',      order: ['id'], label: 'movimenti di liquidità',       eureka: true, keepId: true },
  // target di ribilanciamento di Eureka: una riga per categoria, senza id
  { name: 'rebalance_targets',   order: ['categoria'], label: 'target di ribilanciamento', eureka: true },
  // TCG (collezione di carte): id uuid che restano uguali al ripristino
  { name: 'tcg_raw',             order: ['id'], label: 'carte singole raw di TCG' },
  { name: 'tcg_set_order',       order: ['set_name'], label: 'ordine delle espansioni di TCG' },
  { name: 'tcg_collections',     order: ['id'], label: 'collezioni delle gradate di TCG' },
  { name: 'tcg_graded',          order: ['id'], label: 'carte singole gradate di TCG' },
  { name: 'tcg_mastersets',      order: ['id'], label: 'masterset di TCG' },
  { name: 'tcg_master_cards',    order: ['id'], label: 'carte dei masterset di TCG' },
  { name: 'tcg_sealed',          order: ['id'], label: 'prodotti sealed di TCG' },
  { name: 'tcg_pokeos_sets',     order: ['id'], label: 'pagine di pokeos di TCG' },
  // Home (spese della casa): id uuid che restano uguali al ripristino
  { name: 'home_expenses',       order: ['id'], label: 'spese di Home' },
  { name: 'home_transfers',      order: ['id'], label: 'versamenti e giroconti di Home' },
  { name: 'home_bills',          order: ['id'], label: 'bollette di Home' },
  { name: 'home_readings',       order: ['id'], label: 'letture del riscaldamento di Home' },
  // P.IVA (posizione professionale): id uuid che restano uguali al ripristino
  { name: 'piva_invoices',       order: ['id'], label: 'fatture di P.IVA' },
  { name: 'piva_stamp_payments', order: ['id'], label: 'versamenti del bollo di P.IVA' },
  { name: 'piva_years',          order: ['id'], label: 'parametri per anno di P.IVA' },
  { name: 'piva_cnpadc_payments', order: ['id'], label: 'versamenti CNPADC di P.IVA' },
  { name: 'piva_tax_payments',   order: ['id'], label: 'versamenti delle imposte di P.IVA' },
  { name: 'piva_training_courses', order: ['id'], label: 'corsi di formazione di P.IVA' },
  { name: 'piva_withdrawals',    order: ['id'], label: 'prelievi di P.IVA' },
  { name: 'piva_expenses',       order: ['id'], label: 'spese di P.IVA' },
  { name: 'piva_cash_checks',    order: ['id'], label: 'saldi reali del CashFlow di P.IVA' },
  { name: 'piva_transfers',      order: ['id'], label: 'giroconti con Revolut di P.IVA' },
  { name: 'piva_cash_budget',    order: ['account', 'year', 'month', 'row_key'], label: 'budget del CashFlow di P.IVA' },
  { name: 'piva_extra_costs',    order: ['year', 'id'], label: 'spese extra della Panoramica di P.IVA' }
];
export const isEureka = (name) => Boolean(BACKUP_TABLES.find((t) => t.name === name)?.eureka);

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
  check('interest_accounts', 'account_id', accounts, 'conti');
  check('interest_accounts', 'income_account_id', accounts, 'conti', true);
  check('interest_rates', 'account_id', accounts, 'conti');
  check('entries', 'causale_id', causali, 'causali');
  check('entries', 'debit_account_id', accounts, 'conti');
  check('entries', 'credit_account_id', accounts, 'conti');
  check('entries', 'import_id', imports, 'importazioni', true);
  check('favorites', 'causale_id', causali, 'causali');
  check('favorites', 'economic_account_id', accounts, 'conti', true);
  check('favorites', 'group_id', new Set(T('favorite_groups').map((r) => r.id)), 'categorie dei preferiti', true);
  const dossier = new Set(T('dossier').map((r) => r.id));
  for (const t of ['acquisti', 'cedole', 'vendite', 'costi', 'cash_accounts']) check(t, 'dossier_id', dossier, 'dossier di Eureka', true);
  check('cash_accounts', 'account_id', accounts, 'conti');
  check('cash_movements', 'cash_account_id', new Set(T('cash_accounts').map((r) => r.id)), 'conti di liquidità');
  return errors;
}

// Righe da inserire per una tabella, con l'utente collegato; i conti entrano prima senza canale
// standard (che punta alle causali, non ancora inserite) e lo ricevono in un secondo passaggio.
// Tabelle di Eureka: senza id (li rigenera il database, così i contatori restano giusti; tranne quelle
// con keepId, a id uuid) e con dossier_id tradotto nel nuovo id del dossier (dossierMap: vecchio id ->
// nuovo id; se manca, null).
// Colonne tolte dallo schema: i backup vecchi le hanno ancora, al ripristino si scartano
const DROPPED = { tcg_raw: ['tcgdex_west', 'tcgdex_card'] };

export function restoreRows(backup, name, userId, dossierMap = new Map()) {
  const keepId = Boolean(BACKUP_TABLES.find((t) => t.name === name)?.keepId);
  const drop = DROPPED[name] ?? [];
  return (backup.tables[name] ?? []).map((orig) => {
    const r = drop.length ? Object.fromEntries(Object.entries(orig).filter(([k]) => !drop.includes(k))) : orig;
    if (isEureka(name)) {
      const { id, ...rest } = r;
      const row = { ...(keepId ? { id } : {}), ...rest, user_id: userId };
      if ('dossier_id' in row) row.dossier_id = row.dossier_id == null ? null : dossierMap.get(row.dossier_id) ?? null;
      return row;
    }
    return { ...r, user_id: userId, ...(name === 'accounts' ? { standard_causale_id: null } : {}) };
  });
}

// Dossier di Eureka: vecchio id -> nuovo id, abbinando per nome (unico per utente)
export function dossierIdMap(oldRows, newRows) {
  const byName = new Map(newRows.map((d) => [d.nome, d.id]));
  return new Map(oldRows.filter((d) => byName.has(d.nome)).map((d) => [d.id, byName.get(d.nome)]));
}

// Divide un elenco in blocchi (gli inserimenti si mandano a pezzi)
export function chunks(list, size = 500) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Foto dello spazio foto di TCG (deciso con Mattia): tabelle e colonne con il percorso di una foto caricata
export const PHOTO_COLUMNS = [
  { table: 'tcg_raw',          columns: ['photo_path'] },
  { table: 'tcg_graded',       columns: ['photo_path', 'label_path'] },
  { table: 'tcg_master_cards', columns: ['photo_path'] },
  { table: 'tcg_sealed',       columns: ['photo_path'] },
];

// Percorsi delle foto da scaricare, senza doppioni, e nome nel file .zip: la cartella dell'utente si toglie
// (<user_id>/raw/x.webp -> raw/x.webp), così cartelle e nomi restano quelli dello spazio foto
export function photoEntries(tables) {
  const seen = new Set();
  const out = [];
  for (const { table, columns } of PHOTO_COLUMNS) {
    for (const r of tables[table] ?? []) {
      for (const col of columns) {
        const path = String(r[col] ?? '').trim();
        if (!path || seen.has(path)) continue;
        seen.add(path);
        out.push({ path, name: path.split('/').slice(1).join('/') || path });
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const photosFileName = (now = new Date()) => backupFileName(now).replace('airtm-backup-', 'airtm-foto-').replace(/\.json$/, '.zip');
