// Calcoli di Eureka (eureka/index.html, un solo file con funzioni globali): TIR, flussi, imposte e
// minusvalenze, costi di uscita, ribilanciamento, TIR reale con l'indice HICP. Eureka si carica in un
// riquadro nascosto senza sessione (window.airtmSession qui sotto restituisce null): niente rete,
// niente scritture; i test cambiano solo le sue variabili in memoria. Dati inventati.
import { test, eq, ok } from './runner.js';

window.airtmSession = async () => null;

let frameP = null;
function eureka() {
  return frameP ??= new Promise((resolve, reject) => {
    const f = document.createElement('iframe');
    f.title = 'Eureka per i test';
    f.style.cssText = 'position:absolute;left:-10000px;top:0;width:1400px;height:900px;border:0';
    f.src = '../eureka/index.html';
    f.addEventListener('load', () => setTimeout(() => {
      const w = f.contentWindow;
      w.fetch = () => Promise.reject(new Error('test senza rete'));
      typeof w.xirr === 'function' ? resolve(w) : reject(new Error('Eureka non caricata'));
    }, 200));
    document.body.append(f);
  });
}
// assegna una variabile globale di Eureka (dichiarata con let: si raggiunge solo con eval)
function set(w, name, value) { w.__testValue = value; w.eval(`${name}=window.__testValue`); }
// stato pulito prima di ogni test
async function fresh(state = {}) {
  const w = await eureka();
  const base = { acq: [], ven: [], ced: [], cos: [], ana: [], ...state };
  for (const [k, v] of Object.entries(base)) set(w, k, v);
  return w;
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const ms = (iso) => Date.parse(iso + 'T12:00:00Z');
const DAY = 86400000;

test('Eureka TIR: un anno al 10%, due flussi in due anni, null con un solo flusso', async () => {
  const w = await fresh();
  const t0 = ms('2025-01-01');
  ok(near(w.xirr([{ date: t0, amount: -1000 }, { date: t0 + 365.25 * DAY, amount: 1100 }]), 0.1), 'TIR al 10%');
  // 500 dopo un anno e 600 dopo due: 500/(1+r) + 600/(1+r)² = 1000 → r = 6,394%
  const r = w.xirr([{ date: t0, amount: -1000 }, { date: t0 + 365.25 * DAY, amount: 500 }, { date: t0 + 730.5 * DAY, amount: 600 }]);
  ok(near(r, 0.0639406, 1e-6), `TIR ${r}`);
  eq(w.xirr([{ date: t0, amount: -1000 }]), null);
});

test('Eureka flussi del TIR: commissioni, imposte e latenti secondo gli interruttori', async () => {
  const w = await fresh();
  const acq = [{ data: '2025-01-01', prezzo: 10, qty: 100, comm: 5, tobin: 2, titolo: 'A' }];
  const ced = [{ data: '2025-06-01', dpag: '2025-06-05', lordo: 50, comm: 1, tax: 13, titolo: 'A' }];
  const ven = [{ data: '2025-12-01', prez: 12, qty: 50, comm: 5, tax: 10, titolo: 'A' }];
  const cos = [{ data: '2025-03-31', tipo: 'imposta', imp: 4 }, { data: '2025-04-01', tipo: 'commissione', imp: 3 },
               { data: '2025-04-02', tipo: 'altro', imp: 2 }];
  const all = w.buildFlows(acq, ven, ced, cos, true, true, 700, true, 20, true, 19);
  eq(all.map((f) => f.amount), [-1007, -4, -3, -2, 36, 585, 661], 'tutto incluso');
  eq(new Date(all[4].date).toISOString().slice(0, 10), '2025-06-05', 'la cedola alla data di pagamento');
  const none = w.buildFlows(acq, ven, ced, cos, false, false, 700, false, 20, false, 19);
  eq(none.map((f) => f.amount), [-1000, -2, 50, 600, 700], 'senza commissioni, imposte e latenti: gli altri costi restano');
});

test('Eureka aliquota per titolo: 26% di base, 12,5% sul 48,08% per i titoli di stato', async () => {
  const w = await fresh({ ana: [{ isin: 'BTP', aliquota: 12.5 }, { isin: 'ETF' }] });
  eq([w.taxRateOf('BTP'), w.taxBaseOf('BTP')], [0.125, 0.4808]);
  eq([w.taxRateOf('ETF'), w.taxBaseOf('ETF')], [0.26, 1]);
  eq(w.taxRateOf('SCONOSCIUTO'), 0.26, 'titolo senza anagrafica');
});

test('Eureka minusvalenze compensabili: titoli di stato al 48,08%, meno quelle già usate', async () => {
  let w = await fresh({ ana: [{ isin: 'BTP', aliquota: 12.5 }],
    ven: [{ isin: 'BTP', pl: -1000, mc: 0 }, { isin: 'ETF', pl: -500, mc: 0 }, { isin: 'ETF', pl: 800, mc: 300 }] });
  ok(near(w.getMinus(), 480.8 + 500 - 300), `minus ${w.getMinus()}`);
  w = await fresh({ ven: [{ isin: 'ETF', pl: 100, mc: 50 }] });
  eq(w.getMinus(), 0, 'mai sotto zero');
});

test('Eureka imposte sulla vendita: compensazione proposta, 12,5% sui titoli di stato, blocco oltre il residuo', async () => {
  const w = await fresh({ ana: [{ isin: 'BTP', aliquota: 12.5 }], ven: [{ isin: 'ETF', pl: -100, mc: 0 }] });
  const doc = w.document;
  const E = w.eval('E');   // formato degli importi di Eureka (const: non sta su window)
  doc.getElementById('v-tit').innerHTML = '<option value="ETF">ETF</option><option value="BTP">BTP</option>';
  const sale = (tit, mc = '') => {
    doc.getElementById('v-tit').value = tit;
    for (const [id, v] of [['v-qty', 10], ['v-prez', 150], ['v-comm', 10], ['v-pmc', 100], ['v-mc', mc]]) doc.getElementById(id).value = v;
    w.calcVen();
    const txt = (id) => doc.getElementById(id).textContent;
    return { mc: txt('rv-mc'), tax: txt('rv-tax'), net: txt('rv-net'), blocked: doc.getElementById('v-submit-btn').disabled };
  };
  // ricavo 1.490, costo 1.000, plus 490; minus residue 100: imponibile 390, imposte 26% = 101,40
  eq(sale('ETF'), { mc: E(100), tax: E(101.4), net: E(1388.6), blocked: false });
  // titolo di stato: imponibile 490 × 48,08% = 235,59 − 100 = 135,59, imposte 26% = 35,25
  eq(sale('BTP'), { mc: E(100), tax: E(135.592 * 0.26), net: E(1490 - 135.592 * 0.26), blocked: false });
  ok(sale('ETF', 200).blocked, 'compensazione oltre le minus residue: bloccata');
});

test('Eureka costi di uscita e bollo: commissione, sconto di realizzo dei metalli, liquidità', async () => {
  const w = await fresh({ ana: [{ nome: 'Oro', metallo: 'oro_g', sconto_realizzo: 3 }, { isin: 'ETF' },
    { isin: 'ESENTE', bollo_esente: true }, { nome: 'Argento', metallo: 'argento_oz', bollo_esente: false }] });
  const comm = w.document.getElementById('comm-liq-global');
  comm.value = '';
  eq(w.exitCost('ETF', 1000), 19, 'commissione vuota = 19');
  comm.value = '€ 5,00';
  eq(w.exitCost('ETF', 1000), 5);
  comm.value = '€ 19,00';
  eq(w.exitCost('Oro', 1000), 30, 'oro: 3% del controvalore');
  eq(w.exitCost('LIQ', 1000, { _cash: true }), 0, 'liquidità: niente');
  eq(['Oro', 'ETF', 'ESENTE', 'Argento'].map((k) => w.stampExempt(k)), [true, false, true, false]);
});

test('Eureka categorie: dall\'anagrafica, altrimenti dal tipo', async () => {
  const w = await fresh({ ana: [{ isin: 'GLD', tipo: 'ETF', categoria: 'Commodity' }, { isin: 'AGG', tipo: 'ETF', categoria: 'Obbligazionario' }] });
  eq([w.assetFamily('ETF', 'GLD'), w.assetFamily('ETF', 'AGG'), w.assetFamily('Bond', 'X'),
      w.assetFamily('Liquidità', 'L'), w.assetFamily('Stock', 'Y'), w.assetFamily('Commodity', 'Z')],
     ['com', 'obb', 'obb', 'liq', 'az', 'com']);
});

test('Eureka ribilanciamento: liquidità target = costi × mesi + extra, il resto per allocazione', async () => {
  const w = await fresh();
  const LIQ_EXTRA = w.eval('LIQ_EXTRA'), monthsLeft = w.eval('monthsLeft');
  const byFam = { az: 50000, obb: 10000, liq: 40000, com: 0 };
  const p = w.rebPlan(byFam, { 'Liquidità': 2000, [LIQ_EXTRA]: 6000, Azionario: 70, Obbligazionario: 20, Commodity: 10 }, 12);
  eq([p.tot, p.liqT, p.resid, p.allocSum], [100000, 30000, 70000, 100]);
  const row = (label) => p.rows.find((r) => r.f.label === label);
  eq([row('Azionario').tEur, row('Azionario').dEur], [49000, 1000], 'azionario: 70% di 70.000');
  ok(near(row('Azionario').tPct, 49) && near(row('Azionario').dPct, 1), 'quote in punti');
  eq([row('Obbligazionario').dEur, row('Commodity').dEur, row('Liquidità').dEur], [-4000, -7000, 10000]);
  // liquidità target oltre il patrimonio: non resta niente da allocare
  eq(w.rebPlan(byFam, { 'Liquidità': 10000, Azionario: 100 }, 11).resid, 0);
  // nessun target: niente confronto
  eq(w.rebPlan(byFam, {}, 12).rows.map((r) => r.tEur), [null, null, null, null]);
  eq([monthsLeft(new Date(2026, 1, 10)), monthsLeft(new Date(2026, 11, 1))], [11, 1], 'mese corrente compreso');
});

test('Eureka TIR reale: flussi in euro dell\'ultimo mese HICP, mesi mancanti e dopo l\'ultimo', async () => {
  const w = await fresh();
  set(w, 'hicpIdx', { '2025-01': 100, '2025-06': 102, '2026-01': 105 });
  set(w, 'hicpFirst', '2025-01');
  set(w, 'hicpLast', '2026-01');
  const flows = [{ date: ms('2025-01-15'), amount: -1000 }, { date: ms('2025-03-10'), amount: -100 },
                 { date: ms('2026-05-10'), amount: 500 }];
  const real = w.realFlows(flows).map((f) => Math.round(f.amount * 100) / 100);
  eq(real, [-1050, -105, 500], 'marzo senza indice: vale gennaio; dopo l\'ultimo mese prezzi fermi');
  // −1.000 a gennaio 2025, +1.100 a gennaio 2026: TIR nominale circa 10%, reale circa 4,8%
  const two = [{ date: ms('2025-01-15'), amount: -1000 }, { date: ms('2026-01-15'), amount: 1100 }];
  const nom = w.xirr(two), rea = w.xirr(w.realFlows(two));
  ok(near(nom, 0.1, 2e-4) && near(rea, 1100 / 1050 - 1, 2e-4), `nominale ${nom}, reale ${rea}`);
  ok(near((1 + nom) / (1 + rea) - 1, 0.05, 2e-4), 'inflazione implicita 5%');
  set(w, 'hicpIdx', null);
  eq(w.realFlows(two), null, 'senza indice niente TIR reale');
});

test('Eureka posizioni in ordine di data: costo contabile con Tobin, fiscale senza', async () => {
  const w = await fresh({
    acq: [{ id: 1, data: '2025-01-10', isin: 'X', titolo: 'X', qty: 10, prezzo: 100, tobin: 2, comm: 8 },
          { id: 3, data: '2025-03-10', isin: 'X', titolo: 'X', qty: 10, prezzo: 200, tobin: 0, comm: 0 }],
    ven: [{ id: 2, data: '2025-02-10', isin: 'X', titolo: 'X', qty: 5 }] });
  const p = w.getPort().X;
  // 10 a 100 + 10 di costi (8 fiscali): venduti 5 al costo medio, poi 10 a 200
  eq([p.qty, Math.round(p.costo * 100) / 100, Math.round(p.costoFiscale * 100) / 100], [15, 2505, 2504]);
});
