import * as vendorsApi from '../../api/vendors';
import { usePartyQuickAdd, type UsePartyQuickAddResult } from './PartyQuickAddDialog';

/**
 * v-vendor-quickadd — a bill's "Add vendor", the same flow as an
 * invoice's "Add customer" (useCustomerQuickAdd): the vendor picker's
 * create row opens the shared Name + Phone dialog, Save creates an
 * individual vendor (POST /vendors, vendor:create) and selects it.
 * Business vendors (TIN, representative) are still added on Vendors.
 *
 * <pre>
 *   const vendorAdd = useVendorQuickAdd({ onCreated, onSelect: setVendorId });
 *   <SearchablePicker onCreate={canCreate('vendor') ? vendorAdd.onCreate : undefined} … />
 *   {vendorAdd.dialog}
 * </pre>
 */
export interface UseVendorQuickAddOptions {
  /** Add the new vendor to the form's list (the picker's options). */
  onCreated: (vendor: vendorsApi.Vendor) => void;
  /** Fires with the new vendor's id: the form selects it. */
  onSelect: (id: string) => void;
}

export function useVendorQuickAdd(opts: UseVendorQuickAddOptions): UsePartyQuickAddResult {
  return usePartyQuickAdd<vendorsApi.Vendor>({
    noun: 'vendor',
    create: ({ name, phone }) => vendorsApi.create({ type: 'individual', name, phone }),
    onCreated: opts.onCreated,
    onSelect: opts.onSelect,
  });
}
