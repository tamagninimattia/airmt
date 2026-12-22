// Collegamento tra Eureka (portafoglio titoli) e AirTM (contabilità): regole pure, usate da AirTM
// (quadratura del Dossier titoli nel Patrimonio) e da Eureka (registrazioni generate dai movimenti,
// bollo nel budget), che carica questo file con import(). Provate in tests/eureka-link.test.js.
//
// Collegamento di un dossier di Eureka (colonne della tabella dossier, decise con Mattia):
//   airtm_account_id  conto patrimoniale "Dossier titoli" di AirTM (si muove al costo)
//   settle_account_id conto di regolamento (il conto corrente da cui escono e in cui entrano i soldi);
//                     un movimento può averne uno suo (colonna settle_account_id di acquisti, vendite, cedole, costi)
//   income_account_id voce di ricavo di cedole e dividendi
//   cost_account_id   voce di costo di commissioni e altri costi del dossier
//   gain_account_id   voce di ricavo delle plusvalenze
//   loss_account_id   voce di costo delle minusvalenze
//   stamp_account_id  voce di costo dell'imposta di bollo (costi di tipo "imposta" e budget del bollo)
//   stamp_period      'trimestrale' o 'annuale': mesi in cui si addebita il bollo
//
// Registrazioni (sempre provvisorie: Mattia le conferma nel Giornale):
//   acquisto → INV (Dare titoli, Avere regolamento) = prezzo × quantità + commissioni + Tobin
//   vendita  → DIS (Dare regolamento, Avere titoli) al costo contabile dei titoli venduti, più il
//              risultato = netto incassato − costo: plusvalenza (ricavo sul regolamento) o
//              minusvalenza (costo sul regolamento). Così il saldo del Dossier titoli resta uguale al
//              capitale investito di Eureka.
//   cedola   → ricavo netto sul regolamento (data di pagamento, se c'è); le cedole in attesa no
//   costo    → costo sul regolamento (le imposte sulla voce del bollo, se c'è)
import { round2 } from './format.js';

export const STAMP_RATE = 0.002;   // imposta di bollo sul dossier: 0,20% annuo del valore
export const STAMP_MONTHS = { trimestrale: [3, 6, 9, 12], annuale: [12] };

const num = (v) => Number(v) || 0;
export const keyOf = (r) => r.isin || r.titolo;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const cmpId = (a, b) => (typeof a === 'number' && typeof b === 'number') ? a - b : String(a).localeCompare(String(b));

// collegamento del dossier, se è completo almeno per acquisti e vendite (conto titoli e regolamento)
export function linkOf(d) {
  if (!d || !d.airtm_account_id || !d.settle_account_id) return null;
  return { titoli: d.airtm_account_id, settle: d.settle_account_id, income: d.income_account_id || null,
           costs: d.cost_account_id || null, gain: d.gain_account_id || null, loss: d.loss_account_id || null,
           stamp: d.stamp_account_id || null, stampPeriod: d.stamp_period === 'annuale' ? 'annuale' : 'trimestrale' };
}

/**
 * Costo contabile (prezzo × quantità + Tobin + commissioni) e fiscale (senza Tobin) delle posizioni,
 * in ordine di data (deciso con Mattia, come la regola fiscale del costo medio ponderato): nello
 * stesso giorno prima gli acquisti, poi le vendite, ciascuno nell'ordine di id. Una vendita toglie il
 * costo medio del momento (non cambia se dopo arrivano altri acquisti). Per dossier e titolo
 * (byKey: solo per titolo, come le posizioni di Eureka).
 * until: solo i movimenti fino a quella data (compresa). Restituisce le posizioni e il costo di ogni vendita.
 */
