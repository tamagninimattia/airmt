// TCG, carte singole raw (deciso con Mattia): regole pure di condizioni, lingue, numero della carta,
// controlli, ordinamento e ricerca. Provate in tests/tcg.test.js.

// Condizioni dalla migliore alla peggiore; il badge ha il colore della sigla (css: .cond-XX)
export const CONDITIONS = [
  { code: 'MT', label: 'Mint' },
  { code: 'NM', label: 'Near Mint' },
  { code: 'EX', label: 'Excellent' },
  { code: 'GD', label: 'Good' },
  { code: 'LP', label: 'Light Played' },
  { code: 'PL', label: 'Played' },
  { code: 'PO', label: 'Poor' }
];
export const conditionLabel = (code) => CONDITIONS.find((c) => c.code === code)?.label ?? code;

export const LANGUAGES = [
  { code: 'IT', label: 'Italiano' },
  { code: 'EN', label: 'Inglese' },
  { code: 'JP', label: 'Giapponese' },
  { code: 'FR', label: 'Francese' },
  { code: 'DE', label: 'Tedesco' },
  { code: 'ES', label: 'Spagnolo' },
  { code: 'PT', label: 'Portoghese' },
  { code: 'KO', label: 'Coreano' },
  { code: 'ZH', label: 'Cinese' }
];
export const languageLabel = (code) => LANGUAGES.find((l) => l.code === code)?.label ?? code;

/**
 * Numero della carta scritto come «103/120» (numero / carte del set) o solo «103»; anche con lettere,
 * come «TG05/TG30» o «SWSH001». Restituisce { number, total, error }: total null se non c'è.
 * Un numero oltre il totale (135/120) è valido: è una fuori serie.
 */
export function parseNumber(text) {
  const s = String(text ?? '').replace(/\s+/g, '');
  if (!s) return { number: null, total: null, error: 'Scrivi il numero della carta, come 103/120.' };
  const parts = s.split('/');
  if (parts.length > 2 || parts.some((p) => !p) || parts.some((p) => !/^[0-9A-Za-z-]+$/.test(p))) {
    return { number: null, total: null, error: 'Numero non valido: scrivilo come 103/120 (oppure solo 103).' };
  }
  return { number: parts[0].toUpperCase(), total: parts[1]?.toUpperCase() ?? null, error: null };
}

export const formatNumber = (card) => (card.set_total ? `${card.card_number}/${card.set_total}` : card.card_number);

// Fuori serie: numero oltre il totale del set (solo se sono entrambi numeri)
export function isSecret(card) {
  const n = Number(card.card_number), t = Number(card.set_total);
  return Number.isFinite(n) && Number.isFinite(t) && t > 0 && n > t;
}

// Controlli prima del salvataggio: { errors, row } con la riga da salvare
export function validateCard(input) {
  const errors = [];
  const text = (v) => String(v ?? '').trim();
  const setName = text(input.set_name), cardName = text(input.card_name);
  if (!setName) errors.push('Scrivi il nome dell\'espansione.');
  if (!cardName) errors.push('Scrivi il nome della carta.');
  const num = parseNumber(input.number);
  if (num.error) errors.push(num.error);
  if (!LANGUAGES.some((l) => l.code === input.language)) errors.push('Scegli la lingua.');
  if (!CONDITIONS.some((c) => c.code === input.condition)) errors.push('Scegli le condizioni.');
  return {
    errors,
    row: { set_name: setName, set_code: text(input.set_code).toUpperCase() || null, card_number: num.number,
           set_total: num.total, card_name: cardName, language: input.language, condition: input.condition }
  };
}

// Ordine dell'elenco (deciso con Mattia): espansioni nell'ordine scelto trascinandole (setNames: nomi in
// ordine; quelle che non ci sono vanno in fondo, in ordine alfabetico), poi numero della carta dalla prima
// all'ultima (naturale: 2 prima di 10, le fuori serie dopo, «TG05» dopo i numeri), lingua, condizioni
const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'it', { numeric: true, sensitivity: 'base' });
export function sortCards(cards, setNames = []) {
  const rank = (c) => CONDITIONS.findIndex((x) => x.code === c);
  const pos = new Map(setNames.map((n, i) => [n, i]));
  const setRank = (n) => pos.get(n) ?? Infinity;
  return [...cards].sort((a, b) => (setRank(a.set_name) - setRank(b.set_name) || 0) || natural(a.set_name, b.set_name)
    || natural(a.card_number, b.card_number) || natural(a.language, b.language) || rank(a.condition) - rank(b.condition)
    || natural(a.card_name, b.card_name));
}

