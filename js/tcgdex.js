// Foto delle carte Pokémon da TCGdex (https://tcgdex.dev: gratuito, senza chiave). Deciso con Mattia: solo
// le foto. Le foto non si salvano: si caricano dal loro indirizzo. Elenchi delle espansioni e carte di
// un'espansione restano nel browser per 7 giorni (chiavi «tcg.dex.*»); se lo spazio manca, non si salvano.
import * as M from './tcg-model.js';

const API = 'https://api.tcgdex.net/v2';
const DAYS = 7;
const memory = new Map();   // richieste di questa sessione, anche in corso

// copie delle carte senza il nome (prima della gemella occidentale): non servono più
try {
  for (const k of Object.keys(localStorage)) if (k.startsWith('tcg.dex.set.')) localStorage.removeItem(k);
} catch { /* ignorato */ }

function cached(key) {
  try {
    const x = JSON.parse(localStorage.getItem(key));
    if (x && Date.now() - x.at < DAYS * 86400000) return x.data;
  } catch { /* ignorato */ }
  return undefined;
}
function store(key, data) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* spazio finito: niente copia */ }
}

// Richiesta con copia nel browser; shrink riduce la risposta a ciò che serve prima di salvarla
function get(path, key, shrink = (x) => x) {
  if (memory.has(key)) return memory.get(key);
  const hit = cached(key);
  if (hit !== undefined) {
    const p = Promise.resolve(hit);
    memory.set(key, p);
    return p;
  }
  const p = fetch(API + path).then(async (res) => {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`TCGdex risponde ${res.status}`);
    const data = shrink(await res.json());
    store(key, data);
    return data;
  });
  p.catch(() => memory.delete(key));   // un errore di rete si riprova la volta dopo
  memory.set(key, p);
  return p;
}

// Elenco delle espansioni in una lingua: [{ id, name, cardCount: { official } }]
export const setList = (lang) => get(`/${lang}/sets`, `tcg.dex.sets.${lang}`,
  (list) => (list ?? []).map((s) => ({ id: s.id, name: s.name, cardCount: { official: s.cardCount?.official ?? null } })));

// Carte di un'espansione in una lingua: { name, official, cards: [[localId, image|null, nome]] }; null se non c'è
export const setCards = (lang, id) => get(`/${lang}/sets/${encodeURIComponent(id)}`, `tcg.dex.set2.${lang}.${id}`,
  (s) => (s ? { name: s.name, official: s.cardCount?.official ?? null, cards: (s.cards ?? []).map((c) => [c.localId, c.image ?? null, c.name]) } : null));

// Espansione internazionale dal codice ufficiale (MEW -> sv03.5); null se nessuna o più di una
const byCode = (code) => get(`/en/sets?abbreviation.official=eq:${encodeURIComponent(code)}`, `tcg.dex.code.${code}`,
  (list) => (Array.isArray(list) && list.length === 1 ? list[0].id : null));

/**
 * Espansione di TCGdex per un gruppo di carte con la stessa espansione e famiglia (vedi dexFamily):
 * codice, poi nome nelle lingue delle carte e in inglese. null se non si trova.
 */
export async function findSet(cards) {
  const c = cards[0];
  const asian = M.isAsian(c.language);
  const code = cards.map((x) => x.set_code).find(Boolean);
  if (code && !asian) {
    const id = await byCode(code).catch(() => null);
    if (id) return id;
  }
  const langs = [...new Set([...cards.map((x) => M.dexLang(x.language)), ...(asian ? [] : ['en'])])];
  const lists = await Promise.all(langs.map((l) => setList(l).catch(() => [])));
  return M.pickSet({ setName: c.set_name, setTotal: cards.map((x) => x.set_total).find(Boolean), code, asian }, lists);
}

const lookup = (set, number) => set?.cards.find(([n]) => M.localKey(n) === M.localKey(number));

/**
 * Foto di una carta nell'espansione setId: { image, setName } con image = indirizzo base (vedi dexImage),
 * oppure { missing: 'numero' } se il numero non c'è, anche nelle sotto-espansioni. Senza foto nella sua
 * lingua vale quella inglese (solo per le espansioni internazionali).
 */
