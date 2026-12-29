import type { EducationLevel } from '../utils/education';
// Core HRMS Types

export type UserRole =
  | 'super_admin' | 'admin' | 'manager' | 'employee'
  // V222/V223 — agency users are a separate identity pool. When
  // `role` starts with `agency_`, the user's session lives in the
  // agency workspace and `agencyId` / `agencySlug` on the User row
  // are populated instead of `tenantId` / `tenantSlug`.
  | 'agency_partner' | 'agency_manager' | 'agency_senior' | 'agency_staff';

export type EmployeeStatus = 'active' | 'inactive';

export type ContractStatus = 'active' | 'expiring' | 'expired';

/** 'closed' = calculated into a payroll batch awaiting approval;
 *  'paid' = that batch was approved. Both are locked for editing.
 *  See api/overtime.ts OtStatus for the full lifecycle. */
export type OTStatus = 'pending' | 'approved' | 'rejected' | 'closed' | 'paid';

// 'exception' is a client-derived status: Attendance.tsx's dailyRows
// builder assigns it (in place of 'leave') when the covering leave
// record's category is exception/maternity — see leaveCategory below
// and isExceptionCategory in Attendance.tsx. Several call sites were
// already relying on this via `as AttendanceStatus` casts before the
// type declared it.
export type AttendanceStatus = 'present' | 'late' | 'early_leave' | 'absent' | 'no_checkin' | 'no_checkout' | 'leave' | 'exception';

export interface User {
  id: string;
  email: string;
  password: string;
  role: UserRole;
  employeeId: string;
  departmentId?: string;
  /** v-user-invites — Users list only: active | pending | expired | revoked | inactive. */
  signInStatus?: string;
  inviteStatus?: string | null;
  inviteExpiresAt?: string | null;
  telegramLinked?: boolean;
  telegramUsername?: string | null;
  activatedVia?: string | null;
  /** UUID of the tenant this user belongs to. Populated from
   *  {@code /auth/me}; needed by tenant-scoped surfaces like the
   *  Encounter Settings logo upload (V190). Optional on the type
   *  so pre-login state and mock rows stay valid. Null for agency
   *  users, whose session lives on {@link #agencyId} instead. */
  tenantId?: string | null;
  /** V222 — populated only for agency users (role starts with
   *  {@code agency_}). Regular tenant users get null / undefined. */
  agencyId?: string | null;
  agencySlug?: string | null;
  /** V196 — clinical role tag on the linked employee (if any).
   *  Drives Doctor-only affordances like the editable Diagnosis
   *  on Appointments. Null when user has no employee link. */
  clinicalRole?: 'doctor' | 'cashier' | 'staff' | null;
  /** Display name set via the Profile dialog (V140). When set,
   *  takes precedence over the linked employee's name across the
   *  app (sidebar avatar, POS Cashier line, etc.). */
  name?: string;
  /** V146 — optional secondary login identifier (3..64 chars from
   *  [a-z0-9._-]). Null when the user signs in by email only. */
  username?: string | null;
  /** V199 — six personal profile fields resolved server-side from
   *  the linked Employee when present, otherwise from the User row
   *  itself. Populated on every /auth/me hydrate; the Profile
   *  dialog uses them to seed the form for admin-without-employee. */
  khmerName?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  contactNumber?: string | null;
  currentAddress?: string | null;
  /** v-tenant-freeze — current tenant lifecycle status. Populated
   *  from /auth/me. Layout renders a top-bar banner when this is
   *  'frozen' so users know why writes are being blocked. */
  tenantStatus?: 'active' | 'suspended' | 'cancelled' | 'frozen' | null;
  tenantFrozenReason?: string | null;
  /** v-tenant-freeze-schedule — auto-thaw deadline (ISO). Null =
   *  indefinite freeze OR tenant not frozen at all. */
  tenantFrozenUntil?: string | null;
  /** V-fcm-3-user-pref — server-side per-user push toggle. Read by
   *  useFcmToken to decide whether to register the browser's FCM
   *  token on this login. Undefined = ON (pre-V325 cached user). */
  notificationsEnabled?: boolean;
  createdAt: string;
  lastLogin?: string;
  /** The linked employee's number (Employee No); null when unlinked. */
  employeeNo?: string | null;
  /** V388 — profile photo storage path ("has a photo" flag), null when
   *  none. Load the bytes with useMyProfileImage. */
  profileImage?: string | null;
  isActive: boolean;
}

