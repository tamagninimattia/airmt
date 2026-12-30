// P.IVA: fatture (controlli, cassa 4%, totale, bollo, numero proposto), caricamento da file e riepilogo per anno (dati inventati)
import { test, eq, ok } from './runner.js';
import * as M from '../js/piva-model.js';
import { sheetRows } from '../js/import-model.js';

const inv = (number, date, taxable, more = {}) => ({ id: number + date, number, invoice_date: date, client: 'Cliente', taxable, cassa: M.cassaOf(taxable), stamp: null, paid_date: null, ...more });

test('P.IVA fatture: controlli, cassa al 4%, totale senza bollo', () => {
  const r = M.validateInvoice({ number: ' 3/2026 ', invoice_date: '2026-03-10', fte_date: '2026-03-11', client: 'Studio Prova',
    taxable: '1.250,00', cassa: '', stamp: 'e', paid_date: '' });
  eq(r.errors, []);
  eq(r.row, { number: '3/2026', invoice_date: '2026-03-10', fte_date: '2026-03-11', client: 'Studio Prova', taxable: 1250, cassa: 50, stamp: 'E', paid_date: null, issued: true });
  eq(M.invoiceTotal(r.row), 1300);   // il bollo resta fuori
  eq(M.stampDue(r.row), 2);
  eq(M.cassaOf(33.33), 1.33);
  // cassa scritta a mano diversa dal 4%: si tiene, con un avviso
  const c = M.validateInvoice({ number: '4', invoice_date: '2026-03-10', client: 'X', taxable: '100', cassa: '5', stamp: 'E' });
  eq(c.row.cassa, 5);
  ok(M.invoiceWarnings(c.row).some((w) => /4%/.test(w)), 'avviso sulla cassa');
  eq(M.validateInvoice({ number: '', invoice_date: '2026-02-30', client: '', taxable: '0', stamp: 'X', fte_date: 'boh', paid_date: '2026-13-01' }).errors.length, 7);
  ok(M.validateInvoice({ number: '5', invoice_date: '2026-03-10', fte_date: '2026-03-09', client: 'X', taxable: '10' }).errors.some((e) => /prima/.test(e)), 'FTE prima della fattura');
});

test('P.IVA fatture: numero unico nell\'anno, numero proposto, bollo proposto', () => {
  const list = [inv('1/2026', '2026-01-10', 100), inv('9/2026', '2026-05-10', 100), inv('10/2026', '2026-06-10', 100), inv('12', '2025-12-01', 100)];
  ok(M.validateInvoice({ number: '10 / 2026', invoice_date: '2026-07-01', client: 'X', taxable: '10' }, list).errors.some((e) => /già/.test(e)), 'doppio nello stesso anno');
  eq(M.validateInvoice({ number: '12', invoice_date: '2026-07-01', client: 'X', taxable: '10' }, list).errors, []);   // altro anno
  eq(M.validateInvoice({ id: list[1].id, number: '9/2026', invoice_date: '2026-05-10', client: 'X', taxable: '10' }, list).errors, []);   // sé stessa
  eq(M.nextNumber(list, 2026), '11/2026');
  eq(M.nextNumber(list, 2025), '13');
  eq(M.nextNumber(list, 2027), '1/2027');   // nuovo anno: si ricomincia da 1 con la forma dell'anno prima
  eq(M.nextNumber([inv('FT-0012-25', '2025-11-01', 1)], 2026), 'FT-0001-26');
  eq(M.nextNumber([inv('12', '2025-11-01', 1)], 2026), '1');
  eq(M.nextNumber([], 2026), '1');
  eq(M.nextNumber([inv('007', '2024-01-01', 1)], 2024), '008');
  eq(M.proposedStamp(77.47, 'C'), '');
  eq(M.proposedStamp(77.48, 'C'), 'C');
  eq(M.proposedStamp(100), 'E');
  eq(M.sortInvoices(list, false).map((i) => i.number), ['12', '1/2026', '9/2026', '10/2026']);
});

