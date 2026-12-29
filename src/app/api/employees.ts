import { apiJson, apiVoid, Page } from './client';
import type { EducationLevel } from '../utils/education';

/** V196 — clinical role tag surfaced on the Healthcare business
 *  base. Drives the Doctor picker filter + the Staff Roles
 *  settings screen. */
/** V196 healthcare tags + V210 school tag. Column name is legacy
 *  ("clinical_role") but the field carries any industry-role tag. */
export type ClinicalRole = 'doctor' | 'cashier' | 'staff' | 'teacher';

export interface Employee {
  id: string;
  /** Not populated here — `id` above is already the backend UUID for
   *  this API's own Employee shape. Declared only so the common
   *  `e.apiId ?? e.id` idiom (written against types/hrms.ts's
   *  mock-friendly Employee, where `id` is the human code and
   *  `apiId` is the UUID) type-checks against this shape too. */
  apiId?: string;
  empNo: string;
  name: string;
  khmerName?: string | null;
  email: string;
  position: string;
  departmentId?: string | null;
  joinDate: string;
  status: 'active' | 'inactive' | string;
  contactNumber?: string | null;
  baseSalary: number;
  /** Reports-to level 1 (direct leader) -- drives approval routing.
   *  Levels 2 and 3 (V349) are recorded only. */
  managerId?: string | null;
  profileImage?: string | null;
  gender?: 'male' | 'female' | 'other' | string | null;
  /** "single" | "married" | null. Drives the Cambodia TOS dependents count. */
  maritalStatus?: 'single' | 'married' | string | null;
  /** Children claimed as dependents. Only meaningful when married. */
  numberOfChildren?: number | null;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  currentAddress?: string | null;
  nffNo?: string | null;
  tid?: string | null;
  /** V301 — 'PA' (personal account) | 'TID' (tax id) | null. */
  tidType?: 'PA' | 'TID' | null;
  /** V300 — 'national_id' (default) | 'passport'. */
  nationalityType?: 'national_id' | 'passport' | null;
  /** V300 — Work-visa expiry (ISO date). Only relevant when
   *  nationalityType = 'passport'. */
  visaExpireDate?: string | null;
  contractExpireDate?: string | null;
  /** Resign / termination date. null = still employed. */
  resignDate?: string | null;
  /**
   * When false the employee is opted out of attendance ("Exception").
   * Field engineers, remote contractors, and similar non-punching roles
   * should sit at false so they don't pollute compliance metrics or the
   * daily roster's absent count.
   */
  attendanceYn?: boolean;
  /** V53 — opt-in for claiming family dependents in the TOS calculation.
   *  When false, the employee's payslip subtracts no dependent allowance
   *  even if married / has children. Lets dual-earner couples designate
   *  which spouse is the claimant. */
  decouple?: boolean;
  /** V55 — explicit spouse-claim toggle. Spouse dependent counts only
   *  when both decouple and claimSpouse are true. Lets widowed /
   *  divorced single parents claim children without a spouse line. */
  claimSpouse?: boolean;
  /** V51 — date the Long-term Exception began. Surfaced as the "Start Date"
   *  column on the Exception → Long-term view. */
  attendanceExceptionStartDate?: string | null;
  /** V51 — optional planned restore date for the Exception. */
  attendanceExceptionEndDate?: string | null;
  /** V51 — free-form note explaining why the employee is on Exception. */
  attendanceExceptionRemark?: string | null;
  /** V457 — official attendance start date set by HR, or null. */
  officialAttendanceStartDate?: string | null;
  /** First day with a check-in, or null. */
  firstCheckInDate?: string | null;
  /** The day attendance starts counting: the official date when set, else
   *  the first check-in; null = not started. Days before it have no
   *  absent / late / missing punch. */
  attendanceStartDate?: string | null;
  /** Fixed Position Allowance — NOT NULL DEFAULT 0 since V43. */
  positionAllowance?: number;
  /** Fixed Evaluation Allowance — NOT NULL DEFAULT 0 since V43. */
  evaluationAllowance?: number;
  /** V70 — Cambodian skill level: office | specialized | ns_cook | ns_labour. */
  level?: string | null;
  /** V196 — clinical role tag for the Hospital business base.
   *  {@code doctor} lands the employee in the Doctor picker on
   *  Encounter + Appointment forms. Null = untagged. */
  clinicalRole?: ClinicalRole | null;
  /** V376 — 'transfer' (bank / wallet, via the PayWay beneficiary) or
   *  'cash'. Omitted / null on update leaves it unchanged. */
  paymentMethod?: 'transfer' | 'cash' | null;
  /** V377 — under_diploma | diploma | bachelor | master | doctorate.
   *  Omitted / null on update leaves it unchanged; '' clears it. */
  education?: EducationLevel | null;
  /** V383 — own payout frequency; null = company default. Omitted /
   *  null on update leaves it unchanged; '' clears it to the default. */
  payFrequency?: 'monthly' | 'semi_monthly' | 'weekly' | 'daily' | '' | null;
  /** V438 — USD | KHR | KRW: the currency of baseSalary and the two
   *  allowances. On create, omitted = the company's primary currency;
   *  on update, omitted / null leaves it unchanged. */
  salaryCurrency?: 'USD' | 'KHR' | 'KRW' | null;
  /** Author + modifier audit. Display names resolved server-side. */
  createdAt?: string | null;
  createdById?: string | null;
  createdByName?: string | null;
  updatedAt?: string | null;
  updatedById?: string | null;
  updatedByName?: string | null;
}

