// TCG, carte singole raw: numero della carta, fuori serie, controlli, ordinamento, ricerca, espansioni note
import { test, eq, ok } from './runner.js';
import { parseNumber, formatNumber, isSecret, validateCard, sortCards, matchCard, knownSets,
  readLanguage, readCondition, importItems, IMPORT_COLUMNS, IMPORT_EXAMPLE,
  dexLang, dexFamily, setKey, pickSet, localKey, subsetIds, dexImage, setOrder, setOrderChanges, nameKey, pickTwin,
  parseCardRef, cardRef, setIdOf, isPocket, cardResults, ptcgImage, isPlaceholder } from '../js/tcg-model.js';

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

test('TCG foto: lingue e famiglie di espansioni di TCGdex', () => {
  eq([dexLang('IT'), dexLang('JP'), dexLang('ZH'), dexLang('PT')], ['it', 'ja', 'zh-tw', 'pt']);
  eq([dexFamily('IT'), dexFamily('EN'), dexFamily('JP'), dexFamily('KO')], ['int', 'int', 'ja', 'ko']);
  eq([setKey('Pokémon 151'), setKey('151'), setKey('Evoluzioni  Prismatiche!')], ['151', '151', 'evoluzioni prismatiche']);
  eq(dexImage('https://x/it/sv/sv03.5/199'), 'https://x/it/sv/sv03.5/199/low.webp');
});

test('TCG foto: espansione dal nome in più lingue, a parità di nome quella con lo stesso totale', () => {
  const it = [{ id: 'sv03.5', name: '151', cardCount: { official: 165 } }, { id: 'sv08.5', name: 'Evoluzioni Prismatiche', cardCount: { official: 131 } },
              { id: 'base1', name: 'Set Base', cardCount: { official: 102 } }, { id: 'base4', name: 'Set Base', cardCount: { official: 130 } }];
  const en = [{ id: 'sv08.5', name: 'Prismatic Evolutions', cardCount: { official: 131 } }];
  eq(pickSet({ setName: 'Pokémon 151', setTotal: '165' }, [it, en]), 'sv03.5');
  eq(pickSet({ setName: 'prismatic evolutions' }, [it, en]), 'sv08.5');
  eq(pickSet({ setName: 'Set Base', setTotal: '130' }, [it]), 'base4');
  eq(pickSet({ setName: 'Set Base', setTotal: '999' }, [it]), 'base1');
  eq(pickSet({ setName: 'Inventata' }, [it, en]), null);
  const ja = [{ id: 'SV2a', name: 'ポケモンカード151', cardCount: { official: 165 } }];
  eq(pickSet({ setName: '151 giapponese', code: 'sv2a', asian: true }, [ja]), 'SV2a', 'giapponese dal codice');
});

test('TCG foto: numero della carta e sotto-espansioni', () => {
  eq([localKey('001'), localKey('1'), localKey('GG01'), localKey('tg05'), localKey('0'), localKey('SWSH001')], ['1', '1', 'GG1', 'TG5', '0', 'SWSH1']);
  const sets = [{ id: 'swsh12.5' }, { id: 'swsh12.5gg' }, { id: 'sv03' }, { id: 'sv03.5' }, { id: 'swsh10tg' }, { id: 'swsh10' }];
  eq(subsetIds('swsh12.5', sets), ['swsh12.5gg']);
  eq(subsetIds('sv03', sets), [], 'sv03.5 non è una sotto-espansione');
  eq(subsetIds('swsh10', sets), ['swsh10tg']);
});

test('TCG ordine delle espansioni scelto: carte in quell\'ordine, poi per numero; espansioni nuove in fondo', () => {
  const c = (set_name, card_number, set_code = null) => ({ set_name, card_number, set_code, language: 'IT', condition: 'NM', card_name: 'x' });
  const cards = [c('Base', '4', 'BS'), c('151', '199', 'MEW'), c('151', '25', 'MEW'), c('151', '7'), c('Zeta', '1'), c('Alfa', '2'), c('151', 'TG05')];
  const saved = [{ set_name: '151', sort_order: 2 }, { set_name: 'Base', sort_order: 1 }, { set_name: 'Vecchia', sort_order: 3 }];
  const order = setOrder(cards, saved);
  eq(order.map((s) => [s.set_name, s.code, s.count]), [['Base', 'BS', 1], ['151', 'MEW', 4], ['Alfa', null, 1], ['Zeta', null, 1]]);
  eq(sortCards(cards, order.map((s) => s.set_name)).map((x) => x.set_name + ' ' + x.card_number),
     ['Base 4', '151 7', '151 25', '151 199', '151 TG05', 'Alfa 2', 'Zeta 1']);
  eq(setOrderChanges(['151', 'Base', 'Alfa', 'Zeta'], saved),
     [{ set_name: '151', sort_order: 1 }, { set_name: 'Base', sort_order: 2 }, { set_name: 'Alfa', sort_order: 3 }, { set_name: 'Zeta', sort_order: 4 }]);
  eq(setOrderChanges(['Base', '151'], saved), [], 'nessun cambiamento');
});

