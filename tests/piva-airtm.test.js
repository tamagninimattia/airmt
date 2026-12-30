// Collegamento P.IVA -> AirTM: budget degli emolumenti dai prelievi e registrazioni (dati inventati)
import { test, eq, ok } from './runner.js';
import * as PA from '../js/piva-airtm-model.js';

const accounts = [{ id: 'emo', name: 'Emolumenti', type: 'economico', kind: 'ricavo', piva_withdrawals: true },
  { id: 'alt', name: 'Altro', type: 'economico', kind: 'ricavo' }];
const ws = [
  { id: 1, withdrawal_date: '2027-01-10', amount: 1000, planned: false },
  { id: 2, withdrawal_date: '2027-01-25', amount: 250.5, planned: true },
  { id: 3, withdrawal_date: '2027-03-10', amount: 1000, planned: true },
  { id: 4, withdrawal_date: '2026-12-10', amount: 900, planned: false },
];

test('P.IVA -> AirTM: budget degli emolumenti dai prelievi, dal 2027', () => {
  eq(PA.linkedAccount(accounts).id, 'emo');
  eq(PA.linkedAccount([accounts[1]]), null);
  eq(PA.withdrawalBudget(ws, 'emo', 2027), [{ month: 1, account_id: 'emo', amount: 1250.5 }, { month: 3, account_id: 'emo', amount: 1000 }]);
  const saved = [{ month: 1, account_id: 'emo', amount: 5000 }, { month: 2, account_id: 'emo', amount: 1800 }, { month: 1, account_id: 'alt', amount: 7 }];
  // dal 2027 il budget scritto della voce collegata non conta più, gli altri sì
  eq(PA.applyWithdrawalBudget(saved, accounts, ws, 2027),
    [{ month: 1, account_id: 'alt', amount: 7 }, { month: 1, account_id: 'emo', amount: 1250.5 }, { month: 3, account_id: 'emo', amount: 1000 }]);
  // prima del 2027 o senza voce collegata resta tutto com'è
  eq(PA.applyWithdrawalBudget(saved, accounts, ws, 2026), saved);
  eq(PA.applyWithdrawalBudget(saved, [accounts[1]], ws, 2027), saved);
  ok(PA.isLinked(accounts[0], 2027) && !PA.isLinked(accounts[0], 2026) && !PA.isLinked(accounts[1], 2027), 'voce collegata per anno');
});

test('P.IVA -> AirTM: registrazione del prelievo confermato', () => {
  const account = accounts[0];
  const causale = { id: 'ric', kind: 'ricavo', debit_account_id: 'tr' };
  const w = { id: 1, withdrawal_date: '2027-01-10', amount: 1000, planned: false, note: ' gennaio ', entry_id: null };
  eq(PA.withdrawalSync(w, { account, causale }), { action: 'insert', entry: { entry_date: '2027-01-10', causale_id: 'ric', debit_account_id: 'tr',
    credit_account_id: 'emo', amount: 1000, note: 'Prelievo P.IVA · gennaio', provisional: false } });
  eq(PA.withdrawalSync({ ...w, entry_id: 'e1' }, { account, causale }).action, 'update');
  // previsto, prima del 2027, eliminato o senza voce: si elimina la registrazione se c'era
  eq(PA.withdrawalSync({ ...w, planned: true, entry_id: 'e1' }, { account, causale }).action, 'delete');
  eq(PA.withdrawalSync({ ...w, planned: true }, { account, causale }).action, 'none');
  eq(PA.withdrawalSync({ ...w, withdrawal_date: '2026-12-10' }, { account, causale }).action, 'none');
  eq(PA.withdrawalSync(null, { account, causale, entryId: 'e1' }).action, 'delete');
  eq(PA.withdrawalSync({ ...w, entry_id: 'e1' }, { account: null, causale }).action, 'delete');
  // senza canale standard di ricavo: niente registrazione e un avviso
  const r = PA.withdrawalSync(w, { account, causale: null });
  ok(r.action === 'none' && /canale standard/.test(r.error), 'canale mancante');
});