export interface Employee {
  /** Human-readable Employee ID — what the user sees and types in Excel (e.g. "EMP001"). */
  id: string;
  /** Backend primary-key UUID — populated in live mode only, used for API calls. */
  apiId?: string;
  /**
   * Explicit Employee Number for views that key `id` to a backend UUID
   * (e.g. Reports). Populated in live mode; in mock mode it equals `id`.
   */
  empNo?: string;
  name: string;
  khmerName?: string;
  email: string;
  position: string;
  department: string;
  joinDate: string;
  /** v-attendance-start — day attendance starts counting (see api/employees.ts). */
  attendanceStartDate?: string | null;
  /** V457 — official attendance start date set by HR. */
  officialAttendanceStartDate?: string | null;
  /** First day with a check-in. */
  firstCheckInDate?: string | null;
  status: EmployeeStatus;
  contactNumber: string;
  baseSalary: number;
  /** Reports-to ladder. Level 1 drives approval routing and team
   *  scoping; levels 2 and 3 (V349) are recorded only. */
  managerId?: string;
  profileImage?: string;
  gender?: 'male' | 'female';
  /** Drives the dependents count for Cambodia TOS (KHR 150,000 each).
   *  Only 'married' adds a spouse dependent (housewife rule); children
   *  count regardless of marital status, so 'divorced' and 'widowed'
   *  single parents still claim their kids. */
  maritalStatus?: 'single' | 'married' | 'divorced' | 'widowed';
  /** Children claimed as dependents. Only meaningful when married. */
  numberOfChildren?: number;
  dateOfBirth?: string;
  placeOfBirth?: string;
  currentAddress?: string;
  nffNo?: string;
  tid?: string;
  /** V301 — Prefix rendered alongside {@link tid}: 'PA' (personal
   *  account) or 'TID' (tax id). Null = unset (legacy). */
  tidType?: 'PA' | 'TID';
  /** V300 — ID document type. Foreign employees on a work visa
   *  flip this to 'passport' so {@link visaExpireDate} becomes the
   *  authoritative renewal deadline. */
  nationalityType?: 'national_id' | 'passport';
  /** V300 — Work-visa expiry (ISO date). Only meaningful when
   *  {@link nationalityType} = 'passport'. */
  visaExpireDate?: string;
  contractExpireDate?: string;
  /** Resign / termination date. Empty = still employed. */
  resignDate?: string;
  /**
   * False = "Exception" — employee opted out of attendance counting
   * (field engineers, remote staff). Defaults to true.
   */
  attendanceYn?: boolean;
  /** V53 — opt-in for claiming family dependents in the TOS calculation.
   *  When false (default), the payslip subtracts no dependent allowance
   *  even if maritalStatus = 'married' or numberOfChildren > 0. Used to
   *  designate the single claimant in dual-earner couples. */
  decouple?: boolean;
  /** V55 — explicit spouse-claim toggle. The spouse dependent is only
   *  added when both `decouple` and `claimSpouse` are true. Independent
   *  of maritalStatus so a widowed / divorced single parent can claim
   *  children only. */
  claimSpouse?: boolean;
  /** V51 — explicit Long-term Exception start date. The Exception →
   *  Long-term view's "Start Date" column reads this; falls back to
   *  {@link updatedAt} for pre-V51 rows. */
  attendanceExceptionStartDate?: string;
  /** V51 — optional planned restore date. Empty = open-ended. */
  attendanceExceptionEndDate?: string;
  /** V51 — free-form note explaining the Exception. */
  attendanceExceptionRemark?: string;
  /** Server-side last-updated timestamp. Used on the Exception →
   *  Long-term sub-view as a fallback for the Start Date column when
   *  pre-V51 rows don't have an explicit start date. Not auditable. */
  updatedAt?: string;
  /** Fixed Position Allowance — standing earning shown on every payslip.
   *  NOT NULL on the server (V43); defaults to 0 when HR didn't set it. */
  positionAllowance?: number;
  /** Fixed Evaluation Allowance — standing earning shown on every payslip.
   *  Same NOT NULL DEFAULT 0 semantics as {@link positionAllowance}. */
  evaluationAllowance?: number;
  /** V70 — Cambodian Labour Law skill / occupational level. One of:
   *  'office', 'specialized', 'ns_cook', 'ns_labour'. Drives the
   *  probation-max auto-fill on the Add Contract dialog. */
  level?: 'office' | 'specialized' | 'ns_cook' | 'ns_labour';
  /** V376 — how salary is paid. 'transfer' uses the PayWay beneficiary
   *  (bank / wallet + account) for the account; 'cash' needs none. */
  paymentMethod?: 'transfer' | 'cash';
  /** V377 — highest education reached. Undefined means never
   *  recorded, which is not the same as 'under_diploma'. Labels live
   *  in utils/education.ts. */
  education?: EducationLevel | null;
  /** V383 — own payout frequency; null / undefined = company default
   *  (Payroll Settings). Labels in utils/payFrequency.ts. */
  payFrequency?: 'monthly' | 'semi_monthly' | 'weekly' | 'daily' | null;
  /** V438 — currency of baseSalary and the two allowances. Undefined on
   *  an older server: USD. */
  salaryCurrency?: 'USD' | 'KHR' | 'KRW';
  /** Spreadsheet-only: the bulk import / export still carries Bank and
   *  Account columns, but the employee API has no such fields — the
   *  account lives on the PayWay beneficiary. Not shown on any form. */
  bankName?: string;
  bankAccount?: string;
  // Attached documents (contracts, IDs, certificates)
  documents?: EmployeeDocument[];
}

