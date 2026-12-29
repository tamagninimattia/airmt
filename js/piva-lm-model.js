// P.IVA, Quadro LM (deciso con Mattia, dicembre 2026): righi LM21-LM39 (Sezione III, regime forfetario) e
// LM42-LM47 (Sezione IV, imposta dovuta) dei modelli Redditi PF 2025 e 2026, compilati dagli anni della scheda
// Imposte (`taxYears`); senza LM37, LM41, LM48 e LM49, che Mattia non usa. Regole pure, senza importi veri.
// - LM21: requisiti e assenza di cause ostative sempre spuntati; «nuova attività» (art. 1, comma 65) quando l'aliquota
//   dell'anno è il 5%; codice ATECO scritto a mano (`piva_years.lm_codes.ateco`).
// - LM22: codice attività (`lm_codes.activity`), coefficiente, componenti positivi = compensi incassati, reddito per
//   attività = compensi × coefficiente, colonna 6 = 2 (lavoro autonomo).
// - Concordato (modello 2025): LM32 reddito concordato, reddito effettivo dell'anno prima e quota incrementale;
//   LM33 reddito concordato al netto della quota incrementale; LM39 col. 1 l'imposta incrementale (10%), col. 2
//   l'ordinaria.
// - LM34 reddito lordo (sempre l'effettivo); LM35 col. 1 contributi versati (i dedotti della scheda Imposte), col. 2
//   la parte che trova capienza nel reddito tassato (LM34, o LM33 con il concordato); LM36 = quel reddito − LM35
//   col. 2; LM38 = LM36 (niente perdite pregresse); LM39 = LM38 × aliquota, all'euro.
// - LM42 = LM39 (col. 2 con il concordato; niente ritenute); LM43 eccedenza della dichiarazione dell'anno prima
//   (credito dell'anno prima) e LM44 la parte compensata nel Mod. F24 (tutta: si compensa alla scadenza del saldo);
//   LM45 acconti versati (compensazioni comprese); LM42 − LM43 + LM44 − LM45 = LM46 se positivo, LM47 se negativo.
import { round2 } from './format.js';

const euro = (n) => Math.round(round2(n));

// Codici dell'anno, altrimenti quelli dell'anno prima più vicino: { activity, ateco }
export function lmCodes(params, year) {
  const rows = params.filter((r) => Number(r.year) <= year && r.lm_codes && typeof r.lm_codes === 'object')
    .sort((a, b) => Number(b.year) - Number(a.year));
  const pick = (k) => rows.map((r) => String(r.lm_codes[k] ?? '').trim()).find(Boolean) ?? '';
  return { activity: pick('activity'), ateco: pick('ateco') };
}

/**
 * Quadro LM per anno d'imposta, dal più recente: { year, estimated, cpb, codes, rows } dove rows ha i righi come
 * oggetti di colonne (numero di colonna -> valore). Gli anni ancora senza fatture (`pending`) non compaiono.
 */
export function lmYears(taxYears, params) {
  const byYear = Object.fromEntries(taxYears.map((y) => [y.year, y]));
  return taxYears.filter((y) => !y.pending).map((y) => {
    const codes = lmCodes(params, y.year);
    const base = { year: y.year, estimated: y.open, cpb: Boolean(y.cpb), codes };
    const p = y.params, c = y.cpb;
    const lm34 = y.effective;
    const taxed = c ? c.ordinary : lm34;        // reddito su cui si deducono i contributi
    const paid = euro(y.deductible);
    const lm35 = { 1: paid, 2: Math.min(paid, taxed) };
    const lm36 = taxed - lm35[2];
    const lm38 = lm36;
    const lm39 = euro(lm38 * p.rate / 100);
    const lm42 = lm39;
    const prevCredit = euro(byYear[y.year - 1]?.credit ?? 0);
    const lm43 = prevCredit, lm44 = prevCredit;
    const lm45 = euro(y.accontiCounted);
    const diff = lm42 - lm43 + lm44 - lm45;
    return { ...base, rate: p.rate, cpbRate: c?.rate ?? null, rows: {
      ...(c ? {
        LM32: { 1: euro(p.cpbIncome), 2: euro(c.base), 3: c.incremental },
        LM33: c.ordinary,
      } : {}),
      LM21: { 1: true, 2: true, 3: p.rate === 5, 4: codes.ateco },
      LM22: { 1: codes.activity, 2: p.coefficient, 3: y.income, 4: 0, 5: lm34, 6: '2', 7: '' },
      LM34: { 1: 0, 2: 0, 3: lm34 },
      LM35: lm35,
      LM36: lm36,
      LM38: lm38,
      LM39: c ? { 1: c.incrementalTax, 2: lm39 } : lm39,
      LM42: lm42,
      LM43: lm43,
      LM44: lm44,
      LM45: { 1: 0, 2: lm45 },
      LM46: Math.max(0, diff),
      LM47: Math.max(0, -diff),
    } };
  });
}

// Controllo dei codici scritti nella finestra: { row: { lm_codes }, errors }
export function validateLmCodes(input) {
  const errors = [];
  const clean = (v, label) => {
    const t = String(v ?? '').trim();
    if (t && !/^[0-9.]{2,8}$/.test(t)) errors.push(`${label}: scrivi solo cifre (e punti), ad esempio 69.20.11.`);
    return t.replace(/\./g, '');
  };
  const activity = clean(input.activity, 'Codice attività');
  const ateco = clean(input.ateco, 'Codice ATECO');
  return { row: { lm_codes: activity || ateco ? { activity, ateco } : null }, errors };
}
