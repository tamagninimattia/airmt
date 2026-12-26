// TCG, masterset: varianti di TCGdex, categorie, carte da generare, cambio di categorie, ricerca e completamento
import { test, eq, ok } from './runner.js';
import { normVariant, cardVariants, allItems, categoriesOf, categoryOfKey, categoryChanges, sortMaster, progress, matchMaster, badgeOf, parsePokeosUrl, pokeosImage, masterPhotoOrder } from '../js/tcg-master-model.js';

test('Masterset varianti: normale e holo sono la carta base, reverse con il motivo', () => {
  const n = normVariant({ type: 'normal', size: 'standard' });
  eq([n.cat, n.label, n.badge], ['carta base', 'Normale', '']);
  const it = normVariant({ type: 'Olografica', subtype: 'illimitato', size: 'Standard' });
  eq([it.key, it.cat, it.label, it.badge], ['holo · illimitato', 'carta base · illimitato', 'Holo · illimitato', 'illimitato']);
  ok(normVariant({ type: 'Normale', subtype: 'illimitato' }).cat === it.cat, 'normale e holo nella stessa categoria');
  const pb = normVariant({ type: 'reverse', size: 'standard', foil: 'pokeball' });
  eq([pb.cat, pb.label, pb.catLabel, pb.badge], ['reverse poké ball', 'Reverse Poké Ball', 'Reverse Poké Ball', 'Poké Ball']);
  eq(normVariant({ type: 'holo', stamp: ['1st-edition'] }).badge, '1ª edizione');
  eq(normVariant({ type: 'Normale', subtype: 'senza ombra', stamp: ['1a Edizione'] }).catLabel, 'Carta base · senza ombra · 1ª edizione');
  eq(categoryOfKey(it.key), it.cat);
  eq(categoryOfKey(pb.key), pb.cat);
});

test('Masterset varianti di una carta: dettagliate, spunte o almeno la normale, senza doppioni', () => {
  eq(cardVariants({ variants_detailed: [{ type: 'normal' }, { type: 'reverse', foil: 'pokeball' }, { type: 'reverse', foil: 'masterball' }, { type: 'normal' }] }).map((v) => v.label),
    ['Normale', 'Reverse Poké Ball', 'Reverse Master Ball']);
  eq(cardVariants({ variants: { normal: false, holo: true, reverse: true, firstEdition: true } }).map((v) => v.label),
    ['Holo', 'Reverse', 'Holo · 1ª edizione']);
  eq(cardVariants({}).map((v) => v.label), ['Normale']);
});

const CARDS = [
  { number: '001', name: 'Bulbasaur', variants: cardVariants({ variants_detailed: [{ type: 'normal' }, { type: 'reverse', foil: 'pokeball' }, { type: 'reverse', foil: 'masterball' }] }) },
  { number: '002', name: 'Ivysaur', variants: cardVariants({ variants_detailed: [{ type: 'normal' }, { type: 'reverse', foil: 'pokeball' }, { type: 'reverse', foil: 'masterball' }] }) },
  { number: '166', name: 'Bulbasaur', variants: cardVariants({ variants_detailed: [{ type: 'holo' }] }) },
];

test('Masterset carte da generare: varianti vicine, categorie con il numero di carte', () => {
  const items = allItems(CARDS);
  eq(items.map((i) => i.card_number + ' ' + i.variant_label), ['001 Normale', '001 Reverse Poké Ball', '001 Reverse Master Ball',
    '002 Normale', '002 Reverse Poké Ball', '002 Reverse Master Ball', '166 Holo']);
  eq(items.map((i) => i.sort_order), [1, 2, 3, 4, 5, 6, 7]);
  eq(categoriesOf(items).map((c) => `${c.label} ${c.count}`), ['Carta base 3', 'Reverse Poké Ball 2', 'Reverse Master Ball 2']);
});