export type EmployeeDocumentType =
  | 'contract'
  | 'id_card'
  | 'passport'
  | 'certificate'
  | 'resume'
  | 'tax_form'
  | 'other';

export interface EmployeeDocument {
  id: string;
  employeeId: string;
  name: string;
  type: EmployeeDocumentType;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy?: string;
  /** In production this is an object-storage URL or signed link. */
  url?: string;
  notes?: string;
}

export interface Attendance {
  id: string;
  employeeId: string;
  date: string;
  checkIn: string;       // kept for backward compat
  checkOut?: string;      // kept for backward compat
  morningIn?: string;     // Morning check-in
  morningOut?: string;    // Morning check-out (lunch break)
  noonIn?: string;        // Noon check-in (back from lunch)
  noonOut?: string;       // Noon check-out (end of day)
  otHours?: number;       // OT hours (when noonOut > standard end)
  workHours?: number;
  status: AttendanceStatus;
  notes?: string;
  /** Category of the leave/exception record covering this day —
   *  annual / sick / special / maternity / exception. Set by the
   *  roster's leave overlay, not by the attendance row itself: the
   *  attendance table has no such column. Needed because Exception
   *  and Leave are the same attendance status but different things. */
  leaveCategory?: string | null;
  /** Duration of that same leave/exception record — the whole day, or
   *  which half of it. Carried as its own field rather than re-parsed
   *  out of the remark: the remark is built from the CATEGORY ("Leave:
   *  special — …"), so the duration is not recoverable from it. This is
   *  what decides which of the four punch slots read "On leave" and
   *  which still show the employee's real scan times. */
  leaveDuration?: 'full' | 'half_morning' | 'half_noon' | null;
}

