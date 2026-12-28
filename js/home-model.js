// Home (deciso con Mattia, dicembre 2026): spese della casa, bollette, conto corrente comune e cassa contanti.
// Regole pure: controlli dei moduli, movimenti di conto e cassa con i saldi, quota del riscaldamento condominiale.
// Test in tests/home.test.js.
import { parseAmount, round2 } from './format.js';

export const CHANNELS = [
  { code: 'conto', label: 'Conto corrente', short: 'Conto' },
  { code: 'cassa', label: 'Contanti', short: 'Contanti' },
];
export const channelLabel = (code, short = false) => CHANNELS.find((c) => c.code === code)?.[short ? 'short' : 'label'] ?? code;

export const EXPENSE_CATEGORIES = [
  { code: 'spesa', label: 'Spesa' },
  { code: 'paolo', label: 'Paolo' },
  { code: 'pulizie', label: 'Pulizie' },
  { code: 'altro', label: 'Altro' },
];
export const categoryLabel = (code) => EXPENSE_CATEGORIES.find((c) => c.code === code)?.label ?? code;

// Bollette: tipo, nome, unità del consumo (null = senza consumo)
export const BILL_TYPES = [
  { code: 'luce', label: 'Luce', unit: 'kWh' },
  { code: 'gas', label: 'Gas cucina', unit: 'Smc' },
  { code: 'acqua', label: 'Acqua', unit: 'm³' },
  { code: 'internet', label: 'Internet', unit: null },
  { code: 'tari', label: 'TARI', unit: null },
  { code: 'riscaldamento', label: 'Riscaldamento', unit: 'Smc' },
];
export const billType = (code) => BILL_TYPES.find((t) => t.code === code) ?? { code, label: code, unit: null };

// Riscaldamento e acqua calda condominiali (deciso con Mattia): Smc = kWh letti / 10,69
export const KWH_PER_SMC = 10.69;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => ISO.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
  && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const clean = (s) => String(s ?? '').trim();