export function costLedger(acquisti, vendite, until = null, { byKey = false } = {}) {
  const ev = [...acquisti.map((r) => ({ buy: true, r })), ...vendite.map((r) => ({ buy: false, r }))]
    .filter((e) => !e.r._cash && (!until || String(e.r.data) <= until))
    .sort((x, y) => String(x.r.data).localeCompare(String(y.r.data))
      || (x.buy === y.buy ? cmpId(x.r.id, y.r.id) : x.buy ? -1 : 1));
  const pos = new Map();
  const saleCost = new Map();
  for (const { buy, r } of ev) {
    const g = byKey ? keyOf(r) : `${r.dossier_id ?? ''}|${keyOf(r)}`;
    const p = pos.get(g) ?? { dossier_id: r.dossier_id ?? null, key: keyOf(r), titolo: r.titolo, qty: 0, cost: 0, fiscal: 0 };
    if (buy) {
      p.qty += num(r.qty);
      p.cost += num(r.prezzo) * num(r.qty) + num(r.tobin) + num(r.comm);
      p.fiscal += num(r.prezzo) * num(r.qty) + num(r.comm);   // costo fiscale: senza Tobin
    } else {
      const q = num(r.qty);
      const c = p.qty > 0 ? p.cost / p.qty * q : 0;
      saleCost.set(r.id, round2(Math.min(c, p.cost)));
      p.qty -= q;
      p.cost -= c;
      p.fiscal -= p.qty + q > 0 ? p.fiscal / (p.qty + q) * q : 0;
      if (p.qty <= 1e-9) { p.qty = 0; p.cost = 0; p.fiscal = 0; }
    }
    pos.set(g, p);
  }
  return { pos, saleCost };
}

// Capitale investito per conto "Dossier titoli" di AirTM a una data: costo delle posizioni aperte dei
// dossier collegati a quel conto. Map(account_id → importo).
export function capitalByAccount(dossiers, acquisti, vendite, until) {
  const byDossier = new Map(dossiers.filter((d) => d.airtm_account_id).map((d) => [String(d.id), d.airtm_account_id]));
  const out = new Map();
  for (const p of costLedger(acquisti, vendite, until).pos.values()) {
    const acc = byDossier.get(String(p.dossier_id));
    if (!acc || p.qty <= 0) continue;
    out.set(acc, round2((out.get(acc) ?? 0) + p.cost));
  }
  return out;
}

/**
 * Quadratura del Dossier titoli: saldo del conto in AirTM a fine mese contro capitale investito di Eureka
 * alla stessa data. balances: Map(account_id → saldo). Restituisce solo i conti che non tornano.
 */
export function dossierMismatches(dossiers, acquisti, vendite, until, balances) {
  const capital = capitalByAccount(dossiers, acquisti, vendite, until);
  const accounts = new Set(dossiers.filter((d) => d.airtm_account_id).map((d) => d.airtm_account_id));
  const out = [];
  for (const acc of accounts) {
    const balance = round2(num(balances.get(acc)));
    const cap = capital.get(acc) ?? 0;
    const diff = round2(balance - cap);
    if (Math.abs(diff) >= 0.01) out.push({ account_id: acc, balance, capital: cap, diff });
  }
  return out;
}

// causale finanziaria con quei conti in Dare e in Avere
function finCausale(causali, debit, credit) {
  return causali.find((c) => c.kind === 'finanziaria' && c.active !== false
    && c.debit_account_id === debit && c.credit_account_id === credit) ?? null;
}
// causale di ricavo (Dare = canale) o di costo (Avere = canale); prima il canale standard della voce
export function channelCausale(causali, accounts, kind, channel, voce) {
  const list = causali.filter((c) => c.kind === kind && c.active !== false
    && (kind === 'ricavo' ? c.debit_account_id === channel : c.credit_account_id === channel));
  const std = accounts.find((a) => a.id === voce)?.standard_causale_id;
  return list.find((c) => c.id === std) ?? list[0] ?? null;
}

const fmtQty = (q) => Number(q).toLocaleString('it-IT', { maximumFractionDigits: 6 });

