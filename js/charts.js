// Due grafici SVG semplici, senza librerie: linee (andamento nel tempo) e barre orizzontali
// di una sola serie con le etichette dati (budget per categoria). Colori dalla palette validata (blu/arancio:
// ΔE daltonici 24,7, contrasto ≥ 3:1 sul bianco); il budget è anche tratteggiato nel grafico
// a linee, così le serie si distinguono senza il colore. Legenda dove ci sono due serie, tooltip al passaggio.
import { h } from './ui.js';
import { fmtAmount, MONTHS } from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

// Come h() di ui.js, per gli elementi SVG
function s(tag, attrs, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Importo intero con separatore delle migliaia, per assi ed etichette
const whole = (v) => fmtAmount(Math.round(v)).replace(/,00$/, '');

// Tre o quattro valori "tondi" che coprono [min, max]
function niceTicks(min, max, count = 4) {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((k) => k >= raw);
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

function legend(items) {
  return h('ul', { class: 'legend' }, items.map((i) => h('li', null,
    h('span', { class: 'swatch ' + i.cls, 'aria-hidden': 'true' }), i.label)));
}

// Riquadro informativo che segue il puntatore dentro la figura
function tooltip(figure) {
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  figure.append(tip);
  return {
    show(html, x, y) {
      tip.replaceChildren(...html.filter(Boolean));
      tip.hidden = false;
      const box = figure.getBoundingClientRect();
      const left = Math.min(Math.max(x - box.left + 12, 0), box.width - tip.offsetWidth);
      tip.style.left = left + 'px';
      tip.style.top = Math.max(y - box.top - tip.offsetHeight - 10, 0) + 'px';
    },
    hide() { tip.hidden = true; }
  };
}

// Disegna l'SVG alla larghezza reale del riquadro (così il testo resta a 12px e non si
// rimpicciolisce) e lo ridisegna quando la larghezza cambia
function responsive(figure, draw) {
  const plot = h('div', { class: 'plot' });
  figure.append(plot);
  let width = 0;
  const redraw = (w) => {
    w = Math.max(280, Math.round(w));
    if (w === width) return;
    width = w;
    plot.replaceChildren(draw(w));
  };
  redraw(560);
  if (window.ResizeObserver) new ResizeObserver(([e]) => redraw(e.contentRect.width)).observe(plot);
}

/**
 * Andamento mensile di due serie (budget e consuntivo) con un punto d'arrivo.
 * budget, actual: 12 valori (actual può avere null nei mesi futuri); goal: { value, label }
 * market (facoltativa): 12 valori come actual, il patrimonio a valori di mercato
 */
export function lineChart({ title, budget, actual, goal, caption, market = null }) {
  const hasMarket = Boolean(market?.some((v) => v != null));
  const values = [...budget, ...actual, ...(hasMarket ? market : []), goal?.value].filter((v) => v != null);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const y0 = ticks[0];
  const y1 = ticks.at(-1);
  const lastActual = actual.reduce((last, v, m) => (v != null ? m : last), -1);

  const figure = h('figure', { class: 'chart-box' },
    h('figcaption', null, h('strong', null, title), caption && h('span', { class: 'hint' }, caption)),
    legend([{ cls: 'actual', label: 'Consuntivo' }, hasMarket && { cls: 'market', label: 'A valori di mercato' },
            { cls: 'budget dashed', label: 'Budget' },
            goal && { cls: 'goal', label: goal.label }].filter(Boolean)));
  const tip = tooltip(figure);

  responsive(figure, (W) => {
    const H = 240, L = 58, R = 16, T = 16, B = 28;
    const x = (m) => L + (m * (W - L - R)) / 11;
    const y = (v) => T + ((y1 - v) * (H - T - B)) / (y1 - y0 || 1);
    const path = (series) => series.map((v, m) => (v == null ? null : `${x(m)},${y(v)}`))
      .filter(Boolean).map((p, i) => (i ? 'L' : 'M') + p).join(' ');
    const band = (W - L - R) / 11;
    const every = band < 34 ? 2 : 1;   // sul telefono un mese sì e uno no

    const cross = s('line', { y1: T, y2: H - B, class: 'crosshair', visibility: 'hidden' });
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
                           'aria-label': `${title}: budget a dicembre ${whole(budget[11])} €` +
                             (lastActual >= 0 ? `, consuntivo a ${MONTHS[lastActual]} ${whole(actual[lastActual])} €` : '') +
                             (hasMarket && lastActual >= 0 && market[lastActual] != null ? `, a valori di mercato ${whole(market[lastActual])} €` : '') +
                             (goal ? `, ${goal.label} ${whole(goal.value)} €` : '') },
      // griglia e assi, recessivi
      ticks.map((t) => s('g', null,
        s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'grid-line' }),
        s('text', { x: L - 8, y: y(t) + 4, class: 'axis', 'text-anchor': 'end' }, whole(t)))),
      SHORT.map((label, m) => (m % every ? null
        : s('text', { x: x(m), y: H - 8, class: 'axis', 'text-anchor': 'middle' }, label))),
      // serie
      s('path', { d: path(budget), class: 'line budget' }),
      lastActual >= 0 && s('path', { d: path(actual), class: 'line actual' }),
      lastActual >= 0 && s('circle', { cx: x(lastActual), cy: y(actual[lastActual]), r: 5, class: 'dot actual' }),
      hasMarket && s('path', { d: path(market), class: 'line market' }),
      hasMarket && lastActual >= 0 && market[lastActual] != null && s('circle', { cx: x(lastActual), cy: y(market[lastActual]), r: 5, class: 'dot market' }),
      // traguardo a dicembre: etichetta sopra o sotto, dove non tocca la linea del budget
      goal && s('g', { class: 'goal' },
        s('line', { x1: x(11) - 10, x2: x(11) + 6, y1: y(goal.value), y2: y(goal.value) }),
        s('text', { x: x(11) - 14, y: y(goal.value) + (goal.value >= budget[10] ? -8 : 18), 'text-anchor': 'end' },
          `${goal.label} ${whole(goal.value)}`)),
      cross);

    // zone di passaggio per mese, più larghe dei segni
    SHORT.forEach((_, m) => {
      const hit = s('rect', { x: x(m) - band / 2, y: T, width: band, height: H - T - B, class: 'hit' });
      hit.addEventListener('pointerenter', (ev) => {
        cross.setAttribute('x1', x(m));
        cross.setAttribute('x2', x(m));
        cross.setAttribute('visibility', 'visible');
        tip.show([h('strong', null, MONTHS[m]),
          h('div', null, h('span', { class: 'swatch budget dashed' }), 'Budget ', fmtAmount(budget[m]), ' €'),
          actual[m] != null && h('div', null, h('span', { class: 'swatch actual' }), 'Consuntivo ', fmtAmount(actual[m]), ' €'),
          hasMarket && market[m] != null && h('div', null, h('span', { class: 'swatch market' }), 'A valori di mercato ', fmtAmount(market[m]), ' €')],
          ev.clientX, ev.clientY);
      });
      hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hide(); });
      svg.append(hit);
    });
    return svg;
  });
  return figure;
}