export async function findPhoto(card, setId) {
  const lang = M.dexLang(card.language);
  const asian = M.isAsian(card.language);
  const tryIn = async (id) => {
    const own = await setCards(lang, id).catch(() => null);
    const hit = lookup(own, card.card_number);
    if (hit?.[1]) return { image: hit[1], setName: own.name };
    if (asian) return hit ? { image: null, setName: own.name } : null;
    const en = await setCards('en', id).catch(() => null);
    const alt = lookup(en, card.card_number);
    if (alt?.[1]) return { image: alt[1], setName: own?.name ?? en.name, fallback: true };
    // TCGdex ha la carta ma non la foto: quella di pokemontcg.io, in inglese (se non esiste, la miniatura lo dice)
    const found = hit ?? alt;
    return found ? { image: M.ptcgImage(`${id}-${found[0]}`), setName: own?.name ?? en?.name, fallback: true, ptcg: true } : null;
  };
  const direct = await tryIn(setId);
  if (direct?.image) return direct;
  const subs = M.subsetIds(setId, await setList(asian ? lang : 'en').catch(() => []));
  let found = direct;
  for (const id of subs) {
    const r = await tryIn(id);
    if (r?.image) return r;
    found ??= r;
  }
  return found ?? { missing: 'numero' };
}

// ---------------------------------------------------------------------
// Gemella occidentale (deciso con Mattia): per le carte giapponesi, coreane e cinesi senza foto su TCGdex,
// la foto della stessa carta in un'espansione occidentale, cercata per nome (i numeri sono diversi)
// ---------------------------------------------------------------------

// Espansione occidentale dal nome scritto per l'espansione (italiano o inglese); null se non si trova
export async function findWestSet(cards) {
  const c = cards[0];
  const lists = await Promise.all(['it', 'en'].map((l) => setList(l).catch(() => [])));
  return M.pickSet({ setName: c.set_name, setTotal: cards.map((x) => x.set_total).find(Boolean), asian: false }, lists);
}

/**
 * Foto della gemella nell'espansione occidentale westId: carte con lo stesso nome in inglese o in italiano,
 * scelta con pickTwin. { image, setName, twin: numero della gemella } oppure { missing: 'gemella' }.
 */
export async function findTwin(card, westId) {
  const [en, it] = await Promise.all(['en', 'it'].map((l) => setCards(l, westId).catch(() => null)));
  if (!en && !it) return { missing: 'gemella' };
  const key = M.nameKey(card.card_name);
  const byId = new Map();
  for (const set of [en, it]) {
    for (const [localId, image, name] of set?.cards ?? []) {
      const prev = byId.get(localId);
      const same = M.nameKey(name) === key;
      if (prev) { prev.image ??= image; prev.same ||= same; } else byId.set(localId, { localId, image, same });
    }
  }
  // senza foto su TCGdex: quella di pokemontcg.io (in inglese), così anche le versioni senza foto si possono scegliere
  for (const x of byId.values()) {
    if (!x.image && x.same) { x.image = M.ptcgImage(`${westId}-${x.localId}`); x.ptcg = true; }
  }
  const twin = M.pickTwin(card, [...byId.values()].filter((x) => x.same), (en ?? it).official);
  if (!twin) return { missing: 'gemella', setName: it?.name ?? en?.name };
  return { image: twin.image, setName: it?.name ?? en?.name, twin: twin.localId, ptcg: Boolean(twin.ptcg),
           missing: twin.image ? undefined : 'gemella' };
}

// ---------------------------------------------------------------------
// Carta scelta a mano (deciso con Mattia)
// ---------------------------------------------------------------------

// Una carta dal suo id: { image, name, localId, setName }; null se non c'è
export const cardById = (lang, id) => get(`/${lang}/cards/${encodeURIComponent(id)}`, `tcg.dex.card.${lang}.${id}`,
  (c) => (c ? { image: c.image ?? null, name: c.name, localId: c.localId, setName: c.set?.name ?? null } : null));

// Carte con il nome che contiene il testo, in tutte le espansioni: [{ id, localId, name, image }]
export const searchCards = (lang, text) => get(`/${lang}/cards?name=${encodeURIComponent(text)}`,
  `tcg.dex.q.${lang}.${M.nameKey(text)}`,
  (list) => (Array.isArray(list) ? list.map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image ?? null })) : []));
