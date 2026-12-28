// Home: documenti delle bollette (PDF o foto) su Supabase Storage, contenitore privato «home-docs»
// (in contabilita_schema.sql: ognuno solo nella propria cartella <user_id>/…, al massimo 10 MB).
// Si aprono con un indirizzo firmato valido un'ora.
import { sb } from './db.js';

export const BUCKET = 'home-docs';
const HINT = ' Se il contenitore non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_BYTES = 10 * 1024 * 1024;

export function docError(file) {
  if (!TYPES[file.type]) return 'il file deve essere un PDF o una foto (JPEG, PNG, WebP)';
  if (file.size > MAX_BYTES) return 'il file supera i 10 MB';
  return null;
}

// Carica il file nella cartella «bollette» dell'utente; restituisce il percorso da salvare
export async function uploadDoc(file) {
  const { data } = await sb.auth.getSession();
  const uid = data?.session?.user?.id;
  if (!uid) throw new Error('sessione scaduta: accedi di nuovo');
  const path = `${uid}/bollette/${crypto.randomUUID()}.${TYPES[file.type] ?? 'pdf'}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error('documento non caricato: ' + error.message + '.' + HINT);
  return path;
}

export async function removeDocs(paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  const { error } = await sb.storage.from(BUCKET).remove(list);
  if (error) console.warn('documenti non eliminati', error);
}

export async function docUrl(path) {
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) throw new Error('documento non trovato: ' + error.message);
  return data.signedUrl;
}
