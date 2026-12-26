// Masterset di TCG (deciso con Mattia): un'espansione in una lingua con tutte le sue carte e le varianti scelte
// (categorie). Regole pure: varianti di TCGdex, categorie, elenco delle carte da generare, modifiche quando cambiano
// le categorie, ordine, ricerca e completamento. Le carte dei masterset non si mescolano con le Raw.

// Tipo di stampa di TCGdex (in inglese o tradotto, come «Normale» e «Olografica» in italiano)
const TYPES = { normal: 'normal', normale: 'normal', holo: 'holo', holofoil: 'holo', olografica: 'holo', reverse: 'reverse',
                'reverse holo': 'reverse', 'reverse holofoil': 'reverse' };
const TYPE_LABEL = { normal: 'Normale', holo: 'Holo', reverse: 'Reverse' };
const FOIL_LABEL = { pokeball: 'Poké Ball', masterball: 'Master Ball' };
const STAMP_LABEL = { '1st-edition': '1ª edizione', '1st edition': '1ª edizione', '1a edizione': '1ª edizione' };

const clean = (s) => String(s ?? '').trim();
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Una variante di TCGdex ({ type, subtype, foil, stamp, size }) in forma comune:
 * { key: variante della carta, cat: categoria (normale e holo insieme = «carta base»), label, badge }.
 * Normale e holo sono la stessa categoria perché in un'espansione una carta è stampata nell'una o nell'altra.
 */
export function normVariant(v) {
  const rawType = clean(v?.type).toLowerCase();
  const type = TYPES[rawType] ?? (rawType || 'normal');
  const subtype = clean(v?.subtype);
  const foil = clean(v?.foil).toLowerCase();
  const stamps = (Array.isArray(v?.stamp) ? v.stamp : v?.stamp ? [v.stamp] : []).map(clean).filter(Boolean);
  const size = /^standard$/i.test(clean(v?.size)) ? '' : clean(v?.size);
  const stamp = stamps.map((s) => STAMP_LABEL[s.toLowerCase()] ?? s).join(' + ');
  const extra = [subtype, stamp, size].filter(Boolean);
  const foilLabel = foil ? (FOIL_LABEL[foil] ?? cap(foil)) : '';
  const base = type === 'normal' || type === 'holo';
  const typeLabel = TYPE_LABEL[type] ?? cap(rawType);
  const label = [typeLabel + (foilLabel ? ' ' + foilLabel : ''), ...extra].join(' · ');
  const catLabel = [base ? 'Carta base' : typeLabel + (foilLabel ? ' ' + foilLabel : ''), ...extra].join(' · ');
  const badge = base ? extra.join(' · ') : [typeLabel === 'Reverse' && foilLabel ? foilLabel : typeLabel + (foilLabel ? ' ' + foilLabel : ''), ...extra].join(' · ');
  // variante e categoria dalla dicitura: TCGdex mette a volte la stessa cosa in campi diversi (timbro o sottotipo)
  return { key: label.toLowerCase(), cat: catLabel.toLowerCase(), label, catLabel, badge };
}

/**
 * Varianti di una carta di TCGdex: da variants_detailed se c'è, altrimenti dalle spunte di variants; almeno la
 * normale. Senza doppioni, nell'ordine di TCGdex (normale, poi reverse…).
 */
export function cardVariants(card) {
  const detailed = Array.isArray(card?.variants_detailed) ? card.variants_detailed : [];
  let list = detailed.map(normVariant);
  if (!list.length) {
    const v = card?.variants ?? {};
    const raw = [];
    if (v.normal) raw.push({ type: 'normal' });
    if (v.holo) raw.push({ type: 'holo' });
    if (v.reverse) raw.push({ type: 'reverse' });
    if (v.firstEdition) raw.push({ type: v.holo && !v.normal ? 'holo' : 'normal', stamp: ['1st-edition'] });
    list = raw.map(normVariant);
  }
  if (!list.length) list = [normVariant({ type: 'normal' })];
  const seen = new Set();
  return list.filter((x) => !seen.has(x.key) && seen.add(x.key));
}

/**
 * Tutte le carte possibili di un masterset: cards = [{ number, name, variants }] nell'ordine dell'espansione.
 * Ogni carta per ogni variante: { card_number, card_name, variant, variant_label, category, sort_order } con
 * sort_order = posizione nell'elenco completo, così le varianti della stessa carta stanno vicine (deciso con
 * Mattia: per numero, con le varianti una accanto all'altra) e una categoria aggiunta dopo va al suo posto.
 */
export function allItems(cards) {
  const out = [];
  for (const c of cards) {
    for (const v of c.variants) {
      out.push({ card_number: String(c.number), card_name: c.name, variant: v.key, variant_label: v.label, badge: v.badge,
                 category: v.cat, category_label: v.catLabel, sort_order: out.length + 1 });
    }
  }
  return out;
}

