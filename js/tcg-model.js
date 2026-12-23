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

// Ordine dell'elenco: espansione, poi numero (103 prima di 1030, TG05 dopo i numeri), lingua, condizioni
const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'it', { numeric: true, sensitivity: 'base' });
export function sortCards(cards) {
  const rank = (c) => CONDITIONS.findIndex((x) => x.code === c);
  return [...cards].sort((a, b) => natural(a.set_name, b.set_name) || natural(a.card_number, b.card_number)
    || natural(a.language, b.language) || rank(a.condition) - rank(b.condition) || natural(a.card_name, b.card_name));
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