// Barre orizzontali di una sola serie (es. budget per sezione), con l'importo in fondo a ogni barra.
// Una serie: niente legenda, il titolo la nomina; tooltip al passaggio come negli altri grafici.
export function valueBars({ title, items, caption, cls = 'budget', seriesLabel = 'Budget' }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const figure = h('figure', { class: 'chart-box' },
    h('figcaption', null, h('strong', null, title), caption && h('span', { class: 'hint' }, caption)));
  const tip = tooltip(figure);

  responsive(figure, (W) => {
    const L = W < 420 ? 112 : 150, R = 84, ROW = 28, BAR = 14, T = 4;
    const H = T + items.length * ROW;
    const len = (v) => (Math.max(0, v) * (W - L - R)) / max;
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
      'aria-label': title + ': ' + items.map((i) => `${i.label} ${whole(i.value)}`).join('; ') },
      s('line', { x1: L, x2: L, y1: 0, y2: H, class: 'baseline' }));

    items.forEach((i, k) => {
      const top = T + k * ROW;
      const w = len(i.value);
      const r = Math.min(4, w, BAR / 2);
      const row = s('g', { class: 'bar-row' },
        s('text', { x: L - 8, y: top + BAR - 2, class: 'label', 'text-anchor': 'end' }, i.label),
        w > 0 && s('path', { class: 'bar ' + cls,
          d: `M${L},${top} H${L + w - r} Q${L + w},${top} ${L + w},${top + r} V${top + BAR - r} Q${L + w},${top + BAR} ${L + w - r},${top + BAR} H${L} Z` }),
        // etichetta dati: subito dopo la barra, nell'inchiostro del testo
        s('text', { x: L + w + 6, y: top + BAR - 2, class: 'value' }, whole(i.value) + ' €'),
        s('rect', { x: 0, y: top - 6, width: W, height: ROW, class: 'hit' }));
      row.addEventListener('pointerenter', (ev) => tip.show([
        h('strong', null, i.label),
        h('div', null, h('span', { class: 'swatch ' + cls }), seriesLabel + ' ', fmtAmount(i.value), ' €')],
        ev.clientX, ev.clientY));
      row.addEventListener('pointerleave', () => tip.hide());
      svg.append(row);
    });
    return svg;
  });
  return figure;
}

