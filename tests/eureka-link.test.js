// Collegamento Eureka → AirTM: costo in ordine di data, registrazioni generate, quadratura, bollo
import { test, eq, ok } from './runner.js';
import { costLedger, capitalByAccount, dossierMismatches, airtmEntries, entryDiffers, linkOf,
         stampBudgetChanges, dossierMatch } from '../js/eureka-link-model.js';

// piano dei conti e causali di prova (importi inventati)
const accounts = [
  { id: 'tit', name: 'Dossier titoli', type: 'patrimoniale' },
  { id: 'cc', name: 'Conto corrente', type: 'patrimoniale' },
  { id: 'div', name: 'Dividendi', type: 'economico', kind: 'ricavo', standard_causale_id: 'ric' },
  { id: 'plus', name: 'Plusvalenze', type: 'economico', kind: 'ricavo', standard_causale_id: 'ric' },
  { id: 'comm', name: 'Commissioni', type: 'economico', kind: 'costo', standard_causale_id: 'cos' },
  { id: 'minus', name: 'Minusvalenze', type: 'economico', kind: 'costo', standard_causale_id: 'cos' },
  { id: 'bollo', name: 'Bollo titoli', type: 'economico', kind: 'costo', standard_causale_id: 'cos' }
];
const causali = [
  { id: 'inv', kind: 'finanziaria', debit_account_id: 'tit', credit_account_id: 'cc' },
  { id: 'dis', kind: 'finanziaria', debit_account_id: 'cc', credit_account_id: 'tit' },
  { id: 'ric', kind: 'ricavo', debit_account_id: 'cc', credit_account_id: null },
  { id: 'cos', kind: 'costo', debit_account_id: null, credit_account_id: 'cc' }
];
const dossier = { id: 1, airtm_account_id: 'tit', settle_account_id: 'cc', income_account_id: 'div',
                  cost_account_id: 'comm', gain_account_id: 'plus', loss_account_id: 'minus', stamp_account_id: 'bollo' };
const link = linkOf(dossier);
const buy = (id, data, qty, prezzo, extra = {}) => ({ id, data, isin: 'X', titolo: 'ETF X', qty, prezzo, tobin: 0, comm: 0, dossier_id: 1, ...extra });
const sell = (id, data, qty, net) => ({ id, data, isin: 'X', titolo: 'ETF X', qty, net, dossier_id: 1 });

test('collegamento: completo solo con conto titoli e regolamento', () => {
  eq(linkOf({ id: 1, airtm_account_id: 'tit' }), null);
  eq(linkOf(dossier).settle, 'cc');
  eq(linkOf(dossier).stampPeriod, 'trimestrale', 'di base trimestrale');
});

test('costo in ordine di data: gli acquisti dopo una vendita non cambiano il costo venduto', () => {
  // 10 a 100, venduti 5, poi 10 a 200: capitale 500 + 2000 = 2500 (non 2250 come sommando prima tutti gli acquisti)
  const acq = [buy(1, '2026-01-10', 10, 100), buy(3, '2026-03-10', 10, 200)];
  const ven = [sell(2, '2026-02-10', 5, 600)];
  const { pos, saleCost } = costLedger(acq, ven);
  eq(saleCost.get(2), 500);
  eq(pos.get('1|X').cost, 2500);
  eq(pos.get('1|X').qty, 15);
  // a una data intermedia
  eq(costLedger(acq, ven, '2026-02-28').pos.get('1|X').cost, 500);
});

test('costo: nello stesso giorno prima gli acquisti, commissioni e Tobin comprese', () => {
  const acq = [buy(1, '2026-01-10', 10, 100, { comm: 10, tobin: 2 })];
  const ven = [sell(2, '2026-01-10', 10, 1100)];
  eq(costLedger(acq, ven).saleCost.get(2), 1012);
  eq(costLedger(acq, ven).pos.get('1|X').cost, 0, 'posizione chiusa');
});

test('registrazioni: acquisto → INV provvisorio con commissioni e Tobin', () => {
  const r = airtmEntries('acquisti', buy(1, '2026-01-10', 10, 100, { comm: 10, tobin: 2 }), { link, accounts, causali });
  eq(r.error, null);
  eq([r.main.causale_id, r.main.debit_account_id, r.main.credit_account_id, r.main.amount, r.main.entry_date, r.main.provisional],
     ['inv', 'tit', 'cc', 1012, '2026-01-10', true]);
});

