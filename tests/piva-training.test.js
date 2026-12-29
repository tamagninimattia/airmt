// P.IVA, Formazione: crediti CNDCEC e MEF per anno e triennio (dati inventati)
import { test, eq } from './runner.js';
import * as F from '../js/piva-training-model.js';
import { parseAmount } from '../js/format.js';

const course = (date, cndcec, mand, a = 0, b = 0, c = 0, d = 0) => ({ id: date + cndcec, course_date: date, title: 'Corso', cndcec, cndcec_mandatory: mand, mef_a: a, mef_b: b, mef_c: c, mef_d: d });

test('Formazione: trienni, totali per anno e stati', () => {
  eq([F.trienniumOf(2017), F.trienniumOf(2019), F.trienniumOf(2020), F.trienniumOf(2026), F.trienniumOf(2016)], [2017, 2017, 2020, 2026, 2014]);
  const courses = [
    course('2020-03-01', 15, 2, 6, 0, 9, 0), course('2020-10-01', 15, 1, 5, 0, 5, 0),     // 2020: 30 (obbl. 3), MEF 25 (rev 11, ESG 0)
    course('2021-05-01', 25, 3), course('2022-05-01', 40, 4),
  ];
  const t = F.trainingTrienni(courses, [], '2022-12-31');
  eq(t.map((x) => [x.start, x.end]), [[2017, 2019], [2020, 2022]]);
  const c = t[1].cndcec;
  eq(c.years.map((y) => [y.year, y.cndcec, y.cndcecMand, y.status]), [[2020, 30, 3, 'ok'], [2021, 25, 3, 'ok'], [2022, 40, 4, 'ok']]);
  // 95 crediti (obbl. 10) nel triennio: ok
  eq([c.totals.cndcec, c.totals.cndcecMand, c.status], [95, 10, 'ok']);
  // MEF: il 2020 non ha i 10 di ESG; 2021 e 2022 senza crediti MEF
  const m = t[1].mef;
  eq(m.years.map((y) => [y.mef, y.rev, y.esg, y.status]), [[25, 11, 0, 'incompleto'], [0, 0, 0, 'incompleto'], [0, 0, 0, 'in-corso']]);
  eq(m.status, 'in-corso');
  // l'anno dopo il triennio è finito: incompleto
  eq(F.trainingTrienni(courses, [], '2023-01-10').find((x) => x.start === 2020).mef.status, 'incompleto');
});

test('Formazione: esonero e target per triennio', () => {
  // 2017 non iscritto, 2018 esonero: basta il 2019 completo, anche con 31 crediti nel triennio
  const params = [{ year: 2017, fpc_cndcec_exempt: 'Non iscritto' }, { year: 2018, fpc_cndcec_exempt: 'Esonero completo' }];
  const t = F.trainingTrienni([course('2019-06-01', 31, 7)], params, '2020-02-01').find((x) => x.start === 2017);
  eq([t.cndcec.years.map((y) => y.status), t.cndcec.anyExempt, t.cndcec.status], [['esonero', 'esonero', 'ok'], true, 'ok']);
  // senza esonero gli stessi crediti non bastano (31 < 90)
  eq(F.trainingTrienni([course('2017-06-01', 31, 7), course('2018-06-01', 20, 1), course('2019-06-01', 20, 1)], [], '2020-02-01')[0].cndcec.status, 'incompleto');
  // target scritti per il 2020, proposti al 2023; di base dal file
  const tp = [{ year: 2020, fpc_targets: { mef: { year: 20, yearRev: 10, yearEsg: 0, tri: 60, triRev: 20, triEsg: 0 } } }];
  eq([F.trienniumTargets(tp, 2023).mef.year, F.trienniumTargets(tp, 2023).own, F.trienniumTargets(tp, 2020).own, F.trienniumTargets(tp, 2017).mef.year, F.trienniumTargets(tp, 2023).cndcec.tri], [20, false, true, 25, 90]);
  // con i target ridotti il 2020 MEF (25, rev 11, ESG 0) è completo
  eq(F.trainingTrienni([course('2020-03-01', 0, 0, 11, 0, 14, 0)], tp, '2021-01-10')[1].mef.years[0].status, 'ok');
});

test('Formazione: corsi, filtri e controlli', () => {
  const list = [{ ...course('2024-02-01', 2, 0), title: 'Antiriciclaggio', provider: 'Ordine' }, { ...course('2025-03-01', 3, 0), title: 'Bilancio ESG' }];
  eq(F.courseList(list, 2024, '').map((x) => x.title), ['Antiriciclaggio']);
  eq(F.courseList(list, null, 'esg').map((x) => x.title), ['Bilancio ESG']);
  eq(F.courseList(list, null, 'ordine').length, 1);
  const ok = F.validateCourse({ date: '2025-04-01', title: ' Revisione ', cndcec: '4', cndcecMand: '', a: '2,5', d: '1' }, parseAmount);
  eq([ok.errors, ok.row.title, ok.row.cndcec, ok.row.cndcec_mandatory, ok.row.mef_a, ok.row.mef_d], [[], 'Revisione', 4, 0, 2.5, 1]);
  eq(F.validateCourse({ date: '', title: '', cndcec: '' }, parseAmount).errors.length, 2);
  eq(F.validateCourse({ date: '2025-04-01', title: 'X', cndcec: '2', cndcecMand: '3' }, parseAmount).errors.length, 1);
  eq(F.validateCourse({ date: '2025-04-01', title: 'X' }, parseAmount).errors, ['Scrivi almeno un credito, CNDCEC o MEF.']);
  eq(F.validateTargets({ cndcec: { year: '20', yearMand: '0', tri: '90', triMand: '9' }, mef: { year: '', yearRev: '10', yearEsg: '10', tri: '75', triRev: '30', triEsg: '30' } }, parseAmount).errors.length, 1);
});

test('Formazione: esonero ESG (solo MEF)', () => {
  // 2026 esonero ESG: bastano 20 crediti con 10 di revisione e 0 ESG; triennio = somma dei minimi annui: 70, rev. 30, ESG 20
  const params = [{ year: 2026, fpc_mef_exempt: 'Esonero ESG' }];
  const courses = [course('2026-03-01', 0, 0, 10, 0, 10, 0), course('2027-03-01', 0, 0, 10, 0, 10, 10), course('2028-03-01', 0, 0, 10, 0, 15, 10)];
  const t = F.trainingTrienni(courses, params, '2029-01-10').find((x) => x.start === 2026).mef;
  eq([t.years.map((y) => y.status), t.anyExempt, t.esgExempt, t.totals.esg, t.triTargets, t.status], [['ok', 'ok', 'ok'], false, true, 20, { tri: 70, triRev: 30, triEsg: 20 }, 'ok']);
  // con 19 crediti nel 2026 l'anno non basta
  const less = [course('2026-03-01', 0, 0, 10, 0, 9, 0), ...courses.slice(1)];
  eq(F.trainingTrienni(less, params, '2029-01-10').find((x) => x.start === 2026).mef.years[0].status, 'incompleto');
  // senza esonero lo stesso 2026 è incompleto (ESG 0 < 10)
  eq(F.trainingTrienni(courses, [], '2029-01-10').find((x) => x.start === 2026).mef.years[0].status, 'incompleto');
  eq([F.exemptionsFor('mef').includes('Esonero ESG'), F.exemptionsFor('cndcec').includes('Esonero ESG')], [true, false]);
});