export type CreateEmployeeRequest = Omit<Employee, 'id' | 'status' | 'profileImage'> & {
  /** Create only, admin only: an existing user account to link to the
   *  new employee. The server refuses a user that is already linked. */
  linkUserId?: string;
  status?: string;
  /** Bulk-upload only: lets the server find-or-create a Department when the
   *  frontend couldn't resolve `departmentId` from a name on the spreadsheet. */
  departmentName?: string | null;
};

export interface ListParams {
  q?: string;
  departmentId?: string;
  status?: string;
  page?: number;
  size?: number;
}

export async function list(params: ListParams = {}): Promise<Page<Employee>> {
  return apiJson<Page<Employee>>('/api/v1/employees', { query: { ...params } });
}

export async function get(id: string): Promise<Employee> {
  return apiJson<Employee>(`/api/v1/employees/${id}`);
}

export async function me(): Promise<Employee> {
  return apiJson<Employee>('/api/v1/employees/me');
}

export async function create(req: CreateEmployeeRequest): Promise<Employee> {
  return apiJson<Employee>('/api/v1/employees', { method: 'POST', json: req });
}

export async function update(id: string, req: CreateEmployeeRequest): Promise<Employee> {
  return apiJson<Employee>(`/api/v1/employees/${id}`, { method: 'PUT', json: req });
}

/** v-user-profile-save-full-fields — the six low-risk fields the
 *  Profile dialog is allowed to edit for the signed-in user. Any
 *  other Employee field goes through the admin endpoints. */
export interface UpdateSelfRequest {
  khmerName?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  contactNumber?: string | null;
  currentAddress?: string | null;
}

/** v-attendance-start — one change of the official attendance start date. */
export interface AttendanceStartChange {
  id: string;
  previousStartDate: string | null;
  newStartDate: string | null;
  changedBy: string | null;
  changedByName: string | null;
  changeReason: string | null;
  createdAt: string;
}

/** Set (date) or clear (null) the official attendance start date. Admin,
 *  Manager, or full permission on Employees. */
export async function setAttendanceStart(id: string, date: string | null, reason: string): Promise<Employee> {
  return apiJson<Employee>(`/api/v1/employees/${id}/attendance-start`, { method: 'PUT', json: { date, reason } });
}

/** The same official date for many employees at once. */
export async function setAttendanceStartBulk(employeeIds: string[], date: string | null, reason: string): Promise<{ updated: number }> {
  return apiJson<{ updated: number }>('/api/v1/employees/attendance-start', { method: 'PUT', json: { employeeIds, date, reason } });
}

export async function attendanceStartHistory(id: string): Promise<AttendanceStartChange[]> {
  return apiJson<AttendanceStartChange[]>(`/api/v1/employees/${id}/attendance-start/history`);
}

export async function updateMe(req: UpdateSelfRequest): Promise<Employee> {
  return apiJson<Employee>('/api/v1/employees/me', { method: 'PATCH', json: req });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/employees/${id}`, { method: 'DELETE' });
}
