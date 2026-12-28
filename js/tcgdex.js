// Foto delle carte Pokémon da TCGdex (https://tcgdex.dev: gratuito, senza chiave). Deciso con Mattia: solo
// le foto. Le foto non si salvano: si caricano dal loro indirizzo. Elenchi delle espansioni e carte di
// un'espansione restano nel browser per 7 giorni (chiavi «tcg.dex.*»); se lo spazio manca, non si salvano.
import * as M from './tcg-model.js';

const API = 'https://api.tcgdex.net/v2';
const DAYS = 7;
const memory = new Map();   // richieste di questa sessione, anche in corso

// copie vecchie (carte senza nome o senza codice dell'espansione, carte scelte a mano): non servono più
try {
  for (const k of Object.keys(localStorage)) if (/^tcg\.dex\.(set\.|set2\.|card\.|cf\.|cf2\.)/.test(k)) localStorage.removeItem(k);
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

// Troppe richieste di seguito (429) o errore del server: si riprova fino a 3 volte, aspettando sempre di più
async function fetchRetry(url) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await fetch(url); } catch (e) { if (i >= 4) throw e; }
    if (res && (res.ok || res.status === 404 || (res.status !== 429 && res.status < 500) || i >= 4)) return res;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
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
  const p = fetchRetry(API + path).then(async (res) => {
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

// Aggiorna l'elenco delle espansioni (deciso con Mattia): toglie le copie degli elenchi e delle sigle ufficiali, nel browser
// e in memoria, così la richiesta successiva le riscarica da TCGdex (per un'espansione appena aggiunta)
export function forgetSetLists() {
  const old = (k) => /^tcg\.dex\.(sets|code)\./.test(k);
  for (const k of [...memory.keys()]) if (old(k)) memory.delete(k);
  try { for (const k of Object.keys(localStorage)) if (old(k)) localStorage.removeItem(k); } catch { /* ignorato */ }
}

// Espansione internazionale dal codice ufficiale (MEW -> sv03.5); null se nessuna o più di una
export const byCode = (code) => get(`/en/sets?abbreviation.official=eq:${encodeURIComponent(code)}`, `tcg.dex.code.${code}`,
  (list) => (Array.isArray(list) && list.length === 1 ? list[0].id : null));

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

// ---------------------------------------------------------------------
// Versione occidentale di una carta giapponese (deciso con Mattia), dai dati di gioco: vedi pickWestern
// ---------------------------------------------------------------------

// Dati di una carta per il confronto (cardSig); null se non c'è
export const cardFull = (lang, id) => get(`/${lang}/cards/${encodeURIComponent(id)}`, `tcg.dex.cf3.${lang}.${id}`,
  (c) => (c ? M.cardSig(c) : null));

// Carte di una lingua con i filtri di TCGdex (illustratore, PS, Pokédex, tipo di allenatore): id, senza TCG Pocket
const dexCards = (lang, query) => get(`/${lang}/cards?${query}`, lang === 'en' ? `tcg.dex.f.${query}` : `tcg.dex.f.${lang}.${query}`,
  (list) => (Array.isArray(list) ? list.map((c) => c.id).filter((id) => !M.isPocket(id)) : []));

/**
 * L'altra versione di una carta (deciso con Mattia): per una giapponese (coreana, cinese) la carta inglese
 * (findWestern), per un'occidentale la giapponese (findJapanese). { best, sure, matches } (pickWestern), con best
 * e matches = dati di cardSig. Candidate: carte della lingua cercata (to) dello stesso illustratore e segno di
 * regolamento con gli stessi PS e numero del Pokédex (Pokémon) o dello stesso tipo (allenatori, energie), le più
 * vicine per posizione nel set, al massimo 40. Se resta incerta (o le candidate sono troppe) si usa l'espansione
 * gemella (setAffinity). Sulle carte giapponesi di TCGdex il segno di regolamento spesso manca (M-P 102 sì, la
 * MEP 038 ha la J): cercando una giapponese, una carta senza segno non è di un'altra epoca (looseReg).
 */
export const findWestern = (lang, id, o) => findVersion(lang, id, 'en', o);
// Per le carte occidentali (en o it) i dati di gioco si leggono dalla carta inglese, se c'è
export async function findJapanese(lang, id, o) {
  const src = lang !== 'en' && (await cardFull('en', id).catch(() => null)) ? 'en' : lang;
  return findVersion(src, id, 'ja', o);
}

async function findVersion(lang, id, to, o) {
  const r = await strictVersion(lang, id, to, o);
  return r.matches.length ? r : looseVersion(lang, id, to);
}

// Ripiego (looseMatches): stesso Pokédex e PS, a una delle due manca l'illustratore; da scegliere, mai sicura
async function looseVersion(lang, id, to) {
  const src = await cardFull(lang, id).catch(() => null);
  if (!src?.dexId || !src.hp || src.category !== 'Pokemon') return { best: null, sure: false, matches: [] };
  const ids = (await dexCards(to, `dexId=eq:${src.dexId}&hp=eq:${src.hp}`).catch(() => [])).slice(0, 24);
  const cands = [];
  for (let i = 0; i < ids.length; i += 8) {
    cands.push(...(await Promise.all(ids.slice(i, i + 8).map((x) => cardFull(to, x).catch(() => null)))).filter(Boolean));
  }
  const matches = M.looseMatches(src, cands);
  return { best: matches[0] ?? null, sure: false, matches };
}

async function strictVersion(lang, jpId, to, { useAffinity = true } = {}) {
  const jp = await cardFull(lang, jpId);
  if (!jp?.illustrator) return { best: null, sure: false, matches: [] };
  const q = [`illustrator=${encodeURIComponent(jp.illustrator)}`];
  if (jp.category === 'Pokemon') {
    if (jp.hp) q.push(`hp=eq:${jp.hp}`);
    if (jp.dexId) q.push(`dexId=eq:${jp.dexId}`);
  } else {
    q.push(`category=eq:${encodeURIComponent(jp.category ?? 'Trainer')}`);
    if (jp.trainerType) q.push(`trainerType=eq:${encodeURIComponent(jp.trainerType)}`);
  }
  // prima le carte della stessa epoca, poi (se non ce n'è nessuna) senza segno, poi senza Pokédex
  const tries = [jp.reg && to === 'en' ? [...q, `regulationMark=eq:${encodeURIComponent(jp.reg)}`] : null, q,
                 q.filter((x) => !x.startsWith('dexId='))].filter(Boolean);
  let ids = [];
  for (const t of tries) {
    ids = await dexCards(to, t.join('&'));
    if (ids.length) break;
  }
  // alle carte giapponesi di TCGdex a volte manca il Pokédex (SV3 066, Charizard ex): si cercano anche senza
  if (to === 'ja' && q.some((x) => x.startsWith('dexId='))) {
    const more = await dexCards(to, q.filter((x) => !x.startsWith('dexId=')).join('&')).catch(() => []);
    ids = [...new Set([...ids, ...more])];
  }
  const sets = await setList(to).catch(() => []);
  const jpSet = M.setIdOf(jpId);
  const jpCards = await setCards(lang, jpSet).catch(() => null);
  const jpNum = /^\d+$/.test(jp.localId ?? '') ? Number(jp.localId) : null;
  const opts = { order: sets.map((s) => s.id), official: new Map(sets.map((s) => [s.id, s.cardCount?.official])),
                 jpPos: jpNum != null && jpCards?.official ? jpNum / jpCards.official : null, looseReg: to === 'ja' };
  // troppe candidate: si guardano le 40 più vicine per posizione nel set (normale, full art, oro)
  const many = ids.length > 40;
  if (many && opts.jpPos != null) {
    const near = (id) => {
      const n = Number(id.slice(id.lastIndexOf('-') + 1));
      const t = Number(opts.official.get(M.setIdOf(id)));
      return Number.isFinite(n) && t > 0 ? Math.abs(n / t - opts.jpPos) : 9;
    };
    ids = [...ids].sort((a, b) => near(a) - near(b));
  }
  // 8 alla volta: tante richieste insieme fanno rifiutare TCGdex
  const cands = [];
  const top = ids.slice(0, 40);
  for (let i = 0; i < top.length; i += 8) {
    cands.push(...(await Promise.all(top.slice(i, i + 8).map((id) => cardFull(to, id).catch(() => null)))).filter(Boolean));
  }
  let r = M.pickWestern(jp, cands, opts);
  // più candidate, anche ristampe con lo stesso nome (OBF 125 = SV3 066, ristampata in SV4a): vale la gemella
  if ((many || r.matches.length > 1) && useAffinity) {
    const affinity = await setAffinity(lang, jpSet, to).catch(() => null);
    if (affinity) r = M.pickWestern(jp, cands, { ...opts, affinity });
    // con l'elenco tagliato è sicura solo nell'espansione gemella
    if (many) r = { ...r, sure: r.sure && Boolean(affinity) && M.setIdOf(r.best.id) === affinity };
  } else if (many) r = { ...r, sure: false };
  return r;
}

/**
 * Espansione gemella nell'altra lingua (to): quella dove vanno i primi Pokémon del set abbinati con certezza
 * (SV2a -> sv03.5 e viceversa). Resta nel browser come le altre copie; null se non si trova.
 */
const affinityRuns = new Map();
export function setAffinity(lang, jpSet, to = 'en') {
  const key = to === 'en' ? `tcg.dex.aff.${lang}.${jpSet}` : `tcg.dex.aff.${lang}.${jpSet}.${to}`;
  const hit = cached(key);
  if (hit) return Promise.resolve(hit);
  if (!affinityRuns.has(key)) affinityRuns.set(key, computeAffinity(lang, jpSet, to, key));
  return affinityRuns.get(key);
}
async function computeAffinity(lang, jpSet, to, key) {
  const set = await setCards(lang, jpSet).catch(() => null);
  const count = new Map();
  for (const [localId] of (set?.cards ?? []).slice(0, 6)) {
    const r = await findVersion(lang, `${jpSet}-${localId}`, to, { useAffinity: false }).catch(() => null);
    if (r?.sure && r.best.category === 'Pokemon') {
      const id = M.setIdOf(r.best.id);
      count.set(id, (count.get(id) ?? 0) + 1);
      if (count.get(id) >= 3) break;
    }
  }
  const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  if (best) store(key, best);
  return best;
}

// Varianti di stampa di una carta (masterset): { variants_detailed: [{ type, subtype, foil, stamp, size }], variants }
// ridotte a ciò che serve (niente prezzi); null se la carta non c'è
export const cardPrints = (lang, id) => get(`/${lang}/cards/${encodeURIComponent(id)}`, `tcg.dex.pr.${lang}.${id}`,
  (c) => (c ? {
    variants_detailed: Array.isArray(c.variants_detailed)
      ? c.variants_detailed.map((v) => ({ type: v.type, subtype: v.subtype, foil: v.foil, stamp: v.stamp, size: v.size })) : null,
    variants: c.variants ?? null,
  } : null));