test('P.IVA fatture: caricamento da file con intestazione, errori per riga e doppioni', () => {
  const table = sheetRows([
    ['N.', 'Data', 'Data emissione FTE', 'Cliente', 'Imponibile', 'Cassa', 'Totale', 'Bollo', 'Data incasso'],
    ['1/2018', '15/01/2018', '', 'Studio A', '1000,00', '40,00', '1040,00', 'C', '10/02/2018'],
    [2, new Date(2018, 1, 28), '', 'Studio B', 500, '', 520, '', ''],
    ['3/2018', '31/02/2018', '', 'Studio C', '10', '', '', '', ''],
    ['4/2018', '01/03/2018', '', 'Studio D', '100', '', '999', 'E', ''],
    ['', '', '', '', '', '', '', '', ''],
  ]);
  const res = M.parseInvoiceImport(table, [inv('1/2018', '2018-05-05', 1)]);
  eq(res.missing, []);
  eq(res.items.map((i) => [i.line, i.row.number, i.row.cassa, i.duplicate]), [[2, '1/2018', 40, true], [3, '2', 20, false]]);
  ok(res.items[1].warnings.some((w) => /bollo/.test(w)), 'sopra 77,47 senza bollo: avviso');
  eq(res.items[1].row.invoice_date, '2018-02-28');
  eq(res.errors.map((e) => e.line), [4, 5]);
  ok(/totale/.test(res.errors[1].message), 'totale diverso da imponibile + cassa');
  eq(M.parseInvoiceImport(sheetRows([['Numero', 'Data', 'Importo']]), []).missing, ['Cliente', 'Imponibile']);
  // stesso numero due volte nello stesso anno dentro il file: la seconda riga è da correggere
  const twice = M.parseInvoiceImport(sheetRows([['Numero', 'Data', 'Cliente', 'Imponibile'], ['5', '01/02/2019', 'A', '10'], ['5', '01/03/2019', 'B', '20']]), []);
  eq([twice.items.length, twice.errors.map((e) => e.line)], [1, [3]]);
});

test('P.IVA panoramica: riepilogo per anno, incassato per data di incasso', () => {
  const list = [
    inv('1', '2025-11-10', 1000, { paid_date: '2026-01-15', stamp: 'E' }),
    inv('2', '2025-12-10', 500, { paid_date: '2025-12-20', stamp: 'E' }),
    inv('1', '2026-02-10', 200),
  ];
  const y = M.yearSummary(list);
  eq(y.map((r) => r.year), [2026, 2025]);
  eq([y[1].count, y[1].taxable, y[1].cassa, y[1].total, y[1].paid, y[1].open, y[1].stamps], [2, 1500, 60, 1560, 520, 0, 4]);
  eq([y[0].count, y[0].total, y[0].paid, y[0].paidTaxable, y[0].open, y[0].openCount], [1, 208, 1040, 1000, 208, 1]);
  eq(M.knownClients([inv('1', '2026-01-01', 1, { client: 'B' }), inv('2', '2026-01-02', 1, { client: 'A' }), inv('3', '2026-01-03', 1, { client: 'B' })]), ['B', 'A']);
  ok(M.matchInvoice(list[2], 'da incassare 2026'), 'ricerca per stato e anno');
  ok(!M.matchInvoice(list[0], 'da incassare'), 'incassata');
});

test('P.IVA bollo: giorni lavorativi e scadenze comode', () => {
  eq(M.easter(2024), '2024-03-31');
  eq(M.easter(2026), '2026-04-05');
  ok(!M.isWorkingDay('2026-04-06'), 'Lunedì dell\'Angelo');
  eq(M.nextWorkingDay('2025-05-31'), '2025-06-03');   // sabato, poi domenica e 2 giugno
  eq(M.nextWorkingDay('2026-11-30'), '2026-11-30');   // lunedì
  // importi piccoli: I e II si pagano con il III, IV a fine febbraio (2024 bisestile -> 2025-02-28, venerdì)
  const d = M.stampDeadlines(2024, [10, 8, 6, 4]);
  eq(d.map((x) => x.due), ['2024-12-02', '2024-12-02', '2024-12-02', '2025-02-28']);   // 30/11/2024 è sabato
  eq(d[0].legal, '2024-05-31');
  eq(M.stampDeadlines(2027, [0, 0, 0, 0])[3].due, '2028-02-29');   // anno dopo bisestile
  // sopra la soglia: ogni trimestre alla sua scadenza (o il I con il II)
  eq(M.stampDeadlines(2026, [6000, 10, 0, 0]).map((x) => x.due).slice(0, 2), ['2026-06-01', '2026-09-30']);
  eq(M.stampDeadlines(2026, [3000, 3000, 0, 0]).map((x) => x.due).slice(0, 2), ['2026-09-30', '2026-09-30']);
  eq(M.stampDeadlines(2021, [200, 100, 0, 0]).map((x) => x.due).slice(0, 2), ['2021-09-30', '2021-09-30']);   // soglia 250 nel 2021
});

