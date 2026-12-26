// Prodotti sealed di TCG (deciso con Mattia, dicembre 2026): tipo, espansione, lingua, descrizione, quantità,
// stato e foto caricata su Supabase Storage. Regole pure: tipi, controlli, ordine, gruppi, ricerca, misure della foto.
import { LANGUAGES, STATUSES } from './tcg-model.js';

// Tipi di prodotto, nell'ordine dei gruppi dell'elenco
export const SEALED_TYPES = ['ETB', 'Box', 'Bundle', 'Collezione', 'Tin', 'Minitin', 'Booster Pack'];

/**
 * Controlli del modulo: tipo e lingua obbligatori, quantità intera da 1 a 999, descrizione fino a 200 caratteri,
 * espansione facoltativa (scelta dall'elenco di TCGdex). { errors, row }
 */
export function validateSealed(input) {
  const errors = [];
  const type = String(input.product_type ?? '').trim();
  if (!SEALED_TYPES.includes(type)) errors.push('Scegli il tipo di prodotto.');
  if (!LANGUAGES.some((l) => l.code === input.language)) errors.push('Scegli la lingua.');
  const qText = String(input.quantity ?? '').trim();
  const quantity = /^\d+$/.test(qText) ? Number(qText) : NaN;
  if (!(quantity >= 1 && quantity <= 999)) errors.push('La quantità deve essere un numero intero da 1 a 999.');
  const description = String(input.description ?? '').trim();
  if (description.length > 200) errors.push('La descrizione può avere al massimo 200 caratteri.');
  const status = STATUSES.some((s) => s.code === input.status) ? input.status : 'owned';
  const setName = String(input.set_name ?? '').trim();
  return {
    errors,
    row: {
      product_type: type, language: input.language, quantity: Number.isFinite(quantity) ? quantity : null,
      description: description || null, status,
      set_name: setName || null, set_code: String(input.set_code ?? '').trim() || null, tcgdex_set: input.tcgdex_set || null,
    },
  };
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const typePos = (t) => { const i = SEALED_TYPES.indexOf(t); return i < 0 ? SEALED_TYPES.length : i; };
const langPos = (l) => { const i = LANGUAGES.findIndex((x) => x.code === l); return i < 0 ? LANGUAGES.length : i; };

// Ordine: tipo, poi l'ordine scelto trascinando (sort_order, deciso con Mattia: come le gradate; i prodotti senza
// posizione, cioè i nuovi, in fondo), poi espansione, lingua, descrizione
export function sortSealed(list) {
  const by = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'it', { sensitivity: 'base', numeric: true });
  const pos = (p) => (p.sort_order == null ? Infinity : p.sort_order);
  return [...list].sort((a, b) => typePos(a.product_type) - typePos(b.product_type) || pos(a) - pos(b) || by(a.set_name, b.set_name)
    || langPos(a.language) - langPos(b.language) || by(a.description, b.description));
}

// Gruppi per tipo, nell'ordine di SEALED_TYPES: [{ type, items, pieces }] (pieces = somma delle quantità)
export function groupSealed(list) {
  const groups = new Map();
  for (const p of sortSealed(list)) {
    const g = groups.get(p.product_type) ?? groups.set(p.product_type, { type: p.product_type, items: [], pieces: 0 }).get(p.product_type);
    g.items.push(p);
    g.pieces += Number(p.quantity) || 0;
  }
  return [...groups.values()];
}

// Ricerca: tutte le parole tra tipo, espansione, sigla, lingua (sigla e nome) e descrizione
export function matchSealed(p, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const lang = LANGUAGES.find((l) => l.code === p.language)?.label;
  const hay = fold([p.product_type, p.set_name, p.set_code, p.language, lang, p.description].join(' '));
  return words.every((w) => hay.includes(w));
}

// Misure della foto da salvare: il lato lungo al massimo max pixel, senza ingrandire
export function fitSize(w, h, max = 1000) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
