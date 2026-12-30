// Collegamento P.IVA -> AirTM (deciso con Mattia), solo dal 2027: i prelievi del CashFlow di P.IVA sono gli
// emolumenti della voce di ricavo di AirTM scelta in P.IVA (colonna accounts.piva_withdrawals).
//  - Budget: il budget della voce in AirTM è la somma dei prelievi del mese (confermati e previsti), alla loro data;
//    non si scrive a mano.
//  - Movimenti: un prelievo confermato crea in AirTM una registrazione confermata (stessa data e importo, canale
//    standard della voce); modificandolo si aggiorna, togliendo la conferma o eliminandolo si elimina (entry_id).
// Regole pure: le usano AirTM (data.js, budget, chiusure) e P.IVA.
import { round2 } from './format.js';

export const LINK_FROM = 2027;
export const BUDGET_CALC = 'Calcolato: somma dei prelievi del mese nel CashFlow di P.IVA (confermati e previsti)';

// Voce di AirTM collegata ai prelievi, se c'è
export const linkedAccount = (accounts) => accounts.find((a) => a.piva_withdrawals && a.type === 'economico' && a.kind === 'ricavo') ?? null;

// La voce ha il budget dai prelievi in quell'anno?
export const isLinked = (account, year) => Boolean(account?.piva_withdrawals) && Number(year) >= LINK_FROM;

// Budget della voce per mese dai prelievi dell'anno: [{ month, account_id, amount }] (solo mesi con prelievi)
export function withdrawalBudget(withdrawals, accountId, year) {
  const sums = new Map();
  for (const w of withdrawals) {
    const d = String(w.withdrawal_date);
    if (Number(d.slice(0, 4)) !== Number(year)) continue;
    const m = Number(d.slice(5, 7));
    sums.set(m, round2((sums.get(m) ?? 0) + Number(w.amount)));
  }
  return [...sums].sort((a, b) => a[0] - b[0]).map(([month, amount]) => ({ month, account_id: accountId, amount }));
}

// Righe di budget_accounts dell'anno con quelle della voce collegata sostituite dai prelievi (dal 2027)
export function applyWithdrawalBudget(budgetAccounts, accounts, withdrawals, year) {
  const acc = linkedAccount(accounts);
  if (!acc || !isLinked(acc, year)) return budgetAccounts;
  return [...budgetAccounts.filter((r) => r.account_id !== acc.id), ...withdrawalBudget(withdrawals, acc.id, year)];
}

/**
 * Cosa fare in AirTM dopo che un prelievo è cambiato: { action: 'none' | 'insert' | 'update' | 'delete', entry, error }.
 * w: il prelievo salvato (null se eliminato) con entry_id; old: entry_id di prima (per l'eliminazione).
 * account: voce collegata; causale: il suo canale standard. entry: la registrazione da scrivere.
 */
export function withdrawalSync(w, { account, causale, entryId = w?.entry_id ?? null }) {
  const wanted = w && account && !w.planned && Number(String(w.withdrawal_date).slice(0, 4)) >= LINK_FROM;
  if (!wanted) return { action: entryId ? 'delete' : 'none' };
  if (!causale || causale.kind !== 'ricavo') {
    return { action: entryId ? 'delete' : 'none',
      error: `la voce «${account.name}» di AirTM non ha un canale standard di ricavo: scegline uno nelle Impostazioni, poi salva di nuovo il prelievo` };
  }
  const entry = {
    entry_date: w.withdrawal_date,
    causale_id: causale.id,
    debit_account_id: causale.debit_account_id,
    credit_account_id: account.id,
    amount: round2(Number(w.amount)),
    note: ['Prelievo P.IVA', String(w.note ?? '').trim()].filter(Boolean).join(' · '),
    provisional: false
  };
  return { action: entryId ? 'update' : 'insert', entry };
}
