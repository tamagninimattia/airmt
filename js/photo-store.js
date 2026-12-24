// Spazio foto su Supabase Storage (deciso con Mattia, dicembre 2026): foto caricate una volta e conservate per
// sempre, ad esempio dei prodotti sealed, che non hanno un elenco da cui prenderle. Bucket privato «tcg-photos»
// (in contabilita_schema.sql): ogni utente scrive e legge solo nella propria cartella (<user_id>/...); le foto si
// mostrano con indirizzi firmati, validi un giorno. Prima di caricarla la foto si ripulisce del bordo bianco
// (trimBox), si riduce (lato lungo 1000 px) e si converte in WebP (JPEG dove il browser non sa scrivere WebP).
import { sb } from './db.js';
import { trimBox } from './tcg-model.js';
import { fitSize } from './tcg-sealed-model.js';

export const BUCKET = 'tcg-photos';
const HINT = ' Se lo spazio foto non c\'è ancora, esegui su Supabase l\'SQL più recente di contabilita_schema.sql.';

async function userId() {
  const { data } = await sb.auth.getSession();
  const id = data?.session?.user?.id;
  if (!id) throw new Error('sessione scaduta: accedi di nuovo');
  return id;
}

// Immagine della tela in un Blob del tipo chiesto; null se il browser non sa scriverlo (Safari vecchi e WebP).
// Con toDataURL, sincrono: toBlob in alcuni browser non risponde con immagini grandi.
function encode(cv, type) {
  const url = cv.toDataURL(type, 0.85);
  if (!url.startsWith(`data:${type};base64,`)) return null;
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// File o Blob di un'immagine -> Blob pronto da caricare (WebP o JPEG)
export async function prepareImage(blob, { trim = true, max = 1000 } = {}) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('il file non è un\'immagine leggibile (usa JPEG, PNG o WebP)'));
      i.src = url;
    });
    let box = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    if (trim) {
      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      box = trimBox(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height) ?? box;
    }
    const { w, h } = fitSize(box.w, box.h, max);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').drawImage(img, box.x, box.y, box.w, box.h, 0, 0, w, h);
    const b = encode(out, 'image/webp') ?? encode(out, 'image/jpeg');
    if (!b) throw new Error('foto non convertita');
    return b;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Foto originale, senza ritocchi (deciso con Mattia): si carica così com'è, purché lo spazio foto l'accetti
export const ORIGINAL_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const MAX_BYTES = 5 * 1024 * 1024;
export function originalImage(blob) {
  if (!ORIGINAL_TYPES[blob.type]) throw new Error('l\'originale si carica solo in JPEG, PNG o WebP: accendi «Ritocca la foto» per convertirla');
  if (blob.size > MAX_BYTES) throw new Error(`l'originale pesa ${(blob.size / 1048576).toFixed(1).replace('.', ',')} MB, oltre i 5 MB dello spazio foto: accendi «Ritocca la foto» per ridurla`);
  return blob;
}

// Foto da un indirizzo: si scarica solo se il sito lo permette (CORS), altrimenti un errore che dice come fare
export async function fetchImage(url) {
  let res;
  try { res = await fetch(url, { mode: 'cors' }); } catch {
    throw new Error('il sito non permette di scaricare la foto: salvala sul telefono o sul computer e caricala con «Carica foto»');
  }
  if (!res.ok) throw new Error(`il sito risponde ${res.status}`);
  const b = await res.blob();
  if (!b.type.startsWith('image/')) throw new Error('all\'indirizzo non c\'è un\'immagine');
  return b;
}

// Carica una foto già preparata nella cartella (es. «sealed») dell'utente; restituisce il percorso da salvare
export async function uploadPhoto(folder, blob) {
  const uid = await userId();
  const ext = ORIGINAL_TYPES[blob.type] ?? 'jpg';
  const path = `${uid}/${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
  if (error) throw new Error(error.message + '.' + HINT);
  return path;
}

// Elimina foto non più usate (errori ignorati: una foto rimasta occupa solo spazio)
export async function removePhotos(paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  try { await sb.storage.from(BUCKET).remove(list); } catch { /* ignorato */ }
}

// Indirizzi firmati delle foto (validi un giorno, tenuti in memoria finché valgono): Map percorso -> indirizzo
const signed = new Map();
export async function photoUrls(paths) {
  const now = Date.now();
  const need = [...new Set(paths.filter(Boolean))].filter((p) => !(signed.get(p)?.until > now));
  if (need.length) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(need, 86400);
    if (error) throw new Error(error.message + '.' + HINT);
    for (const x of data ?? []) if (x.signedUrl) signed.set(x.path, { url: x.signedUrl, until: now + 23 * 3600000 });
  }
  return new Map(paths.filter((p) => signed.has(p)).map((p) => [p, signed.get(p).url]));
}