test('registrazioni: vendita → DIS al costo più plusvalenza o minusvalenza', () => {
  const acq = [buy(1, '2026-01-10', 10, 100)];
  const gain = sell(2, '2026-02-10', 5, 600);
  const loss = sell(3, '2026-03-10', 5, 450);
  const { saleCost } = costLedger(acq, [gain, loss]);
  const g = airtmEntries('vendite', gain, { link, accounts, causali, saleCost });
  eq([g.main.causale_id, g.main.debit_account_id, g.main.credit_account_id, g.main.amount], ['dis', 'cc', 'tit', 500]);
  eq([g.result.causale_id, g.result.debit_account_id, g.result.credit_account_id, g.result.amount], ['ric', 'cc', 'plus', 100]);
  const l = airtmEntries('vendite', loss, { link, accounts, causali, saleCost });
  eq(l.main.amount, 500);
  eq([l.result.causale_id, l.result.debit_account_id, l.result.credit_account_id, l.result.amount], ['cos', 'minus', 'cc', 50]);
  // sul conto corrente entra esattamente il netto: 500 + 100 e 500 − 50
  const pari = airtmEntries('vendite', sell(4, '2026-02-10', 5, 500), { link, accounts, causali, saleCost: new Map([[4, 500]]) });
  eq(pari.result, null, 'senza risultato nessuna seconda registrazione');
});

test('registrazioni: cedole (netto, data di pagamento) e costi (imposte sulla voce del bollo)', () => {
  const c = airtmEntries('cedole', { id: 1, data: '2026-05-01', dpag: '2026-05-05', titolo: 'BTP', lordo: 100, tax: 12.5, comm: 0, netto: 87.5 },
                         { link, accounts, causali });
  eq([c.main.causale_id, c.main.debit_account_id, c.main.credit_account_id, c.main.amount, c.main.entry_date],
     ['ric', 'cc', 'div', 87.5, '2026-05-05']);
  eq(airtmEntries('cedole', { id: 2, data: '2026-05-01', provvisoria: true, netto: 10 }, { link, accounts, causali }).main, null,
     'cedola in attesa: niente');
  const b = airtmEntries('costi', { id: 3, data: '2026-06-30', tipo: 'imposta', descrizione: 'Bollo', imp: 12 }, { link, accounts, causali });
  eq([b.main.debit_account_id, b.main.credit_account_id, b.main.amount], ['bollo', 'cc', 12]);
  const k = airtmEntries('costi', { id: 4, data: '2026-06-30', tipo: 'commissione', descrizione: 'Custodia', imp: 5 }, { link, accounts, causali });
  eq(k.main.debit_account_id, 'comm');
});

test('registrazioni: errori chiari se manca una causale o una voce', () => {
  const r = airtmEntries('acquisti', buy(1, '2026-01-10', 1, 1), { link, accounts, causali: causali.filter((c) => c.id !== 'inv') });
  ok(/causale finanziaria da «Conto corrente» a «Dossier titoli»/.test(r.error), r.error);
  const v = airtmEntries('vendite', sell(2, '2026-02-10', 1, 50), { link: { ...link, loss: null }, accounts, causali, saleCost: new Map([[2, 100]]) });
  ok(/voce delle minusvalenze/.test(v.error), v.error);
  eq(airtmEntries('acquisti', buy(1, '2026-01-10', 1, 1), { link: null, accounts, causali }).main, null, 'dossier non collegato');
});

test('registrazioni: confronto con quella salvata', () => {
  const want = airtmEntries('acquisti', buy(1, '2026-01-10', 10, 100), { link, accounts, causali }).main;
  eq(entryDiffers({ ...want, amount: '1000.00', provisional: false }, want), false, 'conferma e numeri come testo non contano');
  eq(entryDiffers({ ...want, amount: 999 }, want), true);
});

test('quadratura: saldo del Dossier titoli contro capitale investito di Eureka', () => {
  const acq = [buy(1, '2026-01-10', 10, 100), buy(5, '2026-01-10', 1, 50, { isin: 'Y', dossier_id: 2 })];
  const ven = [sell(2, '2026-02-10', 5, 600)];
  const dossiers = [dossier, { id: 2 }];   // il dossier 2 non è collegato
  eq([...capitalByAccount(dossiers, acq, ven, '2026-12-31')], [['tit', 500]]);
  eq(dossierMismatches(dossiers, acq, ven, '2026-12-31', new Map([['tit', 500]])), []);
  eq(dossierMismatches(dossiers, acq, ven, '2026-12-31', new Map([['tit', 600]])),
     [{ account_id: 'tit', balance: 600, capital: 500, diff: 100 }]);
});

test('bollo nel budget: 0,20% annuo diviso per gli addebiti, mesi aperti dal corrente', () => {
  const current = new Array(12).fill(0);
  current[5] = 50;   // giugno già scritto a 50
  eq(stampBudgetChanges({ value: 100000, fromMonth: 4, closed: new Set([6]), current }),
     [{ month: 9, from: 0, to: 50 }, { month: 12, from: 0, to: 50 }], 'marzo passato, giugno chiuso');
  eq(stampBudgetChanges({ value: 100000, period: 'annuale', fromMonth: 1, current }), [{ month: 12, from: 0, to: 200 }]);
  eq(stampBudgetChanges({ value: 100000, fromMonth: 6, current }), [{ month: 9, from: 0, to: 50 }, { month: 12, from: 0, to: 50 }],
     'giugno è già giusto');
});

