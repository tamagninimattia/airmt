// P.IVA, Formazione professionale continua (deciso con Mattia, dicembre 2026; dal suo file «00. FPC»):
// due regolamenti, CNDCEC (commercialisti) e MEF (revisori legali), per trienni 2017-2019, 2020-2022, …
// Regole pure, senza dati veri.
// - Corsi (tabella piva_training_courses): data, titolo, ente, crediti CNDCEC (di cui obbligatori) e crediti MEF per
//   materia A (caratterizzanti la revisione), B (economia aziendale), C (complementari), D (ESG), già al netto di
//   quelli oltre i limiti del programma. I totali di un anno sono le somme dei corsi con la data in quell'anno.
// - Esonero per anno e regolamento (`piva_years.fpc_cndcec_exempt`, `fpc_mef_exempt`): «Non iscritto» o «Esonero
//   completo»; l'anno è a posto. Solo per il MEF anche «Esonero ESG» (deciso con Mattia): l'anno non deve avere i
//   crediti ESG e il minimo annuo è quello con esonero ESG (di base 20, di cui revisione come sempre).
// - MEF: il minimo del triennio è la somma dei minimi dei suoi anni, ciascuno con il suo esonero (deciso con
//   Mattia: 25 + 25 + 20 = 70, ESG 10 + 10 + 0 = 20; un anno esonerato del tutto conta 0); niente target triennali.
// - Target per triennio (`piva_years.fpc_targets` sulla riga del primo anno; un triennio senza target prende quelli
//   del triennio prima): CNDCEC crediti annui e di cui obbligatori, triennali e di cui obbligatori; MEF crediti
//   annui, di cui revisione (A) e di cui ESG (D), e gli stessi triennali.
// - Anno completo: esonerato, oppure crediti e «di cui» almeno ai minimi annui.
// - Triennio completo: tutti gli anni completi e, se nessun anno è esonerato, i totali almeno ai minimi triennali;
//   con un anno esonerato bastano gli anni senza esonero (deciso con Mattia).
import { round2 } from './format.js';

export const FIRST_TRIENNIUM = 2017;
export const EXEMPTIONS = ['Non iscritto', 'Esonero completo'];
export const ESG_EXEMPTION = 'Esonero ESG';
export const exemptionsFor = (reg) => (reg === 'mef' ? [...EXEMPTIONS, ESG_EXEMPTION] : EXEMPTIONS);
const isFull = (exempt) => EXEMPTIONS.includes(exempt);
export const MEF_SUBJECTS = { a: 'A · Caratterizzanti', b: 'B · Economia aziendale', c: 'C · Complementari', d: 'D · ESG' };
// valori di partenza dal file di Mattia (regolamenti in vigore quando l'ha compilato)
export const DEFAULT_TARGETS = {
  cndcec: { year: 20, yearMand: 0, tri: 90, triMand: 9 },
  mef: { year: 25, yearRev: 10, yearEsg: 10, yearNoEsg: 20 },
};

export const trienniumOf = (year) => year - ((((year - FIRST_TRIENNIUM) % 3) + 3) % 3);
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const yearOfDate = (d) => Number(String(d ?? '').slice(0, 4));

// Target del triennio che inizia in start: quelli scritti, altrimenti del triennio prima più vicino, altrimenti di base
export function trienniumTargets(params, start) {
  const rows = params.filter((r) => Number(r.year) <= start && trienniumOf(Number(r.year)) === Number(r.year)
    && r.fpc_targets && typeof r.fpc_targets === 'object').sort((a, b) => Number(b.year) - Number(a.year));
  const pick = (reg) => {
    const found = rows.find((r) => r.fpc_targets[reg]);
    return { ...DEFAULT_TARGETS[reg], ...(found ? found.fpc_targets[reg] : {}) };
  };
  const own = rows.find((r) => Number(r.year) === start);
  return { cndcec: pick('cndcec'), mef: pick('mef'), own: Boolean(own) };
}

// Totali dei corsi di un anno
export function yearTotals(courses, year) {
  const t = { count: 0, cndcec: 0, cndcecMand: 0, a: 0, b: 0, c: 0, d: 0 };
  for (const x of courses) {
    if (yearOfDate(x.course_date) !== year) continue;
    t.count += 1;
    t.cndcec += num(x.cndcec); t.cndcecMand += num(x.cndcec_mandatory);
    t.a += num(x.mef_a); t.b += num(x.mef_b); t.c += num(x.mef_c); t.d += num(x.mef_d);
  }
  for (const k of Object.keys(t)) t[k] = round2(t[k]);
  return { ...t, mef: round2(t.a + t.b + t.c + t.d), rev: t.a, esg: t.d };
}

// Stato di un anno: ok, esonero, in-corso (anno corrente o futuro non ancora completo), incompleto
function yearStatus(complete, exempt, year, thisYear) {
  if (exempt) return 'esonero';
  if (complete) return 'ok';
  return year >= thisYear ? 'in-corso' : 'incompleto';
}

/**
 * Trienni dal 2017-2019 (o dal primo con dati, se prima) a quello di oggi: [{ start, end, targets, cndcec: { years, totals, status }, mef: { … } }],
 * dove years = [{ year, exempt, …totali, status }] e status del triennio = ok, in-corso o incompleto.
 */