// Numero scritto a mano con decimali liberi (consumi, Smc): "1.234,5" -> 1234.5; vuoto -> null; NaN se non valido
export function parseQty(text) {
  let s = clean(text).replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

// Spesa: { expense_date, category, amount, channel, note } -> { row, errors }
export function validateExpense(input) {
  const errors = [];
  const date = clean(input.expense_date);
  if (!validDate(date)) errors.push('Scrivi la data.');
  const category = EXPENSE_CATEGORIES.some((c) => c.code === input.category) ? input.category : null;
  if (!category) errors.push('Scegli la categoria.');
  const amount = parseAmount(input.amount);
  if (!(amount > 0)) errors.push('Scrivi un importo maggiore di zero (ad esempio 12,50).');
  const channel = CHANNELS.some((c) => c.code === input.channel) ? input.channel : null;
  if (!channel) errors.push('Scegli se è pagata con il conto o in contanti.');
  const note = clean(input.note) || null;
  if (category === 'altro' && !note) errors.push('Per «Altro» scrivi nelle note di che spesa si tratta.');
  if (note && note.length > 200) errors.push('Le note possono avere al massimo 200 caratteri.');
  return { errors, row: { expense_date: date, category, amount, channel, note } };
}

// Versamento (soldi nuovi su conto o cassa) o giroconto (da un canale all'altro: channel = dove arrivano)
export function validateTransfer(input) {
  const errors = [];
  const date = clean(input.transfer_date);
  if (!validDate(date)) errors.push('Scrivi la data.');
  const kind = ['versamento', 'giroconto'].includes(input.kind) ? input.kind : null;
  if (!kind) errors.push('Scegli il tipo di movimento.');
  const channel = CHANNELS.some((c) => c.code === input.channel) ? input.channel : null;
  if (!channel) errors.push('Scegli dove vanno i soldi.');
  const amount = parseAmount(input.amount);
  if (!(amount > 0)) errors.push('Scrivi un importo maggiore di zero.');
  const note = clean(input.note) || null;
  if (note && note.length > 200) errors.push('Le note possono avere al massimo 200 caratteri.');
  return { errors, row: { transfer_date: date, kind, channel, amount, note } };
}

// Lettura del contatore del riscaldamento (kWh totali segnati, di solito a fine mese)
export function validateReading(input, others = []) {
  const errors = [];
  const date = clean(input.reading_date);
  if (!validDate(date)) errors.push('Scrivi la data della lettura.');
  const kwh = parseQty(input.kwh);
  if (kwh == null || Number.isNaN(kwh)) errors.push('Scrivi la lettura in kWh (ad esempio 1.234,5).');
  if (validDate(date) && others.some((r) => r.reading_date === date && (input.id == null || r.id !== input.id))) errors.push('C\'è già una lettura con questa data.');
  return { errors, row: { reading_date: date, kwh, note: clean(input.note) || null } };
}

// Bolletta -> { row, errors }. Per il riscaldamento l'importo è la quota calcolata (heatingShare), passata in input.amount.
export function validateBill(input) {
  const errors = [];
  const type = BILL_TYPES.some((t) => t.code === input.bill_type) ? input.bill_type : null;
  if (!type) errors.push('Scegli il tipo di bolletta.');
  const due = clean(input.due_date);
  if (!validDate(due)) errors.push('Scrivi la data di scadenza (il giorno in cui esce dal conto).');
  const from = clean(input.period_from) || null;
  const to = clean(input.period_to) || null;
  if ((from && !validDate(from)) || (to && !validDate(to))) errors.push('Il periodo ha una data non valida.');
  else if (from && to && from > to) errors.push('Il periodo finisce prima di cominciare.');
  if (type === 'riscaldamento' && !(from && to)) errors.push('Per il riscaldamento scrivi il periodo: serve per le letture.');
  const issue = clean(input.issue_date) || null;
  if (issue && !validDate(issue)) errors.push('La data di emissione non è valida.');
  const amount = parseAmount(input.amount);
  if (Number.isNaN(amount)) errors.push(type === 'riscaldamento' ? 'Manca la quota: servono le letture del periodo, gli Smc e l\'importo della bolletta.' : 'Scrivi l\'importo da pagare.');
  const extraText = clean(input.extra_amount);
  const extra = extraText ? parseAmount(extraText) : null;
  if (Number.isNaN(extra)) errors.push('L\'importo «di cui altro» non è valido.');
  const consumption = parseQty(input.consumption);
  if (Number.isNaN(consumption)) errors.push('Il consumo non è un numero valido.');
  const channel = CHANNELS.some((c) => c.code === input.channel) ? input.channel : 'conto';
  const row = {
    bill_type: type, supplier: clean(input.supplier) || null, invoice_number: clean(input.invoice_number) || null,
    issue_date: issue, period_from: from, period_to: to,
    consumption: billType(type).unit && type !== 'riscaldamento' ? consumption : null,
    amount, extra_amount: type === 'luce' ? extra : null, due_date: due, channel, note: clean(input.note) || null,
    building_smc: null, building_amount: null, kwh_per_smc: null,
  };
  if (type === 'riscaldamento') {
    row.building_smc = parseQty(input.building_smc);
    row.building_amount = parseAmount(input.building_amount);
    row.kwh_per_smc = parseQty(input.kwh_per_smc) ?? KWH_PER_SMC;
    if (!(row.building_smc > 0)) errors.push('Scrivi gli Smc totali della bolletta condominiale.');
    if (!(row.building_amount > 0)) errors.push('Scrivi l\'importo totale della bolletta condominiale.');
    if (!(row.kwh_per_smc > 0)) errors.push('Il fattore kWh per Smc deve essere maggiore di zero.');
    // rounding solo per il riscaldamento: le altre bollette si salvano anche senza la colonna nel database
    const roundText = clean(input.rounding).replace(/^\+/, '');
    row.rounding = roundText ? parseAmount(roundText) : null;
    if (Number.isNaN(row.rounding)) errors.push('L\'arrotondamento non è un importo valido (ad esempio 0,37 o -0,25).');
  }
  return { errors, row };
}

const dayNum = (iso) => Date.parse(iso + 'T00:00:00Z') / 86400000;
const isoOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

// kWh del contatore a una data: lettura di quel giorno o interpolata tra la precedente e la successiva; null fuori dalle letture
export function meterAt(readings, date) {
  const list = [...readings].filter((r) => r.kwh != null).sort((a, b) => a.reading_date.localeCompare(b.reading_date));
  const d = dayNum(date);
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r.reading_date === date) return Number(r.kwh);
    if (r.reading_date > date) {
      if (!i) return null;
      const p = list[i - 1];
      const d0 = dayNum(p.reading_date);
      const d1 = dayNum(r.reading_date);
      return Number(p.kwh) + (Number(r.kwh) - Number(p.kwh)) * (d - d0) / (d1 - d0);
    }
  }
  return null;
}

