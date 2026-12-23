// Foto delle carte Pokémon da TCGdex (https://tcgdex.dev: gratuito, senza chiave). Deciso con Mattia: solo
// le foto. Le foto non si salvano: si caricano dal loro indirizzo. Elenchi delle espansioni e carte di
// un'espansione restano nel browser per 7 giorni (chiavi «tcg.dex.*»); se lo spazio manca, non si salvano.
import * as M from './tcg-model.js';

const API = 'https://api.tcgdex.net/v2';
const DAYS = 7;
const memory = new Map();   // richieste di questa sessione, anche in corso

// copie vecchie (carte senza nome o senza codice dell'espansione, carte scelte a mano): non servono più
try {
  for (const k of Object.keys(localStorage)) if (k.startsWith('tcg.dex.set.') || k.startsWith('tcg.dex.set2.') || k.startsWith('tcg.dex.card.')) localStorage.removeItem(k);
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

// Carte di un'espansione in una lingua: { name, code (sigla ufficiale, come MEW), official, cards: [[localId, image|null, nome]] }; null se non c'è
export const setCards = (lang, id) => get(`/${lang}/sets/${encodeURIComponent(id)}`, `tcg.dex.set3.${lang}.${id}`,
  (s) => (s ? { name: s.name, code: s.abbreviation?.official ?? null, official: s.cardCount?.official ?? null, cards: (s.cards ?? []).map((c) => [c.localId, c.image ?? null, c.name]) } : null));

// Espansione internazionale dal codice ufficiale (MEW -> sv03.5); null se nessuna o più di una
export const byCode = (code) => get(`/en/sets?abbreviation.official=eq:${encodeURIComponent(code)}`, `tcg.dex.code.${code}`,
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
 * Una carta dal numero in un'espansione di TCGdex, cercandola anche nelle sotto-espansioni (Galleria Galar):
 * { id, localId, image (indirizzo base o null), name, setName }; null se non c'è.
 */
export async function cardIn(lang, setId, number) {
  const look = async (id) => {
    const set = await setCards(lang, id);
    const hit = lookup(set, number);
    return hit ? { id: `${id}-${hit[0]}`, localId: hit[0], image: hit[1], name: hit[2], setName: set.name } : null;
  };
  const direct = await look(setId);
  if (direct) return direct;
  for (const id of M.subsetIds(setId, await setList(lang).catch(() => []))) {
    const r = await look(id).catch(() => null);
    if (r) return r;
  }
  return null;
}

// Carte con il nome che contiene il testo, in tutte le espansioni: [{ id, localId, name, image }]
export const searchCards = (lang, text) => get(`/${lang}/cards?name=${encodeURIComponent(text)}`,
  `tcg.dex.q.${lang}.${M.nameKey(text)}`,
  (list) => (Array.isArray(list) ? list.map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image ?? null })) : []));

// Numero del Pokédex e nome di una carta: { dexId, name }; null se non c'è
export const cardDex = (lang, id) => get(`/${lang}/cards/${encodeURIComponent(id)}`, `tcg.dex.cd.${lang}.${id}`,
  (c) => (c ? { dexId: c.dexId?.[0] ?? null, name: c.name } : null));

// Nome inglese di una specie dal numero del Pokédex (il più frequente tra le carte inglesi); null se nessuna carta
export const speciesName = (dexId) => get(`/en/cards?dexId=eq:${encodeURIComponent(dexId)}`, `tcg.dex.sp.${dexId}`,
  (list) => M.speciesFrom(Array.isArray(list) ? list.map((c) => c.name) : []));
