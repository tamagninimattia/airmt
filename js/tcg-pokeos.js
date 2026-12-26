// Pagine di pokeos per espansione e lingua (deciso con Mattia, dicembre 2026): la pagina dell'espansione su
// pokeos.com (salvata come «lingua/numero», ad esempio jap/556) vale per tutte le carte di quell'espansione in
// quella lingua, Raw, gradate e masterset insieme. Tabella tcg_pokeos_sets (in contabilita_schema.sql).
import { sb, rows } from './db.js';
import { promptBox } from './ui.js';
import { parsePokeosUrl } from './tcg-master-model.js';

const keyOf = (set, lang) => `${set}|${lang}`;
let cache = null;

// Tutte le pagine dell'utente: Map «espansione|lingua» -> «lingua/numero» (vuota se la tabella non c'è ancora)
export function pokeosSets() {
  if (!cache) {
    cache = rows(sb.from('tcg_pokeos_sets').select('tcgdex_set, language, pokeos_set'))
      .then((list) => new Map(list.map((r) => [keyOf(r.tcgdex_set, r.language), r.pokeos_set])))
      .catch(() => new Map());
  }
  return cache;
}

// Pagina di un'espansione in una lingua, o null
export async function pokeosOf(set, lang) {
  if (!set || !lang) return null;
  return (await pokeosSets()).get(keyOf(set, lang)) ?? null;
}

// Chiede l'indirizzo della pagina e lo salva (vuoto con «Togli»). Restituisce { value } (null = tolta) o null se
// annullato; un errore se l'indirizzo non è di pokeos o il salvataggio non riesce.
export async function askPokeos(set, lang, label) {
  const now = await pokeosOf(set, lang);
  const res = await promptBox({ title: 'Pagina di pokeos',
    lines: [`Incolla l'indirizzo della pagina di ${label} su pokeos.com, ad esempio https://www.pokeos.com/it/tcg/jap/mega/556/celebration-collection.`,
      'Vale per tutte le carte di questa espansione in questa lingua: Raw, gradate e masterset.'],
    label: 'Indirizzo della pagina', value: now ? `https://www.pokeos.com/it/tcg/${now.replace('/', '/x/')}` : '',
    ok: 'Salva', alt: now ? { label: 'Togli', danger: true } : null, maxlength: 300 });
  if (!res) return null;
  const value = res.alt ? null : parsePokeosUrl(res.value);
  if (!res.alt && !value) throw new Error('indirizzo non riconosciuto: deve essere la pagina di un\'espansione su pokeos.com, con il suo numero (…/tcg/jap/mega/556/…)');
  if (value) {
    await rows(sb.from('tcg_pokeos_sets').upsert({ tcgdex_set: set, language: lang, pokeos_set: value }, { onConflict: 'user_id,tcgdex_set,language' }).select('id'));
  } else {
    await rows(sb.from('tcg_pokeos_sets').delete().eq('tcgdex_set', set).eq('language', lang));
  }
  const map = await pokeosSets();
  if (value) map.set(keyOf(set, lang), value); else map.delete(keyOf(set, lang));
  return { value };
}