/**
 * Registrazioni di AirTM per un movimento di Eureka. table: 'acquisti' | 'vendite' | 'cedole' | 'costi'.
 * ctx: { link (da linkOf), accounts, causali, saleCost (Map da costLedger, solo per le vendite) }.
 * row.settle_account_id (facoltativo) sostituisce il conto di regolamento del dossier per quel movimento.
 * Restituisce { main, result, error }: main e result sono registrazioni (o null), result solo per le
 * vendite (plus o minusvalenza). error: testo da mostrare se manca qualcosa in AirTM.
 */
export function airtmEntries(table, row, { link, accounts, causali, saleCost } = {}) {
  const out = { main: null, result: null, error: null };
  if (!link) return out;
  // conto di regolamento: quello scelto sul movimento (es. oro pagato da un altro conto), altrimenti del dossier
  const settle = row.settle_account_id || link.settle;
  const name = (id) => accounts.find((a) => a.id === id)?.name ?? 'conto sconosciuto';
  const entry = (causale, debit, credit, amount, date, note) => ({
    entry_date: date, causale_id: causale.id, debit_account_id: debit, credit_account_id: credit,
    amount: round2(amount), note, provisional: true });
  const fail = (msg) => ({ main: null, result: null, error: msg });
  const finMissing = (d, c) => `manca in AirTM una causale finanziaria da «${name(c)}» a «${name(d)}»: ` +
    'creala in Impostazioni → Causali (o con il pulsante «Causali» del conto)';
  const chanMissing = (kind, voce) => `manca in AirTM una causale di ${kind} su «${name(settle)}» per «${name(voce)}»: ` +
    'creala in Impostazioni → Causali';
  const voceMissing = (what) => `nel collegamento del dossier ad AirTM manca la voce ${what}`;
  const titolo = row.titolo || keyOf(row) || '';

  if (table === 'acquisti') {
    const amount = num(row.prezzo) * num(row.qty) + num(row.tobin) + num(row.comm);
    if (round2(amount) <= 0) return out;
    const c = finCausale(causali, link.titoli, settle);
    if (!c) return fail(finMissing(link.titoli, settle));
    out.main = entry(c, link.titoli, settle, amount, row.data, `Eureka · acquisto ${fmtQty(row.qty)} ${titolo}`);
    return out;
  }
  if (table === 'vendite') {
    const cost = round2(saleCost?.get(row.id) ?? 0);
    const net = row.net != null && row.net !== '' ? num(row.net)
      : num(row.prez) * num(row.qty) - num(row.comm) - num(row.tax);
    if (cost > 0) {
      const c = finCausale(causali, settle, link.titoli);
      if (!c) return fail(finMissing(settle, link.titoli));
      out.main = entry(c, settle, link.titoli, cost, row.data, `Eureka · vendita ${fmtQty(row.qty)} ${titolo} (al costo)`);
    }
    const diff = round2(net - cost);
    if (diff > 0) {
      if (!link.gain) return fail(voceMissing('delle plusvalenze'));
      const c = channelCausale(causali, accounts, 'ricavo', settle, link.gain);
      if (!c) return fail(chanMissing('ricavo', link.gain));
      out.result = entry(c, settle, link.gain, diff, row.data, `Eureka · plusvalenza netta ${titolo}`);
    } else if (diff < 0) {
      if (!link.loss) return fail(voceMissing('delle minusvalenze'));
      const c = channelCausale(causali, accounts, 'costo', settle, link.loss);
      if (!c) return fail(chanMissing('costo', link.loss));
      out.result = entry(c, link.loss, settle, -diff, row.data, `Eureka · minusvalenza ${titolo}`);
    }
    return out;
  }
  if (table === 'cedole') {
    if (row.provvisoria) return out;   // cedola in attesa: si registra quando si conferma
    const amount = row.netto != null && row.netto !== '' ? num(row.netto) : num(row.lordo) - num(row.comm) - num(row.tax);
    if (round2(amount) <= 0) return out;
    if (!link.income) return fail(voceMissing('di cedole e dividendi'));
    const c = channelCausale(causali, accounts, 'ricavo', settle, link.income);
    if (!c) return fail(chanMissing('ricavo', link.income));
    const date = ISO.test(String(row.dpag || '')) ? row.dpag : row.data;
    out.main = entry(c, settle, link.income, amount, date, `Eureka · cedola ${titolo}`);
    return out;
  }
  if (table === 'costi') {
    const amount = num(row.imp);
    if (round2(amount) <= 0) return out;
    const voce = row.tipo === 'imposta' && link.stamp ? link.stamp : link.costs;
    if (!voce) return fail(voceMissing('dei costi'));
    const c = channelCausale(causali, accounts, 'costo', settle, voce);
    if (!c) return fail(chanMissing('costo', voce));
    out.main = entry(c, voce, settle, amount, row.data, `Eureka · ${row.descrizione || row.tipo || 'costo'}`);
    return out;
  }
  return out;
}

