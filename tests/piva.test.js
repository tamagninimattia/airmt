// P.IVA: fatture (controlli, cassa 4%, totale, bollo, numero proposto), caricamento da file e riepilogo per anno (dati inventati)
import { test, eq, ok } from './runner.js';
import * as M from '../js/piva-model.js';
import { sheetRows } from '../js/import-model.js';

const inv = (number, date, taxable, more = {}) => ({ id: number + date, number, invoice_date: date, client: 'Cliente', taxable, cassa: M.cassaOf(taxable), stamp: null, paid_date: null, ...more });

test('P.IVA fatture: controlli, cassa al 4%, totale senza bollo', () => {
  const r = M.validateInvoice({ number: ' 3/2026 ', invoice_date: '2026-03-10', fte_date: '2026-03-11', client: 'Studio Prova',
    taxable: '1.250,00', cassa: '', stamp: 'e', paid_date: '' });
  eq(r.errors, []);
  eq(r.row, { number: '3/2026', invoice_date: '2026-03-10', fte_date: '2026-03-11', client: 'Studio Prova', taxable: 1250, cassa: 50, stamp: 'E', paid_date: null });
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
  eq(M.nextNumber(list, 2027), '1');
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
