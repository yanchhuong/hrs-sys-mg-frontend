import * as customersApi from '../../api/customers';
import { usePartyQuickAdd, type UsePartyQuickAddResult } from './PartyQuickAddDialog';

/**
 * v-customer-quickadd — inline "Add customer" flow packaged as a
 * hook so document forms (Invoice / Quotation / Voucher / Bill /
 * POS) can wire the same UX behind their SearchablePicker without
 * duplicating the promise-plumbing + Dialog markup. The dialog itself
 * is the shared one in PartyQuickAddDialog (v-party-quickadd), which a
 * bill's "Add vendor" uses too.
 *
 * <p>Usage — mount the dialog once inside the form, then feed
 * {@link Return.onCreate} to the picker's `onCreate` prop:</p>
 *
 * <pre>
 *   const quickAdd = useCustomerQuickAdd({
 *     customers, setCustomers, onSelect: id => setCustomerId(id),
 *   });
 *   ...
 *   <SearchablePicker
 *     onCreate={quickAdd.onCreate}
 *     createLabel={q => `Add "${q}" as a new customer`}
 *     ...
 *   />
 *   {quickAdd.dialog}
 * </pre>
 *
 * <p>Server call defaults to `type='individual', kind='customer'` —
 * same as POS. Callers that need business-type customers should
 * still route through the full Customers page.</p>
 */
export interface UseCustomerQuickAddOptions {
  /** Current in-memory customer list — mirrored so the picker sees
   *  the newly-created row on the next open without a refetch. */
  customers: customersApi.Customer[];
  /** Setter for the customer list. Called after a successful create. */
  setCustomers: React.Dispatch<React.SetStateAction<customersApi.Customer[]>>;
  /** Fires with the new customer's id after create — parents typically
   *  push it into their own `setCustomerId` so the picker resolves
   *  to the fresh row. */
  onSelect: (id: string) => void;
}

export type UseCustomerQuickAddResult = UsePartyQuickAddResult;

export function useCustomerQuickAdd(opts: UseCustomerQuickAddOptions): UseCustomerQuickAddResult {
  return usePartyQuickAdd<customersApi.Customer>({
    noun: 'customer',
    create: ({ name, phone }) => customersApi.create({ type: 'individual', kind: 'customer', name, phone }),
    onCreated: created => opts.setCustomers(prev => [...prev, created]),
    onSelect: opts.onSelect,
  });
}
