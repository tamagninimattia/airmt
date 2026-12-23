// TCG, carte singole raw: numero della carta, fuori serie, controlli, ordinamento, ricerca, espansioni note
import { test, eq, ok } from './runner.js';
import { parseNumber, formatNumber, isSecret, validateCard, sortCards, matchCard, knownSets,
  readLanguage, readCondition, importItems, IMPORT_COLUMNS, IMPORT_EXAMPLE } from '../js/tcg-model.js';

test('TCG numero della carta: con e senza totale, anche con lettere', () => {
  eq(parseNumber('103/120'), { number: '103', total: '120', error: null });
  eq(parseNumber(' 135 / 120 '), { number: '135', total: '120', error: null }, 'spazi ignorati');
  eq(parseNumber('tg05/tg30'), { number: 'TG05', total: 'TG30', error: null });
  eq(parseNumber('SWSH001'), { number: 'SWSH001', total: null, error: null });
  ok(parseNumber('').error && parseNumber('1/2/3').error && parseNumber('103/').error && parseNumber('10#').error, 'errori');
});

test('TCG fuori serie: numero oltre il totale del set', () => {
  ok(isSecret({ card_number: '135', set_total: '120' }));
  ok(!isSecret({ card_number: '103', set_total: '120' }));
  ok(!isSecret({ card_number: 'TG05', set_total: 'TG30' }), 'con lettere non si confronta');
  eq(formatNumber({ card_number: '135', set_total: '120' }), '135/120');
  eq(formatNumber({ card_number: 'SWSH001', set_total: null }), 'SWSH001');
});

test('TCG controlli: campi obbligatori, codice in maiuscolo, numero letto', () => {
  const r = validateCard({ set_name: ' Evoluzioni Prismatiche ', set_code: 'pre', number: '135/131',
                           card_name: 'Umbreon ex', language: 'IT', condition: 'NM' });
  eq(r.errors, []);
  eq(r.row, { set_name: 'Evoluzioni Prismatiche', set_code: 'PRE', card_number: '135', set_total: '131',
              card_name: 'Umbreon ex', language: 'IT', condition: 'NM' });
  eq(validateCard({ set_name: '', number: '', card_name: '', language: 'XX', condition: 'ZZ' }).errors.length, 5);
  eq(validateCard({ set_name: 'A', number: '1', card_name: 'B', language: 'EN', condition: 'PO', set_code: '' }).row.set_code, null);
});

test('TCG ordine: espansione, numero naturale, lingua, condizioni dalla migliore', () => {
  const c = (set_name, card_number, language = 'IT', condition = 'NM') => ({ set_name, card_number, language, condition, card_name: 'x' });
  const list = sortCards([c('B', '10'), c('A', '103'), c('A', '20'), c('A', '20', 'IT', 'PO'), c('A', '20', 'EN'), c('A', 'TG05')]);
  eq(list.map((x) => `${x.set_name}${x.card_number}${x.language}${x.condition}`),
     ['A20ENNM', 'A20ITNM', 'A20ITPO', 'A103ITNM', 'ATG05ITNM', 'B10ITNM']);
});

test('TCG ricerca: tutte le parole, senza maiuscole e accenti, anche lingua e condizioni', () => {
  const card = { set_name: 'Pokémon 151', set_code: 'MEW', card_number: '199', set_total: '165', card_name: 'Charizard ex', language: 'JP', condition: 'NM' };
  ok(matchCard(card, 'pokemon charizard'));
  ok(matchCard(card, '199/165'));
  ok(matchCard(card, 'giapponese near'));
  ok(matchCard(card, 'mew'));
  ok(!matchCard(card, 'charizard pikachu'));
  ok(matchCard(card, '  '), 'ricerca vuota: tutto');
});

test('TCG espansioni note: codice e totale dall\'ultima carta che li ha', () => {
  const m = knownSets([
    { set_name: 'A', set_code: 'AAA', set_total: '100', created_at: '2026-01-01' },
    { set_name: 'A', set_code: null, set_total: '102', created_at: '2026-02-01' },
    { set_name: 'B', set_code: null, set_total: null, created_at: '2026-01-01' }]);
  eq(m.get('A'), { code: 'AAA', total: '102' });
  eq(m.get('B'), { code: null, total: null });
});

test('TCG import: lingua e condizioni come sigla, per intero o in inglese', () => {
  eq([readLanguage('it'), readLanguage('Giapponese'), readLanguage('English'), readLanguage('klingon'), readLanguage('')], ['IT', 'JP', 'EN', null, null]);
  eq([readCondition('nm'), readCondition('Near Mint'), readCondition('light-played'), readCondition('Mint'), readCondition('ottimo')], ['NM', 'NM', 'LP', 'MT', null]);
});

test('TCG import: il file di esempio si legge senza errori', () => {
  const table = [IMPORT_COLUMNS, ...IMPORT_EXAMPLE].map((cells, i) => ({ line: i + 1, cells }));
  const r = importItems(table, []);
  eq(r.error, null);
  eq(r.items.map((x) => x.errors), [[], [], []]);
  eq(r.items.map((x) => [x.row.card_number, x.row.set_total, x.row.language, x.row.condition]),
     [['135', '131', 'IT', 'NM'], ['20', '131', 'IT', 'LP'], ['199', '165', 'JP', 'MT']]);
});

test('TCG import: totale e codice dall\'espansione nota, date di Excel, errori, copie già presenti', () => {
  const existing = [{ set_name: 'Pokémon 151', set_code: 'MEW', card_number: '25', set_total: '165', card_name: 'Pikachu',
                      language: 'IT', condition: 'NM', created_at: '2026-01-01' }];
  const table = [
    { line: 1, cells: ['Nome carta', 'Numero', 'Espansione', 'Lingua', 'Condizione'] },   // senza codice, altro ordine
    { line: 2, cells: ['Pikachu', 25, 'Pokémon 151', 'Italiano', 'Near Mint'] },
    { line: 3, cells: ['Abra', new Date(2026, 11, 1), 'Base', 'EN', 'EX'] },              // «1/12» diventato data
    { line: 4, cells: ['', '7/102', 'Base', 'XX', 'ottimo'] }];
  const r = importItems(table, existing);
  const [a, b, c] = r.items;
  eq([a.row.card_number, a.row.set_total, a.row.set_code, a.dup, a.errors], ['25', '165', 'MEW', 1, []]);
  eq([b.row.card_number, b.row.set_total, b.errors], ['1', '12', []]);
  eq(c.errors.length, 3, 'nome mancante, lingua e condizioni sconosciute: ' + c.errors.join(' '));
  ok(importItems([{ line: 1, cells: ['Carta', 'Numero'] }]).error.includes('Espansione'), 'colonne mancanti');
});
