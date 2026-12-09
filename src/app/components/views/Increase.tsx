import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import { DateInput } from '../common/DateInput';
import { NumericInput } from '../common/NumericInput';
import { StatCard } from '../common/StatCard';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { AuditCell } from '../common/AuditCell';
import { DocAuditLine } from '../common/DocAuditLine';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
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
import { EmployeeCell } from '../common/EmployeeCell';
import { SearchablePicker } from '../common/SearchablePicker';
import { Checkbox } from '../ui/checkbox';
import { mockIncreases } from '../../data/timeworkData';
import { useAuth } from '../../context/AuthContext';
import { mockEmployees } from '../../data/mockData';
import { SalaryIncrease } from '../../types/timework';
import { Employee } from '../../types/hrms';
import * as increasesApi from '../../api/increases';
import * as employeesApi from '../../api/employees';
import * as contractsApi from '../../api/contracts';
import * as categoriesApi from '../../api/payrollCategories';
import { payrollMoney, payrollMoneyByCurrency, payrollSymbol } from '../../utils/payrollMoney';
import { USE_MOCKS } from '../../api/client';
import { TrendingUp, Plus, User as UserIcon, Search, Settings, Eye, Pencil } from 'lucide-react';
import { statusBadgeClass } from '../../utils/statusTones';
import {
  categoryDefaults, increaseLifecycle, LIFECYCLE_LABEL, type IncreaseLifecycle,
} from '../../utils/payrollAdjust';