// Categorie con il numero di carte: [{ cat, label, count }] nell'ordine in cui compaiono (prima la carta base)
export function categoriesOf(items) {
  const map = new Map();
  for (const it of items) {
    const x = map.get(it.category) ?? { cat: it.category, label: it.category_label, count: 0 };
    x.count++;
    map.set(it.category, x);
  }
  return [...map.values()].sort((a, b) => (b.cat.startsWith('carta base') - a.cat.startsWith('carta base')));
}

// Categoria di una variante salvata (stessa regola di normVariant)
export function categoryOfKey(key) {
  const parts = String(key ?? '').split(' · ');
  if (parts[0] === 'normale' || parts[0] === 'holo') parts[0] = 'carta base';
  return parts.join(' · ');
}

/**
 * Cambio delle categorie di un masterset: add = carte delle categorie scelte che mancano, remove = id delle carte
 * di categorie tolte ancora in Wish, kept = carte di categorie tolte che restano perché Owned o Delivering.
 * Le carte tolte a mano di una categoria rimasta non tornano (si aggiungono solo le categorie nuove).
 */
export function categoryChanges(existing, items, before, after) {
  const was = new Set(before), now = new Set(after);
  const have = new Set(existing.map((c) => c.card_number + '\n' + c.variant));
  const add = items.filter((it) => now.has(it.category) && !was.has(it.category) && !have.has(it.card_number + '\n' + it.variant));
  const out = existing.filter((c) => !now.has(categoryOfKey(c.variant)));
  return {
    add,
    remove: out.filter((c) => (c.status ?? 'owned') === 'wish').map((c) => c.id),
    kept: out.filter((c) => (c.status ?? 'owned') !== 'wish'),
  };
}

// Ordine delle carte: quello dell'espansione (sort_order), poi numero
export function sortMaster(cards) {
  return [...cards].sort((a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9)
    || String(a.card_number).localeCompare(String(b.card_number), 'it', { numeric: true }));
}

// Completamento: owned su totale (le Delivering non contano ancora); percentuale intera per difetto
export function progress(cards) {
  const total = cards.length;
  const owned = cards.filter((c) => c.status === 'owned').length;
  const delivering = cards.filter((c) => c.status === 'delivering').length;
  return { total, owned, delivering, pct: total ? Math.floor((owned / total) * 100) : 0 };
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Ricerca: tutte le parole tra numero (anche senza zeri davanti), nome e variante
export function matchMaster(card, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const num = String(card.card_number ?? '');
  const hay = fold([num, num.replace(/^0+(?=\d)/, ''), card.card_name, card.variant_label].join(' '));
  return words.every((w) => hay.includes(w));
}

// Variante breve per lo slot: niente per la stampa normale o holo semplice, «Rev. Poké Ball», «1ª edizione»…
export function badgeOf(label) {
  const parts = String(label ?? '').split(' · ').filter(Boolean);
  if (/^(Normale|Holo)$/.test(parts[0] ?? '')) parts.shift();
  else if (parts.length) parts[0] = parts[0].replace(/^Reverse\b/, 'Rev.');
  return parts.join(' · ');
}

// Foto da pokeos (deciso con Mattia, per le espansioni che TCGdex non ha ancora, come il 30th Celebration
// giapponese): dalla pagina dell'espansione (https://www.pokeos.com/it/tcg/jap/mega/556/celebration-collection)
// si tiene «lingua/numero dell'espansione» (jap/556); null se l'indirizzo non è di pokeos
export function parsePokeosUrl(text) {
  const m = /^https?:\/\/(?:www\.)?pokeos\.com\/(?:[a-z]{2}\/)?tcg\/([a-z]+)\/[^/?#]+\/(\d+)(?:[/?#]|$)/i.exec(String(text ?? '').trim());
  return m ? `${m[1].toLowerCase()}/${m[2]}` : null;
}
// Foto di una carta su pokeos: numero senza zeri davanti (001 -> 1)
export const pokeosImage = (path, number) =>
  `https://s3.pokeos.com/pokeos-uploads/tcg/${path}/${encodeURIComponent(String(number).replace(/^0+(?=.)/, ''))}.webp`;

// Ordine delle foto di una carta del masterset (deciso con Mattia): le reverse prendono per prima la foto di TCGdex
// nella lingua della carta, le altre varianti quella di pokeos, perché TCGdex a volte ha solo la scansione della
// reverse (nel 151 giapponese, SV2a, tutte le carte hanno la Poké Ball) e pokeos ha di solito la stampa normale
export const isReverseVariant = (variant) => /^reverse\b/i.test(String(variant ?? '').trim());
export const masterPhotoOrder = (variant) =>
  (isReverseVariant(variant) ? ['own', 'pokeos', 'alt', 'url'] : ['pokeos', 'own', 'alt', 'url']);
