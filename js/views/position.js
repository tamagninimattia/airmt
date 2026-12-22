// Situazione patrimoniale: saldi di fine mese di tutti i conti patrimoniali, posizione e quadratura
import { h, noYear, alertsMark } from '../ui.js';
import { loadYear, yearList, pickYear, loadProvisional } from '../data.js';
import { computeActual, computeBudget } from '../engine/year.js';
import { currentMonth, provisionalMarks } from '../budget-model.js';
import { positionRows, negativeBudgets } from '../accounts-model.js';
import { loadExpanded, saveExpanded, readGrid } from '../grid.js';
import { MONTHS, isoDate, fmtEuro } from '../format.js';
import { sb, rowsAll } from '../db.js';
import { dossierMismatches } from '../eureka-link-model.js';

let S = null;

export async function render(root, { params }) {
  const years = await yearList();
  if (!years.length) return noYear(root, 'Situazione patrimoniale');
  const year = pickYear(years, params[0], +isoDate().slice(0, 4));
  // i movimenti provvisori non sono nei dati dell'anno: si leggono a parte, solo per il Progr. a richiesta
  const [data, provisional, eureka] = await Promise.all([loadYear(year), loadProvisional(year), loadEureka()]);
  const cur = currentMonth(data.months);
  S = { root, years, data, cur, provisional, eureka,
        result: { actual: computeActual(data), budget: computeBudget(data) },
        withProv: computeActual({ ...data, entries: [...data.entries, ...provisional] }),
        showProv: loadShowProv(),
        showZero: false,
        expanded: loadExpanded(year, cur) };
  draw();
}

// Movimenti di Eureka dei dossier collegati ad AirTM, per la quadratura del Dossier titoli. Se le tabelle
// non rispondono (o mancano le colonne del collegamento) il controllo semplicemente non c'è.
async function loadEureka() {
  try {
    const dossiers = await rowsAll(() => sb.from('dossier').select('id, airtm_account_id').order('id'));
    if (!dossiers.some((d) => d.airtm_account_id)) return null;
    const [acquisti, vendite] = await Promise.all([
      rowsAll(() => sb.from('acquisti').select('id, data, isin, titolo, qty, prezzo, tobin, comm, dossier_id').order('id')),
      rowsAll(() => sb.from('vendite').select('id, data, isin, titolo, qty, dossier_id').order('id'))]);
    return { dossiers, acquisti, vendite };
  } catch (e) {
    console.warn('Eureka non disponibile per la quadratura del Dossier titoli', e);
    return null;
  }
}

// Saldo del Dossier titoli a fine mese contro capitale investito di Eureka alla stessa data (deciso con
// Mattia): mese di oggi per l'anno in corso, dicembre per quelli passati, niente per quelli futuri
function dossierChecks(data, actual, eureka) {
  if (!eureka) return [];
  const today = isoDate();
  const y = +today.slice(0, 4);
  if (data.year > y) return [];
  const m = data.year === y ? +today.slice(5, 7) - 1 : 11;
  const until = new Date(Date.UTC(data.year, m + 1, 0)).toISOString().slice(0, 10);
  const balances = new Map([...actual.closing].map(([id, s]) => [id, s[m]]));
  return dossierMismatches(eureka.dossiers, eureka.acquisti, eureka.vendite, until, balances)
    .map((x) => ({ ...x, month: m, account: data.accounts.find((a) => a.id === x.account_id) }))
    .filter((x) => x.account);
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
  const dossier = dossierChecks(data, result.actual, S.eureka);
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
          (ms.length === 12 ? 'di tutti i mesi' : ms.map((m) => MONTHS[m]).join(', ')) + '.')),
        dossier.map((x) => h('li', { class: 'warn' },
          h('a', { href: href(x.account) }, x.account.name), `: saldo a fine ${MONTHS[x.month]} ${fmtEuro(x.balance)}, ` +
          `capitale investito in Eureka ${fmtEuro(x.capital)}: differenza ${fmtEuro(x.diff)}.`))]),
      S.years.length > 1 && h('nav', { class: 'tabs', 'aria-label': 'Anni' },
        S.years.map((y) => h('a', { href: '#/patrimonio/' + y, 'aria-current': y === data.year ? 'page' : null }, y))),
      h('div', { class: 'head-checks' },
        h('label', { class: 'check' }, showZero, ' Mostra anche le righe a zero'),
        h('label', { class: 'check' }, prov, ` Mostra i movimenti provvisori (${S.provisional.length})`))),
    h('div', { class: 'grid-wrap' }, grid)));
}