// La registrazione salvata è diversa da quella voluta? (si confrontano i campi che Eureka decide)
export function entryDiffers(saved, wanted) {
  if (!saved || !wanted) return saved !== wanted;
  return saved.entry_date !== wanted.entry_date || saved.causale_id !== wanted.causale_id
    || saved.debit_account_id !== wanted.debit_account_id || saved.credit_account_id !== wanted.credit_account_id
    || round2(num(saved.amount)) !== round2(wanted.amount) || (saved.note ?? null) !== (wanted.note ?? null);
}

/**
 * Bollo del dossier nel budget di AirTM: valore di mercato × 0,20% annuo, diviso per gli addebiti
 * dell'anno (trimestrale: marzo, giugno, settembre e dicembre; annuale: dicembre). Solo dal mese
 * corrente in poi e nei mesi non chiusi. current: budget della voce mese per mese (12 importi).
 * Restituisce i mesi da cambiare: [{ month (1-12), from, to }].
 */
export function stampBudgetChanges({ value, period = 'trimestrale', fromMonth, closed = new Set(), current = [] }) {
  const months = STAMP_MONTHS[period] ?? STAMP_MONTHS.trimestrale;
  const amount = round2(num(value) * STAMP_RATE / months.length);
  return months.filter((m) => m >= fromMonth && !closed.has(m))
    .map((m) => ({ month: m, from: round2(num(current[m - 1])), to: amount }))
    .filter((c) => c.from !== c.to);
}

const dayNum = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
const MATCH_DAYS = 10;   // stesso importo con date diverse: si abbina se a non più di 10 giorni

/**
 * Incrocio dei movimenti tra Eureka e il conto "Dossier titoli" di AirTM (deciso con Mattia), per
 * spiegare la differenza della quadratura. Nell'anno, fino a until compreso:
 *   Eureka: acquisti (+ prezzo × quantità + Tobin + commissioni) e vendite (− costo contabile) dei
 *           dossier collegati al conto;
 *   AirTM:  registrazioni sul conto (Dare +, Avere −), confermate e provvisorie.
 * Abbinamento, in quest'ordine: registrazione collegata (entry_id), stessa data e importo, stesso
 * importo entro 10 giorni, stessa data e stesso segno; il resto resta da solo.
 * effect di ogni riga = AirTM confermato − Eureka: la somma, più l'effetto del saldo iniziale
 * (saldo iniziale dell'anno in AirTM − capitale investito di Eureka al 31/12 dell'anno prima), è la
 * differenza della quadratura (a meno di arrotondamenti di centesimi).
 * entries: registrazioni dell'anno, con provisional. opening: saldo iniziale del conto nell'anno.
 * status: ok | provvisorio | importo | solo-eureka | solo-airtm.
 */
