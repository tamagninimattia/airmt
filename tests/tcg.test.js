// TCG, carte singole raw: numero della carta, fuori serie, controlli, ordinamento, ricerca, espansioni note
import { test, eq, ok } from './runner.js';
import { parseNumber, formatNumber, isSecret, validateCard, sortCards, matchCard, knownSets,
  dexLang, dexFamily, setKey, localKey, subsetIds, dexImage, setOrder, setOrderChanges, nameKey,
  setIdOf, isPocket, cardResults, ptcgImage, isPlaceholder, altFamily, photoPlan, shownSource, saveOrder, newSources, seenAfter,
  validUrl, mergeSetLists, matchSet, rankSets, westName, speciesFrom, cardSig, sameCard, pickWestern, looseMatches, jpEnglishName, cardRows, matchCardRow, groupCards, statusOf, parseStatuses, parseGrade, formatGrade, sortGraded, mergeOrder, sortOrderChanges, gradeName, trimBox, sortCollections, groupGraded, collectionNameError } from '../js/tcg-model.js';
import { JP_SETS } from '../js/tcg-jp-sets.js';
import { JP_SPECIES } from '../js/tcg-jp-names.js';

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
              card_name: 'Umbreon ex', language: 'IT', condition: 'NM', tcgdex_set: null, alt_set: null, alt_set_name: null, alt_number: null });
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

