// Griglia a 12 mesi condivisa da Budget, schede conto e situazione patrimoniale:
// ogni mese mostra il Budget e, se esploso, anche Progr. e Scost.
import { h } from './ui.js';
import { variance } from './engine/year.js';
import { MONTHS, fmtAmount } from './format.js';
import { rowTotal } from './budget-model.js';

const SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

// Indice del totale annuo nell'insieme dei mesi esplosi
export const TOTAL = 12;

// Mesi esplosi (indici 0–11): il corrente di base, poi quelli scelti, ricordati per anno.
// Il totale annuo (TOTAL) è esploso di base; se ridotto si ricorda a parte, per tutti gli anni.
export function loadExpanded(year, cur) {
  let set = new Set([cur - 1]);
  try {
    const saved = JSON.parse(localStorage.getItem('budget.expanded.' + year));
    if (Array.isArray(saved)) set = new Set(saved.filter((m) => m >= 0 && m < 12));
    if (localStorage.getItem('budget.totale') !== 'ridotto') set.add(TOTAL);
  } catch { set.add(TOTAL); /* memoria del browser non disponibile: si parte dal mese corrente */ }
  return set;
}

export function saveExpanded(year, expanded) {
  try {
    localStorage.setItem('budget.expanded.' + year, JSON.stringify([...expanded].filter((m) => m < 12)));
    if (expanded.has(TOTAL)) localStorage.removeItem('budget.totale');
    else localStorage.setItem('budget.totale', 'ridotto');
  } catch { /* ignorato */ }
}