/**
 * Espansioni della collezione nell'ordine scelto: saved = righe di tcg_set_order { set_name, sort_order }.
 * Quelle senza posizione vanno in fondo, in ordine alfabetico; le posizioni di espansioni non più usate
 * si ignorano. Ogni voce: { set_name, code (il più usato), count }.
 */
export function setOrder(cards, saved = []) {
  const sets = new Map();
  for (const c of cards) {
    if (!sets.has(c.set_name)) sets.set(c.set_name, { set_name: c.set_name, codes: new Map(), count: 0 });
    const s = sets.get(c.set_name);
    s.count++;
    if (c.set_code) s.codes.set(c.set_code, (s.codes.get(c.set_code) ?? 0) + 1);
  }
  const pos = new Map(saved.map((r) => [r.set_name, Number(r.sort_order)]));
  return [...sets.values()]
    .sort((a, b) => ((pos.get(a.set_name) ?? Infinity) - (pos.get(b.set_name) ?? Infinity) || 0) || natural(a.set_name, b.set_name))
    .map((s) => ({ set_name: s.set_name, count: s.count, code: [...s.codes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null }));
}

// Righe da salvare in tcg_set_order dopo un riordino: posizioni 1, 2, 3, … solo dove cambiano
export function setOrderChanges(names, saved = []) {
  const pos = new Map(saved.map((r) => [r.set_name, Number(r.sort_order)]));
  return names.map((set_name, i) => ({ set_name, sort_order: i + 1 })).filter((r) => pos.get(r.set_name) !== r.sort_order);
}

// Ricerca: tutte le parole, senza badare a maiuscole e accenti, su espansione, codice, numero, nome,
// lingua e condizioni
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function matchCard(card, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plain([card.set_name, card.set_code, formatNumber(card), card.card_name, card.language,
    languageLabel(card.language), card.condition, conditionLabel(card.condition)].join(' '));
  return words.every((w) => hay.includes(w));
}

// Espansioni già usate, per completare il modulo: nome → { code, total } (i più recenti vincono)
export function knownSets(cards) {
  const out = new Map();
  for (const c of [...cards].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))) {
    const prev = out.get(c.set_name) ?? {};
    out.set(c.set_name, { code: c.set_code || prev.code || null, total: c.set_total || prev.total || null });
  }
  return out;
}

// ---------------------------------------------------------------------
// Importazione da Excel (deciso con Mattia): file di esempio da compilare e lettura delle righe
// ---------------------------------------------------------------------

// Colonne del file, nell'ordine del file di esempio
export const IMPORT_COLUMNS = ['Espansione', 'Codice', 'Numero', 'Carta', 'Lingua', 'Condizioni'];
export const IMPORT_EXAMPLE = [
  ['Evoluzioni Prismatiche', 'PRE', '135/131', 'Umbreon ex', 'IT', 'NM'],
  ['Evoluzioni Prismatiche', 'PRE', '20/131', 'Eevee', 'Italiano', 'LP'],
  ['Pokémon 151', 'MEW', '199/165', 'Charizard ex', 'JP', 'Mint']
];

// Intestazioni accettate (senza maiuscole, accenti e spazi in più)
const HEADERS = {
  set_name: ['espansione', 'nome espansione', 'set', 'nome set'],
  set_code: ['codice', 'codice espansione', 'codice set', 'sigla'],
  number: ['numero', 'numero carta', 'n', 'n.', 'num', 'num.'],
  card_name: ['carta', 'nome carta', 'nome'],
  language: ['lingua'],
  condition: ['condizioni', 'condizione', 'stato']
};
const key = (s) => plain(s).replace(/\s+/g, ' ').trim();