test('Masterset cambio di categorie: si aggiungono le nuove, si tolgono le Wish, restano Owned e Delivering', () => {
  const items = allItems(CARDS);
  const [base, pb, mb] = categoriesOf(items).map((c) => c.cat);
  const existing = items.filter((i) => i.category !== mb && !(i.card_number === '002' && i.category === base))
    .map((i, k) => ({ id: 'x' + k, card_number: i.card_number, variant: i.variant, status: i.category === pb && i.card_number === '001' ? 'owned' : 'wish' }));
  const ch = categoryChanges(existing, items, [base, pb], [base, mb]);
  eq(ch.add.map((i) => i.card_number + ' ' + i.variant_label), ['001 Reverse Master Ball', '002 Reverse Master Ball'], 'la 002 base tolta a mano non torna');
  eq(ch.remove.length, 1, 'la 002 Poké Ball in Wish');
  eq(ch.kept.map((c) => c.card_number), ['001'], 'la 001 Poké Ball posseduta resta');
});

test('Masterset ordine, ricerca e completamento', () => {
  eq(sortMaster([{ sort_order: 3, card_number: '2' }, { sort_order: 1, card_number: '1' }, { card_number: '9' }]).map((c) => c.card_number), ['1', '2', '9']);
  const c = { card_number: '006', card_name: 'Charizard ex', variant_label: 'Reverse Poké Ball' };
  ok(matchMaster(c, '6 poke') && matchMaster(c, 'charizard 006') && matchMaster(c, '') && !matchMaster(c, 'master'));
  eq(progress([{ status: 'owned' }, { status: 'wish' }, { status: 'delivering' }]), { total: 3, owned: 1, delivering: 1, pct: 33 });
  eq(progress([]).pct, 0);
});

test('Masterset variante breve nello slot', () => {
  eq(badgeOf('Normale'), '');
  eq(badgeOf('Holo · illimitato'), 'illimitato');
  eq(badgeOf('Reverse Poké Ball'), 'Rev. Poké Ball');
  eq(badgeOf('Reverse'), 'Rev.');
  eq(badgeOf('Normale · senza ombra · 1ª edizione'), 'senza ombra · 1ª edizione');
});

test('Masterset categorie: la stessa dicitura in campi diversi è una categoria sola', () => {
  const a = normVariant({ type: 'normal', stamp: ['pre-release'] }), b = normVariant({ type: 'holo', subtype: 'pre-release' });
  eq([a.cat, b.cat], ['carta base · pre-release', 'carta base · pre-release']);
});

test('Masterset foto da pokeos: espansione dall\'indirizzo della pagina, numero senza zeri', () => {
  eq(parsePokeosUrl('https://www.pokeos.com/it/tcg/jap/mega/556/celebration-collection?page=2'), 'jap/556');
  eq(parsePokeosUrl(' https://pokeos.com/tcg/en/sv/123 '), 'en/123');
  eq(parsePokeosUrl('https://www.pokeos.com/it/tcg/jap'), null);
  eq(parsePokeosUrl('https://example.com/tcg/jap/mega/556/x'), null);
  eq(pokeosImage('jap/556', '001'), 'https://s3.pokeos.com/pokeos-uploads/tcg/jap/556/1.webp');
  eq(pokeosImage('jap/556', 'G'), 'https://s3.pokeos.com/pokeos-uploads/tcg/jap/556/G.webp');
  eq(pokeosImage('jap/556', '000'), 'https://s3.pokeos.com/pokeos-uploads/tcg/jap/556/0.webp');
  // ordine delle foto: reverse prima TCGdex, le altre varianti prima pokeos
  eq(masterPhotoOrder('reverse poké ball').join(), 'own,pokeos,alt,url');
  eq(masterPhotoOrder('Reverse Master Ball · 1ª edizione')[0], 'own');
  eq(masterPhotoOrder('normale').join(), 'pokeos,own,alt,url');
  eq(masterPhotoOrder('holo · 1ª edizione')[0], 'pokeos');
  eq(masterPhotoOrder(null)[0], 'pokeos');
});
