// Home: controlli dei moduli, movimenti e saldi di conto e cassa, riscaldamento, lettura delle bollette (dati inventati)
import { test, eq, ok } from './runner.js';
import * as M from '../js/home-model.js';
import { parseBillText, parseDate, parseNumber } from '../js/home-bill-parse.js';

test('Home spese: controlli, note obbligatorie per «Altro»', () => {
  const r = M.validateExpense({ expense_date: '2026-03-04', category: 'spesa', amount: '12,50', channel: 'cassa', note: '  ' });
  eq(r.errors, []);
  eq(r.row, { expense_date: '2026-03-04', category: 'spesa', amount: 12.5, channel: 'cassa', note: null });
  eq(M.validateExpense({ expense_date: '2026-02-30', category: 'x', amount: '0', channel: 'boh' }).errors.length, 4);
  eq(M.validateExpense({ expense_date: '2026-03-04', category: 'altro', amount: '5', channel: 'conto' }).errors.length, 1);
  eq(M.validateTransfer({ transfer_date: '2026-01-01', kind: 'giroconto', channel: 'cassa', amount: '100' }).row.amount, 100);
});

test('Home movimenti: spese, bollette alla scadenza, versamenti e giroconti, saldi e previsti', () => {
  const data = {
    expenses: [{ id: 'e1', expense_date: '2026-01-10', category: 'spesa', amount: 30, channel: 'conto' },
               { id: 'e2', expense_date: '2026-01-12', category: 'paolo', amount: 20, channel: 'cassa' },
               { id: 'e3', expense_date: '2026-02-05', category: 'pulizie', amount: 15, channel: 'cassa' }],
    transfers: [{ id: 't1', transfer_date: '2026-01-01', kind: 'versamento', channel: 'conto', amount: 500 },
                { id: 't2', transfer_date: '2026-01-02', kind: 'giroconto', channel: 'cassa', amount: 100 }],
    bills: [{ id: 'b1', bill_type: 'luce', due_date: '2026-01-20', amount: 80, channel: 'conto' },
            { id: 'b2', bill_type: 'gas', due_date: '2026-02-20', amount: 40 }],
  };
  const movs = M.movements(data, '2026-01-31');
  eq(M.balanceAt(movs, 'conto', '2026-01-31'), 500 - 100 - 30 - 80);
  eq(M.balanceAt(movs, 'cassa', '2026-01-31'), 100 - 20);
  eq(M.balanceAt(movs, 'conto'), 290 - 40);
  eq(M.balanceAt(movs, 'cassa'), 65);
  eq(movs.filter((m) => m.planned).map((m) => m.id), ['e3', 'b2']);
  const led = M.ledger(movs, 'cassa');
  eq(led.map((m) => m.balance), [65, 80, 100]);
  eq(led.at(-1).label, 'Giroconto da conto');
  const t = M.monthTotals(data.expenses, '2026-01');
  eq(t.total, 50);
  eq(t.items.map((i) => i.total), [30, 20, 0, 0]);
});