/**
 * Saldo giorno per giorno di un anno (deciso con Mattia, Panoramica di P.IVA): una serie a gradini, piena fino a oggi
 * e tratteggiata in lilla dopo (movimenti previsti); linea dello zero se il saldo scende sotto, segno di oggi,
 * punto e valore a fine anno e al minimo dopo oggi. days: [{ date, balance, items }]; today: 'AAAA-MM-GG';
 * describe(day) -> nodi del suggerimento (movimenti del giorno).
 */
// budget (facoltativo, dal 2027): { opening, closing[12] } saldo di budget a fine mese, arancio tratteggiato da punto a punto
export function balanceChart({ title, caption, days, today, describe = () => [], budget = null }) {
  const n = days.length;
  // fine mese: indice dell'ultimo giorno di ogni mese
  const monthEnds = days.map((d, i) => (i === n - 1 || days[i + 1].date.slice(5, 7) !== d.date.slice(5, 7) ? i : null)).filter((i) => i != null);
  const values = [...days.map((d) => d.balance), ...(budget ? [budget.opening, ...budget.closing] : [])];
  const min = Math.min(...values), max = Math.max(...values);
  const ticks = niceTicks(Math.min(min, min < 0 ? 0 : min), Math.max(max, min < 0 ? 0 : max));
  const y0 = ticks[0], y1 = ticks.at(-1);
  // ultimo giorno passato o di oggi: fin lì la linea è piena
  const past = days.reduce((last, d, i) => (d.date <= today ? i : last), -1);
  const future = days.slice(past + 1);
  const low = future.length ? future.reduce((a, d) => (d.balance < a.balance ? d : a), future[0]) : null;
  const fmtDay = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

  const figure = h('figure', { class: 'chart-box' },
    h('figcaption', null, h('strong', null, title), caption && h('span', { class: 'hint' }, caption)),
    past < n - 1 || budget ? legend([past >= 0 && { cls: 'actual', label: budget ? 'Consuntivo' : 'Fino a oggi' },
      past < n - 1 && { cls: 'forecast dashed', label: budget ? 'Previsto' : 'Con i movimenti previsti' },
      budget && { cls: 'budget dashed', label: 'Budget a fine mese' }].filter(Boolean)) : '');
  const tip = tooltip(figure);

  responsive(figure, (W) => {
    const H = 280, L = 64, R = 60, T = 16, B = 28;
    const x = (i) => L + (i * (W - L - R)) / Math.max(1, n - 1);
    const y = (v) => T + ((y1 - v) * (H - T - B)) / (y1 - y0 || 1);
    // gradini: il saldo cambia nel giorno del movimento
    const steps = (from, to) => {
      let d = '';
      for (let i = from; i <= to; i++) {
        if (i === from) d += `M${x(i)},${y(days[i].balance)}`;
        else d += ` H${x(i)} V${y(days[i].balance)}`;
      }
      return d;
    };
    const starts = days.map((d, i) => (d.date.slice(8) === '01' ? i : null)).filter((i) => i != null);
    const every = (W - L - R) / 12 < 34 ? 2 : 1;
    const cross = s('line', { y1: T, y2: H - B, class: 'crosshair', visibility: 'hidden' });
    const dot = s('circle', { r: 4, class: 'dot actual', visibility: 'hidden' });
    const last = days[n - 1];
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
      'aria-label': `${title}: saldo a fine anno ${whole(last.balance)} €` + (low ? `, minimo previsto ${whole(low.balance)} € il ${fmtDay(low.date)}` : '') },
      ticks.map((t) => s('g', null,
        s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: t === 0 && min < 0 ? 'zero-line' : 'grid-line' }),
        s('text', { x: L - 8, y: y(t) + 4, class: 'axis', 'text-anchor': 'end' }, whole(t)))),
      starts.map((i, m) => (m % every ? null : s('text', { x: x(Math.min(n - 1, i + 15)), y: H - 8, class: 'axis', 'text-anchor': 'middle' }, SHORT[m]))),
      starts.slice(1).map((i) => s('line', { x1: x(i), x2: x(i), y1: H - B, y2: H - B + 4, class: 'grid-line' })),
      past >= 0 && s('path', { d: steps(0, past), class: 'line actual' }),
      past < n - 1 && s('path', { d: steps(Math.max(0, past), n - 1), class: 'line forecast' }),
      budget && s('path', { d: `M${x(0)},${y(budget.opening)} ` + monthEnds.map((i, m) => `L${x(i)},${y(budget.closing[m])}`).join(' '), class: 'line budget' }),
      budget && monthEnds.map((i, m) => s('circle', { cx: x(i), cy: y(budget.closing[m]), r: 3, class: 'dot budget' })),
      // oggi
      // oggi: etichetta in basso, dal lato con più spazio
      past >= 0 && past < n - 1 && s('g', { class: 'today-mark' },
        s('line', { x1: x(past), x2: x(past), y1: T, y2: H - B }),
        s('text', { x: x(past) + (past > n / 2 ? -4 : 4), y: H - B - 5, 'text-anchor': past > n / 2 ? 'end' : 'start' }, 'oggi')),
      // etichette dati selettive: minimo dopo oggi (sotto il punto, verso l'interno) e fine anno (a destra)
      // il minimo non si ripete se coincide con il valore di fine anno; vicino all'asse va sopra il punto
      low && low !== last && low.balance !== last.balance && (() => {
        const lx = x(days.indexOf(low));
        const ly = y(low.balance);
        const left = lx - L > 90;
        const below = ly + 16 < H - B - 2;
        return s('g', null,
          s('circle', { cx: lx, cy: ly, r: 4, class: 'dot forecast' }),
          s('text', { x: lx + (left ? -6 : 6), y: below ? ly + 16 : ly - 8, class: 'value', 'text-anchor': left ? 'end' : 'start' }, `minimo ${whole(low.balance)}`));
      })(),
      s('circle', { cx: x(n - 1), cy: y(last.balance), r: 4, class: 'dot ' + (past < n - 1 ? 'forecast' : 'actual') }),
      s('text', { x: x(n - 1) + 8, y: y(last.balance) + 4, class: 'value', 'text-anchor': 'start' }, whole(last.balance)),
      cross, dot);

    const hit = s('rect', { x: L, y: T, width: W - L - R, height: H - T - B, class: 'hit' });
    const show = (ev) => {
      const box = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - box.left - L) * (n - 1)) / (W - L - R))));
      const d = days[i];
      for (const a of ['x1', 'x2']) cross.setAttribute(a, x(i));
      cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(i));
      dot.setAttribute('cy', y(d.balance));
      dot.setAttribute('class', 'dot ' + (i > past ? 'forecast' : 'actual'));
      dot.setAttribute('visibility', 'visible');
      tip.show([h('strong', null, fmtDay(d.date)),
        h('div', null, h('span', { class: 'swatch ' + (i > past ? 'forecast dashed' : 'actual') }), budget ? (i > past ? 'Previsto ' : 'Consuntivo ') : 'Saldo ', fmtAmount(d.balance), ' €'),
        budget ? h('div', null, h('span', { class: 'swatch budget dashed' }), `Budget a fine ${SHORT[Number(d.date.slice(5, 7)) - 1]} `, fmtAmount(budget.closing[Number(d.date.slice(5, 7)) - 1]), ' €') : '',
        ...describe(d)], ev.clientX, ev.clientY);
    };
    hit.addEventListener('pointermove', show);
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hide(); });
    svg.append(hit);
    return svg;
  });
  return figure;
}
