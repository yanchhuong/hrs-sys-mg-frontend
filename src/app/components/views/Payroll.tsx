import { useMemo, useState, useEffect } from 'react';
import { loadPayrollCategories } from '../../utils/payrollCategories';
import { useAuth } from '../../context/AuthContext';
import { mockPayroll, mockEmployees } from '../../data/mockData';
import { mockPayrollBatches } from '../../data/settingsData';
import * as payrollApi from '../../api/payroll';
import * as employeesApi from '../../api/employees';
import * as departmentsApi from '../../api/departments';
import * as categoriesApi from '../../api/payrollCategories';
import * as usersApi from '../../api/users';
import * as accountingSettingsApi from '../../api/accountingSettings';
import * as overtimeApi from '../../api/overtime';
import * as deductionsApi from '../../api/deductions';
import * as settingsApi from '../../api/settings';
import * as attendanceApi from '../../api/attendance';
import * as beneficiaryApi from '../../api/paywayBeneficiary';
import * as increasesApi from '../../api/increases';
import { ApiError, USE_MOCKS } from '../../api/client';
import { makeDeptName } from '../../utils/deptName';
import type { Employee, PayrollItem } from '../../types/hrms';
import type { PayrollBatch, PayrollCategory } from '../../types/settings';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Checkbox } from '../ui/checkbox';
import {
  ListTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import { AuditCell } from '../common/AuditCell';
import { DocAuditLine } from '../common/DocAuditLine';
import { DollarSign, Download, FileText, Upload, FileSpreadsheet, Package, ArrowLeft, AlertCircle, AlertTriangle, CheckCircle, Circle, Clock, Check, X as XIcon, Lock, Wallet, Mail, MessageSquare, Landmark, Info, Settings as SettingsIcon, Pencil, Send, FileEdit, Coins } from 'lucide-react';
import { CashCountDialog } from '../common/CashCountDialog';
import { StatCard } from '../common/StatCard';
import { NumericInput } from '../common/NumericInput';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ListEmpty } from '../common/ListStates';
import { TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ApproverChainPicker } from '../common/ApproverChainPicker';
import { PayrollCategoryToggleDialog } from '../common/PayrollCategoryToggleDialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { Textarea } from '../ui/textarea';
import { PayrollBatchStatus } from '../../types/settings';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import { format, parseISO } from 'date-fns';
import { DateInput } from '../common/DateInput';
import {
  PAY_FREQUENCIES, frequencyOfBatchType, salaryTokenOf, isPeriodBatch, effectiveFrequency,
  workDaysInRange, weekOf, weekFrom, toIso as isoOf, payFrequencyLabel,
  type BatchType, type PayFrequency,
} from '../../utils/payFrequency';
import { toast } from 'sonner';
import { downloadPayrollTemplate } from '../../utils/excelTemplate';
import { parsePayrollExcel, ParsedPayrollData } from '../../utils/excelParser';
import { exportPayrollToExcel, PAYROLL_TEMPLATES, PAYROLL_TEMPLATE_GROUP_LABELS, PayrollTemplate } from '../../utils/excelExport';
import {
  splitOtRequestByDay, defaultDayTypeRateFor, computeOtPay,
} from '../../utils/otRates';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { useI18n } from '../../i18n/I18nContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { statusBadgeClass } from '../../utils/statusTones';
import { DropdownSelect } from '../common/DropdownSelect';
import { payrollConvert, roundPayrollLine, PayrollRateError, missingRateMessage, payrollMoney } from '../../utils/payrollMoney';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';

// ---------------------------------------------------------------------------
// API → UI adapters
// ---------------------------------------------------------------------------
// Adapts a backend Employee to the front-end mock shape used throughout the UI.
// User-facing `id` holds the human-readable empNo; backend UUID is on `apiId`
// and is what the create/approve/reject endpoints expect.
function adaptApiEmployee(e: employeesApi.Employee): Employee {
  return {
    id: e.empNo,
    apiId: e.id,
    paymentMethod: e.paymentMethod ?? 'transfer',
    name: e.name,
    khmerName: e.khmerName ?? undefined,
    email: e.email,
    position: e.position,
    department: e.departmentId ?? '-',
    joinDate: e.joinDate,
    status: (e.status === 'active' ? 'active' : 'inactive') as Employee['status'],
    contactNumber: e.contactNumber ?? '',
    baseSalary: e.baseSalary,
    managerId: e.managerId ?? undefined,
    profileImage: e.profileImage ?? undefined,
    gender: (e.gender === 'male' || e.gender === 'female') ? e.gender : undefined,
    dateOfBirth: e.dateOfBirth ?? undefined,
    placeOfBirth: e.placeOfBirth ?? undefined,
    currentAddress: e.currentAddress ?? undefined,
    nffNo: e.nffNo ?? undefined,
    tid: e.tid ?? undefined,
    contractExpireDate: e.contractExpireDate ?? undefined,
    // TOS dependents inputs — without these the TaxCalculator dialog
    // and the payroll auto-fill always see 0 dependents regardless of
    // what HR set on the Employee profile.
    maritalStatus: (e.maritalStatus === 'single' || e.maritalStatus === 'married' || e.maritalStatus === 'divorced' || e.maritalStatus === 'widowed') ? e.maritalStatus : undefined,
    numberOfChildren: e.numberOfChildren ?? 0,
    decouple: e.decouple ?? false,
    claimSpouse: e.claimSpouse ?? false,
    // Standing earnings (V43): both NOT NULL DEFAULT 0 on the server,
    // coerced to 0 here so the "1st Salary" formula and the payslip line
    // items always have a number to work with.
    positionAllowance: e.positionAllowance ?? 0,
    evaluationAllowance: e.evaluationAllowance ?? 0,
    // V383 — own payout frequency (null = company default). Decides
    // which Generate Payroll batch kind the employee is paid in.
    payFrequency: e.payFrequency || null,
    // V438 — the salary's own currency; payroll converts it.
    salaryCurrency: e.salaryCurrency ?? 'USD',
  };
}

// Adapts a backend PayrollBatch (api/payroll.PayrollBatch) to the front-end
// PayrollBatch shape (types/settings). Note the field rename: backend sends
// `batchDate`, the UI uses `date`.
function adaptApiBatch(b: payrollApi.PayrollBatch): PayrollBatch {
  // Backend names → front-end names. Backend ships `*ById` UUIDs and
  // `netSalaryTotal` / `totalDeductions`; the UI shape uses `*By` and
  // `netSalary` / `deductions`.
  return {
    id: b.id,
    date: b.batchDate,
    monthYear: b.monthYear,
    type: b.type,
    subject: b.subject,
    totalEmployees: b.totalEmployees,
    currency: b.currency,
    netSalary: b.netSalaryTotal,
    totalEarnings: b.totalEarnings,
    deductions: b.totalDeductions,
    remarks: b.remarks,
    uploadedBy: b.uploadedById,
    uploadedByName: b.uploadedByName ?? undefined,
    uploadedAt: b.uploadedAt,
    status: b.status,
    approvedBy: b.approvedById ?? undefined,
    approvedByName: b.approvedByName ?? undefined,
    approvedAt: b.approvedAt ?? undefined,
    completedBy: b.completedById ?? undefined,
    completedByName: b.completedByName ?? undefined,
    completedAt: b.completedAt ?? undefined,
    rejectedBy: b.rejectedById ?? undefined,
    rejectedByName: b.rejectedByName ?? undefined,
    rejectedAt: b.rejectedAt ?? undefined,
    rejectionReason: b.rejectionReason ?? undefined,
    approverIds: b.approverIds ?? [],
    // v-doc-audit-line — keep the audit fields; they were dropped here,
    // which left the Modifier column blank.
    createdByName: b.createdByName ?? null,
    updatedByName: b.updatedByName ?? null,
    updatedAt: b.updatedAt ?? null,
  };
}

/** Pay period of a batch as { year: 'yyyy', month: 'MM' }. monthYear is
 *  "yyyy-MM" (some seed rows carry "MM-yyyy"); falls back to batch date. */
function batchPeriod(b: PayrollBatch): { year: string; month: string } {
  const my = (b.monthYear ?? '').trim();
  let m = /^(\d{1,2})[-/](\d{4})$/.exec(my);
  if (m) return { year: m[2], month: m[1].padStart(2, '0') };
  m = /^(\d{4})[-/](\d{1,2})/.exec(my);
  if (m) return { year: m[1], month: m[2].padStart(2, '0') };
  const d = (b.date ?? '').slice(0, 7);
  return { year: d.slice(0, 4), month: d.slice(5, 7) };
}

// Codes whose dollar value comes from a formula, not from a fixed
// number HR enters. We mark them with an info icon next to the label
// so admins don't accidentally type an override into the spreadsheet.
/**
 * Standard working days in a payroll month (YYYY-MM), honouring the
 * tenant's Weekend Configuration on Attendance Settings → General.
 *
 * Iterate every day of the month; drop full-weekend days, count
 * half-weekend days as 0.5. Backend stores three-letter codes
 * ('Sat', 'Sun', …) so we normalise the day-of-week to the same
 * form before comparing. Legacy tenants with no config yet default
 * to Sat + Sun off.
 *
 * Example (March 2026, Mon-Fri work week, no half days):
 *   31 total days − 4 Saturdays − 5 Sundays = 22 working days.
 */
export function calcStandardWorkDays(
  monthYear: string,
  weekendDays: string[] = ['Sat', 'Sun'],
  halfDayDays: string[] = [],
): number {
  const [y, m] = monthYear.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 0;
  const daysInMonth = new Date(y, m, 0).getDate();
  const CODE = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekendSet = new Set(weekendDays.map(d => d.slice(0, 3)));
  const halfSet = new Set(halfDayDays.map(d => d.slice(0, 3)));
  let total = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const code = CODE[new Date(y, m - 1, d).getDay()];
    if (halfSet.has(code)) total += 0.5;
    else if (weekendSet.has(code)) total += 0;
    else total += 1;
  }
  return total;
}

const FORMULA_DEDUCTION_HINTS: Record<string, string> = {
  first_salary: 'Formula: (Basic Salary + Position Allowance + Evaluation Allowance) ÷ 2. The amount is computed per employee and auto-filled on the 2nd Salary payslip — not a fixed number.',
  nssf:         'Formula: contributoryKhr = min(gross × khrPerUsd, 1,200,000) ; nssfUsd = (contributoryKhr × 2%) ÷ khrPerUsd. Capped at 1.2M KHR contributory wage; manual non-zero override on a salary_deductions row wins.',
  tax:          'Cambodia TOS — progressive brackets (0% / 5% / 10% / 15% / 20%) applied to gross × khrPerUsd minus 150,000 KHR per dependent. Formula: taxKhr = taxable × ratePercent − excessAmount; auto-filled by the payroll generator, manual override on a salary_deductions row wins.',
};
const FORMULA_EARNING_HINTS: Record<string, string> = {
  first_salary: 'Formula: (Basic Salary + Position Allowance + Evaluation Allowance) ÷ 2. The amount is computed per employee — not a fixed number you enter on the spreadsheet.',
};

