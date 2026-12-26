// Anteprima delle carte di TCG (deciso con Mattia, dicembre 2026): toccando una carta si apre in grande (la foto, o
// per le gradate lo slab intero) su fondo scuro, con solo pulsanti piccoli in alto a destra (le azioni della vista e
// ✕) e sotto, discreta, «posizione / totale · descrizione». Si scorre tra le carte visibili nell'ordine della griglia
// con ‹ › ai lati (sotto sul telefono), con le frecce della tastiera e col dito; alla prima e all'ultima ci si ferma.
// Si chiude con Esc, ✕, un tocco fuori dalla carta o il pulsante «indietro» del telefono. Usata da masterset, Raw e gradate.
import { h, clearMsg } from './ui.js';

// passi indietro nella cronologia chiesti chiudendo un'anteprima: il popstate che ne arriva non chiude la successiva
let backs = 0, closeOpen = null;
window.addEventListener('popstate', () => { if (backs > 0) { backs--; return; } closeOpen?.(); });

/**
 * start: carta da mostrare; ids(): carte visibili nell'ordine della griglia (confrontate come testo)
 * show(id, redraw): nodo da mostrare in grande; redraw() lo ridisegna (una foto che non si carica, una ricerca finita)
 * caption(id): testo dopo «posizione / totale · »; preload(id): indirizzo da caricare in anticipo, o null
 * actions: [{ text, label, round, run(id, reopen) }]: l'anteprima si chiude e si esegue run; reopen() la riapre su
 * quella carta, se è ancora tra le visibili (si passa come chiusura della finestra aperta)
 * kind: classe in più (pv-slab per le gradate)
 */
export function openPreview(opts) {
  const { start, ids, show, caption, preload = () => null, actions = [], kind = '' } = opts;
  clearMsg();
  let cur = String(start);
  const list = () => ids().map(String);
  const stage = h('div', { class: 'pv-stage' + (kind ? ' ' + kind : '') });
  const cap = h('p', { class: 'pv-cap' });
  const prev = h('button', { type: 'button', class: 'pv-nav prev', 'aria-label': 'Carta precedente', title: 'Precedente (←)', onclick: () => go(-1) }, '‹');
  const next = h('button', { type: 'button', class: 'pv-nav next', 'aria-label': 'Carta successiva', title: 'Successiva (→)', onclick: () => go(1) }, '›');
  const reopen = (id) => { let used = false; return () => { if (used) return; used = true; if (list().includes(id)) openPreview({ ...opts, start: id }); }; };
  const buttons = actions.map((a) => h('button', { type: 'button', class: 'pv-btn' + (a.round ? ' round' : ''), 'aria-label': a.label, title: a.label,
    onclick: () => { const id = cur; dlg.close(); a.run(id, reopen(id)); } }, a.text));
  const close = h('button', { type: 'button', class: 'pv-btn round', 'aria-label': 'Chiudi l\'anteprima', title: 'Chiudi (Esc)', onclick: () => dlg.close() }, '✕');

  function draw() {
    const all = list();
    const i = all.indexOf(cur);
    if (i < 0) { dlg.close(); return; }
    stage.replaceChildren(show(cur, () => { if (all[i] === cur && dlg.open) draw(); }));
    cap.textContent = `${i + 1} / ${all.length} · ${caption(cur)}`;
    // una freccia che si spegne con il focus lo passa all'altra: altrimenti il focus esce dall'anteprima
    const had = document.activeElement;
    prev.disabled = i === 0;
    next.disabled = i === all.length - 1;
    if (had === next && next.disabled) (prev.disabled ? close : prev).focus();
    else if (had === prev && prev.disabled) (next.disabled ? close : next).focus();
    // la precedente e la successiva si caricano in anticipo
    for (const n of [all[i - 1], all[i + 1]]) { const u = n && preload(n); if (u) new Image().src = u; }
  }
  function go(d) {
    const all = list();
    const n = all[all.indexOf(cur) + d];
    if (!n) return;
    cur = n;
    draw();
  }

  const dlg = h('dialog', { class: 'pv-dlg', 'aria-label': 'Anteprima della carta' },
    h('div', { class: 'pv-top' }, buttons, close),
    h('div', { class: 'pv-body' }, prev, stage, next),
    cap);
  // frecce da tastiera ascoltate sulla pagina, così valgono anche se il focus è finito fuori dall'anteprima
  const onKey = (ev) => {
    if (!dlg.open || document.querySelector('dialog[open]:not(.pv-dlg)')) return;
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(-1); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); go(1); }
  };
  document.addEventListener('keydown', onKey);
  // un tocco fuori dalla carta e dai pulsanti chiude
  dlg.addEventListener('click', (ev) => { if (!ev.target.closest('button, .pv-card')) dlg.close(); });
  // col dito: scorrimento orizzontale di almeno 50 px
  let touch = null;
  stage.addEventListener('touchstart', (ev) => { const t = ev.touches[0]; touch = { x: t.clientX, y: t.clientY }; }, { passive: true });
  stage.addEventListener('touchend', (ev) => {
    if (!touch) return;
    const t = ev.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  });
  // il pulsante «indietro» del telefono chiude l'anteprima invece di lasciare la pagina
  history.pushState({ tcgPreview: true }, '');
  closeOpen = () => dlg.close();
  dlg.addEventListener('close', () => {
    closeOpen = null;
    document.removeEventListener('keydown', onKey);
    if (history.state?.tcgPreview) { backs++; history.back(); }
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  draw();
  (next.disabled ? close : next).focus();
}

// Foto grande per l'anteprima: { src, small } (la piccola se la grande non si carica), null = nessuna foto,
// undefined = ancora da cercare; alt e testo del riquadro senza foto
export function bigImage(p, alt, none, onFail) {
  if (p === undefined) return h('div', { class: 'pv-card pv-none' }, h('span', { class: 'muted' }, 'Cerco la foto…'));
  if (!p) return h('div', { class: 'pv-card pv-none' }, ...none, h('span', { class: 'muted' }, 'Foto non trovata'));
  const img = h('img', { class: 'pv-card', src: p.src, alt, decoding: 'async' });
  img.addEventListener('error', () => {
    if (p.small && img.getAttribute('src') !== p.small) img.src = p.small;
    else onFail?.();
  });
  return img;
}