export function dossierMatch({ accountId, dossiers, acquisti, vendite, entries, year, until, opening = 0 }) {
  const ids = new Set(dossiers.filter((d) => d.airtm_account_id === accountId).map((d) => String(d.id)));
  const start = `${year}-01-01`;
  const inRange = (d) => ISO.test(String(d)) && d >= start && d <= until;
  const mine = (r) => !r._cash && ids.has(String(r.dossier_id));
  const { saleCost } = costLedger(acquisti.filter(mine), vendite.filter(mine));
  const capStart = capitalByAccount(dossiers.filter((d) => d.airtm_account_id === accountId),
    acquisti, vendite, `${year - 1}-12-31`).get(accountId) ?? 0;

  const eu = [
    ...acquisti.filter((r) => mine(r) && inRange(r.data)).map((r) => ({ table: 'acquisti', row: r, date: r.data,
      amount: round2(num(r.prezzo) * num(r.qty) + num(r.tobin) + num(r.comm)),
      label: `Acquisto ${fmtQty(r.qty)} ${r.titolo || keyOf(r) || ''}` })),
    ...vendite.filter((r) => mine(r) && inRange(r.data)).map((r) => ({ table: 'vendite', row: r, date: r.data,
      amount: -round2(saleCost.get(r.id) ?? 0),
      label: `Vendita ${fmtQty(r.qty)} ${r.titolo || keyOf(r) || ''} (al costo)` }))
  ].filter((m) => m.amount !== 0)
    .sort((a, b) => a.date.localeCompare(b.date) || cmpId(a.row.id, b.row.id));
  const air = entries
    .filter((e) => e.debit_account_id !== e.credit_account_id
      && (e.debit_account_id === accountId || e.credit_account_id === accountId) && inRange(e.entry_date))
    .map((e) => ({ entry: e, date: e.entry_date, provisional: !!e.provisional,
      amount: round2(e.debit_account_id === accountId ? num(e.amount) : -num(e.amount)) }))
    .sort((a, b) => a.date.localeCompare(b.date) || cmpId(a.entry.id, b.entry.id));

  const pairs = [];
  const freeE = new Set(eu), freeA = new Set(air);
  const pair = (m, a, how) => { freeE.delete(m); freeA.delete(a); pairs.push({ eureka: m, airtm: a, how }); };
  const pass = (how, test, score = () => 0) => {
    for (const m of [...freeE]) {
      let best = null;
      for (const a of freeA) if (test(m, a) && (!best || score(m, a) < score(m, best))) best = a;
      if (best) pair(m, best, how);
    }
  };
  const same = (x, y) => Math.abs(x - y) < 0.005;
  const gap = (m, a) => Math.abs(dayNum(m.date) - dayNum(a.date));
  pass('collegata', (m, a) => m.row.entry_id != null && m.row.entry_id === a.entry.id);
  pass('data e importo', (m, a) => m.date === a.date && same(m.amount, a.amount));
  pass('importo', (m, a) => same(m.amount, a.amount) && gap(m, a) <= MATCH_DAYS, gap);
  pass('data', (m, a) => m.date === a.date && Math.sign(m.amount) === Math.sign(a.amount),
    (m, a) => Math.abs(m.amount - a.amount));

  const rows = [
    ...pairs,
    ...[...freeE].map((m) => ({ eureka: m, airtm: null, how: null })),
    ...[...freeA].map((a) => ({ eureka: null, airtm: a, how: null }))
  ].map((r) => {
    const eAmt = r.eureka?.amount ?? 0;
    const aAmt = r.airtm && !r.airtm.provisional ? r.airtm.amount : 0;
    const status = !r.airtm ? 'solo-eureka' : !r.eureka ? 'solo-airtm'
      : !same(r.eureka.amount, r.airtm.amount) ? 'importo' : r.airtm.provisional ? 'provvisorio' : 'ok';
    return { ...r, date: r.eureka?.date ?? r.airtm.date, status, effect: round2(aAmt - eAmt) };
  }).sort((a, b) => b.date.localeCompare(a.date));

  const openEffect = round2(num(opening) - capStart);
  return {
    opening: { airtm: round2(num(opening)), eureka: round2(capStart), effect: openEffect },
    rows,
    total: round2(openEffect + rows.reduce((s, r) => s + r.effect, 0))
  };
}