// Quota del riscaldamento (deciso con Mattia): kWh consumati nel periodo (letture, dal giorno prima dell'inizio alla
// fine), Smc = kWh / 10,69, prezzo = importo / Smc della bolletta condominiale, quota = Smc × prezzo, più
// l'arrotondamento scritto a mano (positivo o negativo, deciso con Mattia).
// { kwh, smc, price, computed, rounding, amount } o { missing } se mancano le letture agli estremi.
export function heatingShare(bill, readings) {
  if (!bill.period_from || !bill.period_to) return { missing: 'il periodo' };
  const start = isoOf(dayNum(bill.period_from) - 1);
  const a = meterAt(readings, start) ?? meterAt(readings, bill.period_from);
  const b = meterAt(readings, bill.period_to);
  if (a == null || b == null) return { missing: 'le letture all\'inizio e alla fine del periodo' };
  const factor = Number(bill.kwh_per_smc) || KWH_PER_SMC;
  const kwh = Math.round((b - a) * 1000) / 1000;
  const smc = kwh / factor;
  const bSmc = Number(bill.building_smc);
  const bAmount = Number(bill.building_amount);
  if (!(bSmc > 0) || !(bAmount > 0)) return { kwh, smc, missing: 'Smc e importo della bolletta condominiale' };
  const price = bAmount / bSmc;
  const computed = round2(smc * price);
  const rounding = Number(bill.rounding) || 0;
  return { kwh, smc: Math.round(smc * 1000) / 1000, price, computed, rounding, amount: round2(computed + rounding) };
}

// Importo della bolletta: il riscaldamento si ricalcola dalle letture (se possibile), le altre come salvate
export function billAmount(bill, readings = []) {
  if (bill.bill_type === 'riscaldamento') {
    const s = heatingShare(bill, readings);
    if (s.amount != null) return s.amount;
  }
  return Number(bill.amount) || 0;
}
// Consumo della bolletta (il riscaldamento in Smc dalle letture)
export function billConsumption(bill, readings = []) {
  if (bill.bill_type === 'riscaldamento') return heatingShare(bill, readings).smc ?? null;
  return bill.consumption == null ? null : Number(bill.consumption);
}
// Costo per unità di consumo, senza le voci estranee alla fornitura (canone TV)
export function unitCost(bill, readings = []) {
  const q = billConsumption(bill, readings);
  if (!(q > 0)) return null;
  return (billAmount(bill, readings) - (Number(bill.extra_amount) || 0)) / q;
}