test('TCG foto: lingue e famiglie di espansioni di TCGdex', () => {
  eq([dexLang('IT'), dexLang('JP'), dexLang('ZH'), dexLang('PT')], ['it', 'ja', 'zh-tw', 'pt']);
  eq([dexFamily('IT'), dexFamily('EN'), dexFamily('JP'), dexFamily('KO')], ['int', 'int', 'ja', 'ko']);
  eq([setKey('Pokémon 151'), setKey('151'), setKey('Evoluzioni  Prismatiche!')], ['151', '151', 'evoluzioni prismatiche']);
  eq(dexImage('https://x/it/sv/sv03.5/199'), 'https://x/it/sv/sv03.5/199/low.webp');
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

test('TCG ricerca per nome: nome senza spazi e trattini, id dell\'espansione, TCG Pocket escluso, più recenti prima', () => {
  eq([nameKey('Charizard-ex'), nameKey('Charizard ex'), nameKey('Mr. Mime')], ['charizardex', 'charizardex', 'mrmime']);
  eq([setIdOf('svp-205'), setIdOf('sv03.5-199'), setIdOf('tk-hs-r-2'), setIdOf('swsh12.5gg-GG70')], ['svp', 'sv03.5', 'tk-hs-r', 'swsh12.5gg']);
  eq([isPocket('A1-036'), isPocket('A2b-010'), isPocket('P-A-001'), isPocket('sv03-125'), isPocket('ex6-105')], [true, true, true, false, false]);
  const cards = [{ id: 'sv10-213', localId: '213', image: 'x' }, { id: 'svp-205', localId: '205', image: 'x' }, { id: 'svp-216', localId: '216' },
                 { id: 'A1-036', localId: '036', image: 'x' }, { id: 'sv10-081', localId: '081', image: 'x' }, { id: 'me02.5-079', localId: '079', image: 'x' }];
  eq(cardResults(cards, ['svp', 'sv10', 'me02.5']).map((c) => c.id), ['me02.5-079', 'sv10-081', 'sv10-213', 'svp-205', 'svp-216']);
});

test('TCG carta: espansione dall\'elenco di TCGdex, altra versione con espansione e numero insieme', () => {
  const base = { set_name: '151', number: '201/165', card_name: 'Charizard ex', language: 'JP', condition: 'NM' };
  ok(validateCard(base, { needDex: true }).errors[0].includes('elenco di TCGdex'));
  const v = validateCard({ ...base, tcgdex_set: 'SV2a', alt_set: 'sv03.5', alt_set_name: '151', alt_number: '199/165' }, { needDex: true });
  eq(v.errors, []);
  eq([v.row.tcgdex_set, v.row.alt_set, v.row.alt_set_name, v.row.alt_number], ['SV2a', 'sv03.5', '151', '199']);
  ok(validateCard({ ...base, alt_set: 'sv03.5' }).errors.some((e) => e.includes('numero dell\'altra versione')));
  ok(validateCard({ ...base, alt_number: '199' }).errors.some((e) => e.includes('espansione dell\'altra versione')));
  eq(validateCard(base).row.alt_number, null);
});

test('TCG foto: dove cercare la lingua della carta e l\'altra versione', () => {
  eq(altFamily('JP'), 'int');
  eq(altFamily('IT'), 'ja');
  const jp = photoPlan({ language: 'JP', tcgdex_set: 'SV2a', card_number: '201', alt_set: 'sv03.5', alt_number: '199' });
  eq(jp.own, [{ lang: 'ja', set: 'SV2a', number: '201', ptcg: false }]);
  eq(jp.alt.map((a) => [a.lang, a.set, a.number, a.ptcg]), [['it', 'sv03.5', '199', false], ['en', 'sv03.5', '199', true]]);
  // carta italiana: l'inglese della stessa carta è l'altra versione (deciso con Mattia), poi la giapponese
  const it = photoPlan({ language: 'IT', tcgdex_set: 'sv03.5', card_number: '199', alt_set: 'SV2a', alt_number: '201' });
  eq(it.own, [{ lang: 'it', set: 'sv03.5', number: '199', ptcg: false }]);
  eq(it.alt.map((a) => [a.lang, a.set, a.number, Boolean(a.same)]), [['en', 'sv03.5', '199', true], ['ja', 'SV2a', '201', false]]);
  eq(photoPlan({ language: 'EN', tcgdex_set: 'svp', card_number: '203' }).own[0].ptcg, true, 'inglese: anche pokemontcg.io');
  eq(photoPlan({ language: 'EN', tcgdex_set: 'svp', card_number: '203' }).alt[0].lang, 'it');
  eq(photoPlan({ language: 'JP', card_number: '1' }), { own: [], alt: [] }, 'senza espansioni scelte');
});

test('TCG foto da mostrare: scelta se c\'è, altrimenti la prima; foto nuove solo dopo il primo controllo', () => {
  eq(shownSource({ own: true, alt: true, url: false }, null), 'own');
  eq(shownSource({ own: false, alt: true, url: true }, null), 'alt');
  eq(shownSource({ own: true, alt: true, url: true }, 'url'), 'url');
  eq(shownSource({ own: true, alt: false, url: false }, 'alt'), 'own', 'scelta non disponibile: la prima che c\'è');
  eq(shownSource({ own: false, alt: false, url: false }, null), null);
  eq(shownSource({ own: false, pokeos: true, alt: true, url: false }, null), 'pokeos', 'pokeos prima dell\'altra versione');
  eq(saveOrder({ own: true, pokeos: false, alt: true, url: true }, 'url'), ['url', 'own', 'alt'], 'per salvare: la mostrata, poi le altre');
  eq(saveOrder({ own: false }, null), []);
  eq(newSources({ own: true, alt: true }, null), [], 'prima volta: nessun avviso');
  eq(newSources({ own: true, alt: true }, 'alt'), ['own']);
  eq(newSources({ own: false, alt: true, url: true }, ''), ['alt'], 'l\'indirizzo non è mai nuovo');
  eq(seenAfter({ own: false, alt: true }, 'own'), 'own,alt', 'una foto sparita resta vista');
  eq(seenAfter({ own: false, alt: false }, null), '');
});

test('TCG indirizzo della foto ed elenco delle espansioni', () => {
  eq(validUrl(' https://example.com/a.jpg '), 'https://example.com/a.jpg');
  eq([validUrl('javascript:alert(1)'), validUrl('ftp://x/y'), validUrl('non un indirizzo'), validUrl('')], [null, null, null, null]);
  const sets = mergeSetLists([
    [{ id: 'sv03', name: 'Ossidiana Infuocata', cardCount: { official: 197 } }, { id: 'sv03.5', name: '151', cardCount: { official: 165 } }],
    [{ id: 'sv03', name: 'Obsidian Flames', cardCount: { official: 197 } }, { id: 'svp', name: 'SVP Black Star Promos', cardCount: { official: null } }]]);
  eq(sets.map((s) => s.id), ['svp', 'sv03.5', 'sv03'], 'le più recenti prima');
  eq(sets.find((s) => s.id === 'sv03').names, ['Ossidiana Infuocata', 'Obsidian Flames']);
  ok(matchSet(sets.find((s) => s.id === 'sv03'), 'obsidian'));
  ok(matchSet(sets.find((s) => s.id === 'sv03.5'), 'sv03.5'));
  ok(!matchSet(sets.find((s) => s.id === 'sv03.5'), 'ossidiana'));
});

test('TCG nome inglese delle carte giapponesi: specie dal Pokédex, parti latine copiate', () => {
  eq(westName('リザードンex', 'Charizard'), 'Charizard ex');
  eq(westName('ロケット団のソーナンス', 'Wobbuffet'), 'Team Rocket\'s Wobbuffet');
  eq(westName('メガリザードンXex', 'Charizard'), 'Mega Charizard X ex');
  eq(westName('ピカチュウVMAX', 'Pikachu'), 'Pikachu VMAX');
  eq(westName('ピカチュウ', 'Pikachu'), 'Pikachu');
  eq(westName('ナンジャモ', null), null, 'allenatori: niente specie');
  eq(speciesFrom(['Charizard ex', 'Charizard', 'Charizard', 'Charizard V']), 'Charizard');
  eq(speciesFrom(['Mew ex', 'Mew']), 'Mew', 'a parità il più corto');
  eq(speciesFrom([]), null);
  eq([JP_SETS.SV2a, JP_SETS.SV10, JP_SETS.S12a], ['Pokémon Card 151', 'Glory of Team Rocket', 'VSTAR Universe']);
});

test('TCG versione occidentale dai dati di gioco: illustratore, PS, attacchi, Pokédex; allenatori dai numeri dell\'effetto', () => {
  const sig = (o) => cardSig({ category: 'Pokemon', illustrator: 'miki kudo', hp: 330, dexId: [6], attacks: [{ damage: '60+' }, { damage: 330 }], rarity: 'Special illustration rare', ...o });
  const jp = sig({ id: 'SV2a-201', localId: '201', name: 'リザードンex' });
  const a = sig({ id: 'sv03.5-199', localId: '199', name: 'Charizard ex' });
  const b = sig({ id: 'sv03.5-006', localId: '006', name: 'Charizard ex', illustrator: 'PLANETA Mochizuki', rarity: 'Double rare' });
  const c = sig({ id: 'svp-999', localId: '999', name: 'Charizard ex', hp: 320 });
  ok(sameCard(jp, a) && !sameCard(jp, b) && !sameCard(jp, c));
  eq(pickWestern(jp, [b, c, a]).best.id, 'sv03.5-199');
  ok(pickWestern(jp, [b, c, a]).sure);
  // stessa carta ristampata: sicura, vince la prima espansione uscita
  const r = pickWestern(jp, [sig({ id: 'svp-1', localId: '1', name: 'Charizard ex' }), a], { order: ['sv03.5', 'svp'] });
  ok(r.sure && r.best.id === 'sv03.5-199');
  // allenatori: tipo e numeri dell'effetto (cifre a larghezza piena comprese), poi la rarità
  const t = (o) => cardSig({ category: 'Trainer', trainerType: 'Supporter', illustrator: 'Akira Komayama', ...o });
  const kaede = t({ id: 'SV1V-097', localId: '097', name: 'カエデ', effect: '山札を８枚引く。', rarity: 'Ultra Rare' });
  const katy = t({ id: 'sv01-177', localId: '177', name: 'Katy', effect: 'Draw 8 cards.', rarity: 'Uncommon' });
  const katyFa = t({ id: 'sv01-237', localId: '237', name: 'Katy', effect: 'Draw 8 cards.', rarity: 'Ultra Rare' });
  const larry = t({ id: 'sv04-165', localId: '165', name: 'Larry', effect: 'Look at 2 cards.', rarity: 'Common' });
  const k = pickWestern(kaede, [katy, larry, katyFa]);
  eq([k.best.id, k.sure, k.matches.length], ['sv01-237', true, 2]);
  // due carte diverse ugualmente possibili: da scegliere a mano
  const x = pickWestern(kaede, [t({ id: 'sv01-1', localId: '1', name: 'Uno', effect: '8' }), t({ id: 'sv01-2', localId: '2', name: 'Due', effect: '8' })]);
  eq([x.sure, x.matches.length], [false, 2]);
  eq(pickWestern(jp, [b]).best, null);
});

test('TCG versione occidentale: stessa epoca, posizione nel set (normale, full art, oro), espansione gemella', () => {
  const p = (o) => cardSig({ category: 'Pokemon', illustrator: 'Mitsuhiro Arita', hp: 180, dexId: [151], attacks: [{ damage: 120 }], regulationMark: 'G', ...o });
  const jp = p({ id: 'SV2a-208', localId: '208', name: 'ミュウex', rarity: 'Ultra Rare' });
  const cands = [p({ id: 'sv03.5-151', localId: '151', name: 'Mew ex', rarity: 'Double rare' }),
                 p({ id: 'sv03.5-193', localId: '193', name: 'Mew ex', rarity: 'Special illustration rare' }),
                 p({ id: 'sv03.5-205', localId: '205', name: 'Mew ex', rarity: 'Hyper rare' })];
  const official = new Map([['sv03.5', 165]]);
  eq(pickWestern(jp, cands, { official, jpPos: 208 / 165 }).best.id, 'sv03.5-205', 'oro con oro');
  // carta di un'altra epoca (senza segno G): proposta ma mai sicura
  const old = pickWestern(jp, [p({ id: 'xy7-1', localId: '1', name: 'Mew ex', regulationMark: undefined })]);
  eq([old.best.id, old.sure], ['xy7-1', false]);
  // allenatori diversi dello stesso illustratore: sicura solo con l'espansione gemella
  const t = (o) => cardSig({ category: 'Trainer', trainerType: 'Supporter', illustrator: 'hncl', regulationMark: 'G', rarity: 'Uncommon', ...o });
  const jt = t({ id: 'SV2a-162', localId: '162', name: 'サカキのカリスマ', effect: '1' });
  const list = [t({ id: 'sv04-171', localId: '171', name: 'Professor Turo\'s Scenario' }), t({ id: 'sv03.5-161', localId: '161', name: 'Giovanni\'s Charisma' })];
  eq(pickWestern(jt, list).sure, false);
  const g = pickWestern(jt, list, { affinity: 'sv03.5' });
  eq([g.best.id, g.sure], ['sv03.5-161', true]);
});

test('TCG ricerca delle espansioni: codice uguale per primo (M-P tra tante con «m» e «p»)', () => {
  const s = (id, name) => ({ id, name, names: [name], official: null });
  const many = Array.from({ length: 80 }, (_, i) => s(`X${i}`, `Mega Expansion Pack ${i}`));
  const list = [...many, s('MP1', 'Mega Pack'), s('M-P', 'MEGA Promo Cards')];
  eq(rankSets(list, 'M-P')[0].id, 'M-P');
  eq(rankSets(list, 'mp')[0].id, 'M-P');
  eq(rankSets(list, 'mp').slice(0, 2).map((x) => x.id), ['M-P', 'MP1']);
  eq(rankSets(list, 'mega promo')[0].id, 'M-P');
  eq(rankSets([s('sv03', 'Obsidian Flames'), s('sv03.5', '151')], 'sv03.5')[0].id, 'sv03.5');
});

test('TCG foto nuove: l\'altra versione conta per lingua (arriva l\'inglese al posto della giapponese)', () => {
  const seen = seenAfter({ own: false, alt: true }, null, 'ja');
  eq(seen, 'alt:ja');
  eq(newSources({ own: false, alt: true }, seen, 'ja'), [], 'stessa foto: niente avviso');
  eq(newSources({ own: false, alt: true }, seen, 'en'), ['alt'], 'inglese al posto della giapponese');
  eq(seenAfter({ own: true, alt: true }, seen, 'en'), 'own,alt:en,alt:ja');
  eq(newSources({ own: false, alt: true }, 'alt:en,alt:ja', 'ja'), [], 'l\'inglese sparita per la rete: la giapponese era già vista');
  eq(newSources({ own: false, alt: true }, 'alt', 'en'), [], '«alt» delle righe vecchie vale per tutte');
});

test('TCG versione giapponese di una carta occidentale: senza segno di regolamento non è un\'altra epoca', () => {
  const p = (o) => cardSig({ category: 'Pokemon', illustrator: 'Saboteri', hp: 80, dexId: [4], attacks: [{ damage: 30 }], rarity: 'Promo', ...o });
  const mep = p({ id: 'mep-038', localId: '038', name: 'Charmander', regulationMark: 'J' });
  const mp = p({ id: 'M-P-102', localId: '102', name: 'ヒトカゲ' });
  eq(pickWestern(mep, [mp]).sure, false, 'di base senza segno vale un\'altra epoca');
  const r = pickWestern(mep, [mp], { looseReg: true });
  eq([r.best.id, r.sure], ['M-P-102', true]);
  // con una candidata dello stesso segno, quella viene prima
  const j = p({ id: 'M2-010', localId: '010', name: 'ヒトカゲ', regulationMark: 'J' });
  eq(pickWestern(mep, [mp, j], { looseReg: true }).best.id, 'M2-010');
});

test('TCG versione giapponese: nomi giapponesi diversi non sono la stessa carta (i tre fossili di 151)', () => {
  const f = (o) => cardSig({ category: 'Trainer', trainerType: 'Item', illustrator: 'AYUMI ODASHIMA', rarity: 'Common', regulationMark: 'G', ...o });
  const dome = f({ id: 'sv03.5-152', localId: '152', name: 'Antique Dome Fossil', effect: '60 HP' });
  const list = [f({ id: 'SV2a-154', localId: '154', name: '古びたかいの化石', effect: 'HP60' }),
                f({ id: 'SV2a-155', localId: '155', name: '古びたこうらの化石', effect: 'HP60' }),
                f({ id: 'SV2a-156', localId: '156', name: '古びたひみつのコハク', effect: 'HP60' })];
  const r = pickWestern(dome, list, { looseReg: true, affinity: 'SV2a' });
  eq([r.sure, r.matches.length], [false, 3]);
  // ristampe con lo stesso nome giapponese: sicura
  const p = (o) => cardSig({ category: 'Pokemon', illustrator: '5ban Graphics', hp: 330, attacks: [{ damage: '180+' }], rarity: 'Double rare', regulationMark: 'G', ...o });
  const obf = p({ id: 'sv03-125', localId: '125', name: 'Charizard ex', dexId: [6] });
  const two = [p({ id: 'SV4a-115', localId: '115', name: 'リザードンex', dexId: [6] }), p({ id: 'SV3-066', localId: '066', name: 'リザードンex' })];
  const g = pickWestern(obf, two, { looseReg: true, affinity: 'SV3' });
  eq([g.best.id, g.sure], ['SV3-066', true]);
});

test('TCG altra versione di ripiego: carta giapponese vecchia senza illustratore, solo da scegliere', () => {
  const en = cardSig({ id: 'neo3-65', localId: '65', name: 'Shining Gyarados', category: 'Pokemon', illustrator: 'Ken Sugimori', hp: 100, dexId: [130], attacks: [{ damage: '30+' }, { damage: '50' }] });
  const jp = cardSig({ id: 'neo3-023', localId: '023', name: '輝くギャラドス', category: 'Pokemon', hp: 100, dexId: [130], attacks: [{}, { damage: '50' }] });
  const other = cardSig({ id: 'SV2a-130', localId: '130', name: 'ギャラドス', category: 'Pokemon', illustrator: 'Someone', hp: 100, dexId: [130] });
  eq(pickWestern(en, [jp, other]).matches.length, 0, 'l\'abbinamento normale non la trova');
  eq(looseMatches(en, [jp, other]).map((e) => e.id), ['neo3-023'], 'con l\'illustratore sono carte diverse');
  eq(looseMatches({ ...en, category: 'Trainer' }, [jp]), []);
});

test('TCG nomi inglesi delle carte giapponesi dal dizionario delle specie', () => {
  eq(jpEnglishName('リザードンex', JP_SPECIES), 'Charizard ex');
  eq(jpEnglishName('メガリザードンXex', JP_SPECIES), 'Mega Charizard X ex');
  eq(jpEnglishName('ロケット団のソーナンス', JP_SPECIES), 'Team Rocket\'s Wobbuffet');
  eq(jpEnglishName('輝くギャラドス', JP_SPECIES), 'Shining Gyarados');
  eq(jpEnglishName('ミュウツー', JP_SPECIES), 'Mewtwo', 'la specie più lunga: Mewtwo, non Mew');
  eq(jpEnglishName('ガラルニャース', JP_SPECIES), 'Galarian Meowth');
  eq(jpEnglishName('ヒトカゲ', JP_SPECIES), 'Charmander');
  eq(jpEnglishName('ポケモンいれかえ', JP_SPECIES), null, 'allenatore');
  eq(JP_SPECIES.length >= 1025, true);
});

test('TCG elenco delle carte di un\'espansione: nome inglese, originale, solo inglese, ricerca', () => {
  const it = [['1', 'img1', 'Bulbasaur'], ['49', null, 'Gyarados di Misty']];
  const en = [['1', 'e1', 'Bulbasaur'], ['49', 'e49', 'Misty\'s Gyarados']];
  eq(cardRows(it, en).map((r) => [r.localId, r.name, r.orig, r.only]), [['1', 'Bulbasaur', null, false], ['49', 'Misty\'s Gyarados', 'Gyarados di Misty', false]]);
  const neo = cardRows([], [['65', 'g', 'Shining Gyarados']]);
  eq([neo[0].name, neo[0].only, neo[0].image], ['Shining Gyarados', true, 'g']);
  const jp = cardRows([['201', null, 'リザードンex'], ['209', null, 'ポケモンいれかえ']], null, (n) => jpEnglishName(n, JP_SPECIES));
  eq(jp.map((r) => [r.name, r.orig]), [['Charizard ex', 'リザードンex'], ['ポケモンいれかえ', null]]);
  const rows = cardRows([['001', null, 'Pikachu'], ['010', null, 'Raichu'], ['100', null, 'Pichu']], null, (n) => n);
  eq(rows.filter((r) => matchCardRow(r, '1')).map((r) => r.localId), ['001', '010', '100']);
  eq(rows.filter((r) => matchCardRow(r, '10')).map((r) => r.localId), ['010', '100']);
  eq(rows.filter((r) => matchCardRow(r, '100/198')).map((r) => r.localId), ['100']);
  eq(rows.filter((r) => matchCardRow(r, 'rai')).map((r) => r.localId), ['010']);
  eq(jp.filter((r) => matchCardRow(r, 'charizard')).length, 1);
});

test('TCG raccoglitore: gruppi per espansione e lingua, nell\'ordine delle espansioni', () => {
  const c = (set_name, language, card_number, condition = 'NM') => ({ set_name, language, card_number, condition, card_name: 'x', set_code: set_name[0] });
  const cards = [c('Beta', 'JP', '2'), c('Alfa', 'IT', '10'), c('Alfa', 'JP', '1'), c('Alfa', 'IT', '2'), c('Beta', 'IT', '1')];
  const g = groupCards(cards, ['Beta', 'Alfa']);
  eq(g.map((x) => x.key), ['Beta|IT', 'Beta|JP', 'Alfa|IT', 'Alfa|JP']);
  eq(g[2].cards.map((x) => x.card_number), ['2', '10']);
  eq(g[0].set_code, 'B');
});

test('TCG stato della carta: vuoto = Owned; stati da mostrare dal browser, non validi = tutti', () => {
  eq([statusOf({}), statusOf({ status: 'wish' }), statusOf({ status: 'boh' })], ['owned', 'wish', 'owned']);
  eq([...parseStatuses('["wish"]')], ['wish']);
  eq([...parseStatuses('[]')], [], 'tutti spenti');
  eq([...parseStatuses(null)], ['owned', 'delivering', 'wish']);
  eq([...parseStatuses('["wish","x"]')], ['wish']);
  ok(matchCard({ set_name: 'A', card_name: 'B', status: 'wish' }, 'wish'), 'si cerca anche lo stato');
});

test('TCG gradate: voto da 1 a 10 con un decimale, mostrato senza «,0»', () => {
  eq(['8', '8,5', '8.5', '10', '1', '0,5', '10,5', '8,25', 'abc', ''].map(parseGrade), [8, 8.5, 8.5, 10, 1, null, null, null, null, null]);
  eq([8, 8.5, '9.0', 10, null].map(formatGrade), ['8', '8,5', '9', '10', '']);
  ok(matchCard({ set_name: 'A', card_name: 'B', grader: 'PSA', grade: 9.5 }, 'psa 9,5'), 'si cercano casa e voto');
});

test('TCG gradate: ordine carta per carta, spostamenti tra le sole visibili', () => {
  const cards = [{ id: 'a', sort_order: 2 }, { id: 'b', sort_order: 1 }, { id: 'c', sort_order: null, created_at: '2026-02' },
    { id: 'd', sort_order: null, created_at: '2026-01' }];
  eq(sortGraded(cards).map((c) => c.id), ['b', 'a', 'd', 'c']);
  eq(mergeOrder(['b', 'a', 'd', 'c'], ['c', 'b']), ['c', 'a', 'd', 'b'], 'a e d nascoste restano al loro posto');
  eq(sortOrderChanges(['b', 'a', 'd', 'c'], cards), [{ id: 'd', sort_order: 3 }, { id: 'c', sort_order: 4 }]);
});

test('TCG gradate: controlli di casa e voto al posto delle condizioni', () => {
  const base = { set_name: 'A', card_name: 'B', number: '4/102', language: 'EN', tcgdex_set: 'base1' };
  const r = validateCard({ ...base, grader: 'PSA', grade: '9,5', cert_number: ' 42955796 ' }, { graded: true });
  eq(r.errors, []);
  eq([r.row.grader, r.row.grade, r.row.cert_number, 'condition' in r.row], ['PSA', 9.5, '42955796', false]);
  eq(validateCard({ ...base, grader: 'PSA', grade: '9' }, { graded: true }).row.cert_number, null, 'codice facoltativo');
  ok(matchCard({ set_name: 'A', card_name: 'B', cert_number: '42955796' }, '4295'), 'si cerca anche il codice');
  eq(validateCard({ ...base, grader: 'XYZ', grade: '11' }, { graded: true }).errors.length, 2);
});

test('TCG gradate: dicitura del voto sull\'etichetta', () => {
  eq([gradeName('PSA', 10), gradeName('PSA', 8.5), gradeName('PSA', 1.5), gradeName('BGS', 10), gradeName('BGS', 9.5),
    gradeName('AiGrading', 8.3), gradeName('AiGrading', 7), gradeName('PSA', null)],
  ['GEM MT', 'NM-MT+', 'FR', 'PRISTINE', 'GEM MINT', 'NM-MT', 'NEAR MINT', '']);
  eq(['10', '9.5', '8.5', '4', '1'].map((g) => gradeName('Collect Aura', g)), ['Gem Mint', 'Mint+', 'Near Mint+', 'Average', 'Very Poor']);
  eq(['10', '8.5', '7.5', '6', '6.5', '1'].map((g) => gradeName('GRAAD', g)), ['Gem Mint', 'Near Mint-Mint+', 'Near Mint+', 'Ex-Mt', 'Ex-Mt+', 'PR']);
  eq([gradeName('GRAAD', 8.3), gradeName('PSA', 8.3)], ['Near Mint-Mint', 'NM-MT'], 'decimali non mezzi: il mezzo voto sotto');
});

test('TCG foto da indirizzo: bordo bianco attorno alla carta tolto, al massimo il 12% per lato', () => {
  // foto 50 × 40: carta gialla da x 3 a 46 e da y 2 a 37, il resto bianco
  const img = (w, h, inside) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, card = inside(x, y);
      d.set(card ? [230, 190, 60, 255] : [250, 250, 250, 255], i);
    }
    return d;
  };
  eq(trimBox(img(50, 40, (x, y) => x >= 3 && x < 47 && y >= 2 && y < 38), 50, 40), { x: 4, y: 2, w: 42, h: 36 }, 'più l\'1% per lato');
  eq(trimBox(img(50, 40, () => true), 50, 40), null, 'senza bordo');
  eq(trimBox(img(50, 40, (x, y) => x >= 20 && x < 30 && y >= 15 && y < 25), 50, 40), { x: 7, y: 4, w: 36, h: 32 }, 'mai oltre il 12% (più l\'1%)');
  // stesso bordo, ma nero
  const dark = img(50, 40, (x, y) => x >= 3 && x < 47 && y >= 2 && y < 38);
  for (let i = 0; i < dark.length; i += 4) if (dark[i] === 250) dark.set([8, 8, 8, 255], i);
  eq(trimBox(dark, 50, 40), { x: 4, y: 2, w: 42, h: 36 }, 'bordo nero');
  // carta nera su fondo bianco: il nero della carta resta
  const blackCard = img(50, 40, (x, y) => x >= 3 && x < 47 && y >= 2 && y < 38);
  for (let i = 0; i < blackCard.length; i += 4) if (blackCard[i] === 230) blackCard.set([8, 8, 8, 255], i);
  eq(trimBox(blackCard, 50, 40), { x: 4, y: 2, w: 42, h: 36 }, 'prodotto nero su fondo bianco: si toglie solo il bianco');
});