// Lingua scritta come sigla (IT), in italiano (Italiano) o in inglese (English) -> sigla; null se sconosciuta
const LANG_EN = { english: 'EN', italian: 'IT', japanese: 'JP', french: 'FR', german: 'DE', spanish: 'ES',
                  portuguese: 'PT', korean: 'KO', chinese: 'ZH', ja: 'JP', jpn: 'JP', eng: 'EN', ita: 'IT' };
export function readLanguage(text) {
  const k = key(text);
  if (!k) return null;
  return LANGUAGES.find((l) => key(l.code) === k || key(l.label) === k)?.code ?? LANG_EN[k] ?? null;
}

// Condizioni scritte come sigla (NM) o per intero (Near Mint) -> sigla; null se sconosciute
export function readCondition(text) {
  const k = key(text).replace(/[-_]/g, ' ');
  if (!k) return null;
  return CONDITIONS.find((c) => key(c.code) === k || key(c.label) === k)?.code ?? null;
}

// Una cella del numero: Excel può trasformare «1/12» in una data (1 dicembre) o «25» in un numero
function numberCell(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getDate()}/${v.getMonth() + 1}`;
  return String(v ?? '').trim();
}

/**
 * Righe lette dal file ({ line, cells }, la prima con le intestazioni) -> { error, items }.
 * Ogni item: { line, row, errors, dup }, con row pronta da salvare se errors è vuoto. Senza totale nel numero
 * vale quello dell'espansione già nota (dalle carte salvate o dalle righe prima nel file). dup = copie già
 * in collezione con stessa espansione, numero, lingua e condizioni (le copie si possono avere: solo un avviso).
 */
export function importItems(table, existing = []) {
  if (!table.length) return { error: 'il file è vuoto', items: [] };
  const head = table[0].cells.map(key);
  const col = {};
  for (const [field, names] of Object.entries(HEADERS)) col[field] = head.findIndex((x) => names.includes(x));
  const missing = Object.entries(col).filter(([f, i]) => i < 0 && f !== 'set_code').map(([f]) =>
    IMPORT_COLUMNS[Object.keys(HEADERS).indexOf(f)]);
  if (missing.length) return { error: `mancano le colonne ${missing.join(', ')} (usa il file di esempio)`, items: [] };
  const sets = knownSets(existing);
  const same = (a, b) => key(a.set_name) === key(b.set_name) && key(a.card_number) === key(b.card_number)
    && key(a.set_total) === key(b.set_total) && a.language === b.language && a.condition === b.condition;
  const items = table.slice(1).map(({ line, cells }) => {
    const cell = (f) => (col[f] < 0 ? '' : cells[col[f]] ?? '');
    const errors = [];
    const langText = String(cell('language')).trim(), condText = String(cell('condition')).trim();
    const language = readLanguage(langText), condition = readCondition(condText);
    if (langText && !language) errors.push(`Lingua «${langText}» sconosciuta.`);
    if (condText && !condition) errors.push(`Condizioni «${condText}» sconosciute: usa MT, NM, EX, GD, LP, PL o PO.`);
    const setName = String(cell('set_name')).trim();
    let num = numberCell(cell('number'));
    const known = sets.get(setName);
    if (num && !num.includes('/') && known?.total) num = `${num}/${known.total}`;
    const v = validateCard({ set_name: setName, set_code: String(cell('set_code')).trim() || known?.code || '',
      number: num, card_name: String(cell('card_name')).trim(), language: language ?? '', condition: condition ?? '' });
    // lingua e condizioni sconosciute hanno già il loro messaggio
    for (const e of v.errors) {
      if ((e.startsWith('Scegli la lingua') && langText) || (e.startsWith('Scegli le condizioni') && condText)) continue;
      errors.push(e.replace('Scegli la lingua.', 'Manca la lingua.').replace('Scegli le condizioni.', 'Mancano le condizioni.'));
    }
    if (!errors.length) sets.set(v.row.set_name, { code: v.row.set_code ?? known?.code ?? null, total: v.row.set_total ?? known?.total ?? null });
    return { line, row: v.row, errors, dup: errors.length ? 0 : existing.filter((c) => same(c, v.row)).length };
  });
  return { error: items.length ? null : 'il file non ha righe sotto le intestazioni', items };
}

// ---------------------------------------------------------------------
// Foto delle carte da TCGdex (deciso con Mattia: solo le foto, niente prezzi). Regole pure dell'abbinamento;
// le richieste stanno in js/tcgdex.js.
// ---------------------------------------------------------------------

// Lingua della carta -> lingua di TCGdex. Giapponese, coreano e cinese hanno espansioni proprie
// (identificativo = codice, come SV2a); le altre lingue condividono le espansioni internazionali.
const DEX_LANG = { IT: 'it', EN: 'en', FR: 'fr', DE: 'de', ES: 'es', PT: 'pt', JP: 'ja', KO: 'ko', ZH: 'zh-tw' };
export const dexLang = (language) => DEX_LANG[language] ?? 'en';
export const isAsian = (language) => ['ja', 'ko', 'zh-tw'].includes(dexLang(language));
// Famiglia di espansioni: le carte della stessa espansione e famiglia condividono l'espansione di TCGdex
export const dexFamily = (language) => (isAsian(language) ? dexLang(language) : 'int');

// Nome dell'espansione per il confronto: senza maiuscole, accenti, punteggiatura e «Pokémon» davanti
export function setKey(name) {
  return plain(name).replace(/[^a-z0-9]+/g, ' ').trim().replace(/^pokemon /, '');
}

/**
 * Espansione di TCGdex dal nome (e, per giapponese, coreano e cinese, dal codice uguale all'identificativo).
 * lists: elenchi delle espansioni [{ id, name, cardCount: { official } }] in una o più lingue.
 * A parità di nome vale quella con lo stesso numero di carte del set. null se non si trova.
 */
export function pickSet({ setName, setTotal, code, asian }, lists) {
  const all = new Map();
  for (const list of lists) for (const s of list ?? []) if (!all.has(s.id)) all.set(s.id, s);
  const sets = [...all.values()];
  if (asian && code) {
    const byId = sets.find((s) => s.id.toUpperCase() === String(code).toUpperCase());
    if (byId) return byId.id;
  }
  const k = setKey(setName);
  if (!k) return null;
  // nome uguale in una delle lingue (lo stesso id può comparire con nomi diversi)
  const hits = [...new Set(lists.flatMap((list) => (list ?? []).filter((s) => setKey(s.name) === k).map((s) => s.id)))];
  if (!hits.length) return null;
  const sameTotal = hits.filter((id) => String(all.get(id)?.cardCount?.official ?? '') === String(setTotal ?? ''));
  return (sameTotal[0] ?? hits[0]);
}

// Numero della carta per il confronto: «001», «1» e «01» sono la stessa carta; «GG01» = «GG1»
export function localKey(n) {
  return String(n ?? '').trim().toUpperCase().replace(/^([A-Z-]*)0+(?=\d)/, '$1');
}

// Sotto-espansioni di un'espansione (Galleria Galar swsh12.5gg, Galleria Allenatori swsh10tg):
// stesso identificativo seguito solo da lettere (sv03.5 non è una sotto-espansione di sv03)
export function subsetIds(setId, sets) {
  return (sets ?? []).map((s) => s.id).filter((id) => id !== setId && id.startsWith(setId) && /^[a-z]+$/i.test(id.slice(setId.length)));
}

// Indirizzo della foto di TCGdex: low per le miniature, high per la foto grande
// (le foto di pokemontcg.io sono già un indirizzo .png: high = la versione _hires)
export const dexImage = (base, size = 'low') => (/\.png$/.test(base)
  ? (size === 'high' ? base.replace(/\.png$/, '_hires.png') : base)
  : `${base}/${size}.webp`);

// Nome della carta per il confronto: senza maiuscole, accenti, spazi e trattini («Charizard-ex» = «Charizard ex»)
export const nameKey = (s) => plain(s).replace(/[^a-z0-9]+/g, '');

/**
 * Gemella occidentale di una carta giapponese, coreana o cinese (deciso con Mattia), tra le carte con lo
 * stesso nome dell'espansione occidentale: cands = [{ localId, image }], official = carte del set occidentale.
 * Prima quelle con la foto, poi stessa posizione (fuori serie con fuori serie), poi il numero più vicino.
 * È un'approssimazione: le due espansioni hanno numeri diversi. null se non ce n'è nessuna.
 */
export function pickTwin(card, cands, official) {
  const num = (s) => (/^\d+$/.test(String(s ?? '').trim()) ? Number(s) : null);
  const n = num(card.card_number);
  const secret = isSecret(card);
  const score = (x) => {
    const v = num(x.localId);
    const xSecret = v != null && Number(official) > 0 && v > Number(official);
    return (x.image ? 0 : 1e7) + (xSecret === secret ? 0 : 1e6) + (v == null || n == null ? 5e5 : Math.abs(v - n));
  };
  return [...(cands ?? [])].sort((a, b) => score(a) - score(b))[0] ?? null;
}

// ---------------------------------------------------------------------
// Carta scelta a mano (deciso con Mattia): quando l'abbinamento automatico sbaglia (una promo, una versione
// diversa) si sceglie la carta di TCGdex, salvata in tcg_raw.tcgdex_card come «lingua/id» (en/svp-205)
// ---------------------------------------------------------------------

// «en/svp-205» -> { lang: 'en', id: 'svp-205' }; null se vuoto o non valido
export function parseCardRef(ref) {
  const m = /^([a-z]{2}(?:-[a-z]{2})?)\/(.+)$/.exec(String(ref ?? '').trim());
  return m ? { lang: m[1], id: m[2] } : null;
}
export const cardRef = (lang, id) => `${lang}/${id}`;

// Espansione di una carta di TCGdex dal suo id: tutto prima dell'ultimo trattino (tk-hs-r-2 -> tk-hs-r)
export const setIdOf = (cardId) => String(cardId ?? '').replace(/-[^-]*$/, '');

// Carte del gioco digitale TCG Pocket (espansioni A1, A2b, B1, P-A…): non sono carte fisiche
export const isPocket = (cardId) => /^(?:[AB]\d|P-A)/.test(String(cardId ?? ''));

/**
 * Risultati della ricerca per nome: solo carte fisiche (anche senza foto su TCGdex), le espansioni più recenti prima
 * (setOrderIds = id delle espansioni dalla più vecchia alla più recente, come li dà TCGdex), poi il numero.
 */
export function cardResults(cards, setOrderIds = []) {
  const pos = new Map(setOrderIds.map((id, i) => [id, i]));
  return (cards ?? []).filter((c) => !isPocket(c.id))
    .sort((a, b) => ((pos.get(setIdOf(b.id)) ?? -1) - (pos.get(setIdOf(a.id)) ?? -1)) || natural(a.localId, b.localId));
}

/**
 * Foto della stessa carta su pokemontcg.io (deciso con Mattia), per le carte che TCGdex ha senza foto: solo
 * in inglese, indirizzo ricavato dall'id di TCGdex (sv03.5-199 -> sv3pt5/199, svp-203 -> svp/203,
 * swsh12.5gg-GG70 -> swsh12pt5gg/GG70). Può non esistere: chi la mostra deve gestire l'errore di caricamento.
 */
export function ptcgImage(cardId) {
  const id = String(cardId ?? '');
  const set = setIdOf(id).replace(/^([a-z]+)0+(?=\d)/i, '$1').replace('.5', 'pt5');
  const num = id.slice(setIdOf(id).length + 1).replace(/^0+(?=\d)/, '');
  return set && num ? `https://images.pokemontcg.io/${set}/${num}.png` : null;
}

// pokemontcg.io, per una foto che non ha, risponde 404 ma manda il retro della carta (640 × 892), che il
// browser mostra senza errore: si riconosce dalle misure (le foto vere sono 245 × 342, 733 × 1024, 600 × 825…)
export const isPlaceholder = (img) => /images\.pokemontcg\.io/.test(img?.src ?? '') && img.naturalWidth === 640 && img.naturalHeight === 892;