// Tutti i movimenti di conto e cassa, dal più vecchio: spese (uscita alla data), bollette (uscita alla scadenza),
// versamenti (entrata) e giroconti (uscita da un canale, entrata nell'altro). planned = data dopo oggi.
export function movements({ expenses = [], transfers = [], bills = [], readings = [] }, today) {
  const out = [];
  for (const e of expenses) {
    out.push({ date: e.expense_date, channel: e.channel, amount: -Number(e.amount), kind: 'spesa', id: e.id,
               label: categoryLabel(e.category), note: e.note ?? '' });
  }
  for (const b of bills) {
    out.push({ date: b.due_date, channel: b.channel || 'conto', amount: -billAmount(b, readings), kind: 'bolletta', id: b.id,
               label: 'Bolletta ' + billType(b.bill_type).label.toLowerCase(), note: [b.supplier, b.note].filter(Boolean).join(' · ') });
  }
  for (const t of transfers) {
    const amt = Number(t.amount);
    if (t.kind === 'giroconto') {
      const from = t.channel === 'conto' ? 'cassa' : 'conto';
      out.push({ date: t.transfer_date, channel: from, amount: -amt, kind: 'giroconto', id: t.id,
                 label: 'Giroconto verso ' + channelLabel(t.channel, true).toLowerCase(), note: t.note ?? '' });
      out.push({ date: t.transfer_date, channel: t.channel, amount: amt, kind: 'giroconto', id: t.id,
                 label: 'Giroconto da ' + channelLabel(from, true).toLowerCase(), note: t.note ?? '' });
    } else {
      out.push({ date: t.transfer_date, channel: t.channel, amount: amt, kind: 'versamento', id: t.id, label: 'Versamento', note: t.note ?? '' });
    }
  }
  // stesso giorno: prima le entrate, così il saldo progressivo non scende sotto zero per l'ordine
  out.sort((a, b) => a.date.localeCompare(b.date) || (b.amount > 0) - (a.amount > 0));
  for (const m of out) m.planned = m.date > today;
  return out;
}

// Saldo di un canale a fine giornata di una data (null = tutti i movimenti, anche previsti)
export function balanceAt(movs, channel, date = null) {
  return round2(movs.filter((m) => m.channel === channel && (date == null || m.date <= date)).reduce((s, m) => s + m.amount, 0));
}

// Movimenti di un canale con il saldo progressivo, dal più recente
export function ledger(movs, channel) {
  let bal = 0;
  const rows = movs.filter((m) => m.channel === channel).map((m) => ({ ...m, balance: (bal = round2(bal + m.amount)) }));
  return rows.reverse();
}

// Spese di un mese ('aaaa-mm') per categoria, nell'ordine delle categorie, con il totale
export function monthTotals(expenses, ym) {
  const by = new Map(EXPENSE_CATEGORIES.map((c) => [c.code, 0]));
  for (const e of expenses) if (e.expense_date.startsWith(ym)) by.set(e.category, round2((by.get(e.category) ?? 0) + Number(e.amount)));
  const items = EXPENSE_CATEGORIES.map((c) => ({ code: c.code, label: c.label, total: by.get(c.code) }));
  return { items, total: round2(items.reduce((s, i) => s + i.total, 0)) };
}

// Date di una spesa che si ripete (le pulizie ogni settimana): dalla prima (esclusa) fino a until compreso
export function repeatDates(first, every, until) {
  if (!validDate(first) || !validDate(until) || until <= first) return [];
  const out = [];
  const [y, m, d] = first.split('-').map(Number);
  for (let i = 1; i <= 400; i++) {
    let iso;
    if (every === 'week' || every === '2weeks') iso = isoOf(dayNum(first) + i * (every === 'week' ? 7 : 14));
    else {
      const mm = m - 1 + i;
      const last = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
      iso = new Date(Date.UTC(y, mm, Math.min(d, last))).toISOString().slice(0, 10);
    }
    if (iso > until) break;
    out.push(iso);
  }
  return out;
}

// Bollette per tipo, nell'ordine dei tipi, dalla più recente (per scadenza)
export function groupBills(bills) {
  return BILL_TYPES.map((t) => ({ ...t, items: bills.filter((b) => b.bill_type === t.code)
    .sort((a, b) => b.due_date.localeCompare(a.due_date)) })).filter((g) => g.items.length);
}

// Ultimo giorno del mese prima di una data (proposta per la lettura di fine mese)
export function endOfPrevMonth(today) {
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}