test('TCG collezioni: gruppi nell\'ordine scelto, anche vuoti; «Senza» in fondo solo con carte', () => {
  const cols = [{ id: 'b', name: 'Base', sort_order: 2 }, { id: 'a', name: 'Arita', sort_order: 1 }, { id: 'z', name: 'Zeta', sort_order: null }];
  eq(sortCollections(cols).map((c) => c.id), ['a', 'b', 'z']);
  const cards = [{ id: 1, collection_id: 'b', sort_order: 2 }, { id: 2, collection_id: 'b', sort_order: 1 }, { id: 3, collection_id: null, sort_order: 3 },
    { id: 4, collection_id: 'sparita', sort_order: 4 }];
  const g = groupGraded(cards, cols);
  eq(g.map((x) => [x.key, x.cards.map((c) => c.id)]), [['a', []], ['b', [2, 1]], ['z', []], ['none', [3, 4]]]);
  eq(groupGraded(cards.slice(0, 2), cols).map((x) => x.key), ['a', 'b', 'z'], 'senza «Senza collezione» se non serve');
  eq([collectionNameError(' ', cols), collectionNameError('arita', cols), collectionNameError('arita', cols, 'a'), collectionNameError('Nuova', cols)],
    ['Scrivi il nome della collezione.', 'Esiste già una collezione «arita».', null, null]);
  ok(matchCard({ set_name: 'A', card_name: 'B', collection_name: 'Charizard' }, 'chari'), 'si cerca anche la collezione');
});
