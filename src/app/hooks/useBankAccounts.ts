import { useEffect, useState } from 'react';
import type { AccountingScope } from '../api/accountingSettings';
import { loadBankAccounts, loadBankAccountsSynced, type BankAccount } from '../utils/bankAccount';

/**
 * The bank / KHQR cards for `scope`, for screens that SHOW them (print
 * layouts, previews). This browser's copy at once, then the server's
 * list (V451 — the same one the phone edits) when it answers.
 */
export function useBankAccounts(scope: AccountingScope): BankAccount[] {
  const [banks, setBanks] = useState<BankAccount[]>(() => loadBankAccounts(scope));
  useEffect(() => {
    let live = true;
    void loadBankAccountsSynced(scope).then(b => { if (live) setBanks(b); });
    return () => { live = false; };
  }, [scope]);
  return banks;
}