test('P.IVA bollo: trimestri dalla data FTE, versamenti in ordine, stati', () => {
  const list = [
    inv('1', '2026-01-20', 500, { stamp: 'E' }),
    inv('2', '2026-03-31', 500, { stamp: 'E', fte_date: '2026-04-02' }),   // conta nel II
    inv('3', '2026-05-10', 500, { stamp: 'E' }),
    inv('4', '2026-06-10', 500, { stamp: 'C' }),                          // cartacea: fuori
    inv('5', '2026-08-10', 50),                                           // senza bollo
    inv('6', '2026-10-10', 500, { stamp: 'E' }),
    inv('9', '2025-12-30', 500, { stamp: 'E', fte_date: '2026-01-02' }),   // fattura 2025 emessa nel 2026: I trimestre 2026
  ];
  const pays = [{ id: 'a', year: 2026, paid_date: '2026-11-20', amount: 5 }];
  let [y] = M.stampYears(list, pays, '2026-11-25');
  eq(y.year, 2026);
  eq(y.quarters.map((q) => [q.count, q.due, q.paid, q.residual]), [[2, 4, 4, 0], [2, 4, 1, 3], [0, 0, 0, 0], [1, 2, 0, 2]]);
  eq(y.quarters.map((q) => q.status), ['versato', 'in-scadenza', 'nessuno', 'in-corso']);
  eq([y.due, y.paid, y.residual], [10, 5, 5]);
  eq(M.nextStampDue([y]), [{ year: 2026, deadline: '2026-11-30', quarters: ['II'], amount: 3, status: 'in-scadenza' }]);
  y = M.stampYears(list, pays, '2026-12-05')[0];
  eq(y.quarters[1].status, 'scaduto');
  y = M.stampYears(list, [], '2026-07-15')[0];
  eq(y.quarters.map((q) => q.status), ['da-versare', 'da-versare', 'in-corso', 'in-corso']);
  // versato più del dovuto: l'eccedenza resta nell'anno
  y = M.stampYears(list, [{ id: 'b', year: 2026, paid_date: '2026-11-20', amount: 20 }], '2027-01-10')[0];
  eq([y.residual, y.extra, y.quarters[3].status], [-10, 10, 'versato']);
});

test('P.IVA bollo: controllo del versamento', () => {
  eq(M.validateStampPayment({ year: '2026', paid_date: '2026-11-30', amount: '8,00', note: ' F24 ' }),
    { row: { year: 2026, paid_date: '2026-11-30', amount: 8, note: 'F24' }, errors: [] });
  eq(M.validateStampPayment({ year: '', paid_date: '2026-02-30', amount: '0' }).errors.length, 3);
});

test('P.IVA bollo: versamento di un trimestre preciso', () => {
  const list = [inv('1', '2026-02-10', 500, { stamp: 'E' }), inv('2', '2026-05-10', 500, { stamp: 'E' }), inv('3', '2026-05-20', 500, { stamp: 'E' })];
  // pagato solo il II: il I resta da versare, anche se il versamento è arrivato prima
  let y = M.stampYears(list, [{ id: 'a', year: 2026, quarter: 2, paid_date: '2026-09-01', amount: 4 }], '2026-12-10')[0];
  eq(y.quarters.map((q) => [q.paid, q.residual, q.status]).slice(0, 2), [[0, 2, 'scaduto'], [4, 0, 'versato']]);
  // versato più del trimestre: l'eccedenza va ai trimestri in ordine
  y = M.stampYears(list, [{ id: 'a', year: 2026, quarter: 2, paid_date: '2026-09-01', amount: 6 }], '2026-12-10')[0];
  eq(y.quarters.map((q) => q.paid).slice(0, 2), [2, 4]);
  eq(M.validateStampPayment({ year: 2026, paid_date: '2026-11-30', amount: 2, quarter: 3 }).row.quarter, 3);
  ok(!('quarter' in M.validateStampPayment({ year: 2026, paid_date: '2026-11-30', amount: 2 }).row), 'senza trimestre la modifica non lo tocca');
  eq(M.validateStampPayment({ year: 2026, paid_date: '2026-11-30', amount: 2, quarter: 5 }).errors.length, 1);
});