test('registrazioni: conto di regolamento scelto sul movimento al posto di quello del dossier', () => {
  const acc2 = [...accounts, { id: 'tr', name: 'Trade Republic', type: 'patrimoniale' }];
  const cau2 = [...causali, { id: 'invtr', kind: 'finanziaria', debit_account_id: 'tit', credit_account_id: 'tr' }];
  const r = airtmEntries('acquisti', buy(1, '2026-01-10', 10, 100, { settle_account_id: 'tr' }), { link, accounts: acc2, causali: cau2 });
  eq([r.main.causale_id, r.main.debit_account_id, r.main.credit_account_id], ['invtr', 'tit', 'tr']);
  // vendita sullo stesso conto: manca la causale DIS da Trade Republic → avviso con il nome del conto
  const v = airtmEntries('vendite', sell(2, '2026-02-10', 5, 600), { link, accounts: acc2, causali: cau2, saleCost: new Map([[2, 500]]) });
  eq(v.main.credit_account_id, 'tit', 'senza scelta vale il dossier');
  const v2 = airtmEntries('vendite', { ...sell(3, '2026-02-10', 5, 600), settle_account_id: 'tr' }, { link, accounts: acc2, causali: cau2, saleCost: new Map([[3, 500]]) });
  ok(/da «Dossier titoli» a «Trade Republic»/.test(v2.error), v2.error);
});

test('incrocio dei movimenti: abbinamenti, provvisori, mancanti e saldo iniziale', () => {
  // 2025: 10 a 100 (capitale 1000 a inizio 2026); 2026: acquisto 5 a 110, vendita 5, acquisto 2 a 50
  const acq = [buy(1, '2025-06-10', 10, 100), buy(2, '2026-02-10', 5, 110, { entry_id: 'e1' }),
               buy(4, '2026-04-01', 2, 50), buy(5, '2026-05-02', 1, 30)];
  const ven = [sell(3, '2026-03-15', 5, 700)];
  const entry = (id, date, amount, inv = true, provisional = false) => ({ id, entry_date: date, amount, provisional,
    debit_account_id: inv ? 'tit' : 'cc', credit_account_id: inv ? 'cc' : 'tit' });
  const entries = [
    entry('e1', '2026-02-11', 550),                    // collegata, data diversa
    entry('e2', '2026-03-18', 516.67, false),          // vendita al costo: stesso importo, 3 giorni dopo
    entry('e3', '2026-04-01', 100, true, true),        // provvisoria, da confermare
    entry('e4', '2026-04-20', 80),                     // solo in AirTM
    entry('e5', '2026-06-01', 999)                     // dopo la data del controllo: fuori
  ];
  const r = dossierMatch({ accountId: 'tit', dossiers: [dossier], acquisti: acq, vendite: ven, entries,
                           year: 2026, until: '2026-05-31', opening: 990 });
  eq(r.opening, { airtm: 990, eureka: 1000, effect: -10 });
  const by = (st) => r.rows.filter((x) => x.status === st);
  eq(by('ok').map((x) => [x.how, x.airtm.entry.id]), [['importo', 'e2'], ['collegata', 'e1']]);
  eq(by('provvisorio').map((x) => [x.eureka.row.id, x.effect]), [[4, -100]]);
  eq(by('solo-airtm').map((x) => [x.airtm.entry.id, x.effect]), [['e4', 80]]);
  eq(by('solo-eureka').map((x) => [x.eureka.row.id, x.effect]), [[5, -30]]);
  // il totale è la differenza della quadratura: saldo AirTM − capitale di Eureka a fine maggio
  const balance = 990 + 550 - 516.67 + 80;
  const capital = 1000 + 550 - 516.67 + 100 + 30;   // costo medio 1550/15 × 5 = 516,67
  ok(Math.abs(r.total - (balance - capital)) < 0.02, `totale ${r.total} invece di ${balance - capital}`);
  eq(r.rows[0].date, '2026-05-02', 'dal più recente');
});

test('incrocio: stessa data e importo diverso', () => {
  const r = dossierMatch({ accountId: 'tit', dossiers: [dossier], acquisti: [buy(1, '2026-01-10', 1, 100)], vendite: [],
    entries: [{ id: 'a', entry_date: '2026-01-10', amount: 101, debit_account_id: 'tit', credit_account_id: 'cc' }],
    year: 2026, until: '2026-12-31' });
  eq(r.rows.map((x) => [x.status, x.how, x.effect]), [['importo', 'data', 1]]);
});