test('TCG gemella occidentale: per nome, con foto, stessa posizione, numero più vicino', () => {
  eq([nameKey('Charizard-ex'), nameKey('Charizard ex'), nameKey('Mr. Mime')], ['charizardex', 'charizardex', 'mrmime']);
  const cands = [{ localId: '006', image: 'a' }, { localId: '183', image: 'b' }, { localId: '199', image: 'c' }, { localId: '200', image: null }];
  eq(pickTwin({ card_number: '201', set_total: '165' }, cands, 165).localId, '199', 'SAR giapponese 201/165 -> 199/165');
  eq(pickTwin({ card_number: '6', set_total: '165' }, cands, 165).localId, '006', 'normale con normale');
  eq(pickTwin({ card_number: '200', set_total: '165' }, cands, 165).localId, '199', 'prima quelle con la foto');
  eq(pickTwin({ card_number: 'S12', set_total: null }, [{ localId: 'TG05', image: 'x' }], 100).localId, 'TG05');
  eq(pickTwin({ card_number: '1' }, [], 100), null);
});

test('TCG carta scelta a mano: riferimento, espansione, TCG Pocket escluso, ordine dei risultati', () => {
  eq(parseCardRef('en/svp-205'), { lang: 'en', id: 'svp-205' });
  eq(parseCardRef('zh-tw/SV2a-001'), { lang: 'zh-tw', id: 'SV2a-001' });
  eq([parseCardRef(''), parseCardRef(null), parseCardRef('svp-205')], [null, null, null]);
  eq(cardRef('it', 'sv10-081'), 'it/sv10-081');
  eq([setIdOf('svp-205'), setIdOf('sv03.5-199'), setIdOf('tk-hs-r-2'), setIdOf('swsh12.5gg-GG70')], ['svp', 'sv03.5', 'tk-hs-r', 'swsh12.5gg']);
  eq([isPocket('A1-036'), isPocket('A2b-010'), isPocket('P-A-001'), isPocket('sv03-125'), isPocket('ex6-105')], [true, true, true, false, false]);
  const cards = [{ id: 'sv10-213', localId: '213', image: 'x' }, { id: 'svp-205', localId: '205', image: 'x' }, { id: 'svp-216', localId: '216' },
                 { id: 'A1-036', localId: '036', image: 'x' }, { id: 'sv10-081', localId: '081', image: 'x' }, { id: 'me02.5-079', localId: '079', image: 'x' }];
  eq(cardResults(cards, ['svp', 'sv10', 'me02.5']).map((c) => c.id), ['me02.5-079', 'sv10-081', 'sv10-213', 'svp-205', 'svp-216']);
});

test('TCG foto da pokemontcg.io: indirizzo dall\'id di TCGdex, versione grande _hires', () => {
  eq(ptcgImage('svp-203'), 'https://images.pokemontcg.io/svp/203.png');
  eq(ptcgImage('sv03.5-199'), 'https://images.pokemontcg.io/sv3pt5/199.png');
  eq(ptcgImage('sv08.5-006'), 'https://images.pokemontcg.io/sv8pt5/6.png');
  eq(ptcgImage('swsh12.5gg-GG70'), 'https://images.pokemontcg.io/swsh12pt5gg/GG70.png');
  eq(ptcgImage('swsh10tg-TG05'), 'https://images.pokemontcg.io/swsh10tg/TG05.png');
  eq(ptcgImage('sv10-081'), 'https://images.pokemontcg.io/sv10/81.png');
  eq(ptcgImage(''), null);
  eq(dexImage('https://images.pokemontcg.io/svp/203.png', 'high'), 'https://images.pokemontcg.io/svp/203_hires.png');
  eq(dexImage('https://images.pokemontcg.io/svp/203.png'), 'https://images.pokemontcg.io/svp/203.png');
  eq(dexImage('https://assets.tcgdex.net/en/sv/svp/001', 'high'), 'https://assets.tcgdex.net/en/sv/svp/001/high.webp');
});

test('TCG segnaposto di pokemontcg.io: il retro 640 × 892 non è una foto', () => {
  const img = (src, w, h) => ({ src, naturalWidth: w, naturalHeight: h });
  ok(isPlaceholder(img('https://images.pokemontcg.io/mep/24.png', 640, 892)));
  ok(!isPlaceholder(img('https://images.pokemontcg.io/svp/203.png', 245, 342)));
  ok(!isPlaceholder(img('https://images.pokemontcg.io/svp/203_hires.png', 733, 1024)));
  ok(!isPlaceholder(img('https://assets.tcgdex.net/en/x/1/low.webp', 640, 892)), 'solo per pokemontcg.io');
});
