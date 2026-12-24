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

// Controlli prima del salvataggio: { errors, row } con la riga da salvare. needDex: l'espansione va scelta
// dall'elenco di TCGdex (nella finestra della carta; l'importazione la cerca da sola e può non trovarla).
// Altra versione facoltativa: espansione e numero insieme (del numero vale la parte prima della barra).
export function validateCard(input, { needDex = false, namesLater = false } = {}) {
  const errors = [];
  const text = (v) => String(v ?? '').trim();
  const setName = text(input.set_name), cardName = text(input.card_name);
  if (needDex && !text(input.tcgdex_set)) errors.push('Scegli l\'espansione dall\'elenco di TCGdex.');
  else if (!setName && !namesLater) errors.push('Scrivi il nome dell\'espansione.');
  if (!cardName && !namesLater) errors.push('Scrivi il nome della carta.');
  const num = parseNumber(input.number);
  if (num.error) errors.push(num.error);
  if (!LANGUAGES.some((l) => l.code === input.language)) errors.push('Scegli la lingua.');
  if (!CONDITIONS.some((c) => c.code === input.condition)) errors.push('Scegli le condizioni.');
  const altSet = text(input.alt_set), altName = text(input.alt_set_name), altText = text(input.alt_number);
  let altNumber = null;
  if (altText) {
    const a = parseNumber(altText);
    if (a.error) errors.push('Altra versione: ' + a.error.charAt(0).toLowerCase() + a.error.slice(1));
    else altNumber = a.number;
    if (!altSet && !altName) errors.push('Scegli l\'espansione dell\'altra versione.');
  } else if (altSet || altName) errors.push('Scrivi il numero dell\'altra versione.');
  return {
    errors,
    row: { set_name: setName, set_code: text(input.set_code).toUpperCase() || null, card_number: num.number,
           set_total: num.total, card_name: cardName, language: input.language, condition: input.condition,
           tcgdex_set: text(input.tcgdex_set) || null, alt_set: altSet || null, alt_set_name: altName || null, alt_number: altNumber }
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
    languageLabel(card.language), card.condition, conditionLabel(card.condition), card.alt_set_name, card.alt_set].join(' '));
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

// Colonne del file, nell'ordine del file di esempio (deciso con Mattia: bastano codice e numero, i nomi in
// inglese si compilano da TCGdex; Espansione e Carta servono solo per correggerli o se il codice manca).
// Le ultime due sono facoltative: altra versione (codice o nome), occidentale per le carte asiatiche e
// giapponese per le altre.
export const IMPORT_COLUMNS = ['Codice', 'Numero', 'Lingua', 'Condizioni', 'Espansione', 'Carta',
  'Codice altra versione', 'Numero altra versione'];
export const IMPORT_EXAMPLE = [
  ['PRE', '135', 'IT', 'NM', '', '', '', ''],
  ['PRE', '20/131', 'Italiano', 'LP', 'Prismatic Evolutions', 'Eevee', '', ''],
  ['SV2a', '201', 'JP', 'Mint', '', '', 'MEW', '199']
];