// Colonna dei nomi ridimensionabile come in Excel: si trascina il bordo destro dell'intestazione,
// doppio clic per tornare alla larghezza di base. La larghezza (px) si ricorda nel browser con "key".
export function resizableLabel(table, key, { min = 120, max = 640 } = {}) {
  const corner = table.querySelector('th.corner');
  if (!corner) return;
  const apply = (px) => table.style.setProperty('--label-w', px ? px + 'px' : null);
  let saved = null;
  try { saved = Number(localStorage.getItem(key)) || null; } catch { /* ignorato */ }
  apply(saved);

  const grip = h('span', { class: 'col-resize', role: 'separator', 'aria-orientation': 'vertical',
                           title: 'Trascina per allargare o stringere la colonna (doppio clic: larghezza di base)' });
  grip.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    grip.setPointerCapture(ev.pointerId);
    const startX = ev.clientX;
    const startW = corner.getBoundingClientRect().width;
    table.classList.add('resizing');
    const move = (e) => apply(Math.round(Math.min(max, Math.max(min, startW + e.clientX - startX))));
    const up = () => {
      grip.removeEventListener('pointermove', move);
      table.classList.remove('resizing');
      const w = parseInt(table.style.getPropertyValue('--label-w'), 10);
      try { if (w) localStorage.setItem(key, String(w)); } catch { /* ignorato */ }
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  grip.addEventListener('dblclick', () => {
    apply(null);
    try { localStorage.removeItem(key); } catch { /* ignorato */ }
  });
  corner.append(grip);
}

// prevYear: colonne dell'anno prima (Budget e Scost.) dopo il totale, solo nel Budget
export function columnCount(expanded, prevYear = null) {
  return 1 + [...Array(13).keys()].reduce((n, m) => n + (expanded.has(m) ? 3 : 1), 0) + (prevYear ? 2 : 0);
}

// Le due righe di intestazione: mesi (pulsanti che esplodono) e Budget / Progr. / Scost.
export function monthHeader({ expanded, cur, closed, onToggle, label = 'Voce', prevYear = null }) {
  const head1 = [h('th', { class: 'label corner', rowspan: 2, scope: 'col' }, label)];
  const head2 = [];
  for (let m = 0; m < 12; m++) {
    const open = expanded.has(m);
    head1.push(h('th', { colspan: open ? 3 : 1, scope: 'colgroup',
                         class: 'month mstart' + (closed.has(m) ? ' closed' : '') + (m === cur - 1 ? ' current' : '') },
      h('button', { type: 'button', 'aria-expanded': String(open), onclick: () => onToggle(m),
                    title: open ? 'Mostra solo il budget' : 'Mostra anche Progr. e Scost.' },
        (open ? '▾ ' : '▸ ') + (open ? MONTHS[m] : SHORT[m])),
      closed.has(m) && h('span', { class: 'tag' }, 'chiuso')));
    head2.push(h('th', { class: 'sub mstart' }, 'Budget'));
    if (open) head2.push(h('th', { class: 'sub' }, 'Progr.'), h('th', { class: 'sub' }, 'Scost.'));
  }
  const tot = expanded.has(TOTAL);
  head1.push(h('th', { colspan: tot ? 3 : 1, scope: 'colgroup', class: 'month mstart total-col' },
    h('button', { type: 'button', 'aria-expanded': String(tot), onclick: () => onToggle(TOTAL),
                  title: tot ? 'Mostra solo il budget' : 'Mostra anche Progr. e Scost.' },
      (tot ? '▾ Totale anno' : '▸ Totale'))));
  head2.push(h('th', { class: 'sub mstart' }, 'Budget'));
  if (tot) head2.push(h('th', { class: 'sub' }, 'Progr.'), h('th', { class: 'sub' }, 'Scost.'));
  if (prevYear) {
    head1.push(h('th', { colspan: 2, scope: 'colgroup', class: 'month mstart total-col prev-col',
                         title: `Budget dell'anno ${prevYear} (a fine anno coincide con il consuntivo) e scostamento di quest'anno` },
      'Anno ' + prevYear));
    head2.push(h('th', { class: 'sub mstart' }, 'Budget'), h('th', { class: 'sub' }, 'Scost.'));
  }
  return h('thead', null, h('tr', null, head1), h('tr', null, head2));
}

// Testo e colori di una cella numerica. Nelle righe di dettaglio lo zero resta vuoto.
// Rosso: scostamento sfavorevole, controllo diverso da 0, saldo negativo (righe con negRed).
// Verde: scostamento favorevole (ricavi sopra il budget, costi sotto), controllo a 0.
// Se la cella ha uno span .v (accanto ad altri elementi, come il "+" del Budget) il numero va lì.
export function setNum(td, v, row, { scost = false } = {}) {
  const quiet = row.type === 'line' || row.type === 'var';
  const text = v == null || (v === 0 && quiet) ? '' : fmtAmount(v);
  const target = td.querySelector(':scope > .v') ?? td;
  if (target.textContent !== text) target.textContent = text;
  // toggle con un secondo argomento non booleano inverte la classe: va sempre forzato a true/false
  td.classList.toggle('bad', Boolean(v != null && ((scost && v < 0) || (row.type === 'check' && v !== 0) || (!scost && row.negRed && v < 0))));
  td.classList.toggle('good', Boolean(v != null && ((scost && v > 0) || (row.type === 'check' && v === 0))));
}

// Scostamento di una cella, null se la riga non lo prevede
export const cellVariance = (row, b, a) => (a == null || b == null || !row.kind ? null : variance(row.kind, b, a));

// Budget raggiunto: il consuntivo coincide con un budget diverso da zero (scostamento 0).
// Nel Budget la cella da digitare passa da gialla a verde.
export const budgetReached = (row, b, a) => Boolean(b && cellVariance(row, b, a) === 0);

// Griglia in sola lettura. rows: { key, type, label, code?, href?, kind?, budget, actual?, total, negRed?, badge?, calc? }
// calc: budget calcolato dall'app, nome in corsivo con la spiegazione passandoci sopra
// type: 'head' | 'sub' | 'line' | 'total' | 'check'
// marks: Map key -> [12 mesi + totale] delle celle Progr. che comprendono movimenti provvisori (in lilla)
export function readGrid({ rows, expanded, cur, closed, onToggle, label, marks = null }) {
  const ncols = columnCount(expanded);
  const body = rows.map((row) => {
    if (row.type === 'head' || row.type === 'sub') {
      return h('tr', { class: row.type }, h('th', { colspan: ncols, scope: 'colgroup' }, h('span', null, row.label)));
    }
    const cells = [h('th', { scope: 'row', class: 'label' },
      row.href ? h('a', { href: row.href, class: 'name' }, row.label)
        : h('span', row.calc ? { class: 'name calc-name', title: 'Budget calcolato dall\'app' } : { class: 'name' }, row.label),
      row.code && h('code', null, row.code),
      row.badge && h('span', { class: 'badge' }, row.badge))];
    for (let m = 0; m < 12; m++) {
      const b = row.budget?.[m] ?? null;
      const td = h('td', { class: 'num mstart' });
      setNum(td, b, row);
      cells.push(td);
      if (expanded.has(m)) {
        const a = row.actual?.[m] ?? null;
        const ta = h('td', { class: 'num a' + (m + 1 > cur ? ' future' : '') + (marks?.get(row.key)?.[m] ? ' prov' : '') });
        const ts = h('td', { class: 'num s' });
        setNum(ta, a, row);
        setNum(ts, cellVariance(row, b, a), row, { scost: true });
        cells.push(ta, ts);
      }
    }
    const tb = rowTotal(row, row.budget);
    const ta = rowTotal(row, row.actual);
    const td = h('td', { class: 'num mstart tot' });
    setNum(td, tb, row);
    cells.push(td);
    if (expanded.has(TOTAL)) {
      const tds = [h('td', { class: 'num a tot' + (marks?.get(row.key)?.[12] ? ' prov' : '') }), h('td', { class: 'num s tot' })];
      setNum(tds[0], ta, row);
      setNum(tds[1], cellVariance(row, tb, ta), row, { scost: true });
      cells.push(...tds);
    }
    return h('tr', { class: row.type + (row.inactive ? ' inactive' : '') }, cells);
  });
  return h('table', { class: 'grid' }, monthHeader({ expanded, cur, closed, onToggle, label }), h('tbody', null, body));
}

// Griglia alta fino in fondo alla finestra (deciso con Mattia, Budget e Patrimonio): l'altezza massima del
// riquadro che scorre è lo spazio dalla sua cima al fondo della finestra; si ricalcola quando la finestra
// cambia. Sul telefono resta la regola del CSS (sotto c'è il logo volante).
const fitted = new Set();
let listening = false;
const GAP = 12;   // margine in fondo, in px
function fit(wrap) {
  if (window.innerWidth < 640) { wrap.style.maxHeight = ''; return; }
  const top = wrap.getBoundingClientRect().top + window.scrollY;
  wrap.style.maxHeight = Math.max(240, window.innerHeight - top - GAP) + 'px';
}
export function fitToWindow(wrap) {
  if (!wrap) return;
  if (!listening) {
    listening = true;
    window.addEventListener('resize', () => {
      for (const w of fitted) if (w.isConnected) fit(w); else fitted.delete(w);
    });
  }
  fitted.add(wrap);
  fit(wrap);
}
