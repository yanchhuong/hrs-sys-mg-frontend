import { apiJson, apiVoid } from './client';

export type CustomerType = 'individual' | 'business';

/** Business sub-classification (V109). Only meaningful when
 *  type='business'; drives TIN visibility / required-ness. */
export type BusinessSubType = 'non_taxable' | 'taxable' | 'oversee';

/** V202 / v-patients-sex — patient sex enum. */
export type PatientSex = 'male' | 'female' | 'other';

/** V207 / v-customers-kind-separation — lens discriminator. Each
 *  FE menu (Sale > Customers, Healthcare > Patients, Education >
 *  Students) reads / writes exclusively its own kind. */
export type CustomerKind = 'customer' | 'patient' | 'student';

export interface Customer {
  id: string;
  type: CustomerType;
  /** V207 — Customer / Patient / Student lens. Server stamps at
   *  create time; the current FE dialog doesn't allow re-lensing
   *  on update, so this is effectively read-only in the UI. */
  kind: CustomerKind;
  /** Individual: person name. Business: company name. */
  name: string;
  /** V460 — Khmer trading name. The GDT sales / purchase journals
   *  carry Khmer and Latin in two separate columns, so it is stored
   *  rather than transliterated from {@link name}. */
  nameKhmer?: string | null;
  phone?: string | null;
  address?: string | null;
  /** The number that identifies this customer. The tenant's own
   *  reference on most rows; on an individual reported to GDT it is
   *  the ID card number the non-taxable-person annex asks for
   *  (v-customer-cid-reuse). A company uses {@link tin} instead. */
  cid?: string | null;
  email?: string | null;
  /** Tax Identification Number. A taxable company files its own;
   *  an overseas company files its foreign tax ID here. */
  tin?: string | null;
  /** v-customer-efiling-identity — GDT country code; overseas
   *  businesses only. */
  countryCode?: string | null;
  /** v-customer-efiling-identity — this buyer is reported to GDT,
   *  so its annex fields are required on save. Default false. */
  efiling?: boolean;
  representative?: string | null;
  site?: string | null;
  /** Business sub-type. Null for individuals. */
  businessType?: BusinessSubType | null;
  /** V187 — patient birth date (ISO yyyy-mm-dd). Only the Patients
   *  lens populates this; Sale > Customer leaves it null. */
  birthDate?: string | null;
  /** V202 / v-patients-sex — male / female / other. Null on
   *  non-clinical rows. */
  sex?: PatientSex | null;
  /** V187 — free-text insurance provider / policy. */
  insurance?: string | null;
  /** V188 — height in centimetres (server returns as decimal number
   *  via JSON; e.g. 173.5). */
  heightCm?: number | null;
  /** V188 — weight in kilograms. Age is derived on the FE from
   *  {@link #birthDate}, so no separate field. */
  weightKg?: number | null;
  /** V205 / v-school-students — Student lens fields. All optional;
   *  Sale > Customer + Patient rows leave them null. */
  studentNo?: string | null;
  guardianName?: string | null;
  guardianPhone?: string | null;
  guardianEmail?: string | null;
  /** V214 / v-student-remark-swap — free-text remark surfaced on
   *  the Student popup (replaces Insurance + CID for that lens). */
  remark?: string | null;
  /** v-student-enroll-count — lifetime enrollment tally hydrated
   *  by the backend on the Students lens list only. */
  enrollmentCount?: number;
  createdAt?: string;
  updatedAt?: string;
  /** Display names of the creator / last editor (server-resolved). */
  createdByName?: string | null;
  updatedByName?: string | null;
}

export interface CustomerRequest {
  type: CustomerType;
  /** V207 — lens on create. Optional on update (server treats
   *  null as leave-alone). */
  kind?: CustomerKind;
  name: string;
  /** V460 — Khmer trading name, for the GDT journals' Khmer column. */
  nameKhmer?: string;
  phone?: string;
  address?: string;
  cid?: string;
  email?: string;
  /** Required when type='business' AND businessType='taxable';
   *  also the foreign tax ID of an overseas company. */
  tin?: string;
  /** v-customer-efiling-identity — GDT country code (overseas). */
  countryCode?: string;
  /** v-customer-efiling-identity — report this buyer to GDT. When
   *  true the server requires that type's annex fields. */
  efiling?: boolean;
  representative?: string;
  site?: string;
  /** Required when type='business'. */
  businessType?: BusinessSubType;
  /** V187 — patient DOB, ISO yyyy-mm-dd. */
  birthDate?: string | null;
  /** V202 / v-patients-sex — patient sex. */
  sex?: PatientSex | null;
  /** V187 — free-text insurance info. */
  insurance?: string | null;
  /** V188 — height in cm. */
  heightCm?: number | null;
  /** V188 — weight in kg. */
  weightKg?: number | null;
  /** V205 / v-school-students — Student lens write fields. */
  studentNo?: string | null;
  guardianName?: string | null;
  guardianPhone?: string | null;
  guardianEmail?: string | null;
  /** V214 / v-student-remark-swap — free-text remark. */
  remark?: string | null;
}

export interface ListParams {
  q?: string;
  type?: CustomerType | '';
  /** V207 — lens filter. Each menu passes its own kind so the list
   *  never leaks rows from the other two datasets. */
  kind?: CustomerKind;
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

export async function list(params: ListParams = {}): Promise<PagedResponse<Customer>> {
  const q: Record<string, string | number> = {};
  if (params.q) q.q = params.q;
  if (params.type) q.type = params.type;
  if (params.kind) q.kind = params.kind;
  if (params.page !== undefined) q.page = params.page;
  if (params.size !== undefined) q.size = params.size;
  return apiJson('/api/v1/customers', { query: q });
}

export async function get(id: string): Promise<Customer> {
  return apiJson(`/api/v1/customers/${id}`);
}

export async function create(req: CustomerRequest): Promise<Customer> {
  return apiJson('/api/v1/customers', { method: 'POST', json: req });
}

export async function update(id: string, req: CustomerRequest): Promise<Customer> {
  return apiJson(`/api/v1/customers/${id}`, { method: 'PUT', json: req });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/customers/${id}`, { method: 'DELETE' });
}
