// Backup e ripristino: contenuto del file e controlli prima del ripristino (dati di prova inventati)
import { test, eq, ok } from './runner.js';
import * as B from '../js/backup-model.js';

const tables = () => ({
  accounts: [{ id: 'a1', user_id: 'u', name: 'Cassa', type: 'patrimoniale', standard_causale_id: null },
             { id: 'a2', user_id: 'u', name: 'Spesa', type: 'economico', standard_causale_id: 'c1' }],
  causali: [{ id: 'c1', user_id: 'u', code: 'COSCAS', kind: 'costo', debit_account_id: null, credit_account_id: 'a1' }],
  years: [{ user_id: 'u', year: 2027, target: 100, status: 'attivo' }],
  months: [{ user_id: 'u', year: 2027, month: 1, closed: false }],
  opening_balances: [{ user_id: 'u', year: 2027, account_id: 'a1', amount: 10 }],
  entries: [{ id: 'e1', user_id: 'u', entry_date: '2027-01-02', causale_id: 'c1', debit_account_id: 'a2',
              credit_account_id: 'a1', amount: 5, import_id: null }],
  favorites: [{ id: 'f1', user_id: 'u', name: 'Spesa', causale_id: 'c1', economic_account_id: 'a2' }]
});

test('backup: file senza utente, tutte le tabelle', () => {
  const b = B.buildBackup(tables(), new Date('2027-03-04T10:00:00Z'));
  eq([b.app, b.version, b.exported_at], ['AirTM', 1, '2027-03-04T10:00:00.000Z']);
  eq(Object.keys(b.tables), B.BACKUP_TABLES.map((t) => t.name), 'una voce per tabella, anche vuota');
  ok(Object.values(b.tables).flat().every((r) => !('user_id' in r)), 'niente user_id');
  eq(b.tables.budget_accounts, [], 'tabella assente = elenco vuoto');
  eq(B.backupFileName(new Date('2027-03-04T10:00:00Z')), 'airtm-backup-2027-03-04.json');
  eq(B.backupCounts(b).find((c) => c.name === 'entries').count, 1);
  eq(B.validateBackup(b), [], 'il backup appena fatto si può ripristinare');
});

test('backup: controlli prima del ripristino', () => {
  ok(/non è un backup/.test(B.validateBackup({ foo: 1 })[0]), 'file qualsiasi');
  ok(/Versione/.test(B.validateBackup({ app: 'AirTM', version: 9, tables: {} })[0]), 'versione futura');
  const t = tables();
  t.entries[0].causale_id = 'cX';
  t.months.push({ year: 2030, month: 1 });
  const errs = B.validateBackup(B.buildBackup(t)).join(' ');
  ok(/1 righe di entries puntano a causali/.test(errs), 'causale mancante');
  ok(/1 righe di months puntano a anni/.test(errs), 'anno mancante');
});

test('backup: righe da reinserire', () => {
  const b = B.buildBackup(tables());
  const acc = B.restoreRows(b, 'accounts', 'me');
  ok(acc.every((r) => r.user_id === 'me' && r.standard_causale_id === null), 'conti con l\'utente collegato, canale dopo');
  eq(B.restoreRows(b, 'entries', 'me')[0].user_id, 'me');
  eq(B.chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('backup: le colonne tolte dallo schema (TCG) si scartano al ripristino', () => {
  const b = B.buildBackup({ ...tables(), tcg_raw: [{ id: 'x', user_id: 'u', card_name: 'Mew', tcgdex_set: 'sv03.5', tcgdex_west: 'sv03', tcgdex_card: 'en/svp-1' }] });
  eq(B.restoreRows(b, 'tcg_raw', 'me'), [{ id: 'x', card_name: 'Mew', tcgdex_set: 'sv03.5', user_id: 'me' }]);
});

test('backup: tabelle di Eureka senza id e con i dossier ricollegati per nome', () => {
  const b = B.buildBackup({ ...tables(),
    dossier: [{ id: 7, user_id: 'u', nome: 'Principale' }, { id: 9, user_id: 'u', nome: 'Pensione' }],
    acquisti: [{ id: 100, user_id: 'u', titolo: 'ETF', dossier_id: 9 }, { id: 101, titolo: 'BTP', dossier_id: null },
               { id: 102, titolo: 'Vecchio', dossier_id: 55 }] });
  eq(B.validateBackup(b).length, 1, 'dossier 55 non nel file');
  ok(/acquisti puntano a dossier/.test(B.validateBackup(b)[0]));
  ok(B.isEureka('acquisti') && !B.isEureka('entries'));
  const map = B.dossierIdMap(b.tables.dossier, [{ id: 1, nome: 'Principale' }, { id: 2, nome: 'Pensione' }]);
  eq([...map], [[7, 1], [9, 2]]);
  const acq = B.restoreRows(b, 'acquisti', 'me', map);
  ok(acq.every((r) => !('id' in r) && r.user_id === 'me'), 'id rigenerati dal database');
  eq(acq.map((r) => r.dossier_id), [2, null, null], 'dossier tradotto, sconosciuto = null');
  eq(B.restoreRows(b, 'dossier', 'me').map((r) => r.nome), ['Principale', 'Pensione']);
});

test('backup: liquidità di Eureka con gli id conservati, conto di AirTM e dossier controllati', () => {
  const b = B.buildBackup({ ...tables(),
    dossier: [{ id: 7, user_id: 'u', nome: 'Trade Republic' }],
    cash_accounts: [{ id: 'c1', user_id: 'u', account_id: 'a1', nome: 'Liquidità', dossier_id: 7 }],
    cash_movements: [{ id: 'm1', user_id: 'u', cash_account_id: 'c1', data: '2025-01-15', tipo: 'versamento', importo: 100, ritenuta: 0 }] });
  eq(B.validateBackup(b), [], 'riferimenti validi');
  const ca = B.restoreRows(b, 'cash_accounts', 'me', new Map([[7, 3]]));
  eq([ca[0].id, ca[0].user_id, ca[0].dossier_id], ['c1', 'me', 3], 'id uuid conservato, dossier tradotto');
  eq(B.restoreRows(b, 'cash_movements', 'me')[0].id, 'm1');
  const bad = B.buildBackup({ ...tables(),
    cash_accounts: [{ id: 'c1', account_id: 'zz', nome: 'X', dossier_id: null }],
    cash_movements: [{ id: 'm1', cash_account_id: 'c9', data: '2025-01-15', tipo: 'prelievo', importo: 5, ritenuta: 0 }] });
  eq(B.validateBackup(bad).length, 2, 'conto di AirTM e conto di liquidità mancanti');
  const order = B.BACKUP_TABLES.map((t) => t.name);
  ok(order.indexOf('cash_accounts') > order.indexOf('dossier') && order.indexOf('cash_movements') > order.indexOf('cash_accounts'));
});
