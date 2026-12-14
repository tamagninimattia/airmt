// Situazione patrimoniale: saldi di fine mese di tutti i conti patrimoniali, posizione e quadratura
import { h, noYear, alertsMark } from '../ui.js';
import { loadYear, yearList, pickYear, loadProvisional } from '../data.js';
import { computeActual, computeBudget } from '../engine/year.js';
import { currentMonth, provisionalMarks } from '../budget-model.js';
import { positionRows, negativeBudgets } from '../accounts-model.js';
import { loadExpanded, saveExpanded, readGrid } from '../grid.js';
import { MONTHS, isoDate } from '../format.js';

let S = null;

export async function render(root, { params }) {
  const years = await yearList();
  if (!years.length) return noYear(root, 'Situazione patrimoniale');
  const year = pickYear(years, params[0], +isoDate().slice(0, 4));
  // i movimenti provvisori non sono nei dati dell'anno: si leggono a parte, solo per il Progr. a richiesta
  const [data, provisional] = await Promise.all([loadYear(year), loadProvisional(year)]);
  const cur = currentMonth(data.months);
  S = { root, years, data, cur, provisional,
        result: { actual: computeActual(data), budget: computeBudget(data) },
        withProv: computeActual({ ...data, entries: [...data.entries, ...provisional] }),
        showProv: loadShowProv(),
        showZero: false,
        expanded: loadExpanded(year, cur) };
  draw();
}

// La scelta "mostra i provvisori" si ricorda nel browser
function loadShowProv() {
  try { return localStorage.getItem('patrimonio.provvisori') === '1'; } catch { return false; }
}
function saveShowProv(on) {
  try { localStorage.setItem('patrimonio.provvisori', on ? '1' : '0'); } catch { /* ignorato */ }
}

function draw() {
  const { data, result } = S;
  const closed = new Set(data.months.filter((m) => m.closed).map((m) => m.month - 1));
  const href = (a) => '#/partitario/' + data.year + '/' + encodeURIComponent(a.id);
  // con i provvisori cambia solo il Progr. (in lilla dove cambia); controlli e quadrature restano sul confermato
  // righe a zero tutto l'anno nascoste, salvo «Mostra anche le righe a zero»; per il confronto con i
  // provvisori le righe confermate ci sono tutte
  const opts = { hrefFor: href, showZero: S.showZero };
  const confirmedRows = positionRows(data, result, S.showProv ? { hrefFor: href } : opts);
  const rows = S.showProv ? positionRows(data, { ...result, actual: S.withProv }, opts) : confirmedRows;
  const marks = S.showProv ? provisionalMarks(rows, confirmedRows) : null;
  const negatives = negativeBudgets(data, result.budget);
  const grid = readGrid({ rows, expanded: S.expanded, cur: S.cur, closed, label: 'Conto', marks,
    onToggle: (m) => {
      if (S.expanded.has(m)) S.expanded.delete(m); else S.expanded.add(m);
      saveExpanded(data.year, S.expanded);
      draw();
    } });

  const prov = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: S.showProv });
  prov.addEventListener('change', () => { S.showProv = prov.checked; saveShowProv(prov.checked); draw(); });
  const showZero = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: S.showZero });
  showZero.addEventListener('change', () => { S.showZero = showZero.checked; draw(); });

  const months = (s) => s.map((v, m) => (v !== 0 ? MONTHS[m] : null)).filter(Boolean).join(', ');
  // solo gli avvisi: se è tutto a posto non si vede nulla
  const check = (label, s) => s.some((v) => v !== 0) &&
    h('li', { class: 'warn' }, `${label}: diversa da 0 in ${months(s)}. Controlla i conti economici senza canale e le Var.`);

  S.root.replaceChildren(h('div', { class: 'budget' },
    h('div', { class: 'budget-head' },
      h('h1', null, 'Situazione patrimoniale'),
      alertsMark([
        check('Quadratura del consuntivo', result.actual.quadratura),
        check('Quadratura del budget', result.budget.quadratura),
        // un conto che a budget va sotto zero anche in un solo mese va segnalato
        negatives.map(({ account, months: ms }) => h('li', { class: 'warn' },
          h('a', { href: href(account) }, account.name), ': budget negativo a fine ' +
          (ms.length === 12 ? 'di tutti i mesi' : ms.map((m) => MONTHS[m]).join(', ')) + '.'))]),
      S.years.length > 1 && h('nav', { class: 'tabs', 'aria-label': 'Anni' },
        S.years.map((y) => h('a', { href: '#/patrimonio/' + y, 'aria-current': y === data.year ? 'page' : null }, y))),
      h('div', { class: 'head-checks' },
        h('label', { class: 'check' }, showZero, ' Mostra anche le righe a zero'),
        h('label', { class: 'check' }, prov, ` Mostra i movimenti provvisori (${S.provisional.length})`))),
    h('div', { class: 'grid-wrap' }, grid)));
}