test('Home spese ripetute: ogni settimana, ogni mese con fine mese', () => {
  eq(M.repeatDates('2026-01-05', 'week', '2026-01-26'), ['2026-01-12', '2026-01-19', '2026-01-26']);
  eq(M.repeatDates('2026-01-31', 'month', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
  eq(M.repeatDates('2026-01-05', 'week', '2026-01-01'), []);
  eq(M.endOfPrevMonth('2026-03-15'), '2026-02-28');
});

test('Home riscaldamento: letture, interpolazione e quota in proporzione', () => {
  const readings = [{ reading_date: '2026-01-31', kwh: 1000 }, { reading_date: '2026-02-28', kwh: 1213.8 }, { reading_date: '2026-03-31', kwh: 1320.7 }];
  eq(M.meterAt(readings, '2026-02-28'), 1213.8);
  ok(Math.abs(M.meterAt(readings, '2026-02-14') - (1000 + 213.8 / 2)) < 1e-9, 'interpolata a metà');
  eq(M.meterAt(readings, '2026-01-01'), null);
  // periodo febbraio-marzo: dal 31/01 al 31/03 = 320,7 kWh = 30 Smc; bolletta condominiale 1000 Smc per 900 € -> 0,90 €/Smc
  const bill = { bill_type: 'riscaldamento', period_from: '2026-02-01', period_to: '2026-03-31', building_smc: 1000, building_amount: 900, kwh_per_smc: 10.69, amount: 1 };
  const s = M.heatingShare(bill, readings);
  eq(s.kwh, 320.7);
  eq(s.smc, 30);
  eq(s.amount, 27);
  eq(M.billAmount(bill, readings), 27);
  eq(M.billAmount(bill, []), 1);   // senza letture vale l'importo salvato
  ok(M.heatingShare({ ...bill, period_to: '2026-05-31' }, readings).missing, 'manca la lettura finale');
  const v = M.validateBill({ bill_type: 'riscaldamento', due_date: '2026-04-30', period_from: '2026-02-01', period_to: '2026-03-31',
                             amount: '27,00', building_smc: '1.000', building_amount: '900,00', kwh_per_smc: '' });
  eq(v.errors, []);
  eq([v.row.building_smc, v.row.building_amount, v.row.kwh_per_smc, v.row.consumption], [1000, 900, 10.69, null]);
  eq(v.row.rounding, null);
  // arrotondamento: si aggiunge (o si toglie) alla quota calcolata
  const r = M.heatingShare({ ...bill, rounding: -0.25 }, readings);
  eq([r.computed, r.rounding, r.amount], [27, -0.25, 26.75]);
  eq(M.billAmount({ ...bill, rounding: 0.4 }, readings), 27.4);
  eq(M.validateBill({ bill_type: 'riscaldamento', due_date: '2026-04-30', period_from: '2026-02-01', period_to: '2026-03-31',
    amount: '27,40', building_smc: '1000', building_amount: '900', rounding: '+0,40' }).row.rounding, 0.4);
  eq(M.validateBill({ bill_type: 'riscaldamento', due_date: '2026-04-30', period_from: '2026-02-01', period_to: '2026-03-31',
    amount: '26,75', building_smc: '1000', building_amount: '900', rounding: '-0,25' }).row.rounding, -0.25);
  ok(M.validateBill({ bill_type: 'riscaldamento', due_date: '2026-04-30', period_from: '2026-02-01', period_to: '2026-03-31',
    amount: '27', building_smc: '1000', building_amount: '900', rounding: 'abc' }).errors.length === 1, 'arrotondamento non valido');
  ok(!('rounding' in M.validateBill({ bill_type: 'luce', due_date: '2026-04-30', amount: '10' }).row), 'solo il riscaldamento');
  eq(M.validateReading({ reading_date: '2026-01-31', kwh: '1.000,5' }, readings).errors.length, 1);
});

test('Home bollette: costo per unità senza canone TV, gruppi per tipo', () => {
  const b = { bill_type: 'luce', amount: 120, extra_amount: 20, consumption: 400, due_date: '2026-02-01' };
  eq(M.unitCost(b), 0.25);
  eq(M.unitCost({ bill_type: 'internet', amount: 30 }), null);
  const v = M.validateBill({ bill_type: 'luce', due_date: '2026-02-24', period_from: '2026-01-01', period_to: '2025-12-31', amount: '1,00' });
  eq(v.errors.length, 1);
  eq(M.groupBills([{ bill_type: 'gas', due_date: '2026-01-01' }, { bill_type: 'luce', due_date: '2026-01-02' }, { bill_type: 'luce', due_date: '2026-03-02' }])
    .map((g) => `${g.code} ${g.items.map((i) => i.due_date.slice(5)).join(',')}`), ['luce 03-02,01-02', 'gas 01-01']);
});

test('Home lettura bollette: date e numeri', () => {
  eq(parseDate('03/02/2025'), '2025-02-03');
  eq(parseDate('30.12.2026'), '2026-12-30');
  eq(parseDate('31/02/2026'), null);
  eq(parseNumber('1.234,56'), 1234.56);
  eq(parseNumber('17,000'), 17);
  eq(parseNumber('352'), 352);
});

// testi costruiti come quelli delle bollette vere, con numeri inventati
const ENEL_GAS = `Enel Energia - Mercato Libero dell'energia Codice PDR 00000000000000 GAS
Periodo SET. 2025 - DIC. 2025 - spesa per il GAS NATURALE
Bolletta sintetica riferita alla fattura elettronica n. 1234567890 del 12/01/2026 valida ai fini fiscali.
Quanto pago per questa bolletta?
71,40€
Quando Scade?
03/02/2026
Quanto ho consumato?
8Smc
consumi rilevati
trasporto dell'energia elettrica o del gas naturale fino a casa tua.`;

const ENEL_LUCE = `Enel Energia - Mercato libero dell'energia Codice POD IT000E00000000 ENERGIA
ELETTRICA
Periodo DIC. 2025 - GEN. 2026 - spesa per l'ENERGIA ELETTRICA
Bolletta sintetica riferita alla fattura elettronica n. 9876543210 del 09/02/2026 valida ai fini fiscali.
Quanto pago per questa bolletta?
150,10€
Quando Scade?
24/02/2026
Altre voci e importi
Canone di abbonamento alla televisione per uso privato
dal 01/2026 al 02/2026 (VF) 18,00 €
Quanto ho consumato?
1.204 kWh
Consumo rilevato (dal 01.12.2025 al 31.01.2026)
o di riconsegna del gas naturale (PDR)`;

const TIM = `TIM S.p.A. Sede legale Fattura Gennaio 2027 Numero fattura: RH00000001 Data emissione: 16/01/2027 € 39,90
2027 09 Febbraio Scadenza Dettaglio dei costi TIM Premium 01 gen 27 - 31 gen 27 22% 39,90 Totale da pagare € 39,90
RATA UNICA entro il 09/02/2027 Euro 39,90`;

const HERA = `GRUPPO HERA Acqua 48,20 € Totale da pagare 48,20 € Scadenza 30 dicembre 2026
Numero fattura elettronica valida ai fini fiscali 100000000001 Data emissione 30.11.2026 Scadenza 30.12.2026
Riepilogo quota acquedotto Consumo stimato dal 24.09.2026 al 24.11.2026 (62 giorni) 12,000 mc Consumo fatturato (metri cubi) 12,000 mc`;

test('Home lettura bollette: Enel gas e luce', () => {
  const g = parseBillText(ENEL_GAS);
  eq([g.bill_type, g.supplier, g.invoice_number, g.issue_date, g.period_from, g.period_to, g.consumption, g.amount, g.due_date],
     ['gas', 'Enel Energia', '1234567890', '2026-01-12', '2025-09-01', '2025-12-31', 8, 71.4, '2026-02-03']);
  const l = parseBillText(ENEL_LUCE);
  eq([l.bill_type, l.period_from, l.period_to, l.consumption, l.amount, l.extra_amount, l.due_date],
     ['luce', '2025-12-01', '2026-01-31', 1204, 150.1, 18, '2026-02-24']);
});

test('Home lettura bollette: TIM e Hera', () => {
  const t = parseBillText(TIM);
  eq([t.bill_type, t.supplier, t.invoice_number, t.issue_date, t.period_from, t.period_to, t.amount, t.due_date],
     ['internet', 'TIM', 'RH00000001', '2027-01-16', '2027-01-01', '2027-01-31', 39.9, '2027-02-09']);
  const a = parseBillText(HERA);
  eq([a.bill_type, a.supplier, a.invoice_number, a.issue_date, a.period_from, a.period_to, a.consumption, a.amount, a.due_date],
     ['acqua', 'Hera', '100000000001', '2026-11-30', '2026-09-24', '2026-11-24', 12, 48.2, '2026-12-30']);
  const x = parseBillText('Un testo qualsiasi senza dati');
  eq(x.found, []);
});

test('Home lettura bollette: consumo del gas scritto in modi diversi', () => {
  const base = (cons) => ENEL_GAS.replace('Quanto ho consumato?\n8Smc', cons);
  eq(parseBillText(base('Quanto ho consumato?\n8Smc')).consumption, 8);
  eq(parseBillText(base('Quanto ho consumato?\n8 S mc')).consumption, 8);
  eq(parseBillText(base('Quanto ho consumato ?\nnel periodo\n12\nSmc')).consumption, 12);
  eq(parseBillText(base('Quanto ho consumato?\nSmc\n9')).consumption, 9);
  eq(parseBillText(base('Quanto ho consumato?\n1.024 Sm³')).consumption, 1024);
  eq(parseBillText(base('Consumo fatturato nel periodo 15 Smc')).consumption, 15);
  eq(parseBillText(base('Prezzo medio 0,95 €/Smc')).consumption, null);
});

// impaginazione nuova di Enel (2026): «Consumo del periodo» in prima pagina, prima il consumo annuo
const ENEL_GAS_2026 = `Enel Energia - Mercato Libero dell'energia
GAS
Periodo SET. 2026 - OTT. 2026 - spesa per il GAS NATURALE
Bolletta sintetica riferita alla fattura elettronica n. 1111111111 del 12/11/2026 valida ai fini fiscali.
Quanto pago per questa bolletta?
55,55 €
Per maggiori dettagli si veda lo Scontrino dell'energia nella pagina seguente
Quando Scade? 02/12/2026
Consumo annuo (da 01.11.2025 a 31.10.2026)
Somma dei consumi negli ultimi 12 mesi Totale consumo
40 Smc
Consumo del periodo
7 Smc
Consumi Rilevati nel periodo oggetto di fatturazione
Quota consumi 7 Smc 0,870000 €/Smc 6,09 €
Consumo Fatturato
Consumi moltiplicati per il coefficiente C pari a 1,000000.
Consumo
7 Smc
Codice PDR`;

test('Home lettura bollette: Enel gas con «Consumo del periodo»', () => {
  const g = parseBillText(ENEL_GAS_2026);
  eq([g.bill_type, g.invoice_number, g.issue_date, g.period_from, g.period_to, g.consumption, g.amount, g.due_date],
     ['gas', '1111111111', '2026-11-12', '2026-09-01', '2026-10-31', 7, 55.55, '2026-12-02']);
  // senza il riquadro della prima pagina vale il dettaglio, mai il consumo annuo
  eq(parseBillText(ENEL_GAS_2026.replace('Consumo del periodo\n7 Smc', '')).consumption, 7);
  eq(parseBillText(ENEL_GAS_2026.replace('Consumo del periodo\n7 Smc', '').replace(/Consumo Fatturato[\s\S]*?7 Smc/, '')).consumption, 7);
});

// impaginazione nuova della luce con canone TV: «Totale Bolletta» prima del totale da pagare
const ENEL_LUCE_2026 = `Enel Energia - Mercato libero dell'energia
ENERGIA
ELETTRICA
Periodo DIC. 2025 - GEN. 2026 - spesa per l'ENERGIA ELETTRICA
Bolletta sintetica riferita alla fattura elettronica n. 2222222222 del 09/02/2026 valida ai fini fiscali.
Quanto pago per questa bolletta?
Totale Bolletta 100,00 €
Canone di abbonamento alla
televisione per uso privato 18,00 €
TOTALE DA PAGARE 118,00 €
Quando Scade? 24/02/2026
Consumo del periodo
300 kWh
Consumo annuo (dal 01.02.2025 al 31.01.2026)
F1 F2 F3 Tot. consumo
500 kWh 500 kWh 1.000 kWh 2.000 kWh
Consumo rilevato (dal 01.12.2025 al 31.01.2026)
Totale Bolletta 100,00 €
Canone di abbonamento alla televisione per uso privato
dal 01/2026 al 02/2026 (VF)
18,00 €
Totale da pagare 118,00 €
Codice POD`;

test('Home lettura bollette: Enel luce con canone TV, importo = totale da pagare', () => {
  const l = parseBillText(ENEL_LUCE_2026);
  eq([l.bill_type, l.amount, l.extra_amount, l.consumption, l.period_from, l.period_to, l.due_date],
     ['luce', 118, 18, 300, '2025-12-01', '2026-01-31', '2026-02-24']);
  ok(Math.abs(M.unitCost(l) - 100 / 300) < 1e-9, 'costo per kWh senza il canone');
});