/** Lifecycle → shared status palette (mobile: statusTone). */
const LIFECYCLE_TONE: Record<IncreaseLifecycle, string> = {
  active: 'active', scheduled: 'pending', ended: 'closed',
};
import { CategoryCardVisibilityDialog } from '../common/CategoryCardVisibilityDialog';
import * as cardVisibilityApi from '../../api/categoryCardVisibility';
import { format, isWithinInterval, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/I18nContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { loadPayrollCategories } from '../../utils/payrollCategories';
import { PayrollCategory } from '../../types/settings';
import { DropdownSelect } from '../common/DropdownSelect';

// Adapts a backend Employee to the front-end Employee shape used by this view.
// Mirrors the pattern from Employees.tsx / Exception.tsx — `id` holds the
// human-readable empNo and the backend UUID is kept on `apiId`.
function adaptApiEmployee(e: employeesApi.Employee): Employee {
  return {
    id: e.empNo,
    apiId: e.id,
    name: e.name,
    khmerName: e.khmerName ?? undefined,
    email: e.email,
    position: e.position,
    department: e.departmentId ?? '-',
    joinDate: e.joinDate,
    status: (e.status === 'active' ? 'active' : 'inactive') as Employee['status'],
    contactNumber: e.contactNumber ?? '',
    baseSalary: e.baseSalary,
    salaryCurrency: e.salaryCurrency ?? 'USD',
    managerId: e.managerId ?? undefined,
    profileImage: e.profileImage ?? undefined,
    gender: (e.gender === 'male' || e.gender === 'female') ? e.gender : undefined,
    dateOfBirth: e.dateOfBirth ?? undefined,
    placeOfBirth: e.placeOfBirth ?? undefined,
    currentAddress: e.currentAddress ?? undefined,
    nffNo: e.nffNo ?? undefined,
    tid: e.tid ?? undefined,
    contractExpireDate: e.contractExpireDate ?? undefined,
  };
}

// Adapts a backend SalaryIncrease to the front-end SalaryIncrease shape.
// We keep the backend UUID untouched on `employeeId`; render-side lookups
// match on either `.id` (empNo) or `.apiId` (UUID), so we don't depend on the
// employees list having loaded before increases.
function adaptApiIncrease(r: increasesApi.SalaryIncrease): SalaryIncrease {
  // Legacy rows pre-V41 only carry isPercentage; derive unit from it so
  // the Amount/Unit columns render consistently across old + new rows.
  const unit = r.unit ?? (r.isPercentage ? 'percentage' : 'amount');
  return {
    id: r.id,
    employeeId: r.employeeId,
    type: r.type,
    amount: r.amount,
    isPercentage: r.isPercentage ?? false,
    unit,
    effectiveDate: r.effectiveDate,
    recurrence: r.recurrence ?? 'once',
    effectiveUntil: r.effectiveUntil ?? undefined,
    reason: r.reason ?? '',
    approvedBy: r.approvedBy ?? '',
    approvedAt: r.createdAt ?? '',
    // v-doc-audit-line — keep the audit fields; they were dropped here,
    // which left the Author / Modifier columns blank.
    createdAt: r.createdAt ?? null,
    createdByName: r.createdByName ?? null,
    updatedAt: r.updatedAt ?? null,
    updatedByName: r.updatedByName ?? null,
  };
}

const UNIT_LABEL: Record<'amount' | 'percentage' | 'day', string> = {
  amount:     'Fixed Amount',
  percentage: 'Percentage',
  day:        'Day(s)',
};

function formatIncreaseAmount(inc: SalaryIncrease, locale = false, currency?: string | null): string {
  const unit = inc.unit ?? (inc.isPercentage ? 'percentage' : 'amount');
  // A fixed amount is in the employee's own salary currency (riel / won
  // whole); day / percentage keep a plain
  // number since they're not amounts (e.g. "7.5 days", "10%"). The
  // `locale` flag is retained for callers that still pass it but the
  // formatting is now driven by the unit.
  void locale;
  if (unit === 'day')        return `${inc.amount} days`;
  if (unit === 'percentage') return `${inc.amount}%`;
  return payrollMoney(inc.amount, currency);
}

const CATEGORY_COLORS = [
  'bg-green-100 text-green-800 hover:bg-green-100',
  'bg-blue-100 text-blue-800 hover:bg-blue-100',
  'bg-purple-100 text-purple-800 hover:bg-purple-100',
  'bg-emerald-100 text-emerald-800 hover:bg-emerald-100',
  'bg-amber-100 text-amber-800 hover:bg-amber-100',
  'bg-pink-100 text-pink-800 hover:bg-pink-100',
  'bg-indigo-100 text-indigo-800 hover:bg-indigo-100',
  'bg-orange-100 text-orange-800 hover:bg-orange-100',
];

export function Increase() {
  const { t } = useI18n();
  const { formatDate, formatDateTime } = useDateFormat();
  // Permission gates per the matrix in Settings → User Management → Permissions.
  // A role with V-only on 'increase' will hide the Add button and per-row
  // Edit / Delete actions; the page still renders the read-only table.
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd = canCreate('increase');
  const canEdit = canUpdate('increase');
  const canRemove = canDelete('increase');
  void canRemove; // no delete on this page — corrections are new rows or edits
  const [increases, setIncreases] = useState<SalaryIncrease[]>(USE_MOCKS ? mockIncreases : []);
  const [employees, setEmployees] = useState<Employee[]>(USE_MOCKS ? mockEmployees : []);
  /** Map of employee API id → active contract type (V64 vocabulary:
   *  UDC | FDC | Probation | Internship). Drives the picker filter
   *  when Type is seniority_indemnity (UDC only) or fdc_severance
   *  (FDC only) — HR can't accidentally pick a Probation hire for a
   *  UDC-only line item. Empty when no active contract on file. */
  const [contractTypeByEmpId, setContractTypeByEmpId] = useState<Record<string, string>>({});
  /** Companion lookup: employee API id → active contract end date (ISO).
   *  Used by the fdc_severance flow to auto-fill the Effective Date with
   *  the contract's natural expiry — HR can still override. */
  const [contractEndByEmpId, setContractEndByEmpId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<boolean>(!USE_MOCKS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // V154 — per-tenant per-page category card hide-list. Drives the
  // gear-icon dialog AND filters the visible card strip below.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hiddenCategoryCodes, setHiddenCategoryCodes] = useState<Set<string>>(new Set());
  const [detailsTarget, setDetailsTarget] = useState<SalaryIncrease | null>(null);
  // Effective-date range filter (From / To on the filter strip). Was a
  // frozen `useState` with no setter, so the filtering below never ran.
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const dateFilter = { start: dateFrom || null, end: dateTo || null };
  // Header filters — Type picker + free-text search, mirrors the
  // Salary Deduction page so HR uses the same shape on both screens.
  // Search matches against the employee's name / empNo / position and
  // the increase reason; case-insensitive.
  const [typeFilter, setTypeFilter] = useState<string>('all');
  // Lifecycle filter — Active / Scheduled / Ended, as on mobile.
  const [statusFilter, setStatusFilter] = useState<'all' | IncreaseLifecycle>('all');
  /** Set when the dialog edits an existing row (opened from Details);
   *  null = Add. Editing is one row, so the multi-employee list is off. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Create-dialog form state
  const [newEmployeeId, setNewEmployeeId] = useState<string>('');
  // When unit is 'percentage' or 'day' the increase is a formula, not a
  // flat dollar amount — so the same rule (e.g. 7.5 days seniority) applies
  // to multiple employees but resolves to a different cash value per person.
  // The dialog flips the Employee input from a single-picker to a checkbox
  // list and creates one salary_increase row per selected id on submit.
  const [multiEmployeeIds, setMultiEmployeeIds] = useState<string[]>([]);
  const [employeePickerSearch, setEmployeePickerSearch] = useState<string>('');
  const [newType, setNewType] = useState<string>('');
  const [newAmount, setNewAmount] = useState<string>('');
  /** "amount" (dollars), "percentage" (% of base), or "day" (day count).
   *  Drives the unit dropdown and the Amount/Days label flip. */
  const [newUnit, setNewUnit] = useState<'amount' | 'percentage' | 'day'>('amount');
  const [newEffectiveDate, setNewEffectiveDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  // Recurrence: 'once' = single payroll cycle (default; permanent base
  // salary bump for type=basic). 'monthly' = repeats every cycle through
  // newEffectiveUntil (blank = open-ended).
  const [newRecurrence, setNewRecurrence] = useState<'once' | 'monthly'>('once');
  const [newEffectiveUntil, setNewEffectiveUntil] = useState<string>('');
  const [newReason, setNewReason] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const loadIncreases = async () => {
    if (USE_MOCKS) {
      setIncreases([...mockIncreases]);
      return;
    }
    setLoadError(null);
    try {
      // apiJson returns undefined on module-disabled — default to []
      // so we don't crash on `.map`.
      const res = await increasesApi.list({ size: 500 });
      setIncreases((res?.data ?? []).map(adaptApiIncrease));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load salary increases');
    }
  };

  const reloadIncreases = async () => {
    setLoading(true);
    await loadIncreases();
    setLoading(false);
  };

  const loadEmployees = async () => {
    if (USE_MOCKS) {
      setEmployees([...mockEmployees]);
      return;
    }
    try {
      const res = await employeesApi.list({ size: 500 });
      setEmployees((res?.content ?? []).map(adaptApiEmployee));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load employees');
    }
  };

  /** Pulls every active contract and keys their type by employee id.
   *  Used to filter the Add-Increase picker so seniority / FDC severance
   *  line items only target the right contract bucket. Single 1000-row
   *  page is plenty — tenants with > 1000 active contracts can paginate
   *  later. */
  const loadActiveContracts = async () => {
    if (USE_MOCKS) return;
    try {
      const res = await contractsApi.list({ status: 'active', size: 1000 });
      const map: Record<string, string> = {};
      const endMap: Record<string, string> = {};
      for (const c of res.data) {
        if (c.employeeId && c.contractType) map[c.employeeId] = c.contractType;
        if (c.employeeId && c.endDate) endMap[c.employeeId] = c.endDate;
      }
      setContractTypeByEmpId(map);
      setContractEndByEmpId(endMap);
    } catch (err) {
      console.warn('Increase: could not load active contracts for picker filter', err);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await Promise.all([loadIncreases(), loadEmployees(), loadActiveContracts()]);
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setNewEmployeeId('');
    setMultiEmployeeIds([]);
    setEmployeePickerSearch('');
    setNewType('');
    setNewAmount('');
    setNewUnit('amount');
    setNewEffectiveDate(format(new Date(), 'yyyy-MM-dd'));
    setNewRecurrence('once');
    setNewEffectiveUntil('');
    setNewReason('');
  };

  // Multi-target mode: percentage / day-unit increases are formulas, so we
  // let the user fan the rule out across many employees in one submit.
  // Exception: 5% Severance is keyed to a single FDC contract's end date —
  // forcing single-pick keeps the Effective Date aligned with that one
  // contract's expiry. Cambodian Labour Law requires it as a one-off.
  const isFdcSeverance = newType === 'fdc_severance';
  const isMultiTargetMode = !editingId && !isFdcSeverance && (newUnit === 'percentage' || newUnit === 'day');

  /** When the user picks a Type, auto-default the unit + amount from the
   *  category's value_type so day-flavoured categories (seniority_indemnity)
   *  arrive pre-filled with their day count. The user can still override. */
  const handleTypeChange = (code: string) => {
    setNewType(code);
    // 5% Severance is contract-bound + one-off — force recurrence and
    // clear any stale multi-pick selection from a prior type.
    if (code === 'fdc_severance') {
      setNewRecurrence('once');
      setMultiEmployeeIds([]);
    }
    const cat = earningCategories.find((c) => c.code === code);
    if (!cat) return;
    // Unit + default value come from Settings → Payroll Categories (any
    // value type, e.g. 5% Severance → 5%). A value the previous Type
    // filled in is replaced; one HR typed is kept. Same as mobile.
    const next = categoryDefaults(cat);
    const prev = categoryDefaults(earningCategories.find((c) => c.code === newType));
    setNewUnit(next.unit);
    if (next.amount) setNewAmount(next.amount);
    else if (newAmount === prev.amount) setNewAmount('');
  };

  /** Open the dialog on an existing row (Details → Edit). */
  const openEdit = (inc: SalaryIncrease) => {
    setEditingId(inc.id);
    setNewEmployeeId(inc.employeeId);
    setMultiEmployeeIds([]);
    setNewType(inc.type);
    setNewUnit(inc.unit ?? (inc.isPercentage ? 'percentage' : 'amount'));
    setNewAmount(String(inc.amount ?? ''));
    setNewEffectiveDate(inc.effectiveDate);
    setNewRecurrence(inc.recurrence === 'monthly' ? 'monthly' : 'once');
    setNewEffectiveUntil(inc.effectiveUntil ?? '');
    setNewReason(inc.reason ?? '');
    setDetailsTarget(null);
    setDialogOpen(true);
  };

  /** When the user picks the FDC employee on a 5% Severance row, snap
   *  Effective Date to that contract's natural expiry. Skips silently
   *  if the contract has no end date on file — HR enters one manually. */
  useEffect(() => {
    // Not when editing — the saved date wins over the contract's.
    if (!isFdcSeverance || !newEmployeeId || editingId) return;
    const end = contractEndByEmpId[newEmployeeId];
    if (end) setNewEffectiveDate(end);
  }, [isFdcSeverance, newEmployeeId, contractEndByEmpId, editingId]);

  // A fixed amount is in the picked employee's salary currency.
  const newEmpCcy = employees.find(e => ((e as { apiId?: string }).apiId ?? e.id) === newEmployeeId)?.salaryCurrency;

  const handleAddIncrease = async () => {
    // In multi-target mode (% / day) we ignore the single-picker value and
    // require at least one checked employee; otherwise fall back to the
    // single-picker as before.
    const targetIds = isMultiTargetMode
      ? multiEmployeeIds
      : (newEmployeeId ? [newEmployeeId] : []);
    if (targetIds.length === 0) {
      toast.error(isMultiTargetMode
        ? 'Please select at least one employee'
        : 'Please select an employee');
      return;
    }
    if (!newType) {
      toast.error('Please select a type');
      return;
    }
    const amt = parseFloat(newAmount);
    if (Number.isNaN(amt) || amt <= 0) {
      toast.error('Please enter a valid amount');
      return;
    }
    if (!newEffectiveDate) {
      toast.error('Please select an effective date');
      return;
    }
    if (!newReason.trim()) {
      toast.error('Please provide a reason');
      return;
    }

    if (USE_MOCKS) {
      for (const eid of targetIds) {
        const newRec: SalaryIncrease = {
          id: `inc_${Date.now()}_${eid}`,
          employeeId: eid,
          type: newType,
          amount: amt,
          isPercentage: newUnit === 'percentage',
          unit: newUnit,
          effectiveDate: newEffectiveDate,
          recurrence: newRecurrence,
          effectiveUntil: newRecurrence === 'monthly' && newEffectiveUntil ? newEffectiveUntil : undefined,
          reason: newReason.trim(),
          approvedBy: 'system',
          approvedAt: new Date().toISOString(),
        };
        mockIncreases.push(newRec);
      }
      setIncreases([...mockIncreases]);
      toast.success(targetIds.length === 1
        ? 'Salary increase added successfully'
        : `${targetIds.length} salary increases added`);
      resetForm();
      setDialogOpen(false);
      return;
    }

    // Validation: monthly with an end date must end on/after start.
    if (newRecurrence === 'monthly' && newEffectiveUntil && newEffectiveUntil < newEffectiveDate) {
      toast.error('Effective Until must be on or after Effective Date');
      return;
    }

    setSubmitting(true);
    if (editingId) {
      try {
        await increasesApi.update(editingId, {
          employeeId: newEmployeeId,
          type: newType,
          amount: amt,
          isPercentage: newUnit === 'percentage',
          unit: newUnit,
          effectiveDate: newEffectiveDate,
          recurrence: newRecurrence,
          effectiveUntil: newRecurrence === 'monthly' && newEffectiveUntil ? newEffectiveUntil : null,
          reason: newReason.trim(),
        });
        toast.success('Salary increase updated');
        resetForm();
        setDialogOpen(false);
        await loadIncreases();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to update salary increase');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    try {
      // Sequential POSTs — keeps backend write order deterministic and
      // surfaces a per-row failure (e.g. one employee fails a server-side
      // rule) without aborting the whole batch.
      const results = await Promise.allSettled(
        targetIds.map(eid => increasesApi.create({
          employeeId: eid,
          type: newType,
          amount: amt,
          isPercentage: newUnit === 'percentage',
          unit: newUnit,
          effectiveDate: newEffectiveDate,
          recurrence: newRecurrence,
          effectiveUntil: newRecurrence === 'monthly' && newEffectiveUntil ? newEffectiveUntil : null,
          reason: newReason.trim(),
        })),
      );
      const ok = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      if (failed === 0) {
        toast.success(ok === 1
          ? 'Salary increase added successfully'
          : `${ok} salary increases added`);
      } else {
        toast.error(`${failed} of ${results.length} failed — ${ok} added`);
      }
      resetForm();
      setDialogOpen(false);
      await loadIncreases();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add salary increase');
    } finally {
      setSubmitting(false);
    }
  };

  let filteredIncreases = increases;

  // Apply date filter based on effectiveDate
  if (dateFilter.start || dateFilter.end) {
    filteredIncreases = filteredIncreases.filter(inc => {
      const incDate = parseISO(inc.effectiveDate);
      if (dateFilter.start && dateFilter.end) {
        return isWithinInterval(incDate, {
          start: parseISO(dateFilter.start),
          end: parseISO(dateFilter.end),
        });
      } else if (dateFilter.start) {
        return incDate >= parseISO(dateFilter.start);
      } else if (dateFilter.end) {
        return incDate <= parseISO(dateFilter.end);
      }
      return true;
    });
  }
  if (typeFilter !== 'all') {
    filteredIncreases = filteredIncreases.filter(inc => inc.type === typeFilter);
  }
  if (statusFilter !== 'all') {
    filteredIncreases = filteredIncreases.filter(
      inc => increaseLifecycle(inc.effectiveDate, inc.effectiveUntil) === statusFilter,
    );
  }
  // Free-text search matches against the employee (name / empNo /
  // position) and the increase reason. Looked up via the employees
  // list so a stale `inc.employeeId` doesn't drop the row.
  if (searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    filteredIncreases = filteredIncreases.filter(inc => {
      const emp = employees.find(
        e => e.id === inc.employeeId || (e as { apiId?: string }).apiId === inc.employeeId,
      );
      const hay = [
        emp?.name, emp?.id, emp?.position, (emp as { khmerName?: string } | undefined)?.khmerName,
        inc.reason,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  const [categories, setCategories] = useState<PayrollCategory[]>(() => loadPayrollCategories());
  // Codes hidden from the Salary Increase Type dropdown. Position and
  // Evaluation are now standing fields on the Employee record (V42), not
  // raises — putting them here would double-count on the payslip. Basic
  // is excluded the same way: it represents the employee's base salary,
  // not an increase line.
  const HIDDEN_INCREASE_CODES = new Set(['position', 'evaluation']);
  const earningCategories = useMemo(
    () =>
      categories
        .filter((c) => c.kind === 'earning' && c.enabled
          && !HIDDEN_INCREASE_CODES.has(c.code.toLowerCase()))
        .sort((a, b) => a.order - b.order),
    [categories],
  );

  // Live mode: pull the tenant's actual payroll categories from the
  // backend so the Type dropdown reflects what HR configured under
  // Settings → Payroll Categories. Falling back to localStorage (mock
  // seed) leaves the dropdown empty for tenants that never visited that
  // settings page. Mock mode continues to use the localStorage seed.
  useEffect(() => {
    if (USE_MOCKS) {
      const refresh = () => setCategories(loadPayrollCategories());
      window.addEventListener('focus', refresh);
      return () => window.removeEventListener('focus', refresh);
    }
    let cancelled = false;
    const reload = async () => {
      try {
        const rows = await categoriesApi.list();
        if (!cancelled) setCategories(rows as unknown as PayrollCategory[]);
      } catch {
        // Fall through silently — the dropdown just shows whatever is
        // already in state. The toast on the page handles user-visible
        // load errors elsewhere.
      }
    };
    void reload();
    window.addEventListener('focus', reload);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', reload);
    };
  }, []);

  const categoryLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    earningCategories.forEach((c) => m.set(c.code, c.label));
    return m;
  }, [earningCategories]);

  const categoryColorMap = useMemo(() => {
    const m = new Map<string, string>();
    earningCategories.forEach((c, idx) => m.set(c.code, CATEGORY_COLORS[idx % CATEGORY_COLORS.length]));
    return m;
  }, [earningCategories]);

  const getTypeColor = (type: string) =>
    categoryColorMap.get(type) ?? 'bg-gray-100 text-gray-800 hover:bg-gray-100';

  const getTypeLabel = (type: string) => categoryLabelMap.get(type) ?? type;
  // Hint under the Type field — what Settings says this category is.
  const typeHint = categoryDefaults(earningCategories.find((c) => c.code === newType)).hint;

  const increasePagination = usePagination(filteredIncreases, 10);

  useEffect(() => {
    increasePagination.resetPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, typeFilter, statusFilter, searchQuery]);

  const hasActiveFilters = typeFilter !== 'all' || statusFilter !== 'all' || !!searchQuery.trim() || !!dateFrom || !!dateTo;
  const clearFilters = () => {
    setTypeFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
  };

  // V154 — load the per-tenant hide-list for this page. Soft-fail
  // (a 403 from a role without `increase.view` just leaves every
  // card visible, which is the same as default).
  useEffect(() => {
    cardVisibilityApi.getHiddenCodes('increase')
      .then(codes => setHiddenCategoryCodes(new Set(codes)))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{t('page.increase.title')}</h1>
        </div>
        <div className="flex gap-2 items-center shrink-0">
          {/* Card visibility is PUT /payroll-category-card-visibility → increase:update or deduction:update. */}
          {(canEdit || canUpdate('deduction')) && (
            <Button
              variant="outline"
              size="icon"
              title="Page settings"
              aria-label="Page settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
          {(canAdd || canEdit) && <Dialog open={dialogOpen} onOpenChange={(o) => { setDialogOpen(o); if (!o) resetForm(); }}>
          {canAdd && <DialogTrigger asChild>
            <Button onClick={resetForm}>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          </DialogTrigger>}
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingId ? 'Edit Salary Increase' : 'Add Salary Increase'}</DialogTitle>
              <DialogDescription>
                {editingId ? 'Change this increase — it applies from the next payroll.' : 'Record a raise, bonus, or promotion'}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {/* Type first (as on mobile): it decides the unit, the
                  default value and which employees can be picked. */}
              <div className="space-y-2">
                <Label>Type <span className="text-red-500">*</span></Label>
                <Select value={newType || undefined} onValueChange={handleTypeChange}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select type…" />
                  </SelectTrigger>
                  <SelectContent>
                    {!!newType && !earningCategories.some(c => c.code === newType) && (
                      <SelectItem value={newType}>{newType} (inactive)</SelectItem>
                    )}
                    {earningCategories.map((c) => (
                      <SelectItem key={c.id} value={c.code}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!!newType && !!typeHint && <p className="text-xs text-gray-500">{typeHint}</p>}
              </div>
              {isMultiTargetMode ? (
                <div className="space-y-2">
                  <Label>
                    Apply to employees <span className="text-red-500">*</span>
                    <span className="ml-2 text-xs font-normal text-gray-500">
                      ({multiEmployeeIds.length} selected)
                    </span>
                  </Label>
                  <Input
                    placeholder="Search by name, ID, or position…"
                    value={employeePickerSearch}
                    onChange={(e) => setEmployeePickerSearch(e.target.value)}
                    className="h-8"
                  />
                  {(() => {
                    // Contract-type gate: seniority_indemnity is UDC-only
                    // and fdc_severance is FDC-only (Cambodian Labour Law).
                    // Other types accept any active employee.
                    const requiredContractType = newType === 'seniority_indemnity'
                      ? 'UDC'
                      : newType === 'fdc_severance'
                        ? 'FDC'
                        : null;
                    const matchesContract = (emp: Employee) => {
                      if (!requiredContractType) return true;
                      const empApiId = (emp as { apiId?: string }).apiId ?? emp.id;
                      return contractTypeByEmpId[empApiId] === requiredContractType;
                    };
                    const active = employees
                      .filter(e => e.status === 'active')
                      .filter(matchesContract);
                    const q = employeePickerSearch.trim().toLowerCase();
                    const filtered = q
                      ? active.filter(e => `${e.name} ${e.id} ${e.position ?? ''} ${e.khmerName ?? ''}`.toLowerCase().includes(q))
                      : active;
                    const allVisibleIds = filtered.map(e => (e as { apiId?: string }).apiId ?? e.id);
                    const allChecked = filtered.length > 0
                      && allVisibleIds.every(id => multiEmployeeIds.includes(id));
                    return (
                      <div className="border rounded-md max-h-56 overflow-y-auto">
                        <label className="flex items-center gap-2 px-3 py-2 border-b bg-gray-50 cursor-pointer sticky top-0">
                          <Checkbox
                            checked={allChecked}
                            onCheckedChange={(c) => {
                              if (c) {
                                // Union of currently selected + all visible matches.
                                const next = new Set(multiEmployeeIds);
                                allVisibleIds.forEach(id => next.add(id));
                                setMultiEmployeeIds(Array.from(next));
                              } else {
                                // Remove only the currently visible ids — a search
                                // term shouldn't wipe out non-matching selections.
                                setMultiEmployeeIds(multiEmployeeIds.filter(id => !allVisibleIds.includes(id)));
                              }
                            }}
                          />
                          <span className="text-sm font-medium">Select all ({filtered.length})</span>
                        </label>
                        {filtered.length === 0 && (
                          <div className="px-3 py-4 text-sm text-gray-500 text-center">No matches</div>
                        )}
                        {filtered.map(emp => {
                          const val = (emp as { apiId?: string }).apiId ?? emp.id;
                          const checked = multiEmployeeIds.includes(val);
                          return (
                            <label key={val} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer border-b last:border-b-0">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(c) => {
                                  if (c) setMultiEmployeeIds([...multiEmployeeIds, val]);
                                  else   setMultiEmployeeIds(multiEmployeeIds.filter(id => id !== val));
                                }}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="text-sm truncate">{emp.name}</div>
                                <div className="text-xs text-gray-500 truncate">
                                  {emp.id}{emp.position ? ` · ${emp.position}` : ''}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })()}
                  {(newType === 'seniority_indemnity' || newType === 'fdc_severance') && (
                    <p className="text-xs text-amber-700">
                      List shows only employees with an active{' '}
                      <strong>{newType === 'seniority_indemnity' ? 'UDC' : 'FDC'}</strong> contract — Cambodian Labour Law restricts this line to that contract type.
                    </p>
                  )}
                  <p className="text-xs text-gray-500">
                    {newUnit === 'percentage'
                      ? 'A percentage rule applies to each employee\'s own base salary — the dollar value differs per person.'
                      : 'A day-based rule (e.g. seniority indemnity) is computed from each employee\'s daily wage on payroll.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Employee <span className="text-red-500">*</span></Label>
                  {/* Searchable picker — same UX as Manager/Lead and the
                      Member picker. Supports name / empNo / position search. */}
                  <SearchablePicker
                    options={(() => {
                      const requiredContractType = newType === 'seniority_indemnity'
                        ? 'UDC'
                        : newType === 'fdc_severance'
                          ? 'FDC'
                          : null;
                      return employees
                        .filter(e => e.status === 'active' || ((e as { apiId?: string }).apiId ?? e.id) === newEmployeeId)
                        .filter(e => {
                          if (((e as { apiId?: string }).apiId ?? e.id) === newEmployeeId) return true;
                          if (!requiredContractType) return true;
                          const empApiId = (e as { apiId?: string }).apiId ?? e.id;
                          return contractTypeByEmpId[empApiId] === requiredContractType;
                        })
                        .map(emp => {
                          const val = (emp as { apiId?: string }).apiId ?? emp.id;
                          return {
                            value: val,
                            label: emp.name,
                            secondary: `${emp.id} · ${emp.position ?? ''}`,
                            searchKey: `${emp.name} ${emp.id} ${emp.position ?? ''} ${emp.khmerName ?? ''}`,
                          };
                        });
                    })()}
                    value={newEmployeeId}
                    onChange={setNewEmployeeId}
                    placeholder="Select employee…"
                    searchPlaceholder="Search by name, ID, or position…"
                    allowClear={false}
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{newUnit === 'day' ? 'Days' : 'Amount'} <span className="text-red-500">*</span></Label>
                  <NumericInput
                    decimals={2}
                    placeholder={newUnit === 'day' ? '7.5' : '500'}
                    value={newAmount}
                    onChange={setNewAmount}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Unit</Label>
                  <Select value={newUnit} onValueChange={(v) => setNewUnit(v as 'amount' | 'percentage' | 'day')}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="amount">Fixed Amount ({payrollSymbol(newEmpCcy)})</SelectItem>
                      <SelectItem value="percentage">Percentage (%)</SelectItem>
                      <SelectItem value="day">Day(s)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Effective Date <span className="text-red-500">*</span></Label>
                <DateInput
                  value={newEffectiveDate || null}
                  onChange={(v) => setNewEffectiveDate(v ?? '')}
                  clearable={false}
                  className="w-full"
                />
              </div>
              {/* Recurrence — drives whether the row affects only one
                  payroll cycle (default; how Basic permanently bumps the
                  base salary) or repeats each month through Effective
                  Until. The payroll template generator includes recurring
                  rows automatically for every month inside the window. */}
              <div className="space-y-2">
                <Label>Recurrence</Label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setNewRecurrence('once')}
                    className={`flex-1 px-3 py-2 text-sm border rounded-md transition ${
                      newRecurrence === 'once'
                        ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    One-time
                  </button>
                  {!isFdcSeverance && (
                    <button
                      type="button"
                      onClick={() => setNewRecurrence('monthly')}
                      className={`flex-1 px-3 py-2 text-sm border rounded-md transition ${
                        newRecurrence === 'monthly'
                          ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      Repeat Monthly
                    </button>
                  )}
                </div>
                {isFdcSeverance && (
                  <p className="text-xs text-amber-700">
                    5% Severance is paid <strong>once</strong> on the natural expiry of the FDC contract — Effective Date defaults to the contract's end date (you can still change it).
                  </p>
                )}
                {newRecurrence === 'once' && (newType === 'basic' || newType === 'salary' || newType === 'base') && (
                  <p className="text-xs text-blue-700">
                    Basic / salary increases permanently bump the employee's base salary. Apply once.
                  </p>
                )}
                {newRecurrence === 'monthly' && (newType === 'basic' || newType === 'salary' || newType === 'base') && (
                  <p className="text-xs text-amber-700">
                    Note: Monthly recurrence on a base-salary type adds the amount each cycle but does not stack into base salary.
                  </p>
                )}
              </div>
              {newRecurrence === 'monthly' && (
                <div className="space-y-2">
                  <Label>
                    Effective Until <span className="text-xs text-gray-500 font-normal">(blank = open-ended)</span>
                  </Label>
                  <DateInput
                    value={newEffectiveUntil || null}
                    min={newEffectiveDate || undefined}
                    onChange={(v) => setNewEffectiveUntil(v ?? '')}
                    className="w-full"
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label>
                  Reason <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  placeholder="Annual performance review, promotion to senior role, etc."
                  rows={3}
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={submitting}>Cancel</Button>
              <Button onClick={handleAddIncrease} disabled={submitting}>
                {editingId
                  ? (submitting ? 'Saving…' : 'Save Changes')
                  : (submitting ? 'Creating…' : isMultiTargetMode && multiEmployeeIds.length > 1 ? `Create ${multiEmployeeIds.length} Increases` : 'Create Increase')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
        </div>
      </div>

      {/* One summary card per enabled Earning category from Payroll
          Categories settings. Layout mirrors the Attendance page's
          summary strip — compact p-4 body, icon-left + big number right,
          label below. */}
      {earningCategories.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-gray-500">
            No earning categories configured. Add one under{' '}
            <strong>Settings → Payroll Categories</strong> to start
            tracking increases here.
          </CardContent>
        </Card>
      )}
      {loading && increases.length === 0 && earningCategories.length > 0 ? (
        <StatCardsSkeleton cards={Math.min(earningCategories.length, 6)} className="stat-strip stat-cols-5" />
      ) : earningCategories.length > 0 && (
      <div className="stat-strip stat-cols-5">
        {earningCategories
          .filter((cat) => !hiddenCategoryCodes.has(cat.code))
          .map((cat) => {
          const rows  = filteredIncreases.filter((i) => i.type === cat.code);
          const count = rows.length;
          // Flat-amount rows contribute to the dollar total; percentage /
          // day-formula rows can't be summed in one currency, so we show
          // their count below the total instead.
          // Summed per salary currency — dollars and riel never add up.
          const total = payrollMoneyByCurrency(rows
            .filter((i) => (i.unit ?? (i.isPercentage ? 'percentage' : 'amount')) === 'amount')
            .map((i) => ({
              amount: i.amount,
              currency: employees.find(e => e.id === i.employeeId || (e as { apiId?: string }).apiId === i.employeeId)?.salaryCurrency,
            })));
          return (
            <StatCard
              key={cat.id}
              label={cat.label}
              value={count}
              hint={total ? `${total} total in flat-amount rows` : 'No entries yet'}
              icon={TrendingUp}
              tone="green"
            />
          );
        })}
      </div>
      )}

      <Card>
        <CardHeader>
          <div className="filter-strip">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search employee or reason…"
                className="h-9 pl-7 w-64 text-sm"
              />
            </div>
            <DropdownSelect
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by type"
            >
              <option value="all">Type : All</option>
              {earningCategories.map((c) => (
                <option key={c.id} value={c.code}>
                  Type : {c.label}
                </option>
              ))}
            </DropdownSelect>
            <DropdownSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by status"
            >
              <option value="all">Status : All</option>
              <option value="active">Status : Active</option>
              <option value="scheduled">Status : Scheduled</option>
              <option value="ended">Status : Ended</option>
            </DropdownSelect>
            <Label className="text-xs text-gray-500 shrink-0">From</Label>
            <div className="shrink-0"><DateInput value={dateFrom || null} onChange={v => setDateFrom(v ?? '')} max={dateTo || undefined} /></div>
            <Label className="text-xs text-gray-500 shrink-0">To</Label>
            <div className="shrink-0"><DateInput value={dateTo || null} onChange={v => setDateTo(v ?? '')} min={dateFrom || undefined} /></div>
            {hasActiveFilters && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={clearFilters}>
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        {/* Default padding, not p-0 — the bordered scroller needs the
            side gutter to read as an inset panel (see Items). */}
        <CardContent>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="w-[120px]">Type</TableHead>
                <TableHead className="w-[90px]">Unit</TableHead>
                <TableHead className="w-[110px] text-right">Amount</TableHead>
                <TableHead className="w-[130px]">Effective</TableHead>
                <TableHead className="w-[100px]">Status</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="w-[140px]">Approved By</TableHead>
                <TableHead className="w-[160px]">Author</TableHead>
                <TableHead className="w-[160px]">Modifier</TableHead>
                <TableHead className="w-[80px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && increases.length === 0 ? (
                <TableBodySkeletonRows rows={6} columns={11} />
              ) : loadError && increases.length === 0 ? (
                <ListError colSpan={11} message={loadError} onRetry={() => void reloadIncreases()} />
              ) : filteredIncreases.length === 0 && (
                <ListEmpty colSpan={11} noun="salary increases" filtered={hasActiveFilters} />
              )}
              {increasePagination.paginatedItems.map((increase) => {
                const employee = employees.find(
                  (e) => e.id === increase.employeeId || (e as { apiId?: string }).apiId === increase.employeeId,
                );
                const approver = employees.find(
                  (e) => e.id === increase.approvedBy || (e as { apiId?: string }).apiId === increase.approvedBy,
                );
                return (
                  <TableRow
                    key={increase.id}
                    className="hover:bg-gray-50 cursor-pointer"
                    onClick={() => setDetailsTarget(increase)}
                  >
                    <TableCell>
                      <EmployeeCell employee={employee} />
                    </TableCell>
                    <TableCell>
                      <Badge className={getTypeColor(increase.type)}>
                        {getTypeLabel(increase.type)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-gray-700 text-xs">
                      {UNIT_LABEL[increase.unit ?? (increase.isPercentage ? 'percentage' : 'amount')]}
                    </TableCell>
                    <TableCell className="font-semibold text-green-600 text-right">
                      +{formatIncreaseAmount(increase, false, employee?.salaryCurrency)}
                    </TableCell>
                    <TableCell className="text-xs text-gray-600">
                      {formatDate(increase.effectiveDate)}
                      {increase.recurrence === 'monthly' && (
                        <div className="text-[11px] text-gray-400">
                          Monthly → {increase.effectiveUntil ? formatDate(increase.effectiveUntil) : 'Ongoing'}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const lc = increaseLifecycle(increase.effectiveDate, increase.effectiveUntil);
                        return (
                          <Badge variant="outline" className={statusBadgeClass(LIFECYCLE_TONE[lc])}>
                            {LIFECYCLE_LABEL[lc]}
                          </Badge>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-gray-700">{increase.reason}</TableCell>
                    <TableCell className="text-xs text-gray-700">{approver?.name}</TableCell>
                    <TableCell>
                      <AuditCell
                        name={(increase as any).createdByName}
                        at={(increase as any).createdAt}
                      />
                    </TableCell>
                    <TableCell>
                      <AuditCell
                        name={(increase as any).updatedByName}
                        at={(increase as any).updatedAt}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title="View"
                        aria-label="View"
                        onClick={(e) => { e.stopPropagation(); setDetailsTarget(increase); }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </ListTable>

          {/* Card body is p-0 so the table goes edge-to-edge; the
              pagination still needs a little chrome around it. */}
          <Pagination
            currentPage={increasePagination.currentPage}
            totalPages={increasePagination.totalPages}
            onPageChange={increasePagination.goToPage}
            startIndex={increasePagination.startIndex}
            endIndex={increasePagination.endIndex}
            totalItems={increasePagination.totalItems}
          />
        </CardContent>
      </Card>

      {/* View Details */}
      <Dialog open={!!detailsTarget} onOpenChange={(o) => !o && setDetailsTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-green-600" />
              Salary Increase Details
            </DialogTitle>
            <DialogDescription>All fields recorded for this increase. Use Edit to change it.</DialogDescription>
            {/* v-doc-audit-line — creator / last editor under the meta row */}
            {detailsTarget && (
              <DocAuditLine createdBy={detailsTarget.createdByName} updatedBy={detailsTarget.updatedByName} className="mt-1" />
            )}
          </DialogHeader>
          {detailsTarget && (() => {
            const employee = employees.find(
              (e) => e.id === detailsTarget.employeeId || (e as { apiId?: string }).apiId === detailsTarget.employeeId,
            );
            const approver = employees.find(
              (e) => e.id === detailsTarget.approvedBy || (e as { apiId?: string }).apiId === detailsTarget.approvedBy,
            );
            return (
              <div className="space-y-4">
                <div className="p-3 rounded-md border">
                  <EmployeeCell employee={employee} subtitle={employee?.position} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <DetailRow label="Type">
                    <Badge className={getTypeColor(detailsTarget.type)}>{getTypeLabel(detailsTarget.type)}</Badge>
                  </DetailRow>
                  <DetailRow label="Unit">
                    {UNIT_LABEL[detailsTarget.unit ?? (detailsTarget.isPercentage ? 'percentage' : 'amount')]}
                  </DetailRow>
                  <DetailRow label="Amount">
                    <span className="font-semibold text-green-700">
                      +{formatIncreaseAmount(detailsTarget, true, employee?.salaryCurrency)}
                    </span>
                  </DetailRow>
                  <DetailRow label="Effective Date">
                    {formatDate(detailsTarget.effectiveDate)}
                  </DetailRow>
                  <DetailRow label="Approved At">
                    {detailsTarget.approvedAt
                      ? formatDateTime(detailsTarget.approvedAt)
                      : '—'}
                  </DetailRow>
                </div>

                <DetailRow label="Reason" full>
                  <p className="text-sm">{detailsTarget.reason}</p>
                </DetailRow>

                <DetailRow label="Approved By" full>
                  <div className="flex items-center gap-2 text-sm">
                    <UserIcon className="h-3.5 w-3.5 text-gray-400" />
                    <span>{approver?.name ?? detailsTarget.approvedBy}</span>
                    {approver?.email && <span className="text-gray-500 text-xs">· {approver.email}</span>}
                  </div>
                </DetailRow>

                <div className="text-[11px] text-gray-400">Record ID: <code>{detailsTarget.id}</code></div>
              </div>
            );
          })()}
          {/* v-dialog-close-x-only — footer Close RESTORED, deliberately.
              This DialogContent is itself the scroll container (max-h +
              overflow-y-auto) and ui/dialog.tsx positions the X `absolute`,
              so on a body taller than the viewport the X scrolls off the top
              and the dialog has NO visible exit. The X is only redundant while
              it stays reachable; here it does not, so this button IS the exit.
              Drop it again once this dialog uses the pattern Announcements
              already does — `flex flex-col` on DialogContent with an inner
              `overflow-y-auto` body — which stops the FRAME scrolling and pins
              the X for real. */}
          <DialogFooter className="flex gap-2 sm:gap-2">
            {canEdit && detailsTarget && (
              <Button variant="outline" onClick={() => openEdit(detailsTarget)}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit
              </Button>
            )}
            <Button onClick={() => setDetailsTarget(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* V154 — per-page category card visibility, gear-icon launched. */}
      <CategoryCardVisibilityDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        scope="increase"
        categories={earningCategories.map((c) => ({ code: c.code, label: c.label }))}
        onSaved={(codes) => setHiddenCategoryCodes(new Set(codes))}
      />
    </div>
  );
}

function DetailRow({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={`space-y-1 ${full ? 'col-span-2' : ''}`}>
      <Label className="text-[11px] uppercase tracking-wide text-gray-500">{label}</Label>
      <div className="text-sm">{children}</div>
    </div>
  );
}