// Intestazioni accettate (senza maiuscole, accenti e spazi in più)
const HEADERS = {
  set_code: ['codice', 'codice espansione', 'codice set', 'sigla'],
  number: ['numero', 'numero carta', 'n', 'n.', 'num', 'num.'],
  language: ['lingua'],
  condition: ['condizioni', 'condizione', 'stato'],
  set_name: ['espansione', 'nome espansione', 'set', 'nome set'],
  card_name: ['carta', 'nome carta', 'nome'],
  alt_set_name: ['codice altra versione', 'espansione altra versione', 'altra espansione', 'espansione altra'],
  alt_number: ['numero altra versione', 'altro numero', 'numero altra']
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

// Copie già in collezione con stessa espansione, numero, lingua e condizioni
export function dupCount(row, existing = []) {
  const same = (a, b) => (a.tcgdex_set && b.tcgdex_set ? a.tcgdex_set === b.tcgdex_set : key(a.set_name) === key(b.set_name))
    && localKey(a.card_number) === localKey(b.card_number) && a.language === b.language && a.condition === b.condition;
  return existing.filter((c) => same(c, row)).length;
}

/**
 * Righe lette dal file ({ line, cells }, la prima con le intestazioni) -> { error, items }.
 * Ogni item: { line, row, errors, dup }. Servono Numero, Lingua, Condizioni e almeno uno tra Codice ed
 * Espansione; i nomi mancanti (espansione e carta) si compilano dopo da TCGdex (linkImported nella vista),
 * che può aggiungere errori. Senza totale nel numero vale quello dell'espansione già nota (dalle carte salvate
 * o dalle righe prima nel file), altrimenti quello ufficiale di TCGdex. dup = copie già in collezione (solo un avviso).
 */
export function importItems(table, existing = []) {
  if (!table.length) return { error: 'il file è vuoto', items: [] };
  const head = table[0].cells.map(key);
  const col = {};
  for (const [field, names] of Object.entries(HEADERS)) col[field] = head.findIndex((x) => names.includes(x));
  const missing = [['number', 'Numero'], ['language', 'Lingua'], ['condition', 'Condizioni']].filter(([f]) => col[f] < 0).map(([, n]) => n);
  if (col.set_code < 0 && col.set_name < 0) missing.unshift('Codice (o Espansione)');
  if (missing.length) return { error: `mancano le colonne ${missing.join(', ')} (usa il file di esempio)`, items: [] };
  const sets = knownSets(existing);
  const byCode = new Map();
  for (const c of existing) if (c.set_code && c.set_total) byCode.set(key(c.set_code), c.set_total);
  const items = table.slice(1).map(({ line, cells }) => {
    const cell = (f) => (col[f] < 0 ? '' : cells[col[f]] ?? '');
    const errors = [];
    const langText = String(cell('language')).trim(), condText = String(cell('condition')).trim();
    const language = readLanguage(langText), condition = readCondition(condText);
    if (langText && !language) errors.push(`Lingua «${langText}» sconosciuta.`);
    if (condText && !condition) errors.push(`Condizioni «${condText}» sconosciute: usa MT, NM, EX, GD, LP, PL o PO.`);
    const setName = String(cell('set_name')).trim(), setCode = String(cell('set_code')).trim();
    if (!setName && !setCode) errors.push('Manca il codice dell\'espansione.');
    let num = numberCell(cell('number'));
    const known = setName ? sets.get(setName) : null;
    const total = known?.total ?? (setCode ? byCode.get(key(setCode)) : null);
    if (num && !num.includes('/') && total) num = `${num}/${total}`;
    const v = validateCard({ set_name: setName, set_code: setCode || known?.code || '',
      number: num, card_name: String(cell('card_name')).trim(), language: language ?? '', condition: condition ?? '',
      alt_set_name: String(cell('alt_set_name')).trim(), alt_number: numberCell(cell('alt_number')) }, { namesLater: true });
    // lingua e condizioni sconosciute hanno già il loro messaggio
    for (const e of v.errors) {
      if ((e.startsWith('Scegli la lingua') && langText) || (e.startsWith('Scegli le condizioni') && condText)) continue;
      errors.push(e.replace('Scegli la lingua.', 'Manca la lingua.').replace('Scegli le condizioni.', 'Mancano le condizioni.')
        .replace('Scegli l\'espansione dell\'altra versione.', 'Manca il codice dell\'altra versione.'));
    }
    if (!errors.length && setName) sets.set(v.row.set_name, { code: v.row.set_code ?? known?.code ?? null, total: v.row.set_total ?? known?.total ?? null });
    if (!errors.length && setCode && v.row.set_total) byCode.set(key(setCode), v.row.set_total);
    return { line, row: v.row, errors, dup: errors.length ? 0 : dupCount(v.row, existing) };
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

// ---------------------------------------------------------------------
// Foto da mostrare (deciso con Mattia): per ogni carta si sceglie dall'elenco di TCGdex l'espansione nella
// sua lingua (tcgdex_set) e, facoltativa, quella dell'altra versione (alt_set e alt_number: occidentale per
// le carte giapponesi, coreane e cinesi, giapponese per le altre). Le foto possibili sono tre: lingua della
// carta (own), altra versione (alt) e indirizzo scritto a mano (url); photo_choice è quella scelta (vuota =
// la prima disponibile), photo_seen quelle già viste, per avvisare quando ne compare una nuova.
// ---------------------------------------------------------------------

export const PHOTO_SOURCES = ['own', 'alt', 'url'];

// Famiglia dell'altra versione: occidentale ('int') per le carte asiatiche, giapponese per le altre
export const altFamily = (language) => (isAsian(language) ? 'int' : 'ja');

/**
 * Dove cercare le foto di una carta: { own: [tentativi], alt: [tentativi] }, ogni tentativo
 * { lang, set, number, ptcg } in ordine (ptcg: se TCGdex ha la carta senza foto vale quella inglese di
 * pokemontcg.io). Lingua della carta: solo la sua lingua (l'inglese solo per le carte inglesi). Altra
 * versione: per le carte occidentali prima la stessa carta nell'altra lingua occidentale (inglese, o
 * italiano per le inglesi: deciso con Mattia), poi la versione giapponese indicata; per le asiatiche la
 * versione occidentale indicata, in italiano e poi in inglese.
 */
export function photoPlan(card) {
  const lang = dexLang(card.language);
  const own = card.tcgdex_set ? [{ lang, set: card.tcgdex_set, number: card.card_number, ptcg: lang === 'en' }] : [];
  const alt = [];
  if (!isAsian(card.language)) {
    if (card.tcgdex_set) {
      const other = lang === 'en' ? 'it' : 'en';
      alt.push({ lang: other, set: card.tcgdex_set, number: card.card_number, ptcg: other === 'en', same: true });
    }
    if (card.alt_set && card.alt_number) alt.push({ lang: 'ja', set: card.alt_set, number: card.alt_number, ptcg: false });
  } else if (card.alt_set && card.alt_number) {
    alt.push({ lang: 'it', set: card.alt_set, number: card.alt_number, ptcg: false },
             { lang: 'en', set: card.alt_set, number: card.alt_number, ptcg: true });
  }
  return { own, alt };
}

// Foto da mostrare: quella scelta se c'è, altrimenti la prima disponibile (lingua della carta, altra
// versione, indirizzo). avail: { own, alt, url } veri dove la foto c'è. null se non ce n'è nessuna.
export function shownSource(avail, choice) {
  if (choice && avail[choice]) return choice;
  return PHOTO_SOURCES.find((s) => avail[s]) ?? null;
}

// Foto già viste, salvate come testo «own,alt:en» (l'altra versione con la lingua della foto: ja, en, it);
// null = mai controllate. «alt» senza lingua (righe vecchie) vale per qualsiasi altra versione.
export const parseSeen = (text) => (text == null ? null
  : new Set(String(text).split(',').filter((s) => PHOTO_SOURCES.includes(s) || /^alt:[a-z-]+$/.test(s))));
// Segni delle foto disponibili: own e alt:<lingua> (altLang = lingua della foto dell'altra versione)
const seenKeys = (avail, altLang) => [avail.own ? 'own' : null, avail.alt ? (altLang ? `alt:${altLang}` : 'alt') : null].filter(Boolean);
/**
 * Foto comparse dopo l'ultimo controllo (solo lingua della carta e altra versione: l'indirizzo lo scrive Mattia).
 * L'altra versione conta per lingua (deciso con Mattia): se al posto della giapponese arriva l'inglese è nuova.
 */
export function newSources(avail, seenText, altLang = null) {
  const seen = parseSeen(seenText);
  if (!seen) return [];
  return seenKeys(avail, altLang).filter((k) => !seen.has(k) && !(k.startsWith('alt') && seen.has('alt')))
    .map((k) => (k === 'own' ? 'own' : 'alt'));
}
// Testo da salvare dopo il controllo: le foto viste prima più quelle disponibili ora (una foto che sparisce
// per un problema di rete non torna «nuova»)
export function seenAfter(avail, seenText, altLang = null) {
  const seen = parseSeen(seenText) ?? new Set();
  for (const k of seenKeys(avail, altLang)) seen.add(k);
  return [...seen].sort((a, b) => (a === 'own' ? -1 : b === 'own' ? 1 : a.localeCompare(b))).join(',');
}

// Indirizzo della foto scritto a mano: solo http o https
export function validUrl(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

// Elenchi delle espansioni di TCGdex in più lingue uniti per id, dalla più recente: [{ id, name, names, official }]
// (il nome della prima lingua che l'ha; names = tutti i nomi, per la ricerca)
export function mergeSetLists(lists) {
  const out = new Map();
  for (const list of lists) {
    for (const s of list ?? []) {
      const x = out.get(s.id);
      if (x) { if (!x.names.includes(s.name)) x.names.push(s.name); x.official ??= s.cardCount?.official ?? null; }
      else out.set(s.id, { id: s.id, name: s.name, names: [s.name], official: s.cardCount?.official ?? null, at: out.size });
    }
  }
  return [...out.values()].reverse().map(({ at, ...s }) => s);
}

// Ricerca nell'elenco delle espansioni: tutte le parole nel nome (in una delle lingue) o nell'id
export function matchSet(set, query) {
  const words = setKey(query).split(' ').filter(Boolean);
  const hay = setKey([...set.names, set.id, set.code ?? ''].join(' '));
  return words.every((w) => hay.includes(w));
}

/**
 * Espansioni che corrispondono alla ricerca (matchSet), le più vicine per prime: codice uguale (M-P, mp,
 * sv03.5: senza badare a trattini e punti), poi codice che comincia così, poi nome che comincia così, poi
 * le altre nell'ordine dell'elenco. Serve perché «M-P» diventa «m p», che sta in quasi tutti i nomi.
 */
export function rankSets(sets, query) {
  const compact = (s) => plain(s).replace(/[^a-z0-9]/g, '');
  const q = compact(query), k = setKey(query);
  const score = (s) => {
    const ids = [s.id, s.code ?? ''].map(compact).filter(Boolean);
    if (q && ids.includes(q)) return 0;
    if (q && ids.some((x) => x.startsWith(q))) return 1;
    if (k && s.names.some((n) => setKey(n).startsWith(k))) return 2;
    return 3;
  };
  return (sets ?? []).filter((s) => matchSet(s, query) || score(s) < 2)
    .map((s, i) => [score(s), i, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// ---------------------------------------------------------------------
// Nomi in inglese (deciso con Mattia): per le carte giapponesi, coreane e cinesi TCGdex ha solo i nomi nella
// loro lingua; il nome della carta viene dall'altra versione se è indicata, altrimenti dal numero del Pokédex
// ---------------------------------------------------------------------

/**
 * Nome inglese di una carta asiatica dal nome della specie (species, dal numero del Pokédex) e dal nome
 * originale, da cui si copiano le parti in lettere latine: «Mega» davanti, X/Y delle megaevoluzioni e il
 * suffisso (ex, EX, GX, V, VMAX, VSTAR, BREAK), più «Team Rocket's» per le carte del Team Rocket.
 * null senza specie (allenatori, strumenti, energie).
 */
export function westName(jpName, species) {
  if (!species) return null;
  const s = String(jpName ?? '').trim();
  const mega = /^メガ/.test(s);
  const m = /([XY])?\s*(VMAX|VSTAR|V-UNION|GX|EX|ex|V|BREAK|LV\.X)?$/.exec(s);
  return (/^ロケット団の/.test(s) ? 'Team Rocket\'s ' : '') + (mega ? 'Mega ' : '') + species
    + (mega && m?.[1] ? ' ' + m[1] : '') + (m?.[2] ? ' ' + m[2] : '');
}

// Prefissi giapponesi che diventano parole inglesi davanti alla specie (Team Rocket's e Mega li mette westName)
const JP_PREFIXES = [['輝く', 'Shining '], ['ひかる', 'Shining '], ['わるい', 'Dark '], ['ガラル', 'Galarian '],
  ['アローラ', 'Alolan '], ['ヒスイ', 'Hisuian '], ['パルデア', 'Paldean ']];
let speciesIndex = null;
/**
 * Nome inglese di una carta giapponese dal solo nome (per l'elenco delle carte di un'espansione): la specie più
 * lunga contenuta nel nome, tradotta con species ([numero, giapponese, inglese], JP_SPECIES), più prefissi
 * (Shining, Dark, Galarian…) e le parti latine di westName (Mega, X/Y, ex, V, VMAX…). null se non c'è una specie
 * (allenatori, strumenti, energie). Un proprietario diverso dal Team Rocket («エリカの») non si traduce.
 */
export function jpEnglishName(jpName, species) {
  const s = String(jpName ?? '').normalize('NFKC').trim();
  if (!s) return null;
  if (!speciesIndex || speciesIndex.src !== species) {
    speciesIndex = { src: species, list: [...(species ?? [])].sort((a, b) => b[1].length - a[1].length) };
  }
  const hit = speciesIndex.list.find(([, ja]) => s.includes(ja.normalize('NFKC')));
  if (!hit) return null;
  const before = s.slice(0, s.indexOf(hit[1].normalize('NFKC')));
  const prefix = JP_PREFIXES.filter(([p]) => before.includes(p)).map(([, e]) => e).join('');
  return prefix + westName(s, hit[2]);
}

// Nome della specie dalle carte inglesi con lo stesso numero del Pokédex: il nome più frequente, a parità il più corto
export function speciesFrom(names) {
  const count = new Map();
  for (const n of names ?? []) if (n) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? null;
}

// ---------------------------------------------------------------------
// Versione occidentale trovata da sola (deciso con Mattia: per le carte giapponesi bastano codice e numero).
// Una carta giapponese e la sua versione occidentale hanno lo stesso illustratore e gli stessi dati di gioco:
// per i Pokémon PS, danni degli attacchi e numero del Pokédex, per allenatori ed energie il tipo e i numeri
// del testo dell'effetto (8 in «pesca 8 carte»; non l'1, spesso sottinteso). Si confrontano i dati di TCGdex delle due carte.
// ---------------------------------------------------------------------

// Dati di una carta di TCGdex utili al confronto (le cifre a larghezza piena diventano normali)
export function cardSig(c) {
  const nfkc = (s) => String(s ?? '').normalize('NFKC');
  return {
    id: c.id, localId: c.localId, name: c.name, image: c.image ?? null,
    illustrator: c.illustrator ?? null, hp: c.hp ?? null, dexId: c.dexId?.[0] ?? null,
    category: c.category ?? null, trainerType: c.trainerType ?? null, rarity: c.rarity ?? null, reg: c.regulationMark ?? null,
    damages: (c.attacks ?? []).map((a) => nfkc(a.damage).replace(/\s+/g, '').replace(/[×x]/g, '×')).join('|'),
    // un «1» da solo non conta: il giapponese spesso lo sottintende («ベンチポケモンと» = «1 of your Benched»)
    effect: (nfkc(c.effect).match(/\d+/g) ?? []).filter((d) => d !== '1').join(',')
  };
}

const artist = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

// La carta occidentale e può essere la stessa carta di quella giapponese jp: stesso illustratore e, per i Pokémon,
// stessi PS, danni e numero del Pokédex; per allenatori ed energie stesso tipo (il testo non si può confrontare:
// i numeri dell'effetto e il segno di regolamento servono solo a scegliere tra più carte, vedi pickWestern)
export function sameCard(jp, e) {
  if (!jp?.illustrator || artist(jp.illustrator) !== artist(e.illustrator) || jp.category !== e.category) return false;
  if (jp.category === 'Pokemon') {
    return jp.hp === e.hp && jp.damages === e.damages && (!jp.dexId || !e.dexId || jp.dexId === e.dexId);
  }
  return (jp.trainerType ?? null) === (e.trainerType ?? null);
}

// Ripiego per le carte vecchie: alle giapponesi di TCGdex a volte mancano illustratore e danni (neo3 023,
// Shining Gyarados). Se l'abbinamento normale non trova nulla, sono possibili (mai sicure) le carte con lo
// stesso numero del Pokédex e gli stessi PS quando a una delle due manca l'illustratore.
export function looseMatches(src, cands) {
  if (!src || src.category !== 'Pokemon' || !src.dexId || !src.hp) return [];
  return (cands ?? []).filter((e) => !isPocket(e.id) && e.category === 'Pokemon' && e.hp === src.hp
    && (!e.dexId || e.dexId === src.dexId) && (!e.illustrator || !src.illustrator));
}

/**
 * Versione occidentale di una carta giapponese tra le candidate (dati di cardSig): { best, sure, matches }.
 * Tra le carte possibili (sameCard) restano quelle con lo stesso segno di regolamento (G, H…: stessa epoca)
 * e, per allenatori ed energie, quelle con gli stessi numeri nell'effetto se ce ne sono. Ordine: stessa
 * rarità, poi l'espansione occidentale «gemella» (affinity: dove vanno i Pokémon della stessa espansione
 * giapponese), poi la posizione più vicina nel set (numero / carte del set: distingue normale, full art e
 * oro; jpPos della carta giapponese, official: id dell'espansione -> carte), poi la prima uscita (order).
 * sure: una sola carta possibile, o tutte quelle con la stessa rarità (o, nell'espansione gemella, tutte)
 * hanno lo stesso nome (ristampe della stessa carta); senza carte della stessa epoca mai sicura.
 * Vale anche al contrario (carta occidentale, candidate giapponesi): looseReg = una candidata senza segno di
 * regolamento conta come della stessa epoca (su TCGdex alle giapponesi spesso manca).
 */
export function pickWestern(jp, cands, { order = [], official = new Map(), jpPos = null, affinity = null, looseReg = false } = {}) {
  const pos = new Map(order.map((id, i) => [id, i]));
  const at = (e) => pos.get(setIdOf(e.id)) ?? Infinity;
  let matches = (cands ?? []).filter((e) => !isPocket(e.id) && sameCard(jp, e));
  const sameReg = matches.filter((e) => jp.reg && (e.reg === jp.reg || (looseReg && !e.reg)));
  const otherEra = Boolean(jp.reg) && !sameReg.length;
  if (sameReg.length) matches = sameReg;
  if (jp.category !== 'Pokemon') {
    const digits = matches.filter((e) => e.effect === jp.effect);
    if (digits.length) matches = digits;
  }
  const rel = (e) => {
    const n = /^\d+$/.test(e.localId ?? '') ? Number(e.localId) : null;
    const t = Number(official.get(setIdOf(e.id)));
    return n != null && t > 0 ? n / t : null;
  };
  const dist = (e) => (jpPos != null && rel(e) != null ? Math.abs(rel(e) - jpPos) : 9);
  const inAff = (e) => (affinity && setIdOf(e.id) === affinity ? 0 : 1);
  const rar = (e) => (e.rarity === jp.rarity ? 0 : 1);
  const regOf = (e) => (jp.reg && e.reg === jp.reg ? 0 : 1);
  matches.sort((a, b) => (rar(a) - rar(b)) || (regOf(a) - regOf(b)) || (inAff(a) - inAff(b)) || (dist(a) - dist(b)) || (at(a) - at(b) || 0) || natural(a.id, b.id));
  if (!matches.length) return { best: null, sure: false, matches };
  // i nomi giapponesi non hanno lettere latine: senza, vale il nome così com'è (NFKC)
  const nk = (n) => nameKey(n) || String(n ?? '').normalize('NFKC').replace(/\s+/g, '');
  const oneName = (list) => list.length > 0 && new Set(list.map((e) => nk(e.name))).size === 1;
  const same = matches.filter((e) => e.rarity === jp.rarity);
  const sure = !otherEra && (matches.length === 1 || oneName(same.length ? same : matches)
    || (Boolean(affinity) && oneName(matches.filter((e) => inAff(e) === 0))));
  return { best: matches[0], sure, matches };
}

// ---------------------------------------------------------------------
// Elenco delle carte di un'espansione nella finestra «Aggiungi carta» (deciso con Mattia): numero e nome
// occidentale, da scegliere con una ricerca
// ---------------------------------------------------------------------

/**
 * Righe dell'elenco: [{ localId, name, orig, image, only }] nell'ordine dell'espansione. own e en = carte di
 * TCGdex ([localId, image, nome]) nella lingua della carta e in inglese (null per l'inglese o le asiatiche).
 * name = nome inglese (dalla carta inglese con lo stesso numero o, per le asiatiche, da english(nome)); orig = nome
 * nella lingua della carta se diverso. Se nella lingua della carta l'espansione non ha carte (Neo Revelation in
 * italiano) valgono le inglesi, con only = true.
 */
export function cardRows(own, en, english = () => null) {
  const enBy = new Map((en ?? []).map(([n, img, name]) => [localKey(n), { img, name }]));
  const base = own?.length ? own : en ?? [];
  const only = !own?.length && Boolean(en?.length);
  return base.map(([localId, image, name]) => {
    const e = own?.length && en ? enBy.get(localKey(localId)) : null;
    const west = only ? name : en ? e?.name ?? null : english(name);
    return { localId, name: west ?? name, orig: west && (nameKey(west) || west) !== (nameKey(name) || name) ? name : null, image: image ?? null, only };
  });
}

// Ricerca nell'elenco: un numero trova la carta con quel numero (senza zeri davanti) e quelle che cominciano così;
// altrimenti tutte le parole nel nome inglese o originale
export function matchCardRow(row, query) {
  const q = String(query ?? '').trim();
  if (!q) return true;
  const num = q.split('/')[0].trim();
  if (/^[a-z]{0,4}\d+[a-z]?$/i.test(num) && localKey(row.localId).startsWith(localKey(num))) return true;
  const words = plain(q).split(/\s+/).filter(Boolean);
  const hay = plain(`${row.localId} ${row.name} ${row.orig ?? ''}`);
  return words.every((w) => hay.includes(w));
}