export function trainingTrienni(courses, params, today) {
  const thisYear = Number(today.slice(0, 4));
  const dataYears = [...courses.map((x) => yearOfDate(x.course_date)),
    ...params.filter((r) => r.fpc_cndcec_exempt || r.fpc_mef_exempt).map((r) => Number(r.year))].filter(Boolean);
  const first = Math.min(FIRST_TRIENNIUM, trienniumOf(Math.min(...dataYears, thisYear)));
  const last = trienniumOf(thisYear);
  const out = [];
  for (let start = first; start <= last; start += 3) {
    const targets = trienniumTargets(params, start);
    const end = start + 2;
    const reg = (key, exemptCol, checks, triChecks) => {
      const years = [start, start + 1, end].map((year) => {
        const t = yearTotals(courses, year);
        const exempt = params.find((r) => Number(r.year) === year)?.[exemptCol] || '';
        const esgOnly = exempt === ESG_EXEMPTION;
        const complete = checks.every(([field, target]) => (esgOnly && field === 'esg')
          || t[field] >= targets[key][esgOnly && target === 'year' ? 'yearNoEsg' : target]);
        return { year, exempt, fullExempt: isFull(exempt), esgExempt: esgOnly, ...t,
          status: yearStatus(complete, isFull(exempt), year, thisYear) };
      });
      const totals = {};
      for (const [field] of triChecks) totals[field] = round2(years.reduce((s, y) => s + y[field], 0));
      const anyExempt = years.some((y) => y.fullExempt);
      const esgExempt = years.some((y) => y.esgExempt);
      // minimi del triennio: CNDCEC scritti nei target; MEF somma dei minimi annui, anno per anno
      const tg = targets[key];
      const sum = (f) => round2(years.reduce((s, y) => s + (y.fullExempt ? 0 : f(y)), 0));
      const triTargets = key === 'mef'
        ? { tri: sum((y) => (y.esgExempt ? tg.yearNoEsg : tg.year)), triRev: sum(() => tg.yearRev), triEsg: sum((y) => (y.esgExempt ? 0 : tg.yearEsg)) }
        : { tri: tg.tri, triMand: tg.triMand };
      const yearsOk = years.every((y) => y.status === 'ok' || y.status === 'esonero');
      const triOk = (key === 'cndcec' && anyExempt) || triChecks.every(([field, target]) => totals[field] >= triTargets[target]);
      const status = yearsOk && triOk ? 'ok' : end >= thisYear ? 'in-corso' : 'incompleto';
      return { years, totals, anyExempt, esgExempt, triTargets, status };
    };
    out.push({ start, end, targets,
      cndcec: reg('cndcec', 'fpc_cndcec_exempt', [['cndcec', 'year'], ['cndcecMand', 'yearMand']], [['cndcec', 'tri'], ['cndcecMand', 'triMand']]),
      mef: reg('mef', 'fpc_mef_exempt', [['mef', 'year'], ['rev', 'yearRev'], ['esg', 'yearEsg']], [['mef', 'tri'], ['rev', 'triRev'], ['esg', 'triEsg']]) });
  }
  return out;
}

// Corsi filtrati per anno e testo, dal più recente
export function courseList(courses, year, query) {
  const words = String(query ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean);
  return courses.filter((x) => (!year || yearOfDate(x.course_date) === year)
    && words.every((w) => [x.title, x.provider, x.note, x.course_date].join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(w)))
    .sort((a, b) => String(b.course_date).localeCompare(String(a.course_date)) || String(a.title).localeCompare(String(b.title)));
}

// Controllo di un corso: { row, errors }
export function validateCourse(input, parse) {
  const errors = [];
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Scrivi la data del corso.');
  const title = String(input.title ?? '').trim();
  if (!title) errors.push('Scrivi il titolo del corso.');
  const credits = (v, label) => {
    const t = String(v ?? '').trim();
    if (!t) return 0;
    const n = parse(t);
    if (Number.isNaN(n) || n < 0 || n > 999) { errors.push(`${label}: scrivi un numero di crediti (anche 0).`); return 0; }
    return round2(n);
  };
  const row = {
    course_date: date, title, provider: String(input.provider ?? '').trim() || null,
    cndcec: credits(input.cndcec, 'Crediti CNDCEC'), cndcec_mandatory: credits(input.cndcecMand, 'Di cui obbligatori'),
    mef_a: credits(input.a, 'Materia A'), mef_b: credits(input.b, 'Materia B'), mef_c: credits(input.c, 'Materia C'), mef_d: credits(input.d, 'Materia D'),
    note: String(input.note ?? '').trim() || null,
  };
  if (row.cndcec_mandatory > row.cndcec) errors.push('I crediti CNDCEC obbligatori non possono superare i crediti CNDCEC.');
  if (!errors.length && row.cndcec + row.mef_a + row.mef_b + row.mef_c + row.mef_d === 0) errors.push('Scrivi almeno un credito, CNDCEC o MEF.');
  return { row, errors };
}

// Controllo dei target di un triennio: { targets: { cndcec, mef }, errors }
export function validateTargets(input, parse) {
  const errors = [];
  const out = { cndcec: {}, mef: {} };
  for (const reg of ['cndcec', 'mef']) {
    for (const k of Object.keys(DEFAULT_TARGETS[reg])) {
      const t = String(input[reg]?.[k] ?? '').trim();
      const n = t === '' ? NaN : parse(t);
      if (Number.isNaN(n) || n < 0 || n > 999) errors.push(`${reg === 'cndcec' ? 'CNDCEC' : 'MEF'}: scrivi tutti i target (anche 0).`);
      else out[reg][k] = round2(n);
    }
  }
  return { targets: out, errors: [...new Set(errors)] };
}
