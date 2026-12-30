import { apiJson, apiVoid } from './client';

export type VendorType = 'individual' | 'business';

/** V346 — vendor tax classification; V467 made it business-only.
 *  'non_taxable' is still accepted on the wire for rows saved before
 *  V467, but it is no longer offered: GDT's code 2 is a non-taxable
 *  *person*, which is our 'individual' type. The GDT purchase
 *  journal's mandatory supplier-type column (1/2/3) reads type +
 *  businessType together. */
export type VendorBusinessType = 'non_taxable' | 'taxable' | 'oversee';

export interface Vendor {
  id: string;
  type: VendorType;
  /** Individual: person name. Business: company name. */
  name: string;
  /** V460 — Khmer trading name. The GDT sales / purchase journals
   *  carry Khmer and Latin in two separate columns, so it is stored
   *  rather than transliterated from {@link name}. */
  nameKhmer?: string | null;
  phone?: string | null;
  address?: string | null;
  /** V345 — one slot, two jobs: the tenant's internal vendor reference
   *  ('VID-001'), or, for an individual supplier reported to GDT, that
   *  person's ID card number — which is what the purchase journal's
   *  identifier column reads. Nothing validates which one it holds. */
  cid?: string | null;
  email?: string | null;
  tin?: string | null;
  representative?: string | null;
  site?: string | null;
  /** V346 — tax classification; business-only since V467. */
  businessType?: VendorBusinessType | null;
  /** V467 — country of an overseas company, as the GDT annex's own
   *  country code. Free text; GDT publishes the list. */
  countryCode?: string | null;
  /** V467 — report this supplier to GDT. Off by default; when on, the
   *  supplier's type decides which annex fields become required. */
  efiling?: boolean;
  createdAt?: string;
  updatedAt?: string;
  /** Display names of the creator / last editor (server-resolved). */
  createdByName?: string | null;
  updatedByName?: string | null;
}

export interface VendorRequest {
  type: VendorType;
  name: string;
  /** V460 — Khmer trading name, for the GDT journals' Khmer column. */
  nameKhmer?: string;
  phone?: string;
  address?: string;
  cid?: string;
  email?: string;
  /** Required for a taxable business; for an overseas one this is the
   *  foreign tax ID. Dropped for individuals. */
  tin?: string;
  representative?: string;
  site?: string;
  /** V346 — tax classification. Must be sent on every update: the
   *  server overwrites the column with whatever arrives. */
  businessType?: VendorBusinessType;
  /** V467 — overseas country code; cleared for anything else. */
  countryCode?: string;
  /** V467 — report this supplier to GDT. */
  efiling?: boolean;
}

export interface ListParams {
  q?: string;
  type?: VendorType | '';
  page?: number;
  size?: number;
}

export interface PagedResponse<T> {
  /** Spring-page response uses `content` for the rows. */
  content: T[];
  number: number;
  size: number;
  totalPages: number;
  totalElements: number;
}

export async function list(params: ListParams = {}): Promise<PagedResponse<Vendor>> {
  const q: Record<string, string | number> = {};
  if (params.q) q.q = params.q;
  if (params.type) q.type = params.type;
  if (params.page !== undefined) q.page = params.page;
  if (params.size !== undefined) q.size = params.size;
  return apiJson('/api/v1/vendors', { query: q });
}

export async function get(id: string): Promise<Vendor> {
  return apiJson(`/api/v1/vendors/${id}`);
}

export async function create(req: VendorRequest): Promise<Vendor> {
  return apiJson('/api/v1/vendors', { method: 'POST', json: req });
}

export async function update(id: string, req: VendorRequest): Promise<Vendor> {
  return apiJson(`/api/v1/vendors/${id}`, { method: 'PUT', json: req });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/vendors/${id}`, { method: 'DELETE' });
}