function FormulaHint({ text }: { text: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-amber-600 cursor-help"
            aria-label="Formula-driven"
          >
            <Info className="h-3.5 w-3.5" />
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs leading-snug">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function Payroll() {
  const { t } = useI18n();
  const { formatDate, formatDateTime } = useDateFormat();
  const { currentUser, currentEmployee, canUpdate, canCreate } = useAuth();
  const [selectedPayslip, setSelectedPayslip] = useState<typeof mockPayroll[0] | null>(null);
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  // Settings popup — toggles `enabled` on each payroll-category row
  // (earnings + deductions) via PATCH. Lives behind the gear icon
  // next to "Generate Payroll".
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Payroll-scope accounting_settings row (reused via scope='payroll').
  // Only `showApproval` (V175) is consumed today — gates the Approvers
  // picker on the New Payroll Batch dialog. Refetched on mount +
  // pushed back through PayrollCategoryToggleDialog.onSettingsSaved so
  // a toggle change reaches the form without a page reload.
  const [payrollSettings, setPayrollSettings] = useState<accountingSettingsApi.AccountingSettings>(
    accountingSettingsApi.defaultsFor('payroll'));
  useEffect(() => {
    accountingSettingsApi.get('payroll').then(setPayrollSettings).catch(() => {
      setPayrollSettings(accountingSettingsApi.defaultsFor('payroll'));
    });
  }, []);
  /** Which flow opened the dialog. 'upload' = old Excel roundtrip;
   *  'generate' = direct POST via handleGeneratePayroll. Drives the
   *  dialog title and hides the Excel picker + parse preview when we're
   *  generating directly so HR isn't distracted by upload-only widgets. */
  const [uploadDialogMode, setUploadDialogMode] = useState<'upload' | 'generate'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [batchName, setBatchName] = useState('');
  const [batchType, setBatchType] = useState<BatchType>('One Time Salary');
  // V383 — Weekly / Daily Salary batches pay a date range instead of a
  // month. Weekly defaults to this Monday-Sunday; Daily to today.
  const [periodFrom, setPeriodFrom] = useState(() => weekOf(isoOf(new Date())).from);
  const [periodTo, setPeriodTo] = useState(() => weekOf(isoOf(new Date())).to);
  useEffect(() => {
    const today = isoOf(new Date());
    if (batchType === 'Weekly Salary') { const w = weekOf(today); setPeriodFrom(w.from); setPeriodTo(w.to); }
    else if (batchType === 'Daily Salary') { setPeriodFrom(today); setPeriodTo(today); }
  }, [batchType]);
  // Period defaults to the current month / year so HR doesn't have to
  // type the same MM / YYYY into every batch they create. The dialog
  // re-applies these defaults on open (see handleDialogOpenChange) so
  // a batch generated next month picks up the new month automatically.
  const currentMm   = format(new Date(), 'MM');
  const currentYyyy = format(new Date(), 'yyyy');
  const [periodStart, setPeriodStart] = useState(currentMm);
  const [periodEnd, setPeriodEnd] = useState(currentYyyy);
  // Designated approvers (UUIDs in live mode). Optional. Empty = any
  // admin (other than uploader) may approve. Limit driven by the
  // Payroll settings' `approverCount` (V180), defaulting to 3.
  const [batchApproverIds, setBatchApproverIds] = useState<string[]>([]);
  // Per-batch "include this column" toggles. Codes present in this set are
  // EXCLUDED from the template download AND the parsed data — when the user
  // unchecks a column we hide it from the spreadsheet they download AND
  // force the value to 0 if it sneaks back in via a paste from another
  // file. Empty by default = every enabled category is included.
  const [excludedCodes, setExcludedCodes] = useState<Set<string>>(new Set());
  // Tax-on-Salary brackets + FX rate, used to pre-fill the Tax column on
  // the downloaded template. Loaded once on mount; in mock mode we ship a
  // hard-coded mirror of the NBC defaults so the math still demos.
  const [taxSettings, setTaxSettings] = useState<settingsApi.PayrollTaxSettings | null>(null);
  // v-payroll-primary-currency — a new batch is made in this currency.
  const primaryCcy = usePrimaryCurrency();
  /** The upload / generate preview is in the batch-to-be's currency. */
  const previewMoney = (n: number) => payrollMoney(n, primaryCcy.primary);
  /** Per-currency sums shown in the primary, any other currency under it
   *  ("+ $1,200.00") — runs before V438 stay in USD. */
  const totalsByCcy = <T,>(rows: T[], ccyOf: (r: T) => string | null | undefined, pick: (r: T) => number) => {
    const m: Record<string, number> = {};
    for (const r of rows) {
      const c = (ccyOf(r) || 'USD').toUpperCase();
      m[c] = (m[c] ?? 0) + (Number(pick(r)) || 0);
    }
    const p = (primaryCcy.primary || 'USD').toUpperCase();
    const rest = Object.entries(m)
      .filter(([c, n]) => c !== p && Math.abs(n) >= 0.005)
      .map(([c, n]) => `+ ${payrollMoney(n, c)}`).join(' · ');
    return { value: payrollMoney(m[p] ?? 0, p), sub: rest || undefined };
  };
  /** Per-day pay's monthly base, in the batch's currency: the employee's
   *  standing base when their salary is in it, else the base the batch
   *  was generated with (already converted). */
  const adjustMonthlyBase = (
    emp: Employee | undefined, item: { baseSalary?: number | null }, fallback: number, batchCcy: string | null | undefined,
  ) => emp && (emp.salaryCurrency || 'USD') === (batchCcy || 'USD')
    ? Number(emp.baseSalary ?? 0)
    : Number(item.baseSalary ?? fallback);
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [selectedBatch, setSelectedBatch] = useState<PayrollBatch | null>(null);
  /** Draft workflow (V278) — row being edited in the Adjust popup, and
   *  the local draft of the workDays / baseSalary numbers. Clearing
   *  {@link adjustTarget} closes the popup. */
  const [adjustTarget, setAdjustTarget] = useState<PayrollItem | null>(null);
  const [adjustWorkDays, setAdjustWorkDays] = useState<string>('');
  const [adjustBaseSalary, setAdjustBaseSalary] = useState<string>('');
  /** Payment type on the Adjust popup. 'month' = no proration, base
   *  stays as generated. 'day' = prorate base = monthlyBase × workDays
   *  / standardDays. Row is treated as 'day' whenever it has an
   *  explicit workDays value; 'month' otherwise. */
  const [adjustPayType, setAdjustPayType] = useState<'month' | 'day'>('month');
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [submitDraftPending, setSubmitDraftPending] = useState(false);
  /** Weekend / half-day config from Attendance Settings → General.
   *  Drives the standard-workdays calc for the Work Day column on the
   *  batch details view. Fetched once on mount; falls back to Sat+Sun
   *  off if the endpoint fails. */
  const [attendanceGeneral, setAttendanceGeneral] = useState<{ weekendDays: string[]; halfDayDays: string[] }>(
    { weekendDays: ['Sat', 'Sun'], halfDayDays: [] },
  );
  useEffect(() => {
    if (USE_MOCKS) return;
    settingsApi.getGeneralAttendanceSettings()
      .then(s => setAttendanceGeneral({
        weekendDays: s.weekendDays ?? ['Sat', 'Sun'],
        halfDayDays: s.halfDayDays ?? [],
      }))
      .catch(() => { /* keep defaults */ });
  }, []);
  // Items belonging to the currently-opened batch — fetched on demand from
  // `/payroll/batches/{id}/items`. Adapted to the local PayrollItem shape so
  // the existing detail table + payslip dialog keep rendering as before.
  const [batchItems, setBatchItems] = useState<PayrollItem[]>([]);
  const [batchItemsLoading, setBatchItemsLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ParsedPayrollData | null>(null);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false);

  // Batch workflow state — live list (so approvals mutate in place).
  const [batches, setBatches] = useState<PayrollBatch[]>(USE_MOCKS ? mockPayrollBatches : []);
  const [employees, setEmployees] = useState<Employee[]>(USE_MOCKS ? mockEmployees : []);
  const [deptList, setDeptList] = useState<departmentsApi.Department[]>([]);
  // Admin users — drive the Approver picker on the Upload Bulk dialog. Only
  // admins have payroll write/approve permission today.
  const [adminUsers, setAdminUsers] = useState<usersApi.User[]>([]);
  // departmentId → name lookup. Adapter stores the raw UUID on
  // `employee.department`; resolve to the readable name everywhere we
  // render to avoid leaking foreign keys into the UI. Stale UUIDs (dept
  // deleted) collapse to '' rather than show through.
  const deptName = makeDeptName(deptList, '');
  // Employee id can arrive as either the human empNo or the backend
  // UUID depending on the caller, so both point at the same record.
  // Shared by the batch-row author/approver lookups and the batch
  // detail table below — each used to run its own O(n) .find() per
  // row (per name, per row, on every render), which multiplied into a
  // real O(rows × employees) cost with a few hundred employees.
  const employeesByAnyId = useMemo(() => {
    const m = new Map<string, Employee>();
    for (const e of employees) {
      m.set(e.id, e);
      const apiId = (e as Employee).apiId;
      if (apiId) m.set(apiId, e);
    }
    return m;
  }, [employees]);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_loading, setLoading] = useState<boolean>(!USE_MOCKS);
  const [batchStatusTab, setBatchStatusTab] = useState<'all' | PayrollBatchStatus>('all');
  const [approveTarget, setApproveTarget] = useState<PayrollBatch | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PayrollBatch | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [completeTarget, setCompleteTarget] = useState<PayrollBatch | null>(null);
  const [pendingApprovalBatch, setPendingApprovalBatch] = useState<PayrollBatch | null>(null);

  // Single-row selection inside the batch detail table. The Mail / SMS /
  // Bank Transfer columns flip from "No" to "Yes" once that row has been
  // dispatched on that channel — bulk dispatch always skips rows already
  // marked Yes, so admins can't accidentally double-send. State is
  // frontend-only for now (resets on page reload); backend persistence is
  // a follow-up (a `payroll_dispatches` log table).
  // Self-payslip records loaded from the backend in live mode for
  // employee/manager roles (mockPayroll has empNo-style ids that never
  // match the live UUID). Empty array = "no records" — same as before.
  const [myPayrollItems, setMyPayrollItems] = useState<payrollApi.PayrollItem[]>([]);
  // Admin-scope payroll items for live mode. Loaded across the last 12
  // months by the effect below. Without this, the admin's table + Excel
  // export both fall back to `mockPayroll`, which is seeded with empNos
  // (EMP001..EMP043) that don't exist in the real tenant — so every row
  // except the seeded admin shows "-" for name / dept / position.
  const [adminPayrollItems, setAdminPayrollItems] = useState<payrollApi.PayrollItem[]>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [sentMail, setSentMail] = useState<Set<string>>(new Set());
  const [sentSms, setSentSms] = useState<Set<string>>(new Set());
  const [sentBank, setSentBank] = useState<Set<string>>(new Set());
  const [sentBot, setSentBot] = useState<Set<string>>(new Set());
  /** Per-batch PayWay beneficiary lookup (V168). Keyed by
   *  employee UUID so the per-row "Payout Ready" chip can resolve
   *  in O(1) inside the table render. Refreshed when the selected
   *  batch flips so a fresh batch carries its own lookup. */
  const [beneficiaryByEmpId, setBeneficiaryByEmpId] = useState<Map<string, beneficiaryApi.PayWayBeneficiary>>(new Map());
  /** employeeId -> number of days in the batch month with BOTH an
   *  in-punch and an out-punch. Feeds the Present column. */
  const [presentByEmpId, setPresentByEmpId] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!selectedBatch) {
      setSelectedRowIds(new Set());
      setSentMail(new Set());
      setSentSms(new Set());
      setSentBank(new Set());
      setSentBot(new Set());
      setBeneficiaryByEmpId(new Map());
    }
  }, [selectedBatch]);

  // Batch-management surface — who sees Generate Payroll, the batch
  // list, the Approve / Reject buttons. Gated on the actual Payroll
  // permission grid instead of the role slug so a built-in Manager /
  // Employee who's been granted payroll:create or payroll:update via
  // a custom role can also run batches. Admin has full grants so it
  // qualifies automatically; anyone else falls through to self-payslip
  // view when neither create nor update is granted.
  const isAdminOrManager = canCreate('payroll') || canUpdate('payroll');
  // Self-payslip view — anyone WITHOUT batch-management perms sees
  // only their own payroll records. Previously this was gated on the
  // role slug (Manager / Employee); switching to the derived
  // {@code !isAdminOrManager} check means a Manager granted full
  // Payroll permission via a custom role also drops out of self-view
  // and into the full batch surface.
  const isSelfPayslipView = !isAdminOrManager;

  // Dynamic payroll categories — backed by /payroll-categories in live mode
  // and the localStorage helper in mock mode. The Excel template + upload
  // preview both read from this so admin edits in Settings → Payroll
  // Categories drive the columns shown to the user.
  const [categoriesVersion, setCategoriesVersion] = useState(0);
  const [payrollCategories, setPayrollCategories] = useState<PayrollCategory[]>(
    USE_MOCKS ? loadPayrollCategories() : [],
  );
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (USE_MOCKS) {
        setPayrollCategories(loadPayrollCategories());
        return;
      }
      try {
        const res = await categoriesApi.list();
        if (cancelled) return;
        setPayrollCategories(res.map(c => ({
          id: c.id, code: c.code, label: c.label, kind: c.kind,
          valueType: c.valueType, defaultAmount: c.defaultAmount,
          order: (c as any).displayOrder ?? c.order ?? 0,
          enabled: c.enabled, system: (c as any).isSystem ?? c.system ?? false,
          // V113 / V114 — preserve the per-salary-type settings so
          // the Upload + Generate flows can filter by batch type.
          enabledSalaryTypes: c.enabledSalaryTypes,
          applicableSalaryTypes: c.applicableSalaryTypes,
        })));
      } catch {
        // Non-fatal — template / preview just falls back to localStorage.
        setPayrollCategories(loadPayrollCategories());
      }
    })();
    return () => { cancelled = true; };
  }, [categoriesVersion]);
  // Map the batch-type label to the salary-type token stored on each
  // category (V113 / V114). The Payroll Settings popup writes these
  // per category so the upload + generate flows below show exactly
  // the same on/off layout HR configured in the popup.
  const salaryToken = salaryTokenOf(batchType);
  /** Company payout frequency (Payroll Settings → Display, V383). */
  const companyFrequency: PayFrequency = payrollSettings.payFrequency ?? 'monthly';
  /** Active employees this batch kind pays — own frequency, else the company's. */
  const eligibleEmployees = useMemo(
    () => employees.filter(e => e.status === 'active'
      && effectiveFrequency(e.payFrequency, companyFrequency) === frequencyOfBatchType(batchType)),
    [employees, companyFrequency, batchType],
  );

  /** True when the category is permitted to appear on the current
   *  batch type (applicable list) AND is toggled on for it
   *  (enabled list). Categories missing the new fields (legacy
   *  localStorage rows pre-V113) fall back to "on everywhere" so
   *  upgrading users don't suddenly see empty columns. */
  const matchesSalaryType = (c: PayrollCategory): boolean => {
    const applicable = c.applicableSalaryTypes;
    if (applicable && !applicable.includes(salaryToken as any)) return false;
    const enabled = c.enabledSalaryTypes;
    if (enabled && !enabled.includes(salaryToken as any)) return false;
    return true;
  };

  const earningCategories = useMemo(
    () => payrollCategories
        .filter(c => c.kind === 'earning' && c.enabled && matchesSalaryType(c))
        .sort((a, b) => a.order - b.order),
    // matchesSalaryType closes over batchType so the memo must depend
    // on it too — otherwise switching from "1st Salary" to "2nd Salary"
    // would keep stale filter results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payrollCategories, batchType],
  );
  const deductionCategories = useMemo(
    () => payrollCategories
        .filter(c => c.kind === 'deduction' && c.enabled && matchesSalaryType(c))
        .sort((a, b) => a.order - b.order),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payrollCategories, batchType],
  );
  // Earning categories shown in the Upload Payroll Batch dialog. For a
  // "1st Salary" mid-month batch only the two valid earnings appear —
  // 1st Salary itself and an optional Bonus. The other codes (OT, Meal,
  // Petrol, Seniority Indemnity, …) belong to the end-of-month batch
  // and stay hidden so the spreadsheet template generator can't be
  // tricked into including them.
  const FIRST_SALARY_ALLOWED = new Set(['first_salary', 'bonus']);
  // Synthetic "Employee field" earnings — Basic / Position / Evaluation
  // live on the Employee record (NOT NULL DEFAULT 0 since V43) and have
  // no row in payroll_categories. They still need to appear on the
  // Upload-dialog Earnings checkbox list so HR can include/exclude their
  // columns from the Excel template just like the real categories.
  // Built once, prepended to the visible list below.
  const EMPLOYEE_FIELD_EARNINGS: PayrollCategory[] = useMemo(() => ([
    { id: '__basic__',      code: 'basic',      label: 'Basic Salary',         kind: 'earning', valueType: 'flat', defaultAmount: 0, order: -3, enabled: true, system: true },
    { id: '__position__',   code: 'position',   label: 'Position Allowance',   kind: 'earning', valueType: 'flat', defaultAmount: 0, order: -2, enabled: true, system: true },
    { id: '__evaluation__', code: 'evaluation', label: 'Evaluation Allowance', kind: 'earning', valueType: 'flat', defaultAmount: 0, order: -1, enabled: true, system: true },
  ]), []);
  // Seniority Indemnity is paid twice a year per Cambodian Labour Law:
  // the June and December cycles only. Restrict the Earnings column to
  // those months on a Salary / 2nd Salary batch — every other (batch
  // type, month) combination hides it. Mid-month (1st Salary) batches
  // never carry seniority.
  const isSeniorityMonth = periodStart === '6' || periodStart === '06'
                        || periodStart === '12';
  const isSeniorityAllowedBatchType = batchType === '2nd Salary' || batchType === 'One Time Salary';
  const isSeniorityAllowed = isSeniorityAllowedBatchType && isSeniorityMonth;

  const uploadEarningCategories = useMemo(() => {
    // `earningCategories` is already settings-filtered (V113/V114),
    // so we don't repeat the per-batch-type allowlist here. Two
    // domain-rule augmentations remain on top:
    //   • Mid-month '1st Salary' batches carry no Employee-field
    //     columns (Basic / Position / Evaluation belong on the
    //     end-of-month payslip).
    //   • Seniority Indemnity prints only on June + December batches
    //     per Cambodian Labour Law — a rule that's universal across
    //     tenants and stays hard-coded, not in Settings.
    if (batchType === '1st Salary') {
      return earningCategories;
    }
    const withSeniorityFilter = earningCategories.filter(c =>
      c.code.toLowerCase() !== 'seniority_indemnity' || isSeniorityAllowed,
    );
    return [...EMPLOYEE_FIELD_EARNINGS, ...withSeniorityFilter];
  }, [earningCategories, batchType, EMPLOYEE_FIELD_EARNINGS, isSeniorityAllowed]);

  // Full category list (earnings + deductions) that downloadPayrollTemplate
  // and the upload parser both consume. The per-batch-type filter is
  // driven by the Payroll Settings popup (V113/V114) — whatever HR
  // toggled on for the active Salary Type tab is what gets included
  // here. One domain rule still lives in code: Seniority Indemnity
  // is paid only on June + December batches per Cambodian Labour Law,
  // regardless of Settings (universal across tenants).
  const templateCategories = useMemo(() => {
    const filtered = payrollCategories.filter(c => {
      if (!c.enabled) return false;
      if (!matchesSalaryType(c)) return false;
      if (c.kind === 'earning'
          && c.code.toLowerCase() === 'seniority_indemnity'
          && !isSeniorityAllowed) {
        return false;
      }
      return true;
    });
    // Mid-month "1st Salary" payslip carries no Employee-field columns —
    // Basic / Position / Evaluation are paid on the end-of-month batch.
    return batchType === '1st Salary'
      ? filtered
      : [...EMPLOYEE_FIELD_EARNINGS, ...filtered];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payrollCategories, batchType, EMPLOYEE_FIELD_EARNINGS, isSeniorityAllowed]);

  // Reset excludedCodes whenever the batch type changes so a previous
  // batch's exclusion choices don't carry over and strike-through
  // categories that the new batch type's Settings already enable.
  // V113/V114 made Settings the source of truth for visibility, so
  // each batch type starts fresh and excludedCodes only carries
  // *additional* per-upload exclusions HR ticks off afterwards.
  useEffect(() => {
    setExcludedCodes(new Set());
  }, [batchType]);

  // Keep excludedCodes in sync with the per-batch-type rules:
  //   • "1st Salary"  — only first_salary + bonus earnings; all
  //                     deductions auto-excluded (mid-month payslip
  //                     carries no tax / NSSF / 1st Salary clawback).
  //   • "2nd Salary"  — every earning enabled; deductions enabled and
  //                     the first_salary clawback row force-included
  //                     so HR can't accidentally uncheck it.
  //   • other types   — first_salary deduction force-excluded (no
  //                     prior 1st-half batch to claw back).
  useEffect(() => {
    setExcludedCodes(prev => {
      const next = new Set(prev);
      let changed = false;
      if (batchType === '1st Salary') {
        for (const c of earningCategories) {
          if (FIRST_SALARY_ALLOWED.has(c.code.toLowerCase())) continue;
          if (!next.has(c.code)) { next.add(c.code); changed = true; }
        }
        for (const c of deductionCategories) {
          if (!next.has(c.code)) { next.add(c.code); changed = true; }
        }
      } else if (batchType === '2nd Salary') {
        // Make sure the clawback DEDUCTION row is INCLUDED (not
        // excluded) — drop it from excludedCodes if a previous
        // batch-type selection happened to push it in.
        const fsDed = deductionCategories.find(c => c.code.toLowerCase() === 'first_salary')?.code;
        if (fsDed && next.has(fsDed)) { next.delete(fsDed); changed = true; }
        // Force-exclude the 1st Salary EARNING — it only belongs on a
        // mid-month batch and would double-count if HR somehow checked
        // it here. The checkbox is also disabled in the UI below.
        const fsEarn = earningCategories.find(c => c.code.toLowerCase() === 'first_salary')?.code;
        if (fsEarn && !next.has(fsEarn)) { next.add(fsEarn); changed = true; }
      } else {
        // "Salary" / "Salary & Bonus" — single-payment monthly. There
        // is no 1st-half batch to deduct, so force-exclude both the
        // 1st Salary earning AND the clawback deduction.
        const fsDed = deductionCategories.find(c => c.code.toLowerCase() === 'first_salary')?.code;
        if (fsDed && !next.has(fsDed)) { next.add(fsDed); changed = true; }
        const fsEarn = earningCategories.find(c => c.code.toLowerCase() === 'first_salary')?.code;
        if (fsEarn && !next.has(fsEarn)) { next.add(fsEarn); changed = true; }
      }
      return changed ? next : prev;
    });
  }, [batchType, earningCategories, deductionCategories]);
  // True when deductions should be visible-but-uncheckable on the
  // Upload Payroll Batch dialog (mid-month '1st Salary' batch only).
  const deductionsLocked = batchType === '1st Salary';

  // ---------------------------------------------------------------------------
  // Live data loaders
  // ---------------------------------------------------------------------------
  const loadBatches = async () => {
    if (USE_MOCKS) {
      setBatches([...mockPayrollBatches]);
      return;
    }
    try {
      const res = await payrollApi.listBatches({ size: 200 });
      setBatches(res.data.map(adaptApiBatch));
    } catch (err) {
      // A role that sees only its own payslips is refused the batch list
      // by the API; its self view reads them separately, so that is not
      // an error worth a toast.
      if (err instanceof ApiError && err.status === 403) { setBatches([]); return; }
      toast.error(err instanceof Error ? err.message : 'Failed to load payrolls');
    }
  };

  const loadEmployees = async () => {
    if (USE_MOCKS) {
      setEmployees([...mockEmployees]);
      return;
    }
    try {
      const res = await employeesApi.list({ size: 500 });
      setEmployees(res.content.map(adaptApiEmployee));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load employees');
    }
  };

  const loadDepartments = async () => {
    if (USE_MOCKS) return;
    try { setDeptList(await departmentsApi.list()); }
    catch { /* dept cells fall back to empty if this fails */ }
  };

  const loadAdminUsers = async () => {
    if (USE_MOCKS) return;
    try {
      // Approver candidates = every active user in the tenant. The
      // approver picker filters out the uploader (segregation of duties)
      // so the operator can't nominate themselves. Backend enforces
      // decision permissions at the endpoint level — nominating a
      // user without Approval/Payroll perm just means they can't
      // act, which is fine. Matches the picker shape on every other
      // approval-chain source (Cash Advance / Quotation / Voucher /
      // Bill / Receipt).
      const usersRes = await usersApi.list({ size: 200 });
      setAdminUsers(usersRes.data.filter(u => u.isActive));
    } catch { /* picker just shows an empty state if this fails */ }
  };

  // Tax brackets + FX rate. Loaded separately from the main settings burst
  // so the page still renders if Settings → Tax Brackets has never been
  // opened (the GET self-heals with NBC defaults on first read).
  useEffect(() => {
    if (USE_MOCKS) {
      // Mock mode mirror of the NBC defaults so the template's tax column
      // still pre-fills when running off the seed data.
      setTaxSettings({
        khrPerUsd: 4100,
        brackets: [
          { fromAmount: 0,        toAmount: 1500000,  ratePercent: 0,  excessAmount: 0,       sortOrder: 1 },
          { fromAmount: 1500001,  toAmount: 2000000,  ratePercent: 5,  excessAmount: 75000,   sortOrder: 2 },
          { fromAmount: 2000001,  toAmount: 8500000,  ratePercent: 10, excessAmount: 175000,  sortOrder: 3 },
          { fromAmount: 8500001,  toAmount: 12500000, ratePercent: 15, excessAmount: 600000,  sortOrder: 4 },
          { fromAmount: 12500001, toAmount: null,     ratePercent: 20, excessAmount: 1225000, sortOrder: 5 },
        ],
      });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const s = await settingsApi.getPayrollTaxSettings();
        if (!cancelled) setTaxSettings(s);
      } catch {
        // Fail silent — Tax column just falls back to 0 if the endpoint
        // is unreachable. The admin can still adjust by hand in Excel.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await Promise.all([loadBatches(), loadEmployees(), loadDepartments(), loadAdminUsers()]);
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Self-payslip loader. For Employee / Manager roles in live mode, fetch
  // the user's own payroll items across the last 12 months and store them
  // for the My Payroll Records card. Re-runs when the role / employee
  // identity changes (e.g. login). Mock mode falls through and the
  // existing `mockPayroll` filter handles it.
  useEffect(() => {
    if (USE_MOCKS || !isSelfPayslipView || !currentUser?.employeeId) {
      setMyPayrollItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      // Last 12 months of YYYY-MM strings (newest first).
      const months: string[] = [];
      const cursor = new Date();
      for (let i = 0; i < 12; i++) {
        const y = cursor.getFullYear();
        const m = String(cursor.getMonth() + 1).padStart(2, '0');
        months.push(`${y}-${m}`);
        cursor.setMonth(cursor.getMonth() - 1);
      }
      try {
        const results = await Promise.all(
          months.map(month =>
            payrollApi.listItemsByMonth(month, currentUser.employeeId).catch(() => [])),
        );
        if (cancelled) return;
        const flat = results.flat();
        // Filter again client-side as a safety net — backend already
        // narrowed by employeeId, but keeps us defensive against an
        // endpoint quirk that returns the whole batch.
        setMyPayrollItems(flat.filter(it => it.employeeId === currentUser.employeeId));
      } catch {
        if (!cancelled) setMyPayrollItems([]);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSelfPayslipView, currentUser?.employeeId]);

  // Admin tenant-wide loader. Mirrors the self-view loader above but
  // omits the employeeId filter so we get every employee's items for the
  // last 12 months. Re-runs only on role change — month / year filters
  // are applied client-side downstream (`payrollRecords` filter block).
  useEffect(() => {
    if (USE_MOCKS || isSelfPayslipView) {
      setAdminPayrollItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const months: string[] = [];
      const cursor = new Date();
      for (let i = 0; i < 12; i++) {
        const y = cursor.getFullYear();
        const m = String(cursor.getMonth() + 1).padStart(2, '0');
        months.push(`${y}-${m}`);
        cursor.setMonth(cursor.getMonth() - 1);
      }
      try {
        const results = await Promise.all(
          months.map(month => payrollApi.listItemsByMonth(month).catch(() => [])),
        );
        if (cancelled) return;
        setAdminPayrollItems(results.flat());
      } catch {
        if (!cancelled) setAdminPayrollItems([]);
      }
    })();
    return () => { cancelled = true; };
  }, [isSelfPayslipView]);

  // When the admin opens a batch's detail page we need its actual items —
  // mockPayroll won't match the live employees so the table shows "—" in
  // every identifying column. Fetch the real items, map them onto the
  // local PayrollItem shape, and clear when the batch closes.
  useEffect(() => {
    if (!selectedBatch) {
      setBatchItems([]);
      return;
    }
    if (USE_MOCKS) {
      // In mock mode, fall through to the existing mockPayroll-derived list.
      setBatchItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setBatchItemsLoading(true);
      try {
        const items = await payrollApi.getBatchItems(selectedBatch.id);
        if (cancelled) return;
        setBatchItems(items.map((it): PayrollItem => ({
          id: it.id,
          employeeId: it.employeeId,
          month: it.month ?? selectedBatch.monthYear,
          baseSalary: Number(it.baseSalary ?? 0),
          // V278 — carry workDays through so the Type column ('Daily'
          // vs 'Monthly') survives a page reload and the Adjust popup
          // pre-fills correctly on a second open.
          workDays: it.workDays != null ? Number(it.workDays) : null,
          otHours: Number(it.otHours ?? 0),
          otPay: Number(it.otPay ?? 0),
          deductions: Number(it.deductions ?? 0),
          totalPay: Number(it.netSalary ?? 0),
          totalEarnings: Number(it.totalEarnings ?? 0),
          // The detail dialog reads these breakdown buckets if present.
          extras: (it as any).earnings as Record<string, number> | undefined,
          deductionsExtras: (it as any).deductionsBreakdown as Record<string, number> | undefined,
          payrollAccount: (it as any).payrollAccount,
          // Without this the Remark column reloaded blank: the row is
          // rebuilt field-by-field here, and the `as unknown as` cast
          // below means a missing field is not a type error.
          remark: it.remark ?? null,
          // Same trap as remark: carry the last editor through.
          updatedAt: it.updatedAt ?? null,
          updatedByName: it.updatedByName ?? null,
        } as unknown as PayrollItem)));
        // Hydrate the per-channel "sent" sets from the persisted timestamps
        // so a page reload doesn't reset every Yes back to No. Empty when
        // the column is null (= not yet sent on that channel).
        setSentMail(new Set(items.filter(it => it.mailSentAt).map(it => it.id)));
        setSentSms(new Set(items.filter(it => it.smsSentAt).map(it => it.id)));
        setSentBank(new Set(items.filter(it => it.bankSentAt).map(it => it.id)));
        setSentBot(new Set(items.filter(it => it.botSentAt).map(it => it.id)));
      } catch (err) {
        if (!cancelled) toast.error(err instanceof Error ? err.message : 'Failed to load payroll items');
      } finally {
        if (!cancelled) setBatchItemsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedBatch]);

  const months = [
    { value: 'all', label: 'All Months' },
    { value: '01', label: 'January' },
    { value: '02', label: 'February' },
    { value: '03', label: 'March' },
    { value: '04', label: 'April' },
    { value: '05', label: 'May' },
    { value: '06', label: 'June' },
    { value: '07', label: 'July' },
    { value: '08', label: 'August' },
    { value: '09', label: 'September' },
    { value: '10', label: 'October' },
    { value: '11', label: 'November' },
    { value: '12', label: 'December' },
  ];

  // Unique years from the data actually on screen — batches (admin) and
  // payslips (self / admin), not the mock seed, which only matches in
  // mock mode.
  const availableYears = Array.from(
    new Set(
      USE_MOCKS
        ? mockPayroll.map(p => p.month.split('-')[0])
        : [
            ...batches.map(b => batchPeriod(b).year),
            ...myPayrollItems.map(i => (i.month ?? '').slice(0, 4)),
            ...adminPayrollItems.map(i => (i.month ?? '').slice(0, 4)),
          ].filter(y => /^\d{4}$/.test(y)),
    ),
  ).sort((a, b) => b.localeCompare(a));

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      setIsParsingFile(true);
      setPreviewData(null);

      try {
        const parsed = await parsePayrollExcel(file, {
          knownEmployeeIds: employees.map(e => e.id),
          // Use the live category roster (same source the template generator
          // reads). Without this the parser falls back to the localStorage
          // helper, which can be shorter/stale than the backend list and
          // leads to "Total earnings mismatch" because the last few columns
          // get ignored when summing components.
          // Filter out codes the admin unchecked for this batch — those
          // columns are not part of the bilingual print layout we just generated,
          // so any value the user pasted into them is intentionally ignored
          // (treated as 0).
          categories: templateCategories.filter(c => !excludedCodes.has(c.code)),
        });
        setPreviewData(parsed);

        if (parsed.errors.length > 0) {
          toast.error(`Found ${parsed.errors.length} error(s) in ${parsed.totalEmployees - parsed.validEmployees} row(s)`);
        } else if (parsed.warnings.length > 0) {
          toast.warning(`${parsed.totalEmployees} row(s) parsed, ${parsed.warnings.length} warning(s)`);
        } else {
          toast.success(`Successfully parsed ${parsed.totalEmployees} employee(s)`);
        }
      } catch (error) {
        toast.error('Failed to parse Excel file');
        setSelectedFile(null);
      } finally {
        setIsParsingFile(false);
      }
    }
  };

  const resetUploadDialog = () => {
    setUploadDialogOpen(false);
    setSelectedFile(null);
    setBatchName('');
    // Reset Period to the CURRENT month / year (not blank) so the
    // next open of the dialog presents sensible defaults instead of
    // forcing HR to re-type the date for every batch.
    setPeriodStart(format(new Date(), 'MM'));
    setPeriodEnd(format(new Date(), 'yyyy'));
    setBatchApproverIds([]);
    setPreviewData(null);
  };

  const commitPayrollUpload = async () => {
    if (!previewData) return;

    if (USE_MOCKS) {
      toast.success(`Payroll "${batchName}" uploaded successfully - ${previewData.totalEmployees} employees processed`);
      resetUploadDialog();
      return;
    }

    // Build the API request from parsed Excel preview rows. The backend
    // expects ISO month (YYYY-MM); the dialog captures month + year separately.
    const mm = String(periodStart).padStart(2, '0');
    const yyyy = String(periodEnd);
    const monthYear = `${yyyy}-${mm}`;
    const batchDate = `${yyyy}-${mm}-01`;

    // Map empNo (id) → backend UUID (apiId) for the request payload.
    const empByNo = new Map<string, Employee>();
    employees.forEach(e => empByNo.set(e.id, e));

    const items: payrollApi.CreateBatchItem[] = previewData.employees.map(row => {
      const emp = empByNo.get(row.employeeNo);
      const employeeId = emp?.apiId ?? emp?.id ?? row.employeeNo;
      return {
        employeeId,
        baseSalary: emp?.baseSalary,
        earnings: row.earnings,
        deductionsBreakdown: row.deductions,
      };
    });

    try {
      await payrollApi.createBatch({
        batchDate: isPeriodBatch(batchType) ? periodFrom : batchDate,
        monthYear: isPeriodBatch(batchType) ? periodFrom.slice(0, 7) : monthYear,
        type: batchType,
        subject: batchName,
        // The template's figures are in the primary (handleComposeBatch).
        currency: primaryCcy.primary || 'USD',
        approverIds: batchApproverIds.some(Boolean) ? batchApproverIds.filter(Boolean) : undefined,
        items,
        ...(isPeriodBatch(batchType) ? { periodStart: periodFrom, periodEnd: periodTo } : {}),
      });
      toast.success(`Payroll "${batchName}" submitted for approval - ${previewData.totalEmployees} employees`);
      resetUploadDialog();
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create payroll');
    }
  };

  const handleUploadPayroll = () => {
    if (!selectedFile || !batchName || !periodStart || !periodEnd) {
      toast.error('Please fill in all fields and select a file');
      return;
    }

    if (!previewData) {
      toast.error('Please wait for file preview to complete');
      return;
    }

    if (previewData.errors.length > 0) {
      toast.error('Cannot upload file with errors. Please fix the issues first.');
      return;
    }

    void commitPayrollUpload();
  };

  const handleDialogOpenChange = (open: boolean) => {
    setUploadDialogOpen(open);
    if (open) {
      // Re-read categories so edits made in Settings during this session take effect.
      setCategoriesVersion((v) => v + 1);
    }
    if (!open) {
      // Reset all states when dialog closes. Period falls back to the
      // current month / year — see resetUploadDialog for the rationale.
      setSelectedFile(null);
      setBatchName('');
      setPeriodStart(format(new Date(), 'MM'));
      setPeriodEnd(format(new Date(), 'yyyy'));
      setPreviewData(null);
      setPreviewDialogOpen(false);
      setExcludedCodes(new Set());
      // Default back to upload mode so the next click on the
      // DialogTrigger (Upload Bulk Payroll button) reopens cleanly.
      setUploadDialogMode('upload');
    }
  };

  // Per-employee payroll items aren't reachable via a single endpoint without
  // picking a batch first — `getBatchItems(batchId)` returns items for one
  // batch only. For now, the per-employee Payslips section continues to read
  // `mockPayroll` even in live mode (so admin/manager see something useful);
  // employee role will see an empty list when running against the real API.
  // TODO: wire per-employee items in a follow-up using `getBatchItems(batchId)`
  // (requires letting the user pick a batch, or aggregating across all batches).
  // Payroll scope rules (also see {@link isSelfPayslipView}):
  //   • Employee  → own payslips only.
  //   • Manager   → own payslips only (members' compensation is sensitive
  //                 and isn't surfaced even though manager sees member
  //                 attendance / OT / leave elsewhere).
  //   • Admin + custom roles → full tenant view.
  // In live mode the self view is sourced from {@link myPayrollItems}
  // (loaded by the backend per-month effect above) and adapted to the
  // mock {@code PayrollItem} shape the table renderer expects. Mock mode
  // continues to filter the seed array by empNo.
  // Adapter: backend PayrollItem → local PayrollItem-ish row used by the
  // table, payslip dialog, and Excel export. Same shape used for self view
  // and admin tenant-wide view — the only difference is whether the item
  // list was prefiltered by employeeId server-side.
  const adaptBackendItem = (it: payrollApi.PayrollItem): typeof mockPayroll[number] => ({
    id: it.id,
    batchId: it.batchId,
    employeeId: it.employeeId,
    month: it.month,
    baseSalary: it.baseSalary,
    positionAllowance: 0,
    evaluationAllowance: 0,
    otHours: it.otHours ?? 0,
    otPay: it.otPay ?? 0,
    firstSalaryDeduction: 0,
    nssfPension: 0,
    taxOnSalary: 0,
    otherDeductions: 0,
    deductions: it.deductions,
    totalPay: it.netSalary,
    totalEarnings: it.totalEarnings,
    payrollAccount: it.payrollAccount ?? '-',
    currency: it.currency ?? 'USD',
    generatedAt: it.generatedAt ?? `${it.month}-01T00:00:00`,
    approvedBy: '',
    // Forward the per-category breakdown so the Payslip dialog renders the
    // same line items the Admin sees. The dialog's PayslipBody reads
    // `extras` / `deductionsExtras`; the FE PayrollItem stores the same
    // shape under `earnings` / `deductionsBreakdown` — copy under both
    // keys so either reader resolves.
    earnings: it.earnings,
    deductionsBreakdown: it.deductionsBreakdown,
    extras: it.earnings,
    deductionsExtras: it.deductionsBreakdown,
    // Backend already resolves the employee name server-side; preserve it
    // so the export / table can fall back to it when the local Employee
    // lookup misses (e.g. terminated employees not in the active list).
    employeeName: it.employeeName,
    // Owning batch subject (e.g. "1st Salary of May") — surfaced in
    // the Subject column and the Payslip Details header.
    batchSubject: it.batchSubject,
    // Last editor of this slip, for the table's audit cell. Rows are
    // rebuilt field by field and the cast hides a missing field, so
    // without these the column rendered blank despite the API sending them.
    updatedAt: it.updatedAt ?? null,
    updatedByName: it.updatedByName ?? null,
  } as unknown as typeof mockPayroll[number]);

  let payrollRecords: typeof mockPayroll = isSelfPayslipView
    ? (USE_MOCKS
        ? mockPayroll.filter(pay => pay.employeeId === currentUser?.employeeId)
        : myPayrollItems.map(adaptBackendItem))
    : (USE_MOCKS ? mockPayroll : adminPayrollItems.map(adaptBackendItem));

  // Apply year and month filters
  payrollRecords = payrollRecords.filter(pay => {
    const [year, month] = pay.month.split('-');

    // Filter by year
    if (selectedYear !== 'all' && year !== selectedYear) {
      return false;
    }

    // Filter by month
    if (selectedMonth !== 'all' && month !== selectedMonth) {
      return false;
    }

    return true;
  });

  // The admin view lists batches, not payslips — apply the same header
  // Year / Month filter to them (it used to filter only the payslip list,
  // which admins never see).
  const periodBatches = batches.filter(b => {
    const { year, month } = batchPeriod(b);
    if (selectedYear !== 'all' && year !== selectedYear) return false;
    if (selectedMonth !== 'all' && month !== selectedMonth) return false;
    return true;
  });

  /** Batch-load PayWay beneficiaries (V168) every time the selected
   *  batch flips or its items load. One round-trip per batch view;
   *  the Map is keyed by employeeId so the table render does O(1)
   *  lookups for the Payout Ready chip. Declared AFTER
   *  {@code payrollRecords} so the deps array doesn't trip JS's
   *  temporal-dead-zone check. */
  /** Present days (per employee) for the batch's month.
   *
   *  "Present" here means the day was actually completed — an in-punch
   *  AND an out-punch — which is NOT what /attendance/month returns.
   *  That endpoint counts by `status` ('present' or 'late'), so a day
   *  someone forgot to clock out of still counts. Hence the raw rows.
   *
   *  Both punch shapes are accepted: the legacy checkIn/checkOut pair
   *  and the 4-scan morning/noon fields the fingerprint sync writes.
   *
   *  attendanceApi.listRange walks one request per day — the backend
   *  serves single-day lists only — so this is ~30 calls per batch
   *  view. It runs once per batch, off the render path, and failures
   *  of individual days are swallowed inside listRange.
   */
  useEffect(() => {
    const month = selectedBatch?.monthYear
      ?? (USE_MOCKS ? payrollRecords : batchItems)[0]?.month;
    if (!selectedBatch || !month) {
      setPresentByEmpId(new Map());
      return;
    }
    let cancelled = false;
    const [y, m] = month.split('-').map(Number);
    if (!y || !m) { setPresentByEmpId(new Map()); return; }
    const from = `${month}-01`;
    const to = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

    attendanceApi.listRange({ from, to })
      .then(entries => {
        if (cancelled) return;
        const counted = new Set<string>();   // employeeId|date, guards duplicate rows
        const tally = new Map<string, number>();
        for (const e of entries) {
          if (!e.employeeId) continue;
          const hasIn  = !!(e.checkIn  || e.morningIn  || e.noonIn);
          const hasOut = !!(e.checkOut || e.morningOut || e.noonOut);
          if (!hasIn || !hasOut) continue;
          const key = `${e.employeeId}|${e.date}`;
          if (counted.has(key)) continue;
          counted.add(key);
          tally.set(e.employeeId, (tally.get(e.employeeId) ?? 0) + 1);
        }
        setPresentByEmpId(tally);
      })
      .catch(() => { if (!cancelled) setPresentByEmpId(new Map()); });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBatch?.id, selectedBatch?.monthYear, batchItems.length]);

  useEffect(() => {
    const rows = USE_MOCKS ? payrollRecords : batchItems;
    if (!selectedBatch || rows.length === 0) {
      setBeneficiaryByEmpId(new Map());
      return;
    }
    const empIds = Array.from(new Set(rows.map(r => r.employeeId).filter(Boolean) as string[]));
    if (empIds.length === 0) {
      setBeneficiaryByEmpId(new Map());
      return;
    }
    let cancelled = false;
    beneficiaryApi.getBatch(empIds)
      .then(list => {
        if (cancelled) return;
        const m = new Map<string, beneficiaryApi.PayWayBeneficiary>();
        list.forEach(b => m.set(b.employeeId, b));
        setBeneficiaryByEmpId(m);
      })
      .catch(() => {
        // Non-fatal — chip just falls back to "No" for every row.
        if (!cancelled) setBeneficiaryByEmpId(new Map());
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBatch, batchItems]);

  // No payslip PDF generator exists yet (capturePrintPdf only captures
  // the sale-document template), so the payslip dialog shows no
  // "Download PDF" button rather than a fake success toast.

  /**
   * Opens the existing Bulk Payroll dialog in generate mode — same
   * Subject / Period / Type / Approvers / Earning + Deduction toggles
   * HR uses for an Excel upload, but the Generate button at the bottom
   * POSTs the batch directly instead of going through the spreadsheet
   * roundtrip. The actual composition runs in handleComposeBatch('generate').
   */
  const handleGeneratePayroll = () => {
    setUploadDialogMode('generate');
    setUploadDialogOpen(true);
  };

  // ---------------------------------------------------------------------------
  // Batch workflow (Pending → Approved → Done, with Rejection)
  // ---------------------------------------------------------------------------
  // Approve/Reject is driven by the Permission Matrix, not a hardcoded
  // role check. Matches the backend's @perm.allow('payroll','update') —
  // any role with payroll:update granted (admin or a custom role with
  // the toggle on) can act, provided the per-batch rules below pass.
  const canApprove = canUpdate('payroll');
  const myUserEmpId = currentUser?.employeeId ?? '';
  const myUserId = currentUser?.id ?? '';

  /**
   * Approve / Reject visibility rules:
   *   - Status must be pending.
   *   - Caller must have payroll:update granted in the Permission Matrix.
   *   - Segregation of duties: caller is not the uploader.
   *   - If the uploader nominated specific approvers, caller must be in
   *     that list. Empty list = open to any user with payroll:update.
   * The backend enforces the same checks; this just hides buttons that
   * would only error out.
   */
  const canApproveBatch = (b: PayrollBatch) => {
    if (!canApprove) return false;
    if (b.status !== 'pending') return false;
    // The local PayrollBatch shape uses `uploadedBy` for the user id.
    if (b.uploadedBy === myUserId || b.uploadedBy === myUserEmpId) return false;
    if (Array.isArray(b.approverIds) && b.approverIds.length > 0) {
      return b.approverIds.includes(myUserId);
    }
    return true;
  };
  const canMarkDone = (b: PayrollBatch) =>
    canApprove && b.status === 'approved';
  // Once approved, immutable (corrections go to next run). Currently unused
  // but retained for parity with the mock implementation in case the UI later
  // exposes an "edit pending batch" affordance.
  // const canEdit = (b: PayrollBatch) => b.status === 'pending';

  const requestApproval = (batch: PayrollBatch) => {
    if (batch.uploadedBy === myUserEmpId) {
      toast.error('Segregation of duties: you cannot approve a payroll you uploaded.');
      return;
    }
    setPendingApprovalBatch(batch);
    setApproveTarget(batch);
  };

  const performApproval = async () => {
    const target = approveTarget ?? pendingApprovalBatch;
    if (!target) return;

    if (USE_MOCKS) {
      const now = new Date().toISOString();
      setBatches(prev => prev.map(b =>
        b.id === target.id
          ? { ...b, status: 'approved' as PayrollBatchStatus, approvedBy: myUserEmpId, approvedAt: now, rejectedBy: undefined, rejectedAt: undefined, rejectionReason: undefined }
          : b
      ));
      toast.success(`Approved ${target.subject}`);
      setApproveTarget(null);
      setPendingApprovalBatch(null);
      return;
    }

    try {
      await payrollApi.approveBatch(target.id);
      toast.success(`Approved ${target.subject}`);
      setApproveTarget(null);
      setPendingApprovalBatch(null);
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to approve payroll');
    }
  };

  const performReject = async () => {
    if (!rejectTarget) return;
    if (!rejectionReason.trim()) { toast.error('Provide a reason for rejection'); return; }

    if (USE_MOCKS) {
      const now = new Date().toISOString();
      setBatches(prev => prev.map(b =>
        b.id === rejectTarget.id
          ? { ...b, status: 'rejected' as PayrollBatchStatus, rejectedBy: myUserEmpId, rejectedAt: now, rejectionReason: rejectionReason.trim() }
          : b
      ));
      toast.success(`Rejected ${rejectTarget.subject}`);
      setRejectTarget(null);
      setRejectionReason('');
      return;
    }

    try {
      await payrollApi.rejectBatch(rejectTarget.id, rejectionReason.trim());
      toast.success(`Rejected ${rejectTarget.subject}`);
      setRejectTarget(null);
      setRejectionReason('');
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reject payroll');
    }
  };

  const performMarkDone = async () => {
    if (!completeTarget) return;

    if (USE_MOCKS) {
      const now = new Date().toISOString();
      setBatches(prev => prev.map(b =>
        b.id === completeTarget.id
          ? { ...b, status: 'done' as PayrollBatchStatus, completedBy: myUserEmpId, completedAt: now }
          : b
      ));
      toast.success(`Marked ${completeTarget.subject} as paid / done`);
      setCompleteTarget(null);
      return;
    }

    try {
      await payrollApi.completeBatch(completeTarget.id);
      toast.success(`Marked ${completeTarget.subject} as paid / done`);
      setCompleteTarget(null);
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to mark payroll as done');
    }
  };

  /**
   * Shared composer behind both "Download Excel Template" and the new
   * "Generate Payroll" flow. Builds the same earnings / deductions
   * maps the upload dialog would produce, then either:
   *   - mode='download' → writes the .xlsx the existing Bulk Upload
   *     consumes (HR fills + uploads),
   *   - mode='generate' → POSTs the batch directly to
   *     payrollApi.createBatch so HR can skip the Excel roundtrip.
   * Keeping one composer guarantees the downloaded template and the
   * directly-generated batch always carry identical numbers — Tax /
   * NSSF / 1st-Salary clawback / 2nd-Salary clawback etc.
   */
  const handleComposeBatch = async (mode: 'download' | 'generate', asDraft = false) => {
    // Use the upload dialog MM/YYYY values, fall back to current month/year.
    const month = periodStart ? String(periodStart).padStart(2, '0') : format(new Date(), 'MM');
    const year = periodEnd || format(new Date(), 'yyyy');
    // Backend expects ISO-ish YYYY-MM; the page-state vars are split
    // as month + year for the two MM / YYYY inputs in the dialog, so
    // assemble in the right order here.
    // V383 — Weekly / Daily Salary batches pay their own date range;
    // the month is the one the range starts in.
    const isPeriod = isPeriodBatch(batchType);
    const monthYear = isPeriod ? periodFrom.slice(0, 7) : `${year}-${month}`;
    const periodFromIso = isPeriod ? periodFrom : `${year}-${month}-01`;
    const periodEndDay = new Date(Number(year), Number(month), 0).getDate(); // last day of month
    const periodToIso = isPeriod ? periodTo : `${year}-${month}-${String(periodEndDay).padStart(2, '0')}`;
    if (isPeriod && (!periodFrom || !periodTo || periodTo < periodFrom)) {
      toast.error('Pick a valid pay period (From on or before To)');
      return;
    }
    /** Weekly / Daily: share of the month this period is worth —
     *  working days in the period ÷ standard working days in its month.
     *  The monthly base, allowances and monthly-recurring increases /
     *  deductions are paid at this share; 1 for the monthly kinds. */
    const stdDays = isPeriod
      ? calcStandardWorkDays(monthYear, attendanceGeneral.weekendDays, attendanceGeneral.halfDayDays)
      : 0;
    const periodDays = isPeriod
      ? workDaysInRange(periodFromIso, periodToIso, attendanceGeneral.weekendDays, attendanceGeneral.halfDayDays)
      : 0;
    const share = isPeriod ? (stdDays > 0 ? periodDays / stdDays : 0) : 1;
    // v-payroll-primary-currency — the batch is made in the company's
    // primary currency. Every line rounds by it (riel / won to the
    // nearest 100, others to the cent) and each employee's salary,
    // increases and deductions convert from the salary's own currency.
    const payCcy = (primaryCcy.primary || 'USD').toUpperCase();
    const payRates = {
      khrPerUsd: taxSettings?.khrPerUsd,
      company: { primary: primaryCcy.primary, secondary: primaryCcy.secondary, rate: primaryCcy.rate },
    };
    const r2 = (n: number) => roundPayrollLine(n, payCcy);
    /** An amount in the employee's salary currency, in the batch's. */
    const inPay = (emp: Employee, n: number): number => {
      const from = (emp.salaryCurrency || 'USD').toUpperCase();
      const v = payrollConvert(n, from, payCcy, payRates);
      if (v == null) throw new PayrollRateError(missingRateMessage(from, payCcy));
      return v;
    };

    // Only active employees in the template — terminated / inactive rows
    // would just clutter the upload sheet with zero-amount lines — and
    // only those paid on this batch kind's rhythm (V383): their own
    // payout frequency, else the company's.
    const activeEmployees = eligibleEmployees;
    if (activeEmployees.length === 0) {
      toast.error(`No active employee is paid ${payFrequencyLabel(frequencyOfBatchType(batchType)).toLowerCase()}. `
        + 'Change the payout type in Payroll Settings, or set it on the employee.');
      return;
    }
    if (!primaryCcy.known) {
      toast.error('Currency settings are still loading — try again in a moment.');
      return;
    }
    // A salary no rate can bring into the batch currency stops the run
    // here, rather than being paid at face value.
    for (const emp of activeEmployees) {
      const from = (emp.salaryCurrency || 'USD').toUpperCase();
      if (payrollConvert(1, from, payCcy, payRates) == null) {
        toast.error(missingRateMessage(from, payCcy));
        return;
      }
    }

    // Settings decide what takes part: a category must be enabled under
    // Settings → Payroll Categories AND switched on for this batch type in
    // the Payroll Settings popup. Increase / deduction rows of any other
    // category are left out of the generated payslip (they used to be
    // posted anyway, so a disabled "Petrol" still paid out).
    const inPlayCategories = payrollCategories.filter(c => c.enabled && matchesSalaryType(c));
    /** Row type → in-play category code. Matches the code, or the label
     *  for rows older mobile builds saved with the label; null = skip. */
    const inPlayCode = (kind: 'earning' | 'deduction', raw: string | null | undefined): string | null => {
      const v = (raw ?? '').toLowerCase().trim();
      if (!v) return null;
      return inPlayCategories.find(c =>
        c.kind === kind && (c.code.toLowerCase() === v || c.label.toLowerCase() === v),
      )?.code ?? null;
    };
    /** A percentage row is a share of the employee's base salary; both
     *  in the salary currency, the result in the batch's. */
    const moneyOf = (emp: Employee, amount: unknown, isPct: boolean) => {
      const n = Number(amount || 0);
      return isPct ? r2(inPay(emp, (emp.baseSalary || 0) * n / 100)) : inPay(emp, n);
    };

    // Resolve the canonical earnings codes (basic / allowances / ot) from
    // the in-play category list. Match by code first, fall back to label
    // (case-insensitive) so admins who renamed the labels still get values
    // routed correctly.
    const earningCode = (predicates: ((c: typeof payrollCategories[number]) => boolean)[]) =>
      inPlayCategories.find(c =>
        c.kind === 'earning' && predicates.some(p => p(c)),
      )?.code ?? null;

    // Basic / Position / Evaluation no longer have payroll-category rows
    // (V43); the values come straight off the Employee record. We still
    // place them under stable internal keys in the earnings map so the
    // backend's totalEarnings sum stays correct.
    const BASIC_KEY      = 'basic';
    const POSITION_KEY   = 'position';
    const EVALUATION_KEY = 'evaluation';
    // '1st Salary' is the new earning category seeded in V43. On a "1st
    // Salary" batch it's the only line we emit; on any other batch it
    // stays absent.
    const firstSalaryCode = earningCode([
      c => c.code.toLowerCase() === 'first_salary',
      c => c.label.toLowerCase().startsWith('1st'),
    ]);
    const otCode = earningCode([
      c => c.code.toLowerCase() === 'ot',
      c => c.label.toLowerCase().startsWith('ot'),
      c => c.label.toLowerCase().includes('overtime'),
    ]);
    // True when the admin selected the mid-month "1st Salary" batch type.
    // Drives the split-pay payslip layout: a single 1st-Salary line in
    // place of Basic + Position + Evaluation.
    const isFirstSalaryBatch = batchType === '1st Salary';
    // True when this is the end-of-month "2nd Salary" batch — the
    // payslip then carries full earnings AND deducts back the half
    // that was paid in the prior 1st Salary batch.
    const isSecondSalaryBatch = batchType === '2nd Salary';

    // Tax-on-Salary code on the deduction side. Used to pre-fill the Tax
    // column from the configured Cambodia TOS brackets so HR doesn't have
    // to paste tax values into 100 rows by hand.
    const taxCode = inPlayCategories.find(c =>
      c.kind === 'deduction'
      && (c.code.toLowerCase() === 'tax' || c.label.toLowerCase().startsWith('tax'))
    )?.code ?? null;
    // '1st Salary' on the DEDUCTION side (V44 seed). Same code as the
    // earning, different `kind` row. Used to clawback the mid-month
    // advance on the 2nd Salary payslip.
    const firstSalaryDeductionCode = inPlayCategories.find(c =>
      c.kind === 'deduction' && c.code.toLowerCase() === 'first_salary'
    )?.code ?? null;
    // NSSF Pension — employee portion (2% during the first 5 years per
    // Cambodian NSSF). Computed deterministically below so HR doesn't
    // have to enter dollar values by hand and so manual mistakes can't
    // drift from the legal schedule.
    const nssfDeductionCode = inPlayCategories.find(c =>
      c.kind === 'deduction' && c.code.toLowerCase() === 'nssf'
    )?.code ?? null;

    /**
     * Apply the configured progressive brackets to a USD gross amount and
     * return the tax in USD (rounded to 2 decimals). Returns 0 when tax
     * settings haven't loaded, the FX rate is unset, or no bracket
     * matches. Dependents reduce the taxable base by KHR 150,000 each
     * (Cambodia TOS rule). Caller is responsible for resolving dependent
     * count from {@link Employee.maritalStatus} / {@link Employee.numberOfChildren}.
     */
    const computeTos = (gross: number, dependents: number): number => {
      if (!taxSettings) return 0;
      if (!taxSettings.brackets || taxSettings.brackets.length === 0) return 0;
      // Brackets are in riel: price the batch-currency gross in riel.
      // A dollar batch with no riel rate set leaves tax at 0, as before.
      const grossKhr = payrollConvert(gross, payCcy, 'KHR', payRates);
      if (grossKhr == null) return 0;
      const taxableKhr = Math.max(0, grossKhr - dependents * 150000);
      const sorted = [...taxSettings.brackets].sort((a, b) => Number(a.fromAmount) - Number(b.fromAmount));
      const bracket = sorted.find(b => {
        const from = Number(b.fromAmount);
        const to = b.toAmount == null ? null : Number(b.toAmount);
        return taxableKhr >= from && (to == null || taxableKhr <= to);
      });
      if (!bracket) return 0;
      const taxKhr = Math.max(
        0,
        (taxableKhr * Number(bracket.ratePercent) / 100) - Number(bracket.excessAmount),
      );
      const out = payrollConvert(taxKhr, 'KHR', payCcy, payRates);
      return out == null ? 0 : r2(out);
    };

    /**
     * Employee NSSF pension contribution in USD.
     *
     * Per Cambodian NSSF: 2% of the **contributory wage**, where the
     * contributory wage is capped at **1,200,000 KHR/month**. Apply the
     * cap in KHR, take the 2%, then convert back to USD at the tenant's
     * configured FX rate. Returns 0 if the FX rate isn't set yet —
     * matches the existing TOS behaviour and avoids silently writing
     * implausible numbers on a fresh tenant.
     *
     * The 5-year pension escalation (rate climbs to 8% total after
     * year 5 and beyond) is NOT modelled — revisit per the project
     * memory on Cambodia NSSF when the escalation date is configurable.
     */
    const NSSF_CONTRIBUTORY_CAP_KHR = 1_200_000;
    const NSSF_EMPLOYEE_RATE = 0.02; // 2% — employee pension portion, first 5 years
    const computeNssf = (gross: number): number => {
      const grossKhr = payrollConvert(gross, payCcy, 'KHR', payRates);
      if (grossKhr == null) return 0;
      const contributoryKhr = Math.min(grossKhr, NSSF_CONTRIBUTORY_CAP_KHR);
      const nssfKhr = contributoryKhr * NSSF_EMPLOYEE_RATE;
      const out = payrollConvert(nssfKhr, 'KHR', payCcy, payRates);
      return out == null ? 0 : r2(out);
    };

    /** Dependents = (claimSpouse ? 1 : 0) + numberOfChildren — both
     *  gated by the top-level `decouple` flag.
     *
     *  V53 (`decouple`)    gates the whole claim — when false, no
     *                       dependents are subtracted on this payslip.
     *  V55 (`claimSpouse`) is the explicit spouse line. Independent of
     *                       maritalStatus so a widowed / divorced single
     *                       parent with custody can keep their children
     *                       deduction without a phantom spouse line. */
    const dependentsFor = (e: Employee): number => {
      if (!e.decouple) return 0;
      const spouse = e.claimSpouse ? 1 : 0;
      const children = e.numberOfChildren ?? 0;
      return spouse + children;
    };

    // OT pay = (baseSalary / 160) * hours * multiplier. 160 = 20 working
    // days × 8 hours. Multipliers come from the tenant's OT settings
    // (Attendance → OT Rules) — workday / weekend / holiday + the V58
    // night-work overlay. Defaults fall back to the Cambodian Labour Law
    // baselines (1.5× / 2× / 3× and 1.3× night) if the call fails.
    let otCfg: {
      weekday: number; weekend: number; holiday: number;
      nightEnabled: boolean; nightRate: number; nightStart: string; nightEnd: string;
      nightCompose: 'replace' | 'max' | 'multiply';
    } = {
      weekday: 1.5, weekend: 2, holiday: 3,
      nightEnabled: true, nightRate: 1.3, nightStart: '22:00', nightEnd: '05:00',
      nightCompose: 'replace',
    };
    if (!USE_MOCKS) {
      try {
        const s = await settingsApi.getOtSettings();
        const nested = (k: keyof settingsApi.OtSettings): number | undefined => {
          const v = (s[k] as Record<string, unknown> | undefined)?.rate;
          return typeof v === 'number' && v > 0 ? v : undefined;
        };
        otCfg = {
          weekday: nested('workdayRule') ?? (Number(s.weekdayRate) || 1.5),
          weekend: nested('weekendRule') ?? (Number(s.weekendRate) || 2),
          holiday: nested('holidayRule') ?? (Number(s.holidayRate) || 3),
          nightEnabled: s.nightEnabled ?? true,
          nightRate:    Number(s.nightRate)   || 1.3,
          nightStart:   (s.nightStartTime ?? '22:00').slice(0, 5),
          nightEnd:     (s.nightEndTime   ?? '05:00').slice(0, 5),
          nightCompose: (s.nightCompose === 'max' || s.nightCompose === 'multiply' || s.nightCompose === 'replace')
            ? s.nightCompose
            : 'replace',
        };
      } catch (err) {
        console.warn('Failed to load OT settings — using Cambodian Labour Law defaults', err);
      }
    }
    // Per-day bucketed pay (V59). A cross-midnight OT splits at 24:00
    // and each bucket gets its own day-type + night overlay; same-day
    // OT collapses to one bucket so this matches the legacy 1.5/2/3
    // path on existing rows.
    const otPayFor = (
      baseSalary: number,
      hours: number,
      isWeekend: boolean,
      isHoliday: boolean,
      startHour?: string,
      endHour?: string,
      startDate?: string,
      endDate?: string,
      rateOverride?: number | null,
    ) => {
      if (!baseSalary || !hours) return 0;
      const segments = splitOtRequestByDay({
        startDate: startDate ?? '',
        startHour: startHour ?? '',
        endDate:   endDate   ?? startDate ?? '',
        endHour:   endHour   ?? '',
        totalHours: hours,
      });
      const rateOf = defaultDayTypeRateFor({
        weekdayRate: otCfg.weekday,
        weekendRate: otCfg.weekend,
        holidayRate: otCfg.holiday,
        holidayDates: isHoliday && startDate ? new Set([startDate]) : undefined,
      });
      return computeOtPay({
        hourlyWage: baseSalary / 160,
        segments,
        dayTypeRateFor: rateOf,
        nightEnabled: otCfg.nightEnabled,
        nightRate: otCfg.nightRate,
        nightStart: otCfg.nightStart,
        nightEnd: otCfg.nightEnd,
        nightCompose: otCfg.nightCompose,
        rateOverride: rateOverride ?? undefined,
      });
    };

    // Pull approved OT + active deductions + increases overlapping the
    // period. All three are paged endpoints; cap at 1000 rows which is
    // comfortably more than any single tenant produces in a month.
    let otRows: overtimeApi.OtRequest[] = [];
    let deductionRows: deductionsApi.SalaryDeduction[] = [];
    let increaseRows: increasesApi.SalaryIncrease[] = [];
    if (!USE_MOCKS) {
      try {
        const [otRes, dedRes, incRes] = await Promise.all([
          overtimeApi.list({
            status: 'approved',
            from: periodFromIso,
            to: periodToIso,
            size: 1000,
          }),
          deductionsApi.list({
            status: 'active',
            from: periodFromIso,
            to: periodToIso,
            size: 1000,
          }),
          // Increase rows are filtered server-side by effectiveDate falling
          // inside [from, to] — i.e. only events that hit this month count.
          // Past increases that already raised baseSalary aren't summed
          // again here; they're already baked into the employee record.
          increasesApi.list({
            from: periodFromIso,
            to: periodToIso,
            size: 1000,
          }),
        ]);
        otRows = otRes.data;
        deductionRows = dedRes.data;
        increaseRows = incRes.data;
      } catch (err) {
        // Non-fatal — the template still downloads, just without the
        // computed OT / deduction / increase columns.
        console.warn('Failed to preload OT / deductions / increases for template', err);
      }
    }

    // Build per-employee OT pay totals. Match against either id form
    // because the OT row's employeeId is a backend UUID while the FE
    // Employee uses empNo as id and apiId for the UUID.
    const otTotalByApiId = new Map<string, number>();
    for (const r of otRows) {
      otTotalByApiId.set(
        r.employeeId,
        (otTotalByApiId.get(r.employeeId) ?? 0) + Number(r.hours || 0) * 0, // placeholder; replaced below
      );
    }
    // Re-walk now that we know the full set of approved rows so each row
    // can find its employee's baseSalary for the multiplier formula.
    otTotalByApiId.clear();
    for (const r of otRows) {
      const emp = activeEmployees.find(
        e => (e as { apiId?: string }).apiId === r.employeeId || e.id === r.employeeId,
      );
      if (!emp) continue;
      const apiId = (emp as { apiId?: string }).apiId ?? emp.id;
      const pay = otPayFor(
        inPay(emp, emp.baseSalary || 0),
        Number(r.hours || 0),
        r.isWeekend,
        r.isHoliday,
        (r as { startHour?: string }).startHour,
        (r as { endHour?: string }).endHour,
        r.date,
        (r as { endDate?: string }).endDate,
        (r as { rateOverride?: number | null }).rateOverride ?? undefined,
      );
      otTotalByApiId.set(apiId, (otTotalByApiId.get(apiId) ?? 0) + pay);
    }

    // Build deduction sums keyed by (employee apiId → category code → amount).
    // The deduction.type field is free text; we lowercase-match it against
    // the category code so a row of type 'advance' lands under the
    // 'advance' deduction column even if the admin wrote 'Advance'.
    const deductionsByApiId = new Map<string, Record<string, number>>();
    for (const d of deductionRows) {
      const emp = activeEmployees.find(
        e => (e as { apiId?: string }).apiId === d.employeeId || e.id === d.employeeId,
      );
      if (!emp) continue;
      const apiId = (emp as { apiId?: string }).apiId ?? emp.id;
      const code = inPlayCode('deduction', d.type);
      if (!code) continue;
      const bucket = deductionsByApiId.get(apiId) ?? {};
      // Weekly / Daily: a recurring (monthly) deduction is paid at the
      // period's share; a one-off dated in the period in full.
      const dScale = isPeriod && d.isRecurring ? share : 1;
      bucket[code] = r2((bucket[code] ?? 0) + moneyOf(emp, d.amount, !!d.isPercentage) * dScale);
      deductionsByApiId.set(apiId, bucket);
    }

    // Same shape as deductionsByApiId but for the earning side. Drives
    // every earning column other than the reserved ones (basic /
    // position / evaluation / ot / first_salary). A salary increase of
    // type='bonus' for $50 lands under the 'Bonus' earning column for
    // that employee.
    const reservedEarningCodes = new Set(
      [BASIC_KEY, POSITION_KEY, EVALUATION_KEY, otCode, firstSalaryCode]
        .filter((c): c is string => !!c),
    );
    const increasesByApiId = new Map<string, Record<string, number>>();
    for (const inc of increaseRows) {
      const emp = activeEmployees.find(
        e => (e as { apiId?: string }).apiId === inc.employeeId || e.id === inc.employeeId,
      );
      if (!emp) continue;
      const apiId = (emp as { apiId?: string }).apiId ?? emp.id;
      const code = inPlayCode('earning', inc.type);
      if (!code) continue;
      // Skip rows that target the reserved built-in earnings — those are
      // owned by the employee record / OT module and shouldn't be
      // double-counted from an increase row.
      if (reservedEarningCodes.has(code)) continue;
      // Day-unit rows store a day count, not dollars — summing them as
      // money would silently corrupt the column (a 7.5-day seniority entry
      // would land as $7.50 in the template). The Compute Seniority
      // Indemnity dialog owns the dollar math for those.
      if (inc.unit === 'day') continue;
      const isPct = inc.unit === 'percentage' || (!inc.unit && !!inc.isPercentage);
      // Same rule as deductions: monthly-recurring at the period's share.
      const iScale = isPeriod && inc.recurrence === 'monthly' ? share : 1;
      const bucket = increasesByApiId.get(apiId) ?? {};
      bucket[code] = r2((bucket[code] ?? 0) + moneyOf(emp, inc.amount, isPct) * iScale);
      increasesByApiId.set(apiId, bucket);
    }

    // Compose the override maps keyed by Employee.id (the empNo) since
    // that's what the template util uses to render rows. Layered fill:
    //   1. start with Increase amounts (Bonus, Meal, Petrol, …)
    //   2. then write the standing earnings (Basic / Position / Evaluation
    //      / OT) on top so a stray Increase row with one of those codes
    //      can't override the canonical Employee value.
    //   3. for the mid-month "1st Salary" batch, replace the three
    //      standing earnings with a single first_salary line equal to
    //      (basic + position + evaluation) / 2.
    const earningsByEmployee: Record<string, Record<string, number>> = {};
    const deductionsByEmployee: Record<string, Record<string, number>> = {};
    for (const emp of activeEmployees) {
      const apiId = (emp as { apiId?: string }).apiId ?? emp.id;
      const earnRow: Record<string, number> = { ...(increasesByApiId.get(apiId) ?? {}) };
      // The employee's figures, in the batch currency.
      const base = inPay(emp, emp.baseSalary || 0);
      const pa   = inPay(emp, (emp as { positionAllowance?: number }).positionAllowance ?? 0);
      const ea   = inPay(emp, (emp as { evaluationAllowance?: number }).evaluationAllowance ?? 0);

      if (isFirstSalaryBatch) {
        // Split-pay mid-month payslip: single "1st Salary" line at 50%
        // of the standing earnings. Other increases (bonus / meal / …)
        // typically don't apply mid-month; they remain in earnRow if
        // they were attached on a 1st-half date, but the three standing
        // earnings are intentionally absent.
        const firstSalary = r2((base + pa + ea) / 2);
        if (firstSalaryCode) earnRow[firstSalaryCode] = firstSalary;
      } else {
        // Weekly / Daily pay the monthly figures at the period's share.
        earnRow[BASIC_KEY]      = r2(isPeriod ? base * share : base);
        earnRow[POSITION_KEY]   = r2(isPeriod ? pa * share   : pa);
        earnRow[EVALUATION_KEY] = r2(isPeriod ? ea * share   : ea);
      }
      if (otCode)        earnRow[otCode]        = r2(otTotalByApiId.get(apiId) ?? 0);
      // Seniority Indemnity is computed by the dedicated "Compute
      // Seniority Indemnity" dialog (June + December). The category
      // default is a day count (7.5), which the template util would
      // otherwise print verbatim into the dollar column. Force it to
      // 0 here so the cell stays blank until HR populates it via the
      // dedicated flow — even when the column is visible.
      if (inPlayCategories.some(c => c.kind === 'earning' && c.code === 'seniority_indemnity')) {
        earnRow['seniority_indemnity'] = 0;
      }
      earningsByEmployee[emp.id] = earnRow;

      // 1st Salary is a mid-month half-payment with no deductions —
      // the form already locks the deduction toggles for this batch
      // type, but the formula-driven Tax / NSSF and the manual
      // deduction-roster rows would still leak through without this
      // guard. Force an empty bucket so the generated payslip carries
      // zero deductions, exactly matching what HR ticked (nothing).
      const dedBucket: Record<string, number> = isFirstSalaryBatch
        ? {}
        : { ...(deductionsByApiId.get(apiId) ?? {}) };
      const gross = Object.values(earnRow).reduce(
        (s, n) => s + (Number.isFinite(Number(n)) ? Number(n) : 0),
        0,
      );
      if (!isFirstSalaryBatch && taxCode && !(dedBucket[taxCode] > 0)) {
        // TOS brackets are monthly: on a Weekly / Daily batch, price the
        // month this gross is a share of, then take that share back.
        dedBucket[taxCode] = isPeriod
          ? (share > 0 ? r2(computeTos(gross / share, dependentsFor(emp)) * share) : 0)
          : computeTos(gross, dependentsFor(emp));
      }
      // NSSF — 2% of min(gross_khr, 1,200,000 KHR cap), converted back
      // to USD. Same "don't stomp manual" guard as Tax so an HR-entered
      // override (e.g. catch-up for a missed month) survives the
      // automatic fill. Skipped on the 1st Salary batch (mid-month
      // advance — no statutory deductions until the 2nd cycle settles).
      if (!isFirstSalaryBatch && nssfDeductionCode && !(dedBucket[nssfDeductionCode] > 0)) {
        // NSSF's 1.2M KHR cap is monthly too — same share treatment.
        dedBucket[nssfDeductionCode] = isPeriod
          ? (share > 0 ? r2(computeNssf(gross / share) * share) : 0)
          : computeNssf(gross);
      }
      // 2nd Salary clawback: deduct the half already paid mid-month so
      // the take-home only reflects the remaining half. Recomputed from
      // the formula rather than read from the prior batch, per the
      // user's "recompute" decision — keeps the flow deterministic even
      // if no 1st-half batch exists.
      if (isSecondSalaryBatch && firstSalaryDeductionCode) {
        dedBucket[firstSalaryDeductionCode] = r2((base + pa + ea) / 2);
      }
      deductionsByEmployee[emp.id] = dedBucket;
    }

    if (mode === 'download') {
      // Pass the live category roster so the Excel columns match what the
      // admin actually configured under Settings → Payroll Categories. Drop
      // any codes the admin unchecked on this batch's "Include columns"
      // panel so the spreadsheet stays tight.
      downloadPayrollTemplate(activeEmployees, monthYear, {
        categories: templateCategories.filter(c => !excludedCodes.has(c.code)),
        earningsByEmployee,
        deductionsByEmployee,
      });
      toast.success(
        `Payroll template downloaded — ${activeEmployees.length} active employees`
          + (otRows.length ? `, ${otRows.length} OT entries` : '')
          + (increaseRows.length ? `, ${increaseRows.length} increase entries` : '')
          + (deductionRows.length ? `, ${deductionRows.length} deduction entries` : ''),
      );
      return;
    }
    // 'generate' mode — short-circuit the Excel roundtrip and POST the
    // batch directly with the same auto-computed amounts. Validation
    // mirrors the upload-confirm path (Subject + Period required) so a
    // sloppy click doesn't generate "Untitled" batches.
    if (!batchName.trim()) {
      toast.error('Subject is required');
      return;
    }
    if (!isPeriod && (!periodStart || !periodEnd)) {
      toast.error('Period (Month + Year) is required');
      return;
    }
    const items: payrollApi.CreateBatchItem[] = activeEmployees.map(emp => ({
      employeeId: (emp as { apiId?: string }).apiId ?? emp.id,
      baseSalary: r2(inPay(emp, emp.baseSalary || 0)),
      earnings: earningsByEmployee[emp.id] ?? {},
      deductionsBreakdown: deductionsByEmployee[emp.id] ?? {},
    }));
    try {
      await payrollApi.createBatch({
        batchDate: isPeriod ? periodFromIso : `${year}-${month}-01`,
        monthYear,
        type: batchType,
        subject: batchName.trim(),
        currency: payCcy,
        approverIds: batchApproverIds.some(Boolean) ? batchApproverIds.filter(Boolean) : undefined,
        items,
        ...(isPeriod ? { periodStart: periodFromIso, periodEnd: periodToIso } : {}),
      }, asDraft);
      toast.success(asDraft
        ? `Draft "${batchName}" saved — open it to adjust workdays before submitting.`
        : `Payroll "${batchName}" generated for ${activeEmployees.length} employees`);
      resetUploadDialog();
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate payroll');
    }
  };

  // Thin wrapper so existing call sites keep their name. The actual
  // Generate-Payroll button (page header) opens the dialog; the dialog's
  // bottom Generate button then runs handleComposeBatch('generate').
  const handleDownloadTemplate = () => handleComposeBatch('download');

  // Draft workflow (V278) --------------------------------------------------
  // Flip a draft batch to pending / approved. Backend enforces uploader
  // check + status guard; FE surfaces the resulting toast.
  const handleSubmitDraft = async () => {
    if (!selectedBatch || selectedBatch.status !== 'draft') return;
    setSubmitDraftPending(true);
    try {
      const updated = await payrollApi.submitBatch(selectedBatch.id);
      toast.success(`Submitted "${selectedBatch.subject}" — status is now ${updated.status}.`);
      setSelectedBatch(adaptApiBatch(updated));
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit draft');
    } finally {
      setSubmitDraftPending(false);
    }
  };

  const openAdjustPopup = (row: PayrollItem) => {
    setAdjustTarget(row);
    // 'day' payment type when the row already carries an explicit
    // workDays override; 'month' (no proration) otherwise. Pre-fill
    // workDays with the standard for the month so HR doesn't have to
    // look up the divisor.
    const explicit = row.workDays;
    setAdjustPayType(explicit != null ? 'day' : 'month');
    const std = calcStandardWorkDays(
      row.month ?? selectedBatch?.monthYear ?? '',
      attendanceGeneral.weekendDays,
      attendanceGeneral.halfDayDays,
    );
    setAdjustWorkDays(explicit != null ? String(explicit) : (std ? String(std) : ''));
    setAdjustBaseSalary(String(row.baseSalary ?? 0));
  };

  const handleSaveAdjust = async () => {
    if (!selectedBatch || !adjustTarget) return;
    let base = Number(adjustBaseSalary);
    if (!Number.isFinite(base) || base < 0) {
      toast.error('Base salary must be 0 or more.');
      return;
    }
    let workDays: number | null = null;
    let proratedTotalEarnings: number | undefined;
    let proratedDeductions: number | undefined;
    if (adjustPayType === 'day') {
      const wdNum = Number(adjustWorkDays.trim());
      if (!Number.isFinite(wdNum) || wdNum <= 0 || wdNum > 31) {
        toast.error('Work days must be between 0 and 31 when payment type is Per Day.');
        return;
      }
      workDays = wdNum;
      const emp = employees.find(
        e => e.id === adjustTarget.employeeId || (e as Employee).apiId === adjustTarget.employeeId,
      );
      const monthlyBase = adjustMonthlyBase(emp, adjustTarget, base, selectedBatch.currency);
      const std = calcStandardWorkDays(
        adjustTarget.month ?? selectedBatch.monthYear,
        attendanceGeneral.weekendDays,
        attendanceGeneral.halfDayDays,
      );
      if (std > 0) {
        // Per-day payment is a flat one-shot: pay = base × workDays /
        // std, and that's the whole row. No allowances, no monthly
        // tax / NSSF — those are monthly-payroll concepts that don't
        // apply to a short-stint payout. Total earnings and net
        // salary land at the prorated base; deductions go to zero.
        const factor = wdNum / std;
        base = roundPayrollLine(monthlyBase * factor, selectedBatch.currency);
        proratedTotalEarnings = base;
        proratedDeductions = 0;
      }
    }
    setAdjustSaving(true);
    try {
      const updated = await payrollApi.updateDraftItem(selectedBatch.id, adjustTarget.id, {
        baseSalary: base,
        workDays,
        totalEarnings: proratedTotalEarnings,
        deductions: proratedDeductions,
      });
      setBatchItems(prev => prev.map(it => it.id === updated.id ? { ...it, ...updated } as PayrollItem : it));
      toast.success('Row updated. Payroll totals recalculated.');
      setAdjustTarget(null);
      // Refresh the batch header numbers (totalEarnings / net).
      try {
        const fresh = await payrollApi.getBatch(selectedBatch.id);
        setSelectedBatch(adaptApiBatch(fresh));
      } catch { /* soft — table already reflects the delta */ }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save row');
    } finally {
      setAdjustSaving(false);
    }
  };


  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{t('page.payroll.title')}</h1>
        </div>
        <div className="flex gap-2">
          <div className="flex items-center gap-2">
            <DropdownSelect
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by year"
            >
              <option value="all">Year : All</option>
              {availableYears.map(year => (
                <option key={year} value={year}>Year : {year}</option>
              ))}
            </DropdownSelect>
            <DropdownSelect
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by month"
            >
              {months.map(month => (
                <option key={month.value} value={month.value}>Month : {month.value === 'all' ? 'All' : month.label}</option>
              ))}
            </DropdownSelect>
            {(selectedYear !== 'all' || selectedMonth !== 'all') && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={() => { setSelectedYear('all'); setSelectedMonth('all'); }}>
                Clear
              </Button>
            )}
          </div>
          {isAdminOrManager && (
          <div className="flex gap-2">
            <Dialog open={uploadDialogOpen} onOpenChange={handleDialogOpenChange}>
              {/* Upload / Generate both POST /payroll/batches → payroll:create. */}
              {canCreate('payroll') && (
                <DialogTrigger asChild>
                  <Button variant="outline" onClick={() => setUploadDialogMode('upload')}>
                    <Upload className="mr-2 h-4 w-4" />
                    Upload Bulk Payroll
                  </Button>
                </DialogTrigger>
              )}
              <DialogContent className="max-w-7xl max-h-[90vh] flex flex-col p-0 gap-0">
                <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0">
                  <DialogTitle className="inline-flex items-center gap-1.5">
                    {uploadDialogMode === 'generate' ? 'Generate Payroll' : 'Upload Payroll'}
                    {uploadDialogMode === 'generate' && (
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help">
                              <Info className="h-4 w-4" />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                            Auto-fill from Employee record + OT + Increases — no Excel roundtrip.
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
                  </DialogTitle>
                  {/* DialogDescription kept (sr-only) for Radix
                      accessibility, but visually hidden — the tooltip
                      next to the title carries the hint instead. */}
                  <DialogDescription className="sr-only">
                    {uploadDialogMode === 'generate'
                      ? 'Auto-fill from Employee record + OT + Increases — no Excel roundtrip.'
                      : 'Upload Excel file with payroll data for multiple employees'}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 px-6 py-4 overflow-y-auto flex-1 min-h-0">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="batchName">
                        Subject <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="batchName"
                        placeholder="e.g., April 2026 - 1st Half"
                        value={batchName}
                        onChange={(e) => setBatchName(e.target.value)}
                        required
                        aria-required="true"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="batchType">Type</Label>
                      <Select value={batchType} onValueChange={(v) => setBatchType(v as BatchType)}>
                        <SelectTrigger id="batchType" className="w-full h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {PAY_FREQUENCIES.flatMap(p => p.batchTypes).map(t => (
                            <SelectItem key={t} value={t}>{t}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {isPeriodBatch(batchType) ? (
                    // V383 — Weekly / Daily pay a date range. Weekly picks
                    // the first day and runs seven days; Daily is From–To.
                    <div className="space-y-2">
                      <Label>
                        {batchType === 'Weekly Salary' ? 'Week' : 'Days'} <span className="text-red-500">*</span>
                      </Label>
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <DateInput
                            value={periodFrom || null}
                            onChange={(v) => {
                              const from = v ?? '';
                              setPeriodFrom(from);
                              if (batchType === 'Weekly Salary' && from) setPeriodTo(weekFrom(from).to);
                              else if (from && periodTo < from) setPeriodTo(from);
                            }}
                            clearable={false}
                            className="w-full"
                          />
                        </div>
                        <span className="text-gray-400">→</span>
                        <div className="flex-1">
                          <DateInput
                            value={periodTo || null}
                            min={periodFrom || undefined}
                            onChange={(v) => setPeriodTo(v ?? '')}
                            clearable={false}
                            disabled={batchType === 'Weekly Salary'}
                            className="w-full"
                          />
                        </div>
                      </div>
                      <p className="text-xs text-gray-500">
                        {workDaysInRange(periodFrom, periodTo, attendanceGeneral.weekendDays, attendanceGeneral.halfDayDays)} working day(s)
                        {' of '}
                        {calcStandardWorkDays(periodFrom.slice(0, 7), attendanceGeneral.weekendDays, attendanceGeneral.halfDayDays)} in the month
                        {' — base salary and monthly allowances are paid at that share.'}
                      </p>
                    </div>
                  ) : (
                  <div className="space-y-2">
                    <Label>
                      Period <span className="text-red-500">*</span>
                    </Label>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 space-y-1">
                        <NumericInput
                          id="periodStart"
                          decimals={0}
                          maxInt={2}
                          placeholder="MM"
                          value={periodStart}
                          onChange={setPeriodStart}
                          className="text-center"
                          required
                          aria-required="true"
                        />
                        <span className="block text-xs text-gray-500 text-center">Month (MM)</span>
                      </div>
                      <span className="text-gray-400 text-lg font-medium self-start mt-2">-</span>
                      <div className="flex-1 space-y-1">
                        {/* Plain digit field, not NumericInput — that one
                            would show the year as "2,026" on blur. */}
                        <Input
                          id="periodEnd"
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="YYYY"
                          value={periodEnd}
                          onChange={(e) => setPeriodEnd(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          className="text-center"
                          required
                          aria-required="true"
                        />
                        <span className="block text-xs text-gray-500 text-center">Year (YYYY)</span>
                      </div>
                    </div>
                  </div>
                  )}
                  {/* Who this batch pays (V383) — employees on this
                      batch kind's payout frequency. */}
                  <p className={`text-xs ${eligibleEmployees.length === 0 ? 'text-amber-700' : 'text-gray-500'}`}>
                    {eligibleEmployees.length} active employee{eligibleEmployees.length === 1 ? '' : 's'} paid
                    {' '}{payFrequencyLabel(frequencyOfBatchType(batchType)).toLowerCase()}
                    {eligibleEmployees.length === 0 && ' — change the payout type in Payroll Settings or on the employee.'}
                  </p>

                  {/* Approvers picker — gated on payrollSettings.showApproval
                      (V175). Off by default; flip it on in Payroll
                      Settings → Display to expose this block. When off,
                      the batch auto-approves on upload as before. */}
                  {payrollSettings.showApproval && (
                    // Shared ordered approver chain (same as Cash Advance).
                    // The uploader is left out (segregation of duties);
                    // linked employee names replace bare emails.
                    <ApproverChainPicker
                      value={batchApproverIds}
                      onChange={setBatchApproverIds}
                      max={(payrollSettings.approverCount ?? 3)}
                      noun="payroll"
                      candidates={adminUsers
                        .filter(u => u.id !== currentUser?.id)
                        .map(u => {
                          const emp = u.employeeId
                            ? employees.find(e => (e as Employee).apiId === u.employeeId || e.id === u.employeeId)
                            : undefined;
                          return { id: u.id, email: u.email, name: emp?.name ?? null, role: u.role ?? null };
                        })}
                    />
                  )}

                  {uploadDialogMode === 'upload' && (
                    <div className="border-2 border-dashed border-gray-300 rounded-lg p-8 text-center">
                      <FileSpreadsheet className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleFileSelect}
                        className="hidden"
                        id="payroll-upload"
                      />
                      <label htmlFor="payroll-upload" className="cursor-pointer">
                        <Button variant="outline" asChild disabled={isParsingFile}>
                          <span>{isParsingFile ? 'Parsing...' : 'Select Excel File'}</span>
                        </Button>
                      </label>
                      {selectedFile && (
                        <p className="mt-2 text-sm text-gray-600">{selectedFile.name}</p>
                      )}
                    </div>
                  )}

                  {previewData && (() => {
                    const totalEarnings = previewData.employees.reduce((sum, emp) => sum + emp.totalEarnings, 0);
                    const totalNet = previewData.employees.reduce((sum, emp) => sum + emp.netSalary, 0);
                    const totalDeductions = previewData.employees.reduce((sum, emp) => sum + emp.totalDeductions, 0);
                    const errorCount = previewData.errors.length;
                    const warningCount = previewData.warnings.length;
                    const rowsWithErrors = previewData.employees.filter(e => e.errors && e.errors.length > 0).length;
                    const rowsWithWarnings = previewData.employees.filter(e => e.warnings && e.warnings.length > 0).length;
                    const validCount = previewData.validEmployees;

                    return (
                      <div className="border rounded-lg p-4 space-y-3">
                        {/* Validation status banner */}
                        {errorCount > 0 ? (
                          <div className="rounded-md bg-red-50 border border-red-200">
                            <div className="flex items-start gap-3 p-3">
                              <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                              <div className="flex-1 min-w-0 space-y-1">
                                <p className="text-sm font-medium text-red-900">
                                  {errorCount} error{errorCount !== 1 ? 's' : ''} across {rowsWithErrors} row{rowsWithErrors !== 1 ? 's' : ''} — fix before uploading
                                </p>
                                <div className="flex items-center gap-3 text-xs text-red-800">
                                  <span className="inline-flex items-center gap-1">
                                    <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                                    {rowsWithErrors} with errors
                                  </span>
                                  {validCount > 0 && (
                                    <span className="inline-flex items-center gap-1">
                                      <span className="h-1.5 w-1.5 rounded-full bg-green-600" />
                                      {validCount} valid
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <details className="border-t border-red-200">
                              <summary className="px-3 py-2 text-xs font-medium text-red-900 cursor-pointer hover:bg-red-100/40">
                                Show all errors
                              </summary>
                              <ul className="px-3 pb-3 text-xs text-red-800 space-y-0.5 max-h-40 overflow-y-auto">
                                {previewData.errors.map((error, idx) => (
                                  <li key={idx}>• {error}</li>
                                ))}
                              </ul>
                            </details>
                          </div>
                        ) : warningCount > 0 ? (
                          <div className="rounded-md bg-amber-50 border border-amber-200">
                            <div className="flex items-start gap-3 p-3">
                              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-amber-900">
                                  {previewData.totalEmployees} row{previewData.totalEmployees !== 1 ? 's' : ''} ready · {warningCount} warning{warningCount !== 1 ? 's' : ''} across {rowsWithWarnings} row{rowsWithWarnings !== 1 ? 's' : ''}
                                </p>
                                <p className="text-xs text-amber-800 mt-0.5">
                                  You can proceed, but review the highlighted rows.
                                </p>
                              </div>
                            </div>
                            <details className="border-t border-amber-200">
                              <summary className="px-3 py-2 text-xs font-medium text-amber-900 cursor-pointer hover:bg-amber-100/40">
                                Show all warnings
                              </summary>
                              <ul className="px-3 pb-3 text-xs text-amber-800 space-y-0.5 max-h-40 overflow-y-auto">
                                {previewData.warnings.map((warning, idx) => (
                                  <li key={idx}>• {warning}</li>
                                ))}
                              </ul>
                            </details>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3 p-3 rounded-md bg-green-50 border border-green-200">
                            <CheckCircle className="h-5 w-5 text-green-600 shrink-0" />
                            <p className="text-sm font-medium text-green-900">
                              {previewData.totalEmployees} employee{previewData.totalEmployees !== 1 ? 's' : ''} ready to upload — no issues found
                            </p>
                          </div>
                        )}

                        <div className="flex items-center justify-between">
                          <h4 className="font-semibold text-sm text-gray-700">
                            Parsed Payroll
                            {previewData.employees.length > 10 && (
                              <span className="ml-2 text-xs font-normal text-gray-500">
                                (showing first 10 of {previewData.employees.length})
                              </span>
                            )}
                          </h4>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setPreviewDialogOpen(true)}
                          >
                            <FileText className="mr-2 h-4 w-4" />
                            View Fullscreen
                          </Button>
                        </div>

                        {previewData.employees.length > 0 && (
                          <div className="grid grid-cols-3 gap-3 p-3 bg-gray-50 rounded">
                            <div>
                              <p className="text-xs text-gray-600">Total Net Salary</p>
                              <p className={`text-lg font-bold ${totalNet === 0 ? 'text-gray-400' : ''}`}>
                                {previewMoney(totalNet)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-gray-600">Total Earnings</p>
                              <p className={`text-lg font-bold ${totalEarnings === 0 ? 'text-gray-400' : 'text-green-600'}`}>
                                {previewMoney(totalEarnings)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-gray-600">Total Deductions</p>
                              <p className={`text-lg font-bold ${totalDeductions === 0 ? 'text-gray-400' : 'text-red-600'}`}>
                                {previewMoney(totalDeductions)}
                              </p>
                            </div>
                          </div>
                        )}

                        {previewData.employees.length > 0 && (
                          <div className="list-table max-h-[320px]">
                            <table className="w-full text-sm">
                              <thead>
                                <tr>
                                  <th className="text-center px-2 py-2 font-medium text-gray-700 w-10">#</th>
                                  <th className="sticky left-[40px] bg-gray-100 text-left px-3 py-2 font-medium text-gray-700 whitespace-nowrap z-20">Emp No.</th>
                                  <th className="sticky left-[130px] bg-gray-100 text-left px-3 py-2 font-medium text-gray-700 whitespace-nowrap z-20">Name</th>
                                  <th className="text-right px-3 py-2 font-medium text-gray-700 whitespace-nowrap">Earnings</th>
                                  <th className="text-right px-3 py-2 font-medium text-gray-700 whitespace-nowrap">Deductions</th>
                                  <th className="text-right px-3 py-2 font-medium text-gray-700 whitespace-nowrap">Net</th>
                                </tr>
                              </thead>
                              <tbody>
                                {previewData.employees.slice(0, 10).map((emp, idx) => {
                                  const hasErr = !!emp.errors && emp.errors.length > 0;
                                  const hasWarn = !hasErr && !!emp.warnings && emp.warnings.length > 0;
                                  const rowBg = hasErr ? 'bg-red-50' : hasWarn ? 'bg-amber-50' : 'bg-white';
                                  const rowTone = hasErr ? 'hover:bg-red-100' : hasWarn ? 'hover:bg-amber-100' : 'hover:bg-gray-50';
                                  const tooltip = [...(emp.errors || []), ...(emp.warnings || [])].join('\n');
                                  return (
                                    <tr key={idx} className={`border-t ${rowTone}`} title={tooltip || undefined}>
                                      <td className={`text-center px-2 py-2 text-xs ${rowBg}`}>
                                        {hasErr ? (
                                          <AlertCircle className="h-4 w-4 text-red-600 inline" />
                                        ) : hasWarn ? (
                                          <AlertTriangle className="h-4 w-4 text-amber-600 inline" />
                                        ) : (
                                          <CheckCircle className="h-4 w-4 text-green-600 inline" />
                                        )}
                                      </td>
                                      <td className={`sticky left-[40px] px-3 py-2 font-medium whitespace-nowrap z-10 ${rowBg}`}>{emp.employeeNo}</td>
                                      <td className={`sticky left-[130px] px-3 py-2 whitespace-nowrap z-10 ${rowBg}`}>
                                        {emp.employeeName}
                                      </td>
                                      <td className="text-right px-3 py-2 whitespace-nowrap text-green-700">{previewMoney(emp.totalEarnings)}</td>
                                      <td className="text-right px-3 py-2 whitespace-nowrap text-red-700">{previewMoney(emp.totalDeductions)}</td>
                                      <td className={`text-right px-3 py-2 whitespace-nowrap font-semibold ${emp.netSalary < 0 ? 'text-red-700' : ''}`}>{previewMoney(emp.netSalary)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Template format + per-batch column toggles. The two
                      checkbox panels stand in for the old "Row 1 / Row 2"
                      bullets — same information, no duplication. Toggling
                      a column hides it from the downloaded template and
                      forces parsed values to 0 if it sneaks back in. */}
                  <div className="bg-blue-50 p-4 rounded-lg space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-blue-900">
                        Format (Two-Row Stacked)
                      </p>
                      <p className="text-xs text-blue-700">
                        Each employee = 2 rows · Columns A/B/C merged
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Row 1 — Earnings */}
                      <div className="rounded-md border border-blue-200 bg-white p-3">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">Row 1</span>
                            <span className="text-sm font-semibold text-gray-800">Earnings</span>
                          </div>
                          <button
                            type="button"
                            className="text-[11px] text-blue-700 hover:underline"
                            onClick={() => setExcludedCodes(prev => {
                              const next = new Set(prev);
                              const allIncluded = uploadEarningCategories.every(c => !next.has(c.code));
                              if (allIncluded) uploadEarningCategories.forEach(c => next.add(c.code));
                              else uploadEarningCategories.forEach(c => next.delete(c.code));
                              return next;
                            })}
                          >
                            {uploadEarningCategories.every(c => !excludedCodes.has(c.code)) ? 'Clear all' : 'Select all'}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                          {uploadEarningCategories.map(c => {
                            // The 1st Salary earning is only valid on a
                            // mid-month "1st Salary" batch. On every other
                            // type (Salary / 2nd Salary / Salary & Bonus)
                            // it stays force-excluded AND uncheckable, so
                            // HR can't accidentally double-count it.
                            const isFsEarning = c.code.toLowerCase() === 'first_salary';
                            const locked = isFsEarning && batchType !== '1st Salary';
                            // When locked we always render as unchecked,
                            // regardless of what's in excludedCodes — the
                            // sync useEffect can lag if categories
                            // haven't loaded yet (e.g. cloud backend that
                            // doesn't have V43), so the visual must not
                            // depend on it alone.
                            const included = !locked && !excludedCodes.has(c.code);
                            return (
                              <label
                                key={c.code}
                                className={`flex items-center gap-2 text-sm text-gray-700 ${locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                              >
                                <Checkbox
                                  checked={included}
                                  disabled={locked}
                                  onCheckedChange={(v) => {
                                    setExcludedCodes(prev => {
                                      const next = new Set(prev);
                                      if (v) next.delete(c.code); else next.add(c.code);
                                      return next;
                                    });
                                  }}
                                />
                                <span className={included ? '' : 'line-through text-gray-400'}>{c.label}</span>
                                {FORMULA_EARNING_HINTS[c.code.toLowerCase()] && (
                                  <FormulaHint text={FORMULA_EARNING_HINTS[c.code.toLowerCase()]} />
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* Row 2 — Deductions */}
                      <div className="rounded-md border border-blue-200 bg-white p-3">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">Row 2</span>
                            <span className="text-sm font-semibold text-gray-800">Deductions</span>
                          </div>
                          <button
                            type="button"
                            disabled={deductionsLocked}
                            className="text-[11px] text-blue-700 hover:underline disabled:no-underline disabled:text-gray-400 disabled:cursor-not-allowed"
                            onClick={() => setExcludedCodes(prev => {
                              const next = new Set(prev);
                              const allIncluded = deductionCategories.every(c => !next.has(c.code));
                              if (allIncluded) deductionCategories.forEach(c => next.add(c.code));
                              else deductionCategories.forEach(c => next.delete(c.code));
                              return next;
                            })}
                          >
                            {deductionCategories.every(c => !excludedCodes.has(c.code)) ? 'Clear all' : 'Select all'}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                          {deductionCategories.map(c => {
                            // The 1st Salary clawback only belongs on a
                            // 2nd Salary batch. On every other type
                            // (1st Salary, Salary, Salary & Bonus) the
                            // checkbox is greyed out + force-excluded
                            // so HR can't accidentally deduct the
                            // half-paid advance from a batch that
                            // didn't have one.
                            const isFsDed = c.code.toLowerCase() === 'first_salary';
                            const fsDedLocked = isFsDed && batchType !== '2nd Salary';
                            const locked = deductionsLocked || fsDedLocked;
                            // Same defensive computation as the earnings
                            // panel: when locked we always render as
                            // unchecked so a stale excludedCodes set
                            // can't leak a phantom check mark through.
                            const included = !locked && !excludedCodes.has(c.code);
                            return (
                              <label
                                key={c.code}
                                className={`flex items-center gap-2 text-sm text-gray-700 ${locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                              >
                                <Checkbox
                                  checked={included}
                                  disabled={locked}
                                  onCheckedChange={(v) => {
                                    setExcludedCodes(prev => {
                                      const next = new Set(prev);
                                      if (v) next.delete(c.code); else next.add(c.code);
                                      return next;
                                    });
                                  }}
                                />
                                <span className={included ? '' : 'line-through text-gray-400'}>{c.label}</span>
                                {FORMULA_DEDUCTION_HINTS[c.code.toLowerCase()] && (
                                  <FormulaHint text={FORMULA_DEDUCTION_HINTS[c.code.toLowerCase()]} />
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <Button
                      variant="outline"
                      onClick={handleDownloadTemplate}
                      className="w-full"
                      type="button"
                    >
                      <Download className="mr-2 h-4 w-4" />
                      Download Excel Template
                    </Button>
                  </div>
                </div>

                <DialogFooter className="px-6 py-4 border-t shrink-0 bg-white sm:justify-between sm:items-center gap-3">
                  <div className="text-sm">
                    {previewData ? (
                      previewData.errors.length > 0 ? (
                        <div className="flex items-center gap-3 text-xs">
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertCircle className="h-3.5 w-3.5" />
                            {previewData.errors.length} error{previewData.errors.length !== 1 ? 's' : ''}
                          </span>
                          <span className="text-gray-500">·</span>
                          <span className="text-gray-600">{previewData.validEmployees} / {previewData.totalEmployees} rows valid</span>
                        </div>
                      ) : previewData.warnings.length > 0 ? (
                        <div className="flex items-center gap-3 text-xs">
                          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {previewData.warnings.length} warning{previewData.warnings.length !== 1 ? 's' : ''}
                          </span>
                          <span className="text-gray-500">·</span>
                          <span className="text-gray-600">{previewData.totalEmployees} row{previewData.totalEmployees !== 1 ? 's' : ''} parsed</span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium">
                          <CheckCircle className="h-3.5 w-3.5" />
                          {previewData.totalEmployees} row{previewData.totalEmployees !== 1 ? 's' : ''} ready
                        </span>
                      )
                    ) : (
                      // Generate mode no longer renders a footer hint —
                      // the (i) tooltip beside the dialog title carries
                      // the same message without crowding the footer.
                      uploadDialogMode === 'generate' ? null : (
                        <span className="text-xs text-gray-400">Select a file to preview</span>
                      )
                    )}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      variant="outline"
                      onClick={() => setUploadDialogOpen(false)}
                    >
                      Cancel
                    </Button>
                    {uploadDialogMode === 'generate' ? (
                      <>
                        {/* Save as Draft — same composer, but the batch
                            lands in status='draft'. HR opens the details
                            view, adjusts workDays / baseSalary per
                            employee, then hits Submit for Approval. */}
                        <Button
                          variant="outline"
                          onClick={() => handleComposeBatch('generate', true)}
                          disabled={!batchName.trim() || !periodStart || !periodEnd}
                          title="Save the payroll as a draft so you can review + adjust workdays per employee before submitting for approval"
                        >
                          <FileEdit className="mr-2 h-4 w-4" />
                          Save as Draft
                        </Button>
                        <Button
                          onClick={() => handleComposeBatch('generate')}
                          disabled={!batchName.trim() || !periodStart || !periodEnd}
                          title={!batchName.trim() || !periodStart || !periodEnd
                            ? 'Subject + Period are required'
                            : undefined}
                        >
                          <FileText className="mr-2 h-4 w-4" />
                          Generate Payroll
                        </Button>
                      </>
                    ) : (
                      <Button
                        onClick={handleUploadPayroll}
                        disabled={!previewData || previewData.errors.length > 0 || isParsingFile}
                        title={previewData && previewData.errors.length > 0 ? `Fix ${previewData.errors.length} error(s) before uploading` : undefined}
                      >
                        <Upload className="mr-2 h-4 w-4" />
                        {previewData && previewData.errors.length > 0
                          ? `Fix ${previewData.errors.length} Error${previewData.errors.length !== 1 ? 's' : ''} to Upload`
                          : 'Confirm Upload'}
                      </Button>
                    )}
                  </div>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Dialog open={previewDialogOpen} onOpenChange={setPreviewDialogOpen}>
              <DialogContent className="!fixed !inset-0 !left-0 !top-0 !translate-x-0 !translate-y-0 !w-screen !h-screen !max-w-none sm:!max-w-none !max-h-none !m-0 !rounded-none p-8 flex flex-col gap-6">
                <DialogHeader className="shrink-0">
                  <DialogTitle className="text-2xl">Payroll Preview</DialogTitle>
                  <DialogDescription>
                    Review payroll data before uploading
                  </DialogDescription>
                </DialogHeader>
                {previewData && (
                  <div className="flex-1 flex flex-col gap-6 min-h-0">
                    <div className="grid grid-cols-3 gap-6 shrink-0">
                      <div className="bg-gray-50 p-6 rounded-lg">
                        <p className="text-sm text-gray-600 mb-2">Total Employees</p>
                        <p className="text-3xl font-bold">{previewData.totalEmployees}</p>
                      </div>
                      <div className="bg-green-50 p-6 rounded-lg">
                        <p className="text-sm text-gray-600 mb-2">Total Earnings</p>
                        <p className="text-3xl font-bold text-green-600">
                          {previewMoney(previewData.employees.reduce((sum, emp) => sum + emp.totalEarnings, 0))}
                        </p>
                      </div>
                      <div className="bg-blue-50 p-6 rounded-lg">
                        <p className="text-sm text-gray-600 mb-2">Total Net Salary</p>
                        <p className="text-3xl font-bold text-blue-600">
                          {previewMoney(previewData.employees.reduce((sum, emp) => sum + emp.netSalary, 0))}
                        </p>
                      </div>
                    </div>

                    <div className="flex-1 overflow-auto border rounded-lg min-h-0 bg-white">
                      <div className="min-w-max">
                        <table className="w-full">
                          <thead>
                            <tr className="border-b-2 border-gray-300">
                              <th className="px-3 py-3 text-center font-semibold text-sm whitespace-nowrap bg-gray-100 w-12 sticky left-0 z-20">Status</th>
                              <th className="px-4 py-3 text-left font-semibold text-sm whitespace-nowrap border-r bg-gray-100 sticky left-[48px] z-20">Emp No.</th>
                              <th className="px-4 py-3 text-left font-semibold text-sm whitespace-nowrap border-r bg-gray-100 sticky left-[148px] z-20">Name</th>
                              {earningCategories.map((c) => (
                                <th key={`eh-${c.id}`} className="px-4 py-3 text-left font-semibold text-sm whitespace-nowrap">{c.label}</th>
                              ))}
                              <th className="px-4 py-3 text-left font-bold text-sm whitespace-nowrap bg-green-100 border-l-2 border-green-300">Total Earnings</th>
                              {deductionCategories.map((c) => (
                                <th key={`dh-${c.id}`} className="px-4 py-3 text-left font-semibold text-sm whitespace-nowrap">{c.label}</th>
                              ))}
                              <th className="px-4 py-3 text-left font-bold text-sm whitespace-nowrap bg-red-100 border-l-2 border-red-300">Total Deductions</th>
                              <th className="px-4 py-3 text-left font-bold text-sm whitespace-nowrap bg-blue-100 border-l-2 border-blue-300">Net Salary</th>
                            </tr>
                          </thead>
                          <tbody>
                            {previewData.employees.map((emp, idx) => {
                              const hasErr = !!emp.errors && emp.errors.length > 0;
                              const hasWarn = !hasErr && !!emp.warnings && emp.warnings.length > 0;
                              const rowBg = hasErr ? 'bg-red-50' : hasWarn ? 'bg-amber-50' : 'bg-white';
                              const rowHover = hasErr ? 'hover:bg-red-100' : hasWarn ? 'hover:bg-amber-100' : 'hover:bg-gray-50';
                              const tooltip = [...(emp.errors || []), ...(emp.warnings || [])].join('\n');
                              return (
                              <tr key={idx} className={`border-b border-gray-200 ${rowHover}`} title={tooltip || undefined}>
                                <td className={`px-3 py-3 text-center text-sm sticky left-0 ${rowBg}`}>
                                  {hasErr ? (
                                    <AlertCircle className="h-4 w-4 text-red-600 inline" />
                                  ) : hasWarn ? (
                                    <AlertTriangle className="h-4 w-4 text-amber-600 inline" />
                                  ) : (
                                    <CheckCircle className="h-4 w-4 text-green-600 inline" />
                                  )}
                                </td>
                                <td className={`px-4 py-3 font-semibold text-sm border-r sticky left-[48px] ${rowBg}`}>{emp.employeeNo}</td>
                                <td className={`px-4 py-3 text-sm border-r sticky left-[148px] ${rowBg}`}>{emp.employeeName}</td>
                                {earningCategories.map((c) => (
                                  <td key={`e-${idx}-${c.id}`} className="px-4 py-3 text-sm whitespace-nowrap">{previewMoney(emp.earnings?.[c.code] ?? 0)}</td>
                                ))}
                                <td className="px-4 py-3 text-sm font-bold text-green-700 whitespace-nowrap bg-green-50 border-l-2 border-green-300">{previewMoney(emp.totalEarnings)}</td>
                                {deductionCategories.map((c) => (
                                  <td key={`d-${idx}-${c.id}`} className="px-4 py-3 text-sm whitespace-nowrap">{previewMoney(emp.deductions?.[c.code] ?? 0)}</td>
                                ))}
                                <td className="px-4 py-3 text-sm font-bold text-red-700 whitespace-nowrap bg-red-50 border-l-2 border-red-300">{previewMoney(emp.totalDeductions)}</td>
                                <td className={`px-4 py-3 text-sm font-bold whitespace-nowrap bg-blue-50 border-l-2 border-blue-300 ${emp.netSalary < 0 ? 'text-red-700' : 'text-blue-700'}`}>{previewMoney(emp.netSalary)}</td>
                              </tr>
                            );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </DialogContent>
            </Dialog>

            {/* Export Excel used to live here on the main page header,
                covering the whole filtered roster. HR pointed out the
                button is only meaningful when you're focused on a
                specific batch — exporting "everything" rarely matches
                what they actually want to send to a bank portal. The
                dropdown now lives inside the Payroll Details card
                (rendered below when selectedBatch is set) and only
                exports the rows of the batch you're looking at. */}
            {/* Gear icon — opens the on/off toggle popup for the
                earning + deduction categories. Sits to the left of
                Generate Payroll so HR can tweak the category set
                before firing a new batch. */}
            {canUpdate('payroll') && (
              <Button
                variant="outline"
                size="icon"
                title="Payroll settings"
                onClick={() => setSettingsOpen(true)}
              >
                <SettingsIcon className="h-4 w-4" />
              </Button>
            )}
            {/* Generate Payroll is a 3-way dropdown — picking an option
                sets the batch type and opens the upload dialog in
                generate mode so HR jumps straight to a pre-typed batch
                without flipping the Type select inside the dialog. */}
            {canCreate('payroll') && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  <FileText className="mr-2 h-4 w-4" />
                  Generate Payroll
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                {/* Grouped by payout type (V383), the company's own first. */}
                {[...PAY_FREQUENCIES]
                  .sort((a, b) => Number(b.key === companyFrequency) - Number(a.key === companyFrequency))
                  .map((p, gi) => (
                    <div key={p.key}>
                      {gi > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuLabel className="text-[11px] text-gray-500 font-medium">
                        {p.label}{p.key === companyFrequency ? ' · company' : ''}
                      </DropdownMenuLabel>
                      {p.batchTypes.map(opt => (
                        <DropdownMenuItem
                          key={opt}
                          onClick={() => {
                            setBatchType(opt);
                            handleGeneratePayroll();
                          }}
                        >
                          {opt}
                        </DropdownMenuItem>
                      ))}
                    </div>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </div>
          )}
        </div>
      </div>

      {/* Category on/off popup — mounted at the page level so the
          dialog overlays the whole Payroll view, not just the action
          bar. State stays scoped to this component. */}
      <PayrollCategoryToggleDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onSettingsSaved={setPayrollSettings}
      />

      {isAdminOrManager && !selectedBatch && (() => {
        // In live mode, summary cards follow the Year / Month filter.
        // Net + deductions come from the batch DTO totals; Base Salaries
        // and OT Payments come from the per-employee payslips of those
        // batches (adminPayrollItems — loaded for the last 12 months).
        const periodBatchIds = new Set(periodBatches.map(b => b.id));
        const periodItems = adminPayrollItems.filter(it => periodBatchIds.has(it.batchId));
        // v-payroll-primary-currency — each run in its own currency,
        // shown in the primary with any other currency under it.
        const totalPayroll = USE_MOCKS
          ? totalsByCcy(payrollRecords, p => p.currency, p => p.totalPay)
          : totalsByCcy(periodBatches, b => b.currency, b => b.netSalary);
        const totalBase = USE_MOCKS
          ? totalsByCcy(payrollRecords, p => p.currency, p => p.baseSalary)
          : totalsByCcy(periodItems, it => it.currency, it => Number(it.baseSalary ?? 0));
        const totalOt = USE_MOCKS
          ? totalsByCcy(payrollRecords, p => p.currency, p => p.otPay)
          : totalsByCcy(periodItems, it => it.currency, it => Number(it.otPay ?? 0));
        const totalDeductions = USE_MOCKS
          ? totalsByCcy(payrollRecords, p => p.currency, p => p.deductions)
          : totalsByCcy(periodBatches, b => b.currency, b => b.deductions);
        const itemsHint = USE_MOCKS ? undefined : 'Summed from payslips of the last 12 months.';
        return (
        <div className="stat-strip stat-cols-4">
          <StatCard label="Total Payroll"    value={totalPayroll.value}    sub={totalPayroll.sub}    icon={Wallet}     tone="purple" />
          <StatCard label="Base Salaries"    value={totalBase.value}       sub={totalBase.sub}       icon={DollarSign} tone="green" hint={itemsHint} />
          <StatCard label="OT Payments"      value={totalOt.value}         sub={totalOt.sub}         icon={Clock}      tone="blue"  hint={itemsHint} />
          <StatCard label="Total Deductions" value={totalDeductions.value} sub={totalDeductions.sub} icon={Coins}      tone="red" />
        </div>
        );
      })()}

      {isSelfPayslipView && currentEmployee && (
        <div className="stat-strip stat-cols-3">
          {/* Base Salary comes from the employee profile (the configured
              terms), not payroll history — the hint says so, so the
              card isn't mistaken for payment activity. Last Payment and
              Total Annual Payroll reflect history and show an em-dash
              (never "$0") when nothing is on file. */}
          <StatCard
            label="Base Salary"
            value={payrollMoney(currentEmployee.baseSalary, currentEmployee.salaryCurrency)}
            icon={DollarSign}
            tone="green"
            hint="Per month · configured on your profile"
          />
          <StatCard
            label="Last Payment"
            value={payrollRecords[0] ? payrollMoney(payrollRecords[0].totalPay, payrollRecords[0].currency) : '—'}
            icon={Wallet}
            tone="purple"
            hint={payrollRecords[0]
              ? format(parseISO(payrollRecords[0].month + '-01'), 'MM/yyyy')
              : 'No payments yet'}
          />
          {(() => {
            const currentYear = String(new Date().getFullYear());
            const annualRecords = payrollRecords.filter(r => r.month?.startsWith(currentYear));
            const total = totalsByCcy(annualRecords, r => r.currency, r => r.totalPay ?? 0);
            return (
              <StatCard
                label="Total Annual Payroll"
                value={annualRecords.length > 0 ? total.value : '—'}
                sub={annualRecords.length > 0 ? total.sub : undefined}
                icon={Coins}
                tone="amber"
                hint={annualRecords.length > 0
                  ? `${currentYear} · ${annualRecords.length} payslip${annualRecords.length === 1 ? '' : 's'}`
                  : `${currentYear} · no payslips`}
              />
            );
          })()}
        </div>
      )}

      {isAdminOrManager && !selectedBatch && (() => {
        const statusCounts: Record<'all' | PayrollBatchStatus, number> = {
          all: periodBatches.length,
          draft: periodBatches.filter(b => b.status === 'draft').length,
          pending: periodBatches.filter(b => b.status === 'pending').length,
          approved: periodBatches.filter(b => b.status === 'approved').length,
          done: periodBatches.filter(b => b.status === 'done').length,
          rejected: periodBatches.filter(b => b.status === 'rejected').length,
        };
        const visibleBatches = batchStatusTab === 'all'
          ? [...periodBatches].sort((a, b) => b.date.localeCompare(a.date))
          : [...periodBatches].filter(b => b.status === batchStatusTab).sort((a, b) => b.date.localeCompare(a.date));
        return (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Package className="h-5 w-5" />
                  Payroll Batches
                  <TooltipProvider delayDuration={120}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={-1}
                          className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                          aria-label="About payrolls"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                        Approved runs are locked — corrections are made in the next run.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </CardTitle>
                {/* Keep the actionable pending hint visible — the
                    static "locked runs" copy moved into the Info
                    tooltip beside the title above. */}
                {statusCounts.pending > 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    Segregation of duties: Manager uploads, Admin approves.{' '}
                    <strong>{statusCounts.pending}</strong> payroll{statusCounts.pending === 1 ? '' : 's'} awaiting approval.
                  </p>
                )}
              </div>
              <Tabs value={batchStatusTab} onValueChange={(v) => setBatchStatusTab(v as typeof batchStatusTab)}>
                <TabsList>
                  <TabsTrigger value="all">
                    All
                    <Badge variant="secondary" className="ml-1.5 h-5 px-1.5 text-[10px]">{statusCounts.all}</Badge>
                  </TabsTrigger>
                  {statusCounts.draft > 0 && (
                    <TabsTrigger value="draft">
                      Draft
                      <Badge variant="outline" className={`ml-1.5 h-5 px-1.5 text-[10px] ${statusBadgeClass('draft')}`}>{statusCounts.draft}</Badge>
                    </TabsTrigger>
                  )}
                  <TabsTrigger value="pending">
                    Pending
                    <Badge variant="outline" className={`ml-1.5 h-5 px-1.5 text-[10px] ${statusBadgeClass('pending')}`}>{statusCounts.pending}</Badge>
                  </TabsTrigger>
                  <TabsTrigger value="approved">
                    Approved
                    <Badge variant="outline" className={`ml-1.5 h-5 px-1.5 text-[10px] ${statusBadgeClass('approved')}`}>{statusCounts.approved}</Badge>
                  </TabsTrigger>
                  <TabsTrigger value="done">
                    Done
                    <Badge variant="outline" className={`ml-1.5 h-5 px-1.5 text-[10px] ${statusBadgeClass('done')}`}>{statusCounts.done}</Badge>
                  </TabsTrigger>
                  {statusCounts.rejected > 0 && (
                    <TabsTrigger value="rejected">
                      Rejected
                      <Badge variant="outline" className={`ml-1.5 h-5 px-1.5 text-[10px] ${statusBadgeClass('rejected')}`}>{statusCounts.rejected}</Badge>
                    </TabsTrigger>
                  )}
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>
          <CardContent>
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead className="text-right">Employees</TableHead>
                  <TableHead className="text-right">Net Salary</TableHead>
                  <TableHead>Audit</TableHead>
                  <TableHead>Author</TableHead>
                  <TableHead>Modifier</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleBatches.length === 0 && (
                  <TableRow>
                    {/* 9 columns: Status, Period, Subject, Employees,
                        Net Salary, Audit, Author, Modifier, Actions.
                        Previously colSpan=7 left two trailing empty
                        cells that rendered as a stripe on the right
                        edge of the empty-state row. */}
                    <TableCell colSpan={9} className="text-center text-sm text-gray-400 py-10">
                      No batches in this status.
                    </TableCell>
                  </TableRow>
                )}
                {visibleBatches.map((batch) => {
                  // Display names come from the backend now (user→employee
                  // resolved on the DTO). The legacy local lookup against
                  // `employees` failed for non-admin actors because
                  // batch.uploadedBy / approvedBy is a USER UUID, not an
                  // employee id — `employees.find()` couldn't match it.
                  const uploaderName = batch.uploadedByName
                    ?? employeesByAnyId.get(batch.uploadedBy)?.name
                    ?? '—';
                  const approverName = batch.approvedByName
                    ?? (batch.approvedBy ? employeesByAnyId.get(batch.approvedBy)?.name : undefined)
                    ?? null;
                  const completerName = batch.completedByName
                    ?? (batch.completedBy ? employeesByAnyId.get(batch.completedBy)?.name : undefined)
                    ?? null;
                  const rejecterName = batch.rejectedByName
                    ?? (batch.rejectedBy ? employeesByAnyId.get(batch.rejectedBy)?.name : undefined)
                    ?? null;
                  const rowTone =
                    batch.status === 'pending'  ? 'bg-yellow-50/40' :
                    batch.status === 'rejected' ? 'bg-red-50/40'    : '';
                  return (
                    <TableRow key={batch.id} className={rowTone}>
                      <TableCell><StatusBadge status={batch.status} /></TableCell>
                      <TableCell>
                        <p className="font-medium text-sm">{batch.monthYear}</p>
                        <p className="text-[11px] text-gray-500">{formatDate(batch.date)} · {batch.type}</p>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <p className="text-sm truncate">{batch.subject}</p>
                        {batch.status === 'rejected' && batch.rejectionReason && (
                          <p className="text-[11px] text-red-700 truncate" title={batch.rejectionReason}>
                            <AlertCircle className="inline h-3 w-3 mr-0.5" />
                            {batch.rejectionReason}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right text-sm">{batch.totalEmployees}</TableCell>
                      <TableCell className="text-right font-semibold text-sm">
                        {payrollMoney(batch.netSalary, batch.currency)}
                      </TableCell>
                      <TableCell className="text-[11px] text-gray-600 leading-snug">
                        <p>📥 {uploaderName} · {formatDateTime(batch.uploadedAt)}</p>
                        {approverName && batch.approvedAt && (
                          <p>✅ {approverName} · {formatDateTime(batch.approvedAt)}</p>
                        )}
                        {completerName && batch.completedAt && (
                          <p>💰 {completerName} · {formatDateTime(batch.completedAt)}</p>
                        )}
                        {rejecterName && batch.rejectedAt && (
                          <p className="text-red-700">❌ {rejecterName} · {formatDateTime(batch.rejectedAt)}</p>
                        )}
                      </TableCell>
                      <TableCell>
                        <AuditCell
                          name={(batch as any).createdByName ?? uploaderName}
                          at={(batch as any).createdAt ?? batch.uploadedAt}
                        />
                      </TableCell>
                      <TableCell>
                        <AuditCell
                          name={(batch as any).updatedByName}
                          at={(batch as any).updatedAt}
                        />
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1 flex-nowrap">
                          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setSelectedBatch(batch)}>
                            <FileText className="h-3.5 w-3.5 mr-1" />
                            View
                          </Button>
                          {canApproveBatch(batch) && (
                            <>
                              <Button
                                size="sm"
                                className="h-7 text-xs bg-green-600 hover:bg-green-700"
                                onClick={() => requestApproval(batch)}
                              >
                                <Check className="h-3.5 w-3.5 mr-1" />
                                Approve
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs text-red-700 border-red-200 hover:bg-red-50"
                                onClick={() => { setRejectTarget(batch); setRejectionReason(''); }}
                              >
                                <XIcon className="h-3.5 w-3.5 mr-1" />
                                Reject
                              </Button>
                            </>
                          )}
                          {canApprove && batch.status === 'pending' && batch.uploadedBy === myUserEmpId && (
                            <Badge variant="outline" className="h-7 text-[10px] text-gray-500" title="You uploaded this — another admin must approve">
                              <Lock className="h-3 w-3 mr-1" />
                              Needs another admin
                            </Badge>
                          )}
                          {canMarkDone(batch) && (
                            <Button
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => setCompleteTarget(batch)}
                            >
                              <Wallet className="h-3.5 w-3.5 mr-1" />
                              Mark Done
                            </Button>
                          )}
                          {batch.status === 'done' && (
                            <Badge variant="outline" className="h-7 text-[10px] text-gray-500" title="Locked — corrections happen in the next run">
                              <Lock className="h-3 w-3 mr-1" />
                              Locked
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
          </CardContent>
        </Card>
        );
      })()}

      {isSelfPayslipView && !selectedBatch && (
        <Card>
          <CardHeader>
            <CardTitle>My Payroll Records</CardTitle>
          </CardHeader>
          <CardContent>
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Month/Year</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead>Payroll Account</TableHead>
                  <TableHead>Currency</TableHead>
                  <TableHead>Net Salary</TableHead>
                  <TableHead>Total Earnings</TableHead>
                  <TableHead>Deductions</TableHead>
                  <TableHead>Modifier</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payrollRecords.length === 0 && (
                  <ListEmpty colSpan={9} noun="payroll records" filtered={selectedYear !== 'all' || selectedMonth !== 'all'} />
                )}
                {payrollRecords.map((record) => (
                  <TableRow key={record.id}>
                    <TableCell>{format(parseISO(record.month + '-01'), 'MM/yyyy')}</TableCell>
                    <TableCell className="text-sm">
                      {(record as { batchSubject?: string }).batchSubject ?? <span className="text-gray-400">—</span>}
                    </TableCell>
                    <TableCell className="text-sm">{record.payrollAccount || '-'}</TableCell>
                    <TableCell>{record.currency}</TableCell>
                    <TableCell className="font-semibold">{payrollMoney(record.totalPay, record.currency)}</TableCell>
                    <TableCell className="text-green-600">{payrollMoney(record.totalEarnings, record.currency)}</TableCell>
                    <TableCell className="text-red-600">{payrollMoney(record.deductions, record.currency)}</TableCell>
                    {/* Who last edited THIS slip. The per-row amount edit and the
                        per-row remark each PATCH a single item, so the batch-level
                        modifier cannot answer it. Same AuditCell as the batch table. */}
                    <TableCell>
                      <AuditCell name={record.updatedByName} at={record.updatedAt} />
                    </TableCell>
                    <TableCell>
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedPayslip(record)}
                          >
                            View Payslip
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl">
                          <DialogHeader>
                            <DialogTitle>Payslip Details</DialogTitle>
                            <DialogDescription>
                              View detailed payslip breakdown
                            </DialogDescription>
                          </DialogHeader>
                          {selectedPayslip && (
                            <PayslipBody
                              payslip={selectedPayslip as unknown as AnyPayslip}
                              employees={employees}
                              earningCategories={earningCategories}
                              deductionCategories={deductionCategories}
                              remark={selectedBatch?.remarks}
                            />
                          )}
                        </DialogContent>
                      </Dialog>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </ListTable>
            {payrollRecords.length === 0 && (
              <div className="text-center py-12">
                <FileText className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                <p className="text-gray-600">No payroll records found</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {selectedBatch && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedBatch(null)}
                >
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Back
                </Button>
                <div>
                  <CardTitle>Payroll Details: {selectedBatch.subject}</CardTitle>
                  <p className="text-sm text-gray-500 mt-1">Month/Year: {selectedBatch.monthYear} | Type: {selectedBatch.type}</p>
                  {/* v-doc-audit-line — creator / last editor under the meta row */}
                  <DocAuditLine createdBy={selectedBatch.createdByName ?? selectedBatch.uploadedByName} updatedBy={selectedBatch.updatedByName} className="mt-1" />
                </div>
              </div>
              <div className="flex items-center gap-2">
                {/* Export Excel — scoped to the batch in view. Uses the
                    same template menu as before (Standard + bank
                    portals), but the payload is this batch's items
                    rather than the page-wide roster. */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Download className="mr-2 h-4 w-4" />
                      Export Excel
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-72">
                    <DropdownMenuLabel>Choose export template</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {PAYROLL_TEMPLATES.map((tpl, i) => {
                      // Insert a group header + separator the first time we
                      // see each group. Keeps the menu layout data-driven so
                      // adding a new group only needs an entry in
                      // PAYROLL_TEMPLATE_GROUP_LABELS.
                      const prevGroup = i > 0 ? PAYROLL_TEMPLATES[i - 1].group : null;
                      const startsGroup = tpl.group !== prevGroup;
                      return (
                        <div key={tpl.id}>
                          {startsGroup && i > 0 && <DropdownMenuSeparator />}
                          {startsGroup && tpl.group !== 'hr' && (
                            <DropdownMenuLabel className="text-xs text-gray-400 font-normal pt-2">
                              {PAYROLL_TEMPLATE_GROUP_LABELS[tpl.group]}
                            </DropdownMenuLabel>
                          )}
                          <DropdownMenuItem
                            className="flex flex-col items-start gap-0.5 py-2"
                            onClick={() => {
                              // Always export THIS batch's rows. In mock
                              // mode batchItems is empty, so fall back to
                              // payrollRecords (which already filters to
                              // selectedBatch when one is set elsewhere).
                              const rows = USE_MOCKS ? payrollRecords : batchItems;
                              exportPayrollToExcel({
                                payrollItems: rows as unknown as typeof payrollRecords,
                                employees,
                                period: selectedBatch.monthYear,
                                template: tpl.id as PayrollTemplate,
                                deptName,
                                // NSSF template needs the live FX rate to
                                // compute the KHR salary column; ignored by
                                // other templates.
                                khrPerUsd: taxSettings?.khrPerUsd,
                              });
                              if (tpl.draft) {
                                toast.warning(
                                  `${tpl.label} (draft) — exported ${rows.length} records from this batch. Verify columns before uploading to the portal.`,
                                );
                              } else {
                                toast.success(`Exported ${rows.length} records from "${selectedBatch.subject}" (${tpl.label})`);
                              }
                            }}
                          >
                            <span className="text-sm font-medium flex items-center gap-1.5">
                              {tpl.label}
                              {tpl.draft && (
                                <span className="text-[10px] uppercase tracking-wide bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded">
                                  draft
                                </span>
                              )}
                            </span>
                            <span className="text-xs text-gray-500">{tpl.description}</span>
                          </DropdownMenuItem>
                        </div>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
                {/* Submit for Approval — draft-only, uploader-only.
                    Backend enforces both; FE just hides the button so
                    the wrong operator doesn't see it. */}
                {selectedBatch.status === 'draft' && canCreate('payroll') &&
                  (selectedBatch.uploadedBy === myUserId || selectedBatch.uploadedBy === myUserEmpId) && (
                  <Button
                    size="sm"
                    className="bg-blue-600 hover:bg-blue-700"
                    onClick={handleSubmitDraft}
                    disabled={submitDraftPending}
                  >
                    <Send className="mr-1.5 h-4 w-4" />
                    {submitDraftPending ? 'Submitting…' : 'Submit for Approval'}
                  </Button>
                )}
                <StatusBadge status={selectedBatch.status} />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="stat-strip stat-cols-4 mb-6">
              <StatCard label="Total Employees" value={`${selectedBatch.totalEmployees} person`}            icon={Package}    tone="purple" />
              <StatCard label="Net Salary"      value={payrollMoney(selectedBatch.netSalary, selectedBatch.currency)}      icon={Wallet}     tone="blue" />
              <StatCard label="Total Earnings"  value={payrollMoney(selectedBatch.totalEarnings, selectedBatch.currency)}  icon={DollarSign} tone="green" />
              <StatCard label="Deductions"      value={payrollMoney(selectedBatch.deductions, selectedBatch.currency)}     icon={Coins}      tone="red" />
            </div>

            {(() => {
              const detailRows = USE_MOCKS ? payrollRecords : batchItems;
              const allIds = detailRows.map(r => r.id);
              // Mail / SMS / Bank Transfer dispatch is only meaningful once
              // a batch is approved. For pending / rejected / done batches we
              // hide the toolbar, selection checkbox, and the three Yes/No
              // columns — the action wouldn't fire anyway and the columns
              // would just confuse admins reviewing a draft.
              const dispatchEnabled = selectedBatch?.status === 'approved';
              const allChecked = allIds.length > 0 && allIds.every(id => selectedRowIds.has(id));
              const someChecked = !allChecked && allIds.some(id => selectedRowIds.has(id));
              const toggleAll = () => {
                if (allChecked) setSelectedRowIds(new Set());
                else setSelectedRowIds(new Set(allIds));
              };
              const toggleOne = (id: string) => {
                const next = new Set(selectedRowIds);
                if (next.has(id)) next.delete(id); else next.add(id);
                setSelectedRowIds(next);
              };

              // Resolve each row to its employee once, via the shared
              // O(1) lookup above instead of an O(employees) .find()
              // per row.
              const empByRowId = new Map<string, Employee | undefined>();
              detailRows.forEach(r => {
                empByRowId.set(r.id, employeesByAnyId.get(r.employeeId));
              });

              // Yes = already dispatched on that channel. Yes rows are
              // excluded from any subsequent bulk send.
              const sentByChannel = { mail: sentMail, sms: sentSms, bank: sentBank, bot: sentBot } as const;
              const setSentByChannel = { mail: setSentMail, sms: setSentSms, bank: setSentBank, bot: setSentBot } as const;

              const dispatch = async (channel: payrollApi.DispatchChannel) => {
                if (selectedRowIds.size === 0) {
                  toast.warning('Tick at least one row first.');
                  return;
                }
                const labels = { mail: 'email', sms: 'SMS', bank: 'bank transfer', bot: 'HR bot' } as const;
                const sentSet = sentByChannel[channel];
                // Skip rows already marked Yes for this channel — never
                // double-send.
                const targets = Array.from(selectedRowIds).filter(id => !sentSet.has(id));
                const alreadySent = selectedRowIds.size - targets.length;
                if (targets.length === 0) {
                  toast.warning(`All ${selectedRowIds.size} selected row${selectedRowIds.size === 1 ? ' is' : 's are'} already sent by ${labels[channel]}.`);
                  return;
                }

                // Mock mode keeps the legacy in-memory behavior — no
                // backend to call against. Live mode persists to the
                // database via POST /payroll/batches/{id}/dispatch so a
                // page reload still shows the green ticks.
                if (USE_MOCKS || !selectedBatch) {
                  setSentByChannel[channel](prev => {
                    const next = new Set(prev);
                    targets.forEach(id => next.add(id));
                    return next;
                  });
                  const note = alreadySent > 0
                    ? ` — ${alreadySent} already sent earlier and skipped.`
                    : '';
                  toast.success(
                    `Queued ${targets.length} payslip${targets.length === 1 ? '' : 's'} for ${labels[channel]}${note}`,
                    { duration: 6000 },
                  );
                  return;
                }

                try {
                  const res = await payrollApi.dispatchBatchItems(selectedBatch.id, channel, targets);
                  // V384 — mail / bot report who could not be reached;
                  // those rows stay unsent.
                  const failed = res.failed ?? [];
                  const failedEmp = new Set(failed.map(f => f.employeeId));
                  const delivered = targets.filter(id => !failedEmp.has(detailRows.find(r => r.id === id)?.employeeId ?? ''));
                  if (failed.length) {
                    toast.error(`${failed.length} payslip${failed.length === 1 ? '' : 's'} not sent by ${labels[channel]}`, {
                      description: failed.slice(0, 5).map(f => `${f.name || 'Employee'} — ${f.reason}`).join(' · ')
                        + (failed.length > 5 ? ` · +${failed.length - 5} more` : ''),
                      duration: 9000,
                    });
                  }
                  // Reflect the server-confirmed dispatched ids in local
                  // state. We mirror only `targets` here — the server
                  // re-applies its own idempotency check, but we already
                  // filtered out already-sent rows above, so targets and
                  // res.dispatched should match in normal flows.
                  setSentByChannel[channel](prev => {
                    const next = new Set(prev);
                    delivered.forEach(id => next.add(id));
                    return next;
                  });
                  const note = alreadySent > 0
                    ? ` — ${alreadySent} already sent earlier and skipped.`
                    : '';
                  if (res.dispatched > 0 || !failed.length) toast.success(
                    `${channel === 'mail' || channel === 'bot' ? 'Sent' : 'Queued'} ${res.dispatched} payslip${res.dispatched === 1 ? '' : 's'} for ${labels[channel]}${note}`,
                    { duration: 6000 },
                  );
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : `Failed to dispatch ${labels[channel]}`);
                }
              };

              // Visual cue for the per-channel sent state. Filled green
              // tick = already dispatched (and locked out of subsequent
              // bulk sends by the dispatch filter at L2238). Hollow gray
              // circle = not sent yet.
              const yesNo = (yes: boolean) =>
                yes
                  ? <CheckCircle className="h-5 w-5 text-green-600 inline" aria-label="Sent" />
                  : <Circle className="h-5 w-5 text-gray-300 inline" aria-label="Not sent" />;

              return (
                <>
                  {!dispatchEnabled && (
                    <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>
                        Payslip delivery (Mail / Bot / SMS / Bank Transfer) becomes available
                        once this batch is <strong>approved</strong>. Current status:&nbsp;
                        <strong>{selectedBatch?.status ?? 'pending'}</strong>.
                      </span>
                    </div>
                  )}
                  {/* Dispatch = POST …/dispatch → payroll:update. */}
                  {dispatchEnabled && canApprove && (
                  <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
                    {selectedRowIds.size > 0 && (
                      <span className="text-gray-500">{selectedRowIds.size} selected</span>
                    )}
                    {(() => {
                      // Count how many selected rows would actually fire on
                      // each channel (selected and not yet sent).
                      const eligibleCount = (sent: Set<string>) =>
                        Array.from(selectedRowIds).filter(id => !sent.has(id)).length;
                      const m = eligibleCount(sentMail);
                      const s = eligibleCount(sentSms);
                      const b = eligibleCount(sentBank);
                      const t = eligibleCount(sentBot);
                      return (
                        <>
                          <Button size="sm" variant="outline" disabled={m === 0} onClick={() => dispatch('mail')}>
                            <Mail className="h-3.5 w-3.5 mr-1.5" />
                            Send by Mail{selectedRowIds.size > 0 ? ` (${m})` : ''}
                          </Button>
                          <Button size="sm" variant="outline" disabled={t === 0} onClick={() => dispatch('bot')}>
                            <Send className="h-3.5 w-3.5 mr-1.5" />
                            Send by Bot{selectedRowIds.size > 0 ? ` (${t})` : ''}
                          </Button>
                          <Button size="sm" variant="outline" disabled={s === 0} onClick={() => dispatch('sms')}>
                            <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
                            Send by SMS{selectedRowIds.size > 0 ? ` (${s})` : ''}
                          </Button>
                          <Button size="sm" variant="outline" disabled={b === 0} onClick={() => dispatch('bank')}>
                            <Landmark className="h-3.5 w-3.5 mr-1.5" />
                            Push Bank Transfer{selectedRowIds.size > 0 ? ` (${b})` : ''}
                          </Button>
                        </>
                      );
                    })()}
                  </div>
                  )}
                  <ListTable>
                    <TableHeader>
                      <TableRow>
                        {dispatchEnabled && (
                          <TableHead className="w-10 text-center">
                            <Checkbox
                              checked={allChecked || (someChecked ? 'indeterminate' : false)}
                              onCheckedChange={toggleAll}
                              disabled={allIds.length === 0}
                              aria-label="Select all rows"
                            />
                          </TableHead>
                        )}
                        <TableHead>Employee</TableHead>
                        <TableHead className="text-center w-[110px]">Payout</TableHead>
                        <TableHead>Position / Department</TableHead>
                        <TableHead>Payroll Account</TableHead>
                        <TableHead className="text-center w-[90px]">Type</TableHead>
                        <TableHead className="text-center w-[80px]">Work Day</TableHead>
                        <TableHead className="text-center w-[80px]">Present</TableHead>
                        <TableHead className="w-[320px]">Remark</TableHead>
                        <TableHead>Net Salary</TableHead>
                        <TableHead>Total Earnings</TableHead>
                        <TableHead>Deductions</TableHead>
                        {dispatchEnabled && <TableHead className="text-center">Mail</TableHead>}
                        {dispatchEnabled && <TableHead className="text-center">Bot</TableHead>}
                        {dispatchEnabled && <TableHead className="text-center">SMS</TableHead>}
                        {dispatchEnabled && <TableHead className="text-center">Bank Transfer</TableHead>}
                        <TableHead>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {batchItemsLoading && detailRows.length === 0 ? (
                        <TableBodySkeletonRows columns={dispatchEnabled ? 15 : 11} />
                      ) : detailRows.length === 0 ? (
                        <ListEmpty colSpan={dispatchEnabled ? 16 : 11} noun="items in this batch" />
                      ) : detailRows.map((record) => {
                    const employee = empByRowId.get(record.id);
                    const dept = deptName(employee?.department);
                    const checked = selectedRowIds.has(record.id);
                    return (
                    <TableRow key={record.id} className={dispatchEnabled && checked ? 'bg-blue-50/40' : undefined}>
                      {dispatchEnabled && (
                        <TableCell className="text-center">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleOne(record.id)}
                            aria-label={`Select ${employee?.name ?? record.employeeId}`}
                          />
                        </TableCell>
                      )}
                      {/* Combined Employee No + Name. empNo never shows the UUID. */}
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-medium text-sm">{employee?.name ?? '—'}</span>
                          <span className="text-[11px] text-gray-500">{employee?.id ?? '—'}</span>
                        </div>
                      </TableCell>
                      {/* Payout Ready (V168) — Yes when the employee has an
                          active PayWay Beneficiary; No otherwise. Drives
                          the operator's go/no-go decision before approving
                          the disbursement step on this batch. */}
                      <TableCell className="text-center">
                        {(() => {
                          // Cash-paid staff (V376) need no beneficiary —
                          // say Cash, not a "No" that reads as a blocker.
                          if (employee?.paymentMethod === 'cash') {
                            return (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-700 ring-1 ring-slate-200"
                                title="Paid in cash — no PayWay beneficiary needed"
                              >
                                Cash
                              </span>
                            );
                          }
                          const ben = record.employeeId ? beneficiaryByEmpId.get(record.employeeId) : null;
                          const ready = ben?.status === 'active';
                          return ready ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-emerald-100 text-emerald-700 ring-1 ring-emerald-200"
                              title={`PayWay beneficiary ${ben?.beneficiaryId ?? ''} — active`}
                            >
                              Yes
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-gray-100 text-gray-600 ring-1 ring-gray-200"
                              title={ben ? `Beneficiary status: ${ben.status}` : 'No PayWay beneficiary registered'}
                            >
                              No
                            </span>
                          );
                        })()}
                      </TableCell>
                      {/* Combined Position + Department. */}
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="text-sm">{employee?.position ?? '—'}</span>
                          <span className="text-[11px] text-gray-500">{dept || '—'}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{record.payrollAccount || '-'}</TableCell>
                      {/* Type — 'Daily' when the row has an explicit
                          workDays override (set via Adjust → Per Day),
                          'Monthly' otherwise. Drives how the base
                          salary was computed on the server. */}
                      <TableCell className="text-center">
                        {(record as PayrollItem).workDays != null ? (
                          <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">Daily</Badge>
                        ) : (
                          <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 text-[10px]">Monthly</Badge>
                        )}
                      </TableCell>
                      {/* Work days — explicit override from the Adjust
                          popup wins; otherwise fall through to the
                          standard for the batch's month calculated
                          from Attendance Settings → Weekend
                          Configuration. Explicit values render bold,
                          calculated defaults gray so HR can tell them
                          apart. */}
                      {(() => {
                        const explicit = (record as PayrollItem).workDays;
                        const standard = calcStandardWorkDays(
                          record.month ?? selectedBatch?.monthYear ?? '',
                          attendanceGeneral.weekendDays,
                          attendanceGeneral.halfDayDays,
                        );
                        const value = explicit != null ? Number(explicit) : standard;
                        return (
                          <TableCell
                            className={`text-center text-sm tabular-nums ${explicit != null ? 'font-medium' : 'text-gray-500'}`}
                            title={explicit != null
                              ? 'Set on this row via Adjust'
                              : `Standard for ${record.month ?? selectedBatch?.monthYear} based on Weekend Configuration`}
                          >
                            {value}
                          </TableCell>
                        );
                      })()}
                      {/* Present — days this employee both clocked in and
                          clocked out during the batch month. Blank map
                          (load failed or still in flight) shows a dash
                          rather than a misleading 0. */}
                      {(() => {
                        const n = record.employeeId ? presentByEmpId.get(record.employeeId) : undefined;
                        return (
                          <TableCell
                            className="text-center text-sm tabular-nums"
                            title="Days with both a check-in and a check-out"
                          >
                            {presentByEmpId.size === 0 ? '—' : (n ?? 0)}
                          </TableCell>
                        );
                      })()}
                      {/* Remark — free-text note on this row. Saves on
                          blur / Enter, and only when the text actually
                          changed, so tabbing through the table doesn't
                          fire a PATCH per row. */}
                      <TableCell className="w-[320px]">
                        <RemarkCell
                          value={(record as PayrollItem).remark ?? ''}
                          disabled={!selectedBatch || USE_MOCKS}
                          onSave={async (text) => {
                            if (!selectedBatch) return;
                            await payrollApi.updateItemRemark(selectedBatch.id, record.id, text);
                            setBatchItems(prev => prev.map(it =>
                              it.id === record.id ? { ...it, remark: text || null } : it));
                          }}
                        />
                      </TableCell>
                      <TableCell className="font-semibold">{payrollMoney(record.totalPay, record.currency ?? selectedBatch?.currency)}</TableCell>
                      <TableCell className="text-green-600">{payrollMoney(record.totalEarnings, record.currency ?? selectedBatch?.currency)}</TableCell>
                      <TableCell className="text-red-600">{payrollMoney(record.deductions, record.currency ?? selectedBatch?.currency)}</TableCell>
                      {dispatchEnabled && <TableCell className="text-center">{yesNo(sentMail.has(record.id))}</TableCell>}
                      {dispatchEnabled && <TableCell className="text-center">{yesNo(sentBot.has(record.id))}</TableCell>}
                      {dispatchEnabled && <TableCell className="text-center">{yesNo(sentSms.has(record.id))}</TableCell>}
                      {dispatchEnabled && <TableCell className="text-center">{yesNo(sentBank.has(record.id))}</TableCell>}
                      <TableCell>
                        {/* Adjust — draft-only. Uploader edits workDays
                            / baseSalary for this row in a small popup.
                            Batch aggregates and total earnings/net
                            recompute server-side on save. */}
                        {selectedBatch?.status === 'draft' && canCreate('payroll') && (selectedBatch.uploadedBy === myUserId || selectedBatch.uploadedBy === myUserEmpId) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 mr-1 text-gray-600 hover:text-gray-900"
                            onClick={() => openAdjustPopup(record)}
                            title="Adjust workdays / base salary for this employee"
                            aria-label="Adjust"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedPayslip(record)}
                            >
                              View
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-2xl">
                            <DialogHeader>
                              <DialogTitle>Payslip Details</DialogTitle>
                              <DialogDescription>
                                View detailed payslip breakdown
                              </DialogDescription>
                            </DialogHeader>
                            {selectedPayslip && (
                              <PayslipBody
                                payslip={selectedPayslip as unknown as AnyPayslip}
                                employees={employees}
                                earningCategories={earningCategories}
                                deductionCategories={deductionCategories}
                                remark={selectedBatch?.remarks}
                              />
                            )}
                          </DialogContent>
                        </Dialog>
                      </TableCell>
                    </TableRow>
                  );
                      })}
                    </TableBody>
                  </ListTable>
                </>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {/* Draft row Adjust dialog (V278) — payment type toggle. Per
          Month leaves the generated base salary alone. Per Day
          prorates the monthly base against workDays / standardDays,
          so an employee who worked 10 of 22 days lands at 10/22 of
          their monthly base with no manual math. */}
      <Dialog open={!!adjustTarget} onOpenChange={(o) => { if (!o) setAdjustTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Adjust workdays</DialogTitle>
            <DialogDescription>
              Switch to "Per Day" when an employee didn't reach the standard
              month (mid-month hire, unpaid leave). Their base salary prorates
              against Attendance Settings → Weekend Configuration; the batch
              totals recalculate on save.
            </DialogDescription>
          </DialogHeader>
          {adjustTarget && (() => {
            const emp = employees.find(
              e => e.id === adjustTarget.employeeId || (e as Employee).apiId === adjustTarget.employeeId,
            );
            const monthlyBase = adjustMonthlyBase(emp, adjustTarget, 0, selectedBatch?.currency);
            const adjMoney = (n: number) => payrollMoney(n, selectedBatch?.currency);
            const std = calcStandardWorkDays(
              adjustTarget.month ?? selectedBatch?.monthYear ?? '',
              attendanceGeneral.weekendDays,
              attendanceGeneral.halfDayDays,
            );
            const wdNum = Number(adjustWorkDays);
            const previewBase = adjustPayType === 'day' && std > 0 && Number.isFinite(wdNum) && wdNum > 0
              ? roundPayrollLine(monthlyBase * wdNum / std, selectedBatch?.currency)
              : monthlyBase;
            return (
              <div className="space-y-4">
                <div className="rounded-md border bg-gray-50 px-3 py-2 text-sm">
                  <div className="font-medium">{emp?.name ?? '—'}</div>
                  <div className="text-xs text-gray-500">{emp?.id ?? '—'} · {adjustTarget.month}</div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Payment type</Label>
                  <div className="flex gap-1 bg-gray-100 rounded-md p-0.5">
                    <button
                      type="button"
                      onClick={() => { setAdjustPayType('month'); setAdjustBaseSalary(String(monthlyBase)); }}
                      className={`flex-1 px-3 py-1.5 text-xs rounded ${adjustPayType === 'month' ? 'bg-white shadow-sm font-medium' : 'text-gray-600 hover:text-gray-900'}`}
                    >
                      Per Month
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustPayType('day')}
                      className={`flex-1 px-3 py-1.5 text-xs rounded ${adjustPayType === 'day' ? 'bg-white shadow-sm font-medium' : 'text-gray-600 hover:text-gray-900'}`}
                    >
                      Per Day
                    </button>
                  </div>
                </div>

                {adjustPayType === 'day' && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="adjust-workdays" className="text-xs">
                        Work days {std > 0 && <span className="text-gray-400">(standard {std})</span>}
                      </Label>
                      <NumericInput
                        id="adjust-workdays"
                        decimals={1}
                        maxInt={2}
                        placeholder="e.g. 10"
                        value={adjustWorkDays}
                        onChange={setAdjustWorkDays}
                      />
                    </div>
                    <div className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900 space-y-0.5">
                      <div>
                        Monthly base: <span className="tabular-nums font-medium">{adjMoney(monthlyBase)}</span>
                      </div>
                      <div>
                        Daily rate: <span className="tabular-nums">{adjMoney(std > 0 ? monthlyBase / std : 0)}</span> · workDays: <span className="tabular-nums">{wdNum || 0}</span>
                      </div>
                      <div className="pt-1 border-t border-blue-200/60">
                        Net pay: <span className="tabular-nums font-semibold">{adjMoney(previewBase)}</span>
                      </div>
                      <div className="text-[10px] text-blue-700/80 pt-0.5">
                        One-shot payout — no allowances, no monthly tax / NSSF applied.
                      </div>
                    </div>
                  </>
                )}

                {adjustPayType === 'month' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="adjust-base" className="text-xs">Base salary (override)</Label>
                    <NumericInput
                      id="adjust-base"
                      value={adjustBaseSalary}
                      onChange={setAdjustBaseSalary}
                    />
                    <p className="text-[11px] text-gray-500">Full-month payment. Leave the value as-generated unless you need a custom base.</p>
                  </div>
                )}
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustTarget(null)} disabled={adjustSaving}>
              Cancel
            </Button>
            <Button onClick={handleSaveAdjust} disabled={adjustSaving}>
              {adjustSaving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approve batch — confirmation */}
      <AlertDialog open={!!approveTarget} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve payroll?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  Once approved, this batch is <strong>locked</strong>. Corrections must be made in the next run via retroactive adjustments.
                </p>
                {approveTarget && (
                  <div className="rounded-md border p-3 bg-gray-50 text-sm space-y-1 text-gray-900">
                    <p><span className="text-gray-500">Payroll:</span> <strong>{approveTarget.subject}</strong></p>
                    <p><span className="text-gray-500">Period:</span> {approveTarget.monthYear} · {approveTarget.type}</p>
                    <p><span className="text-gray-500">Employees:</span> {approveTarget.totalEmployees}</p>
                    <p><span className="text-gray-500">Net Salary:</span> <strong>{payrollMoney(approveTarget.netSalary, approveTarget.currency)}</strong></p>
                    <p><span className="text-gray-500">Uploaded by:</span> {employees.find(e => e.id === approveTarget.uploadedBy || (e as Employee).apiId === approveTarget.uploadedBy)?.name ?? '—'}</p>
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={performApproval} className="bg-green-600 hover:bg-green-700">
              <Check className="h-4 w-4 mr-2" />
              Approve &amp; Lock
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject batch — require a reason */}
      <AlertDialog open={!!rejectTarget} onOpenChange={(o) => { if (!o) { setRejectTarget(null); setRejectionReason(''); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject payroll?</AlertDialogTitle>
            <AlertDialogDescription>
              The batch is marked Rejected and the uploader is notified. They can revise and re-submit as a new run.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-reason">
              Reason <span className="text-red-500">*</span>
            </Label>
            <Textarea
              id="reject-reason"
              rows={3}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="e.g. Bonus amount for dept X is wrong — please re-upload."
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={performReject}
              className="bg-red-600 hover:bg-red-700"
              disabled={!rejectionReason.trim()}
            >
              <XIcon className="h-4 w-4 mr-2" />
              Reject
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Mark Done (payment complete) */}
      <AlertDialog open={!!completeTarget} onOpenChange={(o) => !o && setCompleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark payroll as paid / done?</AlertDialogTitle>
            <AlertDialogDescription>
              Confirm that {completeTarget ? `${completeTarget.totalEmployees} employee${completeTarget.totalEmployees === 1 ? '' : 's'} in ${completeTarget.subject}` : 'this batch'} have received their salary. The bank file should already be processed.
              Marking as Done is permanent and writes an audit entry.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={performMarkDone}>
              <Wallet className="h-4 w-4 mr-2" />
              Mark Done
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payslip detail body — drives line items off the live PayrollCategories
// list so the displayed earnings + deductions exactly match what the admin
// configured. Falls back to the legacy fixed allowance fields when the
// item came from mockPayroll (no `extras` / `deductionsExtras` present).
// ---------------------------------------------------------------------------

type AnyPayslip = {
  id: string;
  /** Owning payroll_batches UUID. Set in adaptBackendItem; absent on
   *  legacy mock rows. Used by PayslipBody to fetch the per-rate OT
   *  breakdown from /api/v1/ot-requests/by-batch/{batchId}. */
  batchId?: string;
  employeeId: string;
  month: string;
  /** Owning batch's subject — set in adaptBackendItem; absent on legacy
   *  mock rows. The PayslipBody header prefers this over the synthesised
   *  "Year YYYY Month MM Salary" fallback. */
  batchSubject?: string;
  baseSalary: number;
  otPay: number;
  totalEarnings: number;
  deductions: number;
  totalPay: number;
  // Backend buckets — present when the item came from getBatchItems().
  extras?: Record<string, number>;
  deductionsExtras?: Record<string, number>;
  // Mock-only legacy fields.
  positionAllowance?: number;
  evaluationAllowance?: number;
  firstSalaryDeduction?: number;
  nssfPension?: number;
  taxOnSalary?: number;
  otherDeductions?: number;
};

/**
 * A single row of the per-rate OT breakdown rendered under "Overtime Pay"
 * on the payslip. Rows are grouped by their effective multiplier so a
 * payslip with mixed weekday / weekend / holiday OT reads as three
 * indented sub-lines instead of one opaque total.
 */
type OtRateGroup = {
  /** Human-readable rate label, e.g. "1.5×" or "2.0×". */
  label: string;
  /** Sort key so groups render in ascending multiplier order. */
  multiplier: number;
  /** Total hours worked at this multiplier. */
  hours: number;
  /** Sum of pay at this multiplier — hourly wage × hours × multiplier. */
  amount: number;
};

/**
 * Group a list of paid OT rows by their effective multiplier and sum
 * hours + pay per group. Uses the tenant's OT rate config when
 * available; falls back to the Cambodian Labour Law baselines
 * (1.5× / 2× / 3× and 1.3× night) so the breakdown still renders even
 * when the settings fetch fails.
 *
 * We ignore night-window composition here — the payslip's aggregate
 * `otPay` is authoritative, and adding night splits would double the
 * complexity for a breakdown that's primarily an "at a glance" aid.
 */
function buildOtRateGroups(
  rows: overtimeApi.OtRequest[],
  baseSalary: number,
  otCfg: settingsApi.OtSettings | null,
): OtRateGroup[] {
  if (!rows.length) return [];
  const nested = (k: keyof settingsApi.OtSettings): number | undefined => {
    if (!otCfg) return undefined;
    const v = (otCfg[k] as Record<string, unknown> | undefined)?.rate;
    return typeof v === 'number' && v > 0 ? v : undefined;
  };
  const weekdayRate = nested('workdayRule') ?? (Number(otCfg?.weekdayRate) || 1.5);
  const weekendRate = nested('weekendRule') ?? (Number(otCfg?.weekendRate) || 2);
  const holidayRate = nested('holidayRule') ?? (Number(otCfg?.holidayRate) || 3);
  const hourlyWage = baseSalary > 0 ? baseSalary / 160 : 0;

  const groups = new Map<number, OtRateGroup>();
  for (const r of rows) {
    const override = r.rateOverride == null ? 0 : Number(r.rateOverride);
    const rate = override > 0
      ? override
      : r.isHoliday ? holidayRate
      : r.isWeekend ? weekendRate
      : weekdayRate;
    const key = Math.round(rate * 10) / 10;
    const g = groups.get(key) ?? { label: `${key.toFixed(1)}×`, multiplier: key, hours: 0, amount: 0 };
    g.hours += Number(r.hours ?? 0);
    g.amount += hourlyWage * Number(r.hours ?? 0) * rate;
    groups.set(key, g);
  }
  return Array.from(groups.values()).sort((a, b) => a.multiplier - b.multiplier);
}

function derivePayslipLines(
  payslip: AnyPayslip,
  earningCategories: PayrollCategory[],
  deductionCategories: PayrollCategory[],
): { earnings: { label: string; amount: number }[]; deductions: { label: string; amount: number }[] } {
  const earnings: { label: string; amount: number }[] = [];
  const deductions: { label: string; amount: number }[] = [];

  // Hard-coded labels for the well-known deduction codes so a payslip
  // renders correctly even when the tenant's payroll_categories list
  // doesn't include that code (e.g. viewing a 2nd Salary payslip while
  // the Upload dialog is set to "One Time Salary" filters `first_salary`
  // out of deductionCategories).
  const FALLBACK_LABELS: Record<string, string> = {
    first_salary: '1st Salary',
    nssf: 'NSSF Pension 2%',
    tax_on_salary: 'Tax on Salary (TOS)',
    tax: 'Tax on Salary (TOS)',
    other: 'Other Deductions',
  };
  const labelFor = (code: string): string => {
    const cat = deductionCategories.find(c => c.code.toLowerCase() === code.toLowerCase());
    if (cat) return cat.label;
    return FALLBACK_LABELS[code.toLowerCase()] ?? code;
  };

  if (payslip.extras) {
    // V43: the canonical earning fields (Basic / Position / Evaluation)
    // no longer have payroll_categories rows — they're standing Employee
    // columns. The generator still writes them under fixed keys in the
    // extras map. We surface those first with hardcoded labels, then
    // walk the remaining configured categories (Bonus, OT, Meal, …).
    //
    // For a "1st Salary" batch the generator emits ONLY a first_salary
    // line at 50% of (basic + position + evaluation); we detect that
    // shape and render just that one item instead of the three.
    const fsVal = Number(payslip.extras['first_salary'] ?? 0);
    const isFirstSalary = fsVal !== 0;
    if (isFirstSalary) {
      earnings.push({ label: '1st Salary', amount: fsVal });
    } else {
      const basicVal = Number(payslip.extras['basic'] ?? payslip.baseSalary ?? 0);
      if (basicVal !== 0) earnings.push({ label: 'Basic Salary',         amount: basicVal });
      const posVal   = Number(payslip.extras['position'] ?? 0);
      if (posVal   !== 0) earnings.push({ label: 'Position Allowance',   amount: posVal });
      const evalVal  = Number(payslip.extras['evaluation'] ?? 0);
      if (evalVal  !== 0) earnings.push({ label: 'Evaluation Allowance', amount: evalVal });
    }
    const seen = new Set(['basic', 'position', 'evaluation', 'first_salary']);
    earningCategories.forEach(c => {
      if (seen.has(c.code.toLowerCase())) return;
      const v = Number(payslip.extras![c.code] ?? 0);
      if (v !== 0) earnings.push({ label: c.label, amount: v });
    });
  } else {
    if (payslip.baseSalary > 0)              earnings.push({ label: 'Basic Salary',         amount: payslip.baseSalary });
    if ((payslip.positionAllowance ?? 0) > 0)   earnings.push({ label: 'Position Allowance',   amount: payslip.positionAllowance! });
    if ((payslip.evaluationAllowance ?? 0) > 0) earnings.push({ label: 'Evaluation Allowance', amount: payslip.evaluationAllowance! });
    if ((payslip.otPay ?? 0) > 0)               earnings.push({ label: 'Overtime Pay',         amount: payslip.otPay });
  }

  if (payslip.deductionsExtras) {
    // Iterate every key present on the payslip (not just the categories
    // visible to the current batchType filter) so 1st Salary / other
    // codes always show up. Fallback labels cover the well-known codes
    // when the tenant's category list is filtered.
    const seenCodes = new Set<string>();
    Object.entries(payslip.deductionsExtras).forEach(([code, raw]) => {
      const v = Number(raw ?? 0);
      if (v === 0) return;
      deductions.push({ label: labelFor(code), amount: v });
      seenCodes.add(code.toLowerCase());
    });
    // Preserve category-list order for the codes that DID map, by
    // sorting the collected lines using the category order when we
    // can find it, then appending unmapped codes in insertion order.
    deductions.sort((a, b) => {
      const ai = deductionCategories.findIndex(c => c.label === a.label);
      const bi = deductionCategories.findIndex(c => c.label === b.label);
      if (ai === -1 && bi === -1) return 0;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
  } else {
    if ((payslip.firstSalaryDeduction ?? 0) > 0) deductions.push({ label: '1st Salary',          amount: payslip.firstSalaryDeduction! });
    if ((payslip.nssfPension ?? 0) > 0)          deductions.push({ label: 'NSSF Pension 2%',     amount: payslip.nssfPension! });
    if ((payslip.taxOnSalary ?? 0) > 0)          deductions.push({ label: 'Tax on Salary (TOS)', amount: payslip.taxOnSalary! });
    if ((payslip.otherDeductions ?? 0) > 0)      deductions.push({ label: 'Other Deductions',    amount: payslip.otherDeductions! });
  }
  return { earnings, deductions };
}

/**
 * Inline remark editor for one payroll row.
 *
 * Local state while typing, committed on blur or Enter — and only when
 * the text actually differs from what was loaded, so tabbing across the
 * table does not fire a PATCH per row. Escape abandons the edit.
 *
 * On failure the cell rolls back to the saved value and surfaces the
 * error, rather than leaving text on screen that was never persisted.
 */
function RemarkCell({
  value, onSave, disabled,
}: {
  value: string;
  onSave: (text: string) => Promise<void>;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);

  // Re-sync when the row's saved value changes underneath us (batch
  // reload, or another edit landing) — but never mid-edit.
  useEffect(() => { setText(value); }, [value]);

  const commit = async () => {
    const next = text.trim();
    if (next === (value ?? '').trim()) return;
    setBusy(true);
    try {
      await onSave(next);
    } catch (e) {
      setText(value);
      toast.error(e instanceof Error ? e.message : 'Failed to save the remark');
    } finally {
      setBusy(false);
    }
  };

  return (
    <input
      type="text"
      value={text}
      disabled={disabled || busy}
      onChange={e => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { setText(value); (e.target as HTMLInputElement).blur(); }
      }}
      maxLength={500}
      placeholder="Add a note…"
      title={text || 'Add a note'}
      className="w-full bg-transparent text-sm px-2 py-1 rounded border border-transparent hover:border-gray-200 focus:border-blue-400 focus:bg-white focus:outline-none disabled:opacity-50"
    />
  );
}

function PayslipBody({
  payslip, employees, earningCategories, deductionCategories, remark,
}: {
  payslip: AnyPayslip;
  employees: Employee[];
  earningCategories: PayrollCategory[];
  deductionCategories: PayrollCategory[];
  /** Batch-level remark. There is no per-payslip remark column, so this
   *  is the same note for everyone in the run. */
  remark?: string | null;
}) {
  // The run's currency: riel / won whole (v-payroll-primary-currency).
  const slipMoney = (n: number | null | undefined) =>
    payrollMoney(n, (payslip as { currency?: string | null }).currency);
  const employee = employees.find(
    e => e.id === payslip.employeeId || (e as Employee).apiId === payslip.employeeId,
  );
  // empNo is the human-readable identifier — never show the raw UUID.
  const empNo = employee?.id ?? '—';
  const empName = employee?.name ?? '—';
  const { earnings, deductions } = derivePayslipLines(payslip, earningCategories, deductionCategories);

  // Per-rate OT breakdown for this employee inside the owning batch.
  // Fetches asynchronously when the dialog opens — the base "Overtime
  // Pay" line always renders (from the payslip's aggregate otPay); the
  // breakdown appears below it once the OT rows land.
  const [otBreakdown, setOtBreakdown] = useState<OtRateGroup[] | null>(null);
  // Cash-count popup. Opens with the payslip's net salary pre-filled so
  // the cashier reads out denominations without retyping the amount.
  const [cashCountOpen, setCashCountOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const empUuid = (employee as Employee | undefined)?.apiId ?? payslip.employeeId;
    if (!payslip.batchId || !empUuid) { setOtBreakdown(null); return; }
    void (async () => {
      try {
        const [rows, otCfg] = await Promise.all([
          overtimeApi.listByBatch(payslip.batchId!, empUuid),
          settingsApi.getOtSettings().catch(() => null),
        ]);
        if (cancelled) return;
        setOtBreakdown(buildOtRateGroups(rows, payslip.baseSalary, otCfg));
      } catch (err) {
        console.warn('Failed to load OT breakdown for payslip', err);
        if (!cancelled) setOtBreakdown([]);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payslip.id, payslip.batchId]);

  return (
    <div className="space-y-6">
      <div className="text-center border-b pb-4">
        <h3 className="font-semibold text-lg mb-4">
          {/* Prefer the batch subject (e.g. "1st Salary of May") so the
              dialog header matches the listing. Fall back to the
              synthesised year/month label for legacy rows that pre-date
              the batchSubject field. */}
          {payslip.batchSubject
            ?? `Year ${format(parseISO(payslip.month + '-01'), 'yyyy')} Month ${format(parseISO(payslip.month + '-01'), 'MM')} Salary`}
        </h3>
        <div className="text-left space-y-1">
          <p className="text-sm">
            <span className="text-gray-600">Employee No.:</span>{' '}
            <span className="font-medium">{empNo}</span>
          </p>
          <p className="text-sm">
            <span className="text-gray-600">Name:</span>{' '}
            <span className="font-medium">{empName}</span>
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold text-gray-600">Earnings</h4>
        <div className="space-y-2">
          {earnings.length === 0 && (
            <p className="text-sm text-gray-400 italic">No earnings recorded.</p>
          )}
          {earnings.flatMap((line, i) => {
            const isOtLine = /overtime|^ot$/i.test(line.label);
            const showBreakdown = isOtLine && otBreakdown && otBreakdown.length > 0;
            // For an OT line with a known breakdown, expand into one row
            // per rate group so each rate's hours × multiplier reads
            // inline with the label (e.g. "OT (2h × 1.5)   $11.01") —
            // matches operators' expectation of seeing the math on the
            // slip instead of a bare aggregate. Falls back to the plain
            // aggregate when the breakdown hasn't loaded yet or the row
            // isn't OT.
            if (showBreakdown) {
              return otBreakdown!.map(g => (
                <div key={`e-${i}-ot-${g.multiplier}`} className="flex justify-between text-sm">
                  <span className="text-gray-700">
                    {line.label} <span className="text-gray-500">({g.hours}h × {g.multiplier.toFixed(1)})</span>
                  </span>
                  <span className="font-medium tabular-nums">{slipMoney(g.amount)}</span>
                </div>
              ));
            }
            return [(
              <div key={`e-${i}-${line.label}`} className="flex justify-between text-sm">
                <span className="text-gray-700">{line.label}</span>
                <span className="font-medium">{slipMoney(line.amount)}</span>
              </div>
            )];
          })}
          <div className="border-t pt-2 flex justify-between font-semibold">
            <span>Total Earnings</span>
            <span>{slipMoney(payslip.totalEarnings)}</span>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold text-gray-600">Deductions</h4>
        <div className="space-y-2">
          {deductions.length === 0 && (
            <p className="text-sm text-gray-400 italic">No deductions recorded.</p>
          )}
          {deductions.map((line, i) => (
            <div key={`d-${i}-${line.label}`} className="flex justify-between text-sm">
              <span className="text-gray-700">{line.label}</span>
              <span className="font-medium">{slipMoney(line.amount)}</span>
            </div>
          ))}
          <div className="border-t pt-2 flex justify-between font-semibold">
            <span>Total Deductions</span>
            <span>{slipMoney(payslip.deductions)}</span>
          </div>
        </div>
      </div>

      <div className="border-t pt-4">
        <div className="flex justify-between items-center">
          <span className="text-lg font-semibold">Net Salary</span>
          <span className="text-2xl font-bold text-blue-600">{slipMoney(payslip.totalPay)}</span>
        </div>
      </div>

      {!!remark?.trim() && (
        <div className="border-t pt-4">
          <p className="text-xs uppercase tracking-wide text-gray-500 mb-1">Remark</p>
          <p className="text-sm text-gray-800 whitespace-pre-wrap">{remark.trim()}</p>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => setCashCountOpen(true)}
          className="flex-1"
          title="Break the net salary into notes"
        >
          <Coins className="mr-2 h-4 w-4" />
          Cash Count
        </Button>
      </div>

      <CashCountDialog
        open={cashCountOpen}
        onOpenChange={setCashCountOpen}
        defaultAmount={payslip.totalPay}
        // A riel / won run counts riel / won notes (v-payroll-primary-currency).
        defaultCurrency={(() => {
          const c = ((payslip as { currency?: string | null }).currency || 'USD').toUpperCase();
          return c === 'KHR' || c === 'KRW' ? c : 'USD';
        })()}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payroll status badge
// ---------------------------------------------------------------------------
function StatusBadge({ status }: { status: PayrollBatchStatus }) {
  const map: Record<PayrollBatchStatus, { label: string; Icon: typeof Clock }> = {
    draft:    { label: 'Draft',    Icon: FileEdit },
    pending:  { label: 'Pending',  Icon: Clock },
    approved: { label: 'Approved', Icon: Check },
    done:     { label: 'Done',     Icon: Wallet },
    rejected: { label: 'Rejected', Icon: XIcon },
  };
  // Colours come from the app-wide palette (utils/statusTones) so the
  // list and the batch detail always agree.
  const { label, Icon } = map[status] ?? { label: String(status), Icon: Circle };
  return (
    <Badge variant="outline" className={`${statusBadgeClass(status)} gap-1`}>
      <Icon className="h-3 w-3" />
      {label}
    </Badge>
  );
}