export interface OTRequest {
  id: string;
  employeeId: string;
  date: string;
  /** End date — equal to `date` for same-day OT, one day later for a
   *  cross-midnight night shift (V59, backend OtRequestDto.endDate). */
  endDate?: string | null;
  /** HH:mm. Optional for legacy rows that only carried total hours. */
  startHour?: string;
  /** HH:mm. Optional for legacy rows that only carried total hours. */
  endHour?: string;
  hours: number;
  reason: string;
  status: OTStatus;
  requestedAt: string;
  /** Display name of the original submitter, resolved server-side —
   *  covers on-behalf rows the frontend has no local roster join for. */
  submittedByName?: string;
  approvedBy?: string;
  /** Display name of the approver, resolved server-side (approvedBy
   *  is a user UUID, not an employee id, so the FE can't look it up
   *  locally — see backend OtRequestDto.approvedByName). */
  approvedByName?: string;
  approvedAt?: string;
  isWeekend: boolean;
  isHoliday: boolean;
  /** Human-readable label of the owning payroll batch (its subject,
   *  e.g. "Salary of July 2026"). Populated only for status='paid'
   *  so the OT table can render a "Paid · <batch>" reference. */
  payrollBatchSubject?: string | null;
  /** V386 — marked paid by hand (outside payroll): when and by whom. */
  paidAt?: string | null;
  paidByName?: string | null;
  /** Display names of the creator / last editor (server-resolved). */
  createdByName?: string | null;
  updatedByName?: string | null;
}

export interface PayrollItem {
  id: string;
  employeeId: string;
  /** Server-resolved name. In live mode the backend joins user→employee
   *  and sends this so the UI doesn't need a separate lookup; useful as a
   *  fallback when the local employee list misses (e.g. terminated). */
  employeeName?: string;
  month: string;
  baseSalary: number;
  /** Days worked this month (V278). Null on legacy rows; editable
   *  while the owning batch is still 'draft'. */
  workDays?: number | null;
  positionAllowance?: number;
  evaluationAllowance?: number;
  otHours: number;
  otPay: number;
  firstSalaryDeduction?: number; // 1st Salary deduction
  nssfPension?: number; // NSSF Pension 2%
  taxOnSalary?: number; // Tax on Salary (TOS)
  otherDeductions?: number;
  deductions: number; // Total Deductions
  totalPay: number; // Net Salary
  totalEarnings: number; // Total Earnings (baseSalary + allowances + otPay)
  payrollAccount?: string;
  /** Free-text note on this row (V355). Null when never set. */
  remark?: string | null;
  currency: string;
  generatedAt: string;
  approvedBy?: string;
  /**
   * Per-category earnings keyed by PayrollCategory.code (e.g. {basic: 500,
   * position: 100}). Lets reports render columns that match the user's
   * configured Payroll Categories without baking field names into the UI.
   */
  earnings?: Record<string, number>;
  /** Per-category deductions keyed by PayrollCategory.code. */
  deductionsBreakdown?: Record<string, number>;
  /** Who last edited this slip, and when (V356). Null on slips that
   *  predate the audit columns. Shown in the payroll table's audit cell. */
  updatedAt?: string | null;
  updatedByName?: string | null;
}

export interface Contract {
  id: string;
  employeeId: string;
  startDate: string;
  endDate: string;
  status: ContractStatus;
  documentUrl?: string;
  contractType: string;
  salary?: number;
  notes?: string;
  renewedFrom?: string;
  renewedTo?: string;
  /** Backend ContractDto field — reason recorded when a contract is
   *  terminated early. Null/undefined otherwise. */
  terminationReason?: string | null;
  createdAt: string;
}

export interface Department {
  id: string;
  name: string;
  managerId?: string;
  employeeCount?: number;
  description?: string;
  /** Backend DepartmentDto field — null/undefined for a top-level dept/group. */
  parentId?: string | null;
}