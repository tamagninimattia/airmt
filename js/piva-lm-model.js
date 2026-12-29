// P.IVA, Quadro LM (deciso con Mattia, dicembre 2026): righi LM21-LM39 (Sezione III, regime forfetario) e
// LM41-LM49 (Sezione IV, imposta dovuta) del modello Redditi PF 2026, compilati dagli anni della scheda Imposte
// (`taxYears`). Regole pure, senza importi veri.
// - LM21: requisiti e assenza di cause ostative sempre spuntati; «nuova attività» (art. 1, comma 65) quando l'aliquota
//   dell'anno è il 5%; codice ATECO scritto a mano (`piva_years.lm_codes.ateco`).
// - LM22: codice attività (`lm_codes.activity`), coefficiente, componenti positivi = compensi incassati, reddito per
//   attività = compensi × coefficiente, colonna 6 = 2 (lavoro autonomo).
// - LM34 reddito lordo; LM35 col. 1 contributi versati (i dedotti della scheda Imposte), col. 2 la parte che trova
//   capienza nel reddito lordo, l'eccedenza in LM49; LM36 = LM34 − LM35 col. 2; LM37 perdite pregresse 0;
//   LM38 = LM36 − LM37; LM39 = LM38 × aliquota, all'euro.
// - LM42 = LM39 − LM41 (ritenute consorzio, 0); LM43 eccedenza della dichiarazione dell'anno prima (credito
//   dell'anno prima) e LM44 la parte compensata nel Mod. F24 (tutta: si compensa alla scadenza del saldo);
//   LM45 acconti versati (compensazioni comprese); LM42 − LM43 + LM44 − LM45 = LM46 se positivo, LM47 se negativo.
// Gli anni con il concordato hanno righi diversi e non si compilano qui.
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
    if (y.cpb) return { ...base, rows: null };
    const p = y.params;
    const lm34 = y.effective;
    const paid = euro(y.deductible);
    const lm35 = { 1: paid, 2: Math.min(paid, lm34) };
    const lm36 = lm34 - lm35[2];
    const lm37 = 0;
    const lm38 = Math.max(0, lm36 - lm37);
    const lm39 = euro(lm38 * p.rate / 100);
    const lm41 = 0;
    const lm42 = lm39 - lm41;
    const prevCredit = euro(byYear[y.year - 1]?.credit ?? 0);
    const lm43 = prevCredit, lm44 = prevCredit;
    const lm45 = euro(y.accontiCounted);
    const diff = lm42 - lm43 + lm44 - lm45;
    return { ...base, rate: p.rate, rows: {
      LM21: { 1: true, 2: true, 3: p.rate === 5, 4: codes.ateco },
      LM22: { 1: codes.activity, 2: p.coefficient, 3: y.income, 4: 0, 5: lm34, 6: '2', 7: '' },
      LM34: { 1: 0, 2: 0, 3: lm34 },
      LM35: lm35,
      LM36: lm36,
      LM37: { 1: 0, 2: 0, 3: 0, 4: 0, 5: lm37 },
      LM38: lm38,
      LM39: lm39,
      LM41: lm41,
      LM42: lm42,
      LM43: lm43,
      LM44: lm44,
      LM45: { 1: 0, 2: lm45 },
      LM46: Math.max(0, diff),
      LM47: Math.max(0, -diff),
      LM48: 0,
      LM49: lm35[1] - lm35[2],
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