test('P.IVA fatture previste: senza numero, fuori da numerazione, fatturato e bollo', () => {
  const list = [inv('1/2026', '2026-01-10', 1000, { stamp: 'E' }), inv('2/2026', '2026-06-10', 1000, { stamp: 'E', issued: false })];
  // prevista senza numero: va bene; emessa senza numero no
  eq(M.validateInvoice({ number: '', invoice_date: '2026-09-01', client: 'X', taxable: '500', issued: false }, list).errors, []);
  eq(M.validateInvoice({ number: '', invoice_date: '2026-09-01', client: 'X', taxable: '500', issued: false }, list).row.number, null);
  ok(M.validateInvoice({ number: '', invoice_date: '2026-09-01', client: 'X', taxable: '500', issued: true }, list).errors.length === 1, 'emessa senza numero');
  // il numero di una prevista non blocca e non conta per il successivo
  eq(M.validateInvoice({ number: '2/2026', invoice_date: '2026-07-01', client: 'X', taxable: '10' }, list).errors, []);
  eq(M.nextNumber(list, 2026), '2/2026');
  const [y] = M.yearSummary(list);
  eq([y.count, y.total, y.open, y.stamps, y.plannedCount, y.plannedTotal], [1, 1040, 1040, 2, 1, 1040]);
  // nel Bollo le previste contano, segnate come tali (deciso con Mattia)
  eq(M.stampYears(list, [], '2026-12-10')[0].quarters.map((q) => [q.count, q.planned, q.due, q.plannedDue]), [[1, 0, 2, 0], [1, 1, 2, 2], [0, 0, 0, 0], [0, 0, 0, 0]]);
  ok(M.matchInvoice(list[1], 'prevista'), 'ricerca delle previste');
  eq([M.parseIssued(''), M.parseIssued('Sì'), M.parseIssued('no'), M.parseIssued('x'), M.parseIssued('forse')], [true, true, false, true, null]);
  const imp = M.parseInvoiceImport(sheetRows([['Numero', 'Data', 'Cliente', 'Imponibile', 'Emessa'], ['', '01/02/2027', 'A', '10', 'no'], ['1', '01/03/2027', 'B', '20', 'boh']]), []);
  eq([imp.items.map((i) => [i.row.number, i.row.issued]), imp.errors.map((e) => e.line)], [[[null, false]], [3]]);
});

test('P.IVA bollo: versato dopo la scadenza = versato in ritardo', () => {
  const list = [inv('1', '2026-02-10', 500, { stamp: 'E' }), inv('2', '2026-10-10', 500, { stamp: 'E' })];
  // I trimestre: scadenza 30/11/2026; pagato in due volte, la seconda dopo la scadenza
  const pays = [
    { id: 'a', year: 2026, paid_date: '2026-11-10', amount: 1 },
    { id: 'b', year: 2026, paid_date: '2026-12-15', amount: 1 },
    { id: 'c', year: 2026, quarter: 4, paid_date: '2027-02-20', amount: 2 },
  ];
  const [y] = M.stampYears(list, pays, '2027-03-10');
  eq(y.quarters.map((q) => [q.status, q.paidOn]), [['versato-ritardo', '2026-12-15'], ['nessuno', null], ['nessuno', null], ['versato', '2027-02-20']]);
  eq(M.stampYears(list, [{ id: 'a', year: 2026, paid_date: '2026-11-30', amount: 4 }], '2027-03-10')[0].quarters.map((q) => q.status),
    ['versato', 'nessuno', 'nessuno', 'versato']);   // IV pagato in anticipo
});

test('P.IVA bollo: anno con versamenti regolari', () => {
  const list = [inv('1', '2025-02-10', 500, { stamp: 'E' }), inv('2', '2025-10-10', 500, { stamp: 'E' })];
  const at = (pays, today) => M.stampYearRegular(M.stampYears(list, pays, today)[0]);
  const ok2 = [{ id: 'a', year: 2025, paid_date: '2025-11-20', amount: 2 }, { id: 'b', year: 2025, paid_date: '2026-02-20', amount: 2 }];
  ok(at(ok2, '2026-03-10'), 'tutto versato in tempo');
  ok(!at(ok2.slice(0, 1), '2026-03-10'), 'IV non versato');
  ok(!at([ok2[0], { id: 'b', year: 2025, paid_date: '2026-03-05', amount: 2 }], '2026-03-10'), 'IV in ritardo');
  ok(!at(ok2.slice(0, 1), '2025-12-01'), 'IV ancora in corso');
});
