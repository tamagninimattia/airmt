// Foto «mie» delle carte (deciso con Mattia, dicembre 2026): la foto trovata (TCGdex, pokeos, pokemontcg.io, indirizzo)
// o un file si prepara come quelle dei sealed (bordo tolto se richiesto, 1000 px, WebP) e si carica nello spazio foto,
// così resta anche se la fonte cambia o sparisce. Qui: interruttore del bordo, salvataggio da indirizzi o da file e
// «Salva tutte» con avanzamento e «Interrompi».
import * as P from './photo-store.js';
import { h } from './ui.js';

const KEY = 'tcg.foto.bordo';
export const trimOn = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };

// Interruttore «Togli il bordo» (ricordato nel browser, acceso di base)
export function trimSwitch() {
  const box = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: trimOn() });
  box.addEventListener('change', () => { try { localStorage.setItem(KEY, box.checked ? '1' : '0'); } catch { /* ignorato */ } });
  return h('label', { class: 'check', title: 'Toglie il margine bianco o nero attorno alla foto (al massimo il 12% per lato)' }, box, ' Togli il bordo');
}

// Scarica la prima foto che riesce tra gli indirizzi (in ordine), la prepara e la carica: restituisce il percorso
export async function saveFromUrls(urls, folder, trim = trimOn()) {
  let blob = null, last = null;
  for (const u of [...new Set(urls.filter(Boolean))]) {
    try { blob = await P.fetchImage(u); break; } catch (e) { last = e; }
  }
  if (!blob) throw last ?? new Error('nessuna foto da salvare');
  return P.uploadPhoto(folder, await P.prepareImage(blob, { trim }));
}

export async function saveFromFile(file, folder, trim = trimOn()) {
  return P.uploadPhoto(folder, await P.prepareImage(file, { trim }));
}

// Scelta di un file d'immagine (sul telefono anche la fotocamera): Promise del file o null
export function pickFile() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
    input.addEventListener('change', () => { resolve(input.files[0] ?? null); input.remove(); });
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

/**
 * «Salva tutte»: work(item) per ogni elemento, 3 alla volta, con una finestra di avanzamento e «Interrompi».
 * Restituisce { done, failed: [{ item, error }], stopped }.
 */
export function bulkSave(items, work, { title = 'Salvo le foto' } = {}) {
  return new Promise((resolve) => {
    let done = 0, stopped = false;
    const failed = [];
    const text = h('p', null, `0 di ${items.length}…`);
    const bar = h('progress', { max: items.length, value: 0 });
    const stop = h('button', { type: 'button', class: 'quiet', onclick: () => { stopped = true; stop.disabled = true; stop.textContent = 'Mi fermo…'; } }, 'Interrompi');
    const dlg = h('dialog', { class: 'sheet' }, h('h2', null, title), text, bar, h('div', { class: 'actions' }, stop));
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(dlg);
    dlg.showModal();
    const queue = [...items];
    const worker = async () => {
      while (queue.length && !stopped) {
        const item = queue.shift();
        try { await work(item); } catch (error) { failed.push({ item, error }); }
        done++;
        bar.value = done;
        text.textContent = `${done} di ${items.length}${failed.length ? ` (${failed.length} non riuscite)` : ''}…`;
      }
    };
    Promise.all([worker(), worker(), worker()]).then(() => {
      dlg.close();
      dlg.remove();
      resolve({ done: done - failed.length, failed, stopped });
    });
  });
}
