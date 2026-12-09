import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { AuditCell } from '../common/AuditCell';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { DateInput } from '../common/DateInput';
import { NumericInput } from '../common/NumericInput';
import { StatCard } from '../common/StatCard';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { useConfirm } from '../../context/ConfirmContext';
import { statusBadgeClass } from '../../utils/statusTones';
import { EmployeeCell } from '../common/EmployeeCell';
import { SearchablePicker } from '../common/SearchablePicker';
import { mockDeductions } from '../../data/timeworkData';
import { mockEmployees } from '../../data/mockData';
import { SalaryDeduction } from '../../types/timework';
import { Employee } from '../../types/hrms';
import * as deductionsApi from '../../api/deductions';
import * as employeesApi from '../../api/employees';
import { USE_MOCKS } from '../../api/client';
import { Minus, Plus, Pencil, Save, X, CheckSquare, Search, Settings, Eye, User as UserIcon } from 'lucide-react';
import { CategoryCardVisibilityDialog } from '../common/CategoryCardVisibilityDialog';
import * as cardVisibilityApi from '../../api/categoryCardVisibility';
import { Checkbox } from '../ui/checkbox';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/I18nContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { payrollMoney, payrollMoneyByCurrency, payrollSymbol } from '../../utils/payrollMoney';
import { loadPayrollCategories } from '../../utils/payrollCategories';
import { PayrollCategory } from '../../types/settings';
import { categoryDefaults } from '../../utils/payrollAdjust';
import { DropdownSelect } from '../common/DropdownSelect';

// Adapts a backend Employee to the front-end Employee shape (mirrors Employees.tsx /
// Exception.tsx). The user-facing `id` carries the human-readable empNo and the
// backend UUID stays on `apiId` for mutating calls.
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

// Narrows backend status (which is already `active | completed | cancelled`) into
// the front-end union. Older mock rows used `stopped` — map those to `cancelled`.
function narrowDeductionStatus(s: string): SalaryDeduction['status'] {
  if (s === 'active' || s === 'completed' || s === 'cancelled') return s;
  if (s === 'stopped') return 'cancelled';
  return 'active';
}

// Adapts a backend SalaryDeduction into the front-end timework shape rendered
// throughout this view. The backend UUID stays on `employeeId`; render-side
// lookups match either `.id` (empNo) or `.apiId` (UUID).
function adaptApiDeduction(d: deductionsApi.SalaryDeduction): SalaryDeduction {
  return {
    id: d.id,
    employeeId: d.employeeId,
    name: d.name,
    type: d.type,
    amount: d.amount,
    isPercentage: d.isPercentage ?? false,
    isRecurring: d.isRecurring ?? false,
    startDate: d.startDate,
    endDate: d.endDate ?? undefined,
    status: narrowDeductionStatus(d.status),
    // v-doc-audit-line — keep the audit fields; they were dropped here,
    // which left the Author / Modifier columns + detail rows blank.
    createdAt: d.createdAt ?? null,
    createdByName: d.createdByName ?? null,
    updatedAt: d.updatedAt ?? null,
    updatedByName: d.updatedByName ?? null,
  };
}

// Rotating palette so newly-added deduction categories still get a distinct badge.
const CATEGORY_COLORS = [
  'bg-red-100 text-red-800 hover:bg-red-100',
  'bg-blue-100 text-blue-800 hover:bg-blue-100',
  'bg-orange-100 text-orange-800 hover:bg-orange-100',
  'bg-purple-100 text-purple-800 hover:bg-purple-100',
  'bg-emerald-100 text-emerald-800 hover:bg-emerald-100',
  'bg-pink-100 text-pink-800 hover:bg-pink-100',
  'bg-amber-100 text-amber-800 hover:bg-amber-100',
  'bg-indigo-100 text-indigo-800 hover:bg-indigo-100',
];

export function Deduction() {
  const { t } = useI18n();
  const { formatDate } = useDateFormat();
  // Permission gates per the matrix in Settings → User Management → Permissions.
  // A role with V-only on 'deduction' will hide every mutating control here.
  const { canCreate, canUpdate } = useAuth();
  const canAdd = canCreate('deduction');
  const canEdit = canUpdate('deduction');
  const [deductions, setDeductions] = useState<SalaryDeduction[]>(USE_MOCKS ? mockDeductions : []);
  const [employees, setEmployees] = useState<Employee[]>(USE_MOCKS ? mockEmployees : []);
  const confirm = useConfirm();
  const [loading, setLoading] = useState<boolean>(!USE_MOCKS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // V154 — per-page category card hide-list. Drives the gear-icon
  // dialog and filters the visible card strip below.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hiddenCategoryCodes, setHiddenCategoryCodes] = useState<Set<string>>(new Set());
  const [editTarget, setEditTarget] = useState<SalaryDeduction | null>(null);
  const [editForm, setEditForm] = useState<SalaryDeduction | null>(null);
  /** Read-only details target — opens the View Details dialog. Matches
   *  the Increase page's pattern: the row carries one View Details
   *  button and Edit / Stop live in the dialog footer. */
  const [detailsTarget, setDetailsTarget] = useState<SalaryDeduction | null>(null);
  /** From / To on the filter strip — matched against each row's
   *  startDate (yyyy-MM-dd strings compare correctly as text). */
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  /** Edit dialog's Amount as typed — NumericInput works on strings. */
  const [editAmountText, setEditAmountText] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SalaryDeduction['status']>('all');
  // Free-text search — matches the employee (name / empNo / position) and
  // the deduction's own name (e.g. "Health insurance"). Mirrors the
  // search box on the Salary Increase page.
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<SalaryDeduction['status']>('active');

  // Add-deduction form state — moved out of the JSX so it can be submitted via
  // the live API. Defaults to the first employee/category when those load.
  const [newEmployeeId, setNewEmployeeId] = useState<string>('');
  const [newType, setNewType] = useState<string>('');
  const [newName, setNewName] = useState<string>('');
  const [newAmount, setNewAmount] = useState<string>('');
  /** "amount" (dollars), "percentage" (% of base), or "day" (day count).
   *  Mirrors the unit picker on Add Salary Increase. Backend persists
   *  the flat boolean via isPercentage; 'day' is currently UI-only
   *  metadata (saved as isPercentage=false on the wire). */
  const [newUnit, setNewUnit] = useState<'amount' | 'percentage' | 'day'>('amount');
  const [newStartDate, setNewStartDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  const [newEndDate, setNewEndDate] = useState<string>('');
  /** Two-state picker on the dialog: 'once' (default — no end date) /
   *  'monthly' (repeats until newEndDate). Maps to isRecurring boolean
   *  on the wire so the backend contract stays unchanged. */
  const [newRecurrence, setNewRecurrence] = useState<'once' | 'monthly'>('once');
  /** When the selected Type is formula-driven (Tax / NSSF / 1st Salary),
   *  HR must opt in via this checkbox before they can enter an Amount.
   *  Unchecked = no manual row is created; the auto-formula stays in
   *  charge. Checked = the entered Amount overrides the formula for the
   *  selected employee while the row is active. */
  const [overrideFormula, setOverrideFormula] = useState<boolean>(false);
  // Multi-target mode: percentage / day-unit deductions are formulas, so
  // we let the user fan the rule out across many employees in one submit.
  const [multiEmployeeIds, setMultiEmployeeIds] = useState<string[]>([]);
  const [employeePickerSearch, setEmployeePickerSearch] = useState<string>('');

  const [categories, setCategories] = useState<PayrollCategory[]>(() => loadPayrollCategories());
  const deductionCategories = useMemo(
    () =>
      categories
        .filter((c) => c.kind === 'deduction' && c.enabled)
        .sort((a, b) => a.order - b.order),
    [categories],
  );

  // Re-sync on focus so changes made in Payroll Categories settings propagate.
  useEffect(() => {
    const refresh = () => setCategories(loadPayrollCategories());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const loadDeductions = async () => {
    if (USE_MOCKS) {
      setDeductions([...mockDeductions]);
      return;
    }
    try {
      // apiJson returns undefined when the tenant has the module
      // disabled (403 ModuleDisabled). Default to empty so the page
      // renders blank instead of crashing on `.map`.
      const res = await deductionsApi.list({ size: 500 });
      setDeductions((res?.data ?? []).map(adaptApiDeduction));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load deductions');
    }
  };

  const reload = async () => {
    setLoading(true);
    await loadDeductions();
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

  // Initial load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await Promise.all([loadDeductions(), loadEmployees()]);
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // No pre-selected employee or type: a deduction silently landing on
  // the first employee in the list was too easy to miss. HR picks both,
  // as on mobile.

  const categoryLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    deductionCategories.forEach((c) => m.set(c.code, c.label));
    return m;
  }, [deductionCategories]);

  const categoryColorMap = useMemo(() => {
    const m = new Map<string, string>();
    deductionCategories.forEach((c, idx) => m.set(c.code, CATEGORY_COLORS[idx % CATEGORY_COLORS.length]));
    return m;
  }, [deductionCategories]);


  const resetAddForm = () => {
    setNewEmployeeId('');
    setMultiEmployeeIds([]);
    setEmployeePickerSearch('');
    setNewType('');
    setNewName('');
    setNewAmount('');
    setNewUnit('amount');
    setNewStartDate(format(new Date(), 'yyyy-MM-dd'));
    setNewEndDate('');
    setNewRecurrence('once');
    setOverrideFormula(false);
  };

  // Deduction codes whose value is owned by the payroll generator's
  // formula, not a number HR types. Selecting one of these types in the
  // dialog locks the Amount/Unit fields by default; HR must explicitly
  // tick "Override formula" to enter a manual number (used for one-off
  // corrections / retroactive adjustments).
  const FORMULA_DRIVEN_TYPES = new Set(['tax', 'nssf', 'first_salary']);
  const isFormulaDrivenType = FORMULA_DRIVEN_TYPES.has(newType.toLowerCase());

  /** Type picked → Name defaults to the category label (until HR types
   *  their own) and Unit + Amount come from Settings → Payroll
   *  Categories. A value the previous Type filled in is replaced; one HR
   *  typed is kept. Same behaviour as the mobile form. */
  const handleTypeChange = (code: string) => {
    const prevCat = deductionCategories.find(c => c.code === newType);
    const cat = deductionCategories.find(c => c.code === code);
    setNewType(code);
    if (!newName.trim() || newName === (prevCat?.label ?? '')) setNewName(cat?.label ?? '');
    if (!cat) return;
    const next = categoryDefaults(cat);
    const prev = categoryDefaults(prevCat);
    setNewUnit(next.unit);
    if (next.amount) setNewAmount(next.amount);
    else if (newAmount === prev.amount) setNewAmount('');
  };
  const typeHint = categoryDefaults(deductionCategories.find(c => c.code === newType)).hint;
  // Clear the override flag whenever HR switches to a different Type,
  // so a previous override doesn't silently survive a Type change.
  useEffect(() => {
    setOverrideFormula(false);
  }, [newType]);

  // Multi-target mode: percentage / day-unit deductions are formulas, so
  // we let the user fan the rule out across many employees in one submit.
  // Formula-driven Types (Tax / NSSF / 1st Salary) always edit a fixed
  // dollar override per employee, so we suppress the multi-employee
  // checkbox-list UI for those — overrides for many employees with one
  // number rarely make sense (each person's tax differs).
  const isMultiTargetMode = !isFormulaDrivenType
    && (newUnit === 'percentage' || newUnit === 'day');

  // A fixed amount is in the employee's own salary currency.
  const ccyOfEmployee = (id: string | undefined) =>
    id ? employees.find(e => e.id === id || e.apiId === id)?.salaryCurrency : undefined;
  const newEmpCcy = ccyOfEmployee(newEmployeeId);
  const editEmpCcy = ccyOfEmployee(editForm?.employeeId);

  const handleAddDeduction = async () => {
    // In multi-target mode (% / day) we ignore the single-picker value
    // and require at least one checked employee; otherwise fall back to
    // the single-picker as before.
    const targetIds = isMultiTargetMode
      ? multiEmployeeIds
      : (newEmployeeId ? [newEmployeeId] : []);
    if (targetIds.length === 0) {
      toast.error(isMultiTargetMode ? 'Please select at least one employee' : 'Please pick an employee');
      return;
    }
    if (!newType) { toast.error('Please pick a deduction type'); return; }
    // Tax / NSSF / 1st Salary: the payroll generator owns the value.
    // Block the submit unless HR explicitly checked "Override formula"
    // so a routine click on a formula-driven Type can't silently create
    // a stale manual row that overrides the auto-computation forever.
    if (isFormulaDrivenType && !overrideFormula) {
      toast.error('This type is computed automatically. Tick "Override formula" to enter a manual amount.');
      return;
    }
    if (!newName.trim()) { toast.error('Name is required'); return; }
    const amt = parseFloat(newAmount);
    if (!Number.isFinite(amt) || amt < 0) { toast.error('Amount must be ≥ 0'); return; }
    if (!newStartDate) { toast.error('Start date is required'); return; }
    if (newRecurrence === 'monthly' && newEndDate && newEndDate < newStartDate) {
      toast.error('End Date must be on or after Start Date');
      return;
    }

    const isPercentage = newUnit === 'percentage';
    const isRecurring  = newRecurrence === 'monthly';
    // Resolve every target to its backend UUID (apiId) once. The dropdown
    // stores apiId in live mode, but fall back to empNo for safety.
    const resolveBackendId = (idFromForm: string) => {
      const emp = employees.find(e => (e.apiId ?? e.id) === idFromForm || e.id === idFromForm);
      return emp?.apiId ?? emp?.id ?? idFromForm;
    };

    if (USE_MOCKS) {
      for (const tid of targetIds) {
        const emp = employees.find(e => e.id === tid || e.apiId === tid);
        const newRow: SalaryDeduction = {
          id: `ded_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          employeeId: emp?.id ?? tid,
          name: newName.trim(),
          type: newType,
          amount: amt,
          isPercentage,
          isRecurring,
          startDate: newStartDate,
          endDate: newEndDate || undefined,
          status: 'active',
        };
        setDeductions(prev => [newRow, ...prev]);
      }
      toast.success(targetIds.length === 1
        ? 'Deduction added successfully'
        : `${targetIds.length} deductions added`);
      setDialogOpen(false);
      resetAddForm();
      return;
    }

    try {
      // Sequential per-row dispatch via Promise.allSettled so one failure
      // doesn't drop the rest — same pattern as the Increase form's
      // fan-out submit.
      const results = await Promise.allSettled(
        targetIds.map(tid => deductionsApi.create({
          employeeId: resolveBackendId(tid),
          name: newName.trim(),
          type: newType,
          amount: amt,
          isPercentage,
          isRecurring,
          startDate: newStartDate,
          endDate: isRecurring && newEndDate ? newEndDate : null,
        })),
      );
      const ok = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      if (failed === 0) {
        toast.success(ok === 1
          ? 'Deduction added successfully'
          : `${ok} deductions added`);
      } else {
        toast.error(`${failed} of ${results.length} failed — ${ok} added`);
      }
      setDialogOpen(false);
      resetAddForm();
      await loadDeductions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add deduction');
    }
  };

  let filteredDeductions = deductions;

  // From / To filter on startDate. Both sides are yyyy-MM-dd, so a plain
  // string compare is exact and avoids any timezone shift.
  if (dateFrom || dateTo) {
    filteredDeductions = filteredDeductions.filter(ded => {
      const d = (ded.startDate ?? '').slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });
  }

  // Type + Status filters
  if (typeFilter !== 'all') {
    filteredDeductions = filteredDeductions.filter(d => d.type === typeFilter);
  }
  if (statusFilter !== 'all') {
    filteredDeductions = filteredDeductions.filter(d => d.status === statusFilter);
  }
  if (searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    filteredDeductions = filteredDeductions.filter(d => {
      const emp = employees.find(e => e.id === d.employeeId || e.apiId === d.employeeId);
      const hay = [
        emp?.name, emp?.id, emp?.position, (emp as { khmerName?: string } | undefined)?.khmerName,
        d.name,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  const getTypeColor = (type: string) =>
    categoryColorMap.get(type) ?? 'bg-gray-100 text-gray-800 hover:bg-gray-100';

  const getTypeLabel = (type: string) => categoryLabelMap.get(type) ?? type;

  const deductionsPagination = usePagination(filteredDeductions, 10);

  useEffect(() => {
    deductionsPagination.resetPage();
    setSelectedIds(new Set());
  }, [dateFrom, dateTo, typeFilter, statusFilter, searchQuery]);

  // V154 — load per-tenant hide-list. Soft-fail leaves all cards
  // visible (the default-shown contract).
  useEffect(() => {
    cardVisibilityApi.getHiddenCodes('deduction')
      .then(codes => setHiddenCategoryCodes(new Set(codes)))
      .catch(() => {});
  }, []);

  const visibleIds = deductionsPagination.paginatedItems.map(d => d.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
  const someVisibleSelected = visibleIds.some(id => selectedIds.has(id)) && !allVisibleSelected;

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) {
        visibleIds.forEach(id => next.add(id));
      } else {
        visibleIds.forEach(id => next.delete(id));
      }
      return next;
    });
  };

  const toggleRowSelection = (id: string, checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });
  };

  const handleBulkUpdateStatus = async () => {
    if (selectedIds.size === 0) return;
    if (bulkStatus === 'cancelled') {
      const n = selectedIds.size;
      const ok = await confirm({
        title: `Cancel ${n} deduction${n > 1 ? 's' : ''}?`,
        message: 'Cancelled deductions stop applying to payroll.',
        confirmLabel: 'Cancel deductions',
        cancelLabel: 'Keep',
        variant: 'destructive',
      });
      if (!ok) return;
    }
    if (USE_MOCKS) {
      setDeductions(prev => prev.map(d => (selectedIds.has(d.id) ? { ...d, status: bulkStatus } : d)));
      toast.success(`Updated ${selectedIds.size} deduction(s) to ${bulkStatus}`);
      setSelectedIds(new Set());
      return;
    }
    try {
      const ids = Array.from(selectedIds);
      // Single round-trip via the bulk-status endpoint.
      await deductionsApi.setStatus(ids, bulkStatus);
      toast.success(`Updated ${ids.length} deduction(s) to ${bulkStatus}`);
      setSelectedIds(new Set());
      await loadDeductions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update deductions');
    }
  };

  const clearFilters = () => {
    setTypeFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters = typeFilter !== 'all' || statusFilter !== 'all' || !!searchQuery
    || !!dateFrom || !!dateTo;

  const handleStop = async (target: SalaryDeduction) => {
    const ok = await confirm({
      title: 'Stop this deduction?',
      message: `"${target.name}" will be cancelled and no longer apply to payroll.`,
      confirmLabel: 'Stop',
      variant: 'destructive',
    });
    if (!ok) return;
    if (USE_MOCKS) {
      setDeductions(prev => prev.map(d => d.id === target.id ? { ...d, status: 'cancelled' } : d));
      toast.success(`Stopped "${target.name}"`);
      setDetailsTarget(null);
      return;
    }
    try {
      await deductionsApi.setStatus(target.id, 'cancelled');
      toast.success(`Stopped "${target.name}"`);
      setDetailsTarget(null);
      await loadDeductions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to stop deduction');
    }
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{t('page.deduction.title')}</h1>
        </div>
        <div className="flex gap-2 items-center shrink-0">
          {/* Card visibility is PUT /payroll-category-card-visibility → increase:update or deduction:update. */}
          {(canUpdate('increase') || canEdit) && (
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
          {canAdd && <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Salary Deduction</DialogTitle>
              <DialogDescription>Configure a new salary deduction for an employee</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {/* Type first (as on mobile): it decides Name, Unit, the
                  default amount and whether the formula notice shows. */}
              <div className="space-y-2">
                <Label>Deduction Type <span className="text-red-500">*</span></Label>
                <Select value={newType || undefined} onValueChange={handleTypeChange}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select type…" />
                  </SelectTrigger>
                  <SelectContent>
                    {deductionCategories.map((c) => (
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
                    const active = employees.filter(e => e.status === 'active');
                    const q = employeePickerSearch.trim().toLowerCase();
                    const filtered = q
                      ? active.filter(e => `${e.name} ${e.id} ${e.position ?? ''} ${e.khmerName ?? ''}`.toLowerCase().includes(q))
                      : active;
                    const allVisibleIds = filtered.map(e => e.apiId ?? e.id);
                    const allChecked = filtered.length > 0
                      && allVisibleIds.every(id => multiEmployeeIds.includes(id));
                    return (
                      <div className="border rounded-md max-h-56 overflow-y-auto">
                        <label className="flex items-center gap-2 px-3 py-2 border-b bg-gray-50 cursor-pointer sticky top-0">
                          <Checkbox
                            checked={allChecked}
                            onCheckedChange={(c) => {
                              if (c) {
                                const next = new Set(multiEmployeeIds);
                                allVisibleIds.forEach(id => next.add(id));
                                setMultiEmployeeIds(Array.from(next));
                              } else {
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
                          const val = emp.apiId ?? emp.id;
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
                  <p className="text-xs text-gray-500">
                    {newUnit === 'percentage'
                      ? 'A percentage rule applies to each employee\'s own base salary — the dollar value differs per person.'
                      : 'A day-based rule is computed from each employee\'s daily wage on payroll.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Employee <span className="text-red-500">*</span></Label>
                  {/* Same searchable picker as Salary Increase / Manager-Lead.
                      Inactive employees are filtered out of the list. */}
                  <SearchablePicker
                    options={employees
                      .filter(e => e.status === 'active')
                      .map(emp => {
                        const val = emp.apiId ?? emp.id;
                        return {
                          value: val,
                          label: emp.name,
                          secondary: `${emp.id} · ${emp.position ?? ''}`,
                          searchKey: `${emp.name} ${emp.id} ${emp.position ?? ''} ${emp.khmerName ?? ''}`,
                        };
                      })}
                    value={newEmployeeId}
                    onChange={setNewEmployeeId}
                    placeholder="Select employee…"
                    searchPlaceholder="Search by name, ID, or position…"
                    allowClear={false}
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label>Name <span className="text-red-500">*</span></Label>
                <Input
                  placeholder="e.g., Health Insurance"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              {/* Formula-driven types (Tax / NSSF / 1st Salary) are owned
                  by the payroll generator. Surface an info notice +
                  "Override formula" opt-in instead of the free Amount/Unit
                  pair so HR can't quietly enter "100%" on a Type=Tax row. */}
              {isFormulaDrivenType && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 space-y-2">
                  <p className="text-xs text-amber-900">
                    <strong>{deductionCategories.find(c => c.code === newType)?.label}</strong> is
                    computed automatically by the payroll generator from
                    the configured rules. You don't normally need to add
                    a manual row for routine payroll.
                  </p>
                  <label className="flex items-center gap-2 text-xs text-amber-900 cursor-pointer">
                    <Checkbox
                      checked={overrideFormula}
                      onCheckedChange={(c) => setOverrideFormula(!!c)}
                    />
                    <span>Override formula for this employee (one-off correction)</span>
                  </label>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{newUnit === 'day' ? 'Days' : 'Amount'} <span className="text-red-500">*</span></Label>
                  <NumericInput
                    decimals={2}
                    placeholder={newUnit === 'day' ? '7.5' : '100'}
                    value={newAmount}
                    onChange={setNewAmount}
                    disabled={isFormulaDrivenType && !overrideFormula}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Unit</Label>
                  <Select
                    value={isFormulaDrivenType ? 'amount' : newUnit}
                    onValueChange={(v) => setNewUnit(v as 'amount' | 'percentage' | 'day')}
                    disabled={isFormulaDrivenType}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="amount">Fixed Amount ({payrollSymbol(newEmpCcy)})</SelectItem>
                      <SelectItem value="percentage">Percentage (%)</SelectItem>
                      <SelectItem value="day">Day(s)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Start Date <span className="text-red-500">*</span></Label>
                <DateInput
                  value={newStartDate || null}
                  onChange={(v) => setNewStartDate(v ?? '')}
                />
              </div>
              {/* Recurrence picker — same two-button UX as Add Salary
                  Increase. 'monthly' enables the End Date below; 'once'
                  hides it and persists as a single-cycle row. */}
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
                </div>
              </div>
              {newRecurrence === 'monthly' && (
                <div className="space-y-2">
                  <Label>
                    End Date <span className="text-xs text-gray-500 font-normal">(blank = open-ended)</span>
                  </Label>
                  <DateInput
                    value={newEndDate || null}
                    min={newStartDate || undefined}
                    onChange={(v) => setNewEndDate(v ?? '')}
                  />
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button onClick={handleAddDeduction}>
                {isMultiTargetMode && multiEmployeeIds.length > 1 ? `Create ${multiEmployeeIds.length} Deductions` : 'Create Deduction'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
        </div>
      </div>

      {/* One summary card per enabled Deduction category from Payroll
          Categories settings. Counts only currently-active rows.
          Layout matches the Attendance summary strip. */}
      {deductionCategories.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-gray-500">
            No deduction categories configured. Add one under{' '}
            <strong>Settings → Payroll Categories</strong> to start
            tracking deductions here.
          </CardContent>
        </Card>
      )}
      {loading && deductions.length === 0 && deductionCategories.length > 0 ? (
        <StatCardsSkeleton cards={Math.min(deductionCategories.length, 6)} className="stat-strip stat-cols-5" />
      ) : deductionCategories.length > 0 && (
      <div className="stat-strip stat-cols-5">
        {deductionCategories
          .filter((cat) => !hiddenCategoryCodes.has(cat.code))
          .map((cat) => {
          const rows  = filteredDeductions.filter((d) => d.type === cat.code && d.status === 'active');
          const count = rows.length;
          // Only flat-amount rows can be summed in dollars. Percentage
          // rows are deferred to payroll-run-time (per-employee base).
          // Summed per salary currency — dollars and riel never add up.
          const total = payrollMoneyByCurrency(rows
            .filter((d) => !d.isPercentage)
            .map((d) => ({
              amount: d.amount,
              currency: employees.find(e => e.id === d.employeeId || e.apiId === d.employeeId)?.salaryCurrency,
            })));
          return (
            <StatCard
              key={cat.id}
              label={cat.label}
              value={count}
              hint={total ? `${total}/mo in active flat-amount rows` : 'No active rows'}
              icon={Minus}
              tone="red"
            />
          );
        })}
      </div>
      )}

      {/* Bulk-action toolbar floats above the Card when rows are
          selected. Lives outside the Card now that the CardHeader is
          gone — keeps the table tight without losing the capability. */}
      {selectedIds.size > 0 && (
        <div className="flex items-center justify-end">
          <div className="flex items-center gap-2 rounded-md border bg-blue-50 px-3 py-1.5">
            <CheckSquare className="h-4 w-4 text-blue-600" />
            <span className="text-sm font-medium text-blue-900">
              {selectedIds.size} selected
            </span>
            {/* POST /salary-deductions/bulk-status → deduction:update. */}
            {canEdit && (
            <>
            <DropdownSelect
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as SalaryDeduction['status'])}
              className="h-8 px-2 border rounded-md text-sm bg-white"
            >
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </DropdownSelect>
            <Button size="sm" onClick={handleBulkUpdateStatus}>
              Update {selectedIds.size} row{selectedIds.size > 1 ? 's' : ''}
            </Button>
            </>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds(new Set())}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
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
                placeholder="Search employee or name…"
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
              {deductionCategories.map((c) => (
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
              <option value="completed">Status : Completed</option>
              <option value="cancelled">Status : Cancelled</option>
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
                <TableHead className="w-10">
                  <Checkbox
                    checked={allVisibleSelected ? true : someVisibleSelected ? 'indeterminate' : false}
                    onCheckedChange={(v) => toggleSelectAllVisible(v === true)}
                    aria-label="Select all visible"
                  />
                </TableHead>
                <TableHead>Employee</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="w-[120px]">Type</TableHead>
                <TableHead className="w-[110px] text-right">Amount</TableHead>
                <TableHead className="w-[110px]">Start</TableHead>
                <TableHead className="w-[110px]">End</TableHead>
                <TableHead className="w-[110px]">Status</TableHead>
                <TableHead className="w-[160px]">Author</TableHead>
                <TableHead className="w-[160px]">Modifier</TableHead>
                <TableHead className="w-[80px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && deductions.length === 0 ? (
                <TableBodySkeletonRows rows={6} columns={11} />
              ) : loadError && deductions.length === 0 ? (
                <ListError colSpan={11} message={loadError} onRetry={() => void reload()} />
              ) : filteredDeductions.length === 0 ? (
                <ListEmpty colSpan={11} noun="deductions" filtered={hasActiveFilters} />
              ) : null}
              {deductionsPagination.paginatedItems.map((deduction) => {
                const employee = employees.find(
                  (e) => e.id === deduction.employeeId || e.apiId === deduction.employeeId,
                );
                const isSelected = selectedIds.has(deduction.id);
                return (
                  <TableRow
                    key={deduction.id}
                    data-state={isSelected ? 'selected' : undefined}
                    className="hover:bg-gray-50 cursor-pointer"
                    onClick={() => setDetailsTarget(deduction)}
                  >
                    {/* Checkbox cell needs stopPropagation so a tick
                        toggles selection without firing the row click. */}
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={(v) => toggleRowSelection(deduction.id, v === true)}
                        aria-label={`Select ${deduction.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <EmployeeCell employee={employee} />
                    </TableCell>
                    <TableCell className="text-sm">{deduction.name}</TableCell>
                    <TableCell>
                      <Badge className={getTypeColor(deduction.type)}>
                        {getTypeLabel(deduction.type)}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-semibold text-red-600 text-right">
                      {deduction.isPercentage ? `${deduction.amount}%` : payrollMoney(deduction.amount, employee?.salaryCurrency)}
                    </TableCell>
                    <TableCell className="text-xs text-gray-600">{formatDate(deduction.startDate)}</TableCell>
                    <TableCell className="text-xs text-gray-600">
                      {deduction.endDate ? formatDate(deduction.endDate) : 'Ongoing'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`capitalize ${statusBadgeClass(deduction.status)}`}>
                        {deduction.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <AuditCell
                        name={(deduction as any).createdByName}
                        at={(deduction as any).createdAt}
                      />
                    </TableCell>
                    <TableCell>
                      <AuditCell
                        name={(deduction as any).updatedByName}
                        at={(deduction as any).updatedAt}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title="View details"
                        aria-label="View details"
                        onClick={(e) => { e.stopPropagation(); setDetailsTarget(deduction); }}
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </ListTable>
          <Pagination
          currentPage={deductionsPagination.currentPage}
          totalPages={deductionsPagination.totalPages}
          onPageChange={deductionsPagination.goToPage}
          startIndex={deductionsPagination.startIndex}
          endIndex={deductionsPagination.endIndex}
          totalItems={deductionsPagination.totalItems}
        />

        </CardContent>
      </Card>

      {/* View Details — mirrors the Increase page's read-only dialog.
          Edit / Stop live in the footer so the row stays clean. */}
      <Dialog open={!!detailsTarget} onOpenChange={(o) => !o && setDetailsTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Minus className="h-5 w-5" />
              Deduction Details
            </DialogTitle>
            <DialogDescription>
              All fields recorded for this deduction. Use Edit to change,
              Stop to cancel it.
            </DialogDescription>
          </DialogHeader>
          {detailsTarget && (() => {
            const employee = employees.find(
              (e) => e.id === detailsTarget.employeeId || e.apiId === detailsTarget.employeeId,
            );
            return (
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <DetailRow label="Employee" full>
                  <div className="flex items-center gap-2">
                    <UserIcon className="h-3.5 w-3.5 text-gray-400" />
                    <span className="text-sm font-medium">{employee?.name ?? '—'}</span>
                    {/* The front-end Employee keeps the human empNo on `.id`
                        (adaptApiEmployee); `.empNo` was never set. */}
                    {employee?.id && <span className="text-xs text-gray-500">· {employee.id}</span>}
                  </div>
                </DetailRow>
                <DetailRow label="Name">{detailsTarget.name}</DetailRow>
                <DetailRow label="Type">
                  <Badge className={getTypeColor(detailsTarget.type)}>
                    {getTypeLabel(detailsTarget.type)}
                  </Badge>
                </DetailRow>
                <DetailRow label="Amount">
                  <span className="font-semibold text-red-600">
                    {detailsTarget.isPercentage
                      ? `${detailsTarget.amount}%`
                      : payrollMoney(detailsTarget.amount, employee?.salaryCurrency)}
                  </span>
                </DetailRow>
                <DetailRow label="Status">
                  <Badge variant="outline" className={`capitalize ${statusBadgeClass(detailsTarget.status)}`}>
                    {detailsTarget.status}
                  </Badge>
                </DetailRow>
                <DetailRow label="Start Date">{formatDate(detailsTarget.startDate)}</DetailRow>
                <DetailRow label="End Date">
                  {detailsTarget.endDate ? formatDate(detailsTarget.endDate) : 'Ongoing'}
                </DetailRow>
                <DetailRow label="Recurring">
                  {detailsTarget.isRecurring ? 'Yes' : 'No'}
                </DetailRow>
                <DetailRow label="Author">
                  <AuditCell
                    name={(detailsTarget as any).createdByName}
                    at={(detailsTarget as any).createdAt}
                  />
                </DetailRow>
                <DetailRow label="Modifier">
                  <AuditCell
                    name={(detailsTarget as any).updatedByName}
                    at={(detailsTarget as any).updatedAt}
                  />
                </DetailRow>
                <div className="col-span-2 text-[11px] text-gray-400">
                  Record ID: <code>{detailsTarget.id}</code>
                </div>
              </div>
            );
          })()}
          <DialogFooter className="flex gap-2 sm:gap-2">
            {canEdit && detailsTarget && (
              <Button
                variant="outline"
                onClick={() => {
                  setEditTarget(detailsTarget);
                  setEditForm({ ...detailsTarget });
                  setEditAmountText(String(detailsTarget.amount ?? ''));
                  setDetailsTarget(null);
                }}
              >
                <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit
              </Button>
            )}
            {/* Stop sets status via bulk-status → deduction:update, not delete. */}
            {canEdit && detailsTarget && (
              <Button
                variant="outline"
                className="text-red-600 hover:text-red-700"
                disabled={detailsTarget.status !== 'active'}
                onClick={() => handleStop(detailsTarget)}
              >
                Stop
              </Button>
            )}
            <Button onClick={() => setDetailsTarget(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit deduction */}
      <Dialog
        open={!!editTarget}
        onOpenChange={(o) => { if (!o) { setEditTarget(null); setEditForm(null); } }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-5 w-5" />
              Edit Deduction
            </DialogTitle>
            <DialogDescription>Update the recurring or one-off deduction for this employee.</DialogDescription>
          </DialogHeader>
          {editTarget && editForm && (() => {
            const employee = employees.find(
              (e) => e.id === editTarget.employeeId || e.apiId === editTarget.employeeId,
            );
            return (
              <div className="space-y-4">
                <div className="p-3 rounded-md border">
                  <EmployeeCell employee={employee} subtitle={employee?.position} />
                </div>

                <div className="space-y-1.5">
                  <Label>Name <span className="text-red-500">*</span></Label>
                  <Input
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    placeholder="Tax Withholding"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select
                      value={editForm.type}
                      onValueChange={(v) => setEditForm({ ...editForm, type: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {/* Keep the historical value visible even if its category was later disabled. */}
                        {!deductionCategories.some((c) => c.code === editForm.type) && editForm.type && (
                          <SelectItem value={editForm.type}>{editForm.type} (inactive)</SelectItem>
                        )}
                        {deductionCategories.map((c) => (
                          <SelectItem key={c.id} value={c.code}>
                            {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Status</Label>
                    <Select
                      value={editForm.status}
                      onValueChange={(v) => setEditForm({ ...editForm, status: v as SalaryDeduction['status'] })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="completed">Completed</SelectItem>
                        <SelectItem value="cancelled">Cancelled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Amount <span className="text-red-500">*</span></Label>
                    <NumericInput
                      decimals={2}
                      value={editAmountText}
                      onChange={(v) => {
                        setEditAmountText(v);
                        setEditForm({ ...editForm, amount: parseFloat(v) || 0 });
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Unit</Label>
                    <Select
                      value={editForm.isPercentage ? 'percentage' : 'amount'}
                      onValueChange={(v) => setEditForm({ ...editForm, isPercentage: v === 'percentage' })}
                    >
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="amount">Fixed Amount ({payrollSymbol(editEmpCcy)})</SelectItem>
                        <SelectItem value="percentage">Percentage (%)</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-gray-500">
                      {editForm.isPercentage
                        ? `${editForm.amount}% of base salary per cycle`
                        : `${payrollMoney(editForm.amount, editEmpCcy)} flat per cycle`}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Start Date <span className="text-red-500">*</span></Label>
                  <DateInput
                    value={editForm.startDate || null}
                    onChange={(v) => setEditForm({ ...editForm, startDate: v ?? '' })}
                  />
                </div>

                {/* Same One-time / Repeat Monthly control as the Add dialog
                    and the mobile form; End Date belongs to Repeat Monthly. */}
                <div className="space-y-2">
                  <Label>Recurrence</Label>
                  <div className="flex gap-2">
                    {([['once', 'One-time'], ['monthly', 'Repeat Monthly']] as const).map(([key, label]) => {
                      const on = (key === 'monthly') === editForm.isRecurring;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setEditForm({
                            ...editForm,
                            isRecurring: key === 'monthly',
                            endDate: key === 'monthly' ? editForm.endDate : undefined,
                          })}
                          className={`flex-1 px-3 py-2 text-sm border rounded-md transition ${
                            on
                              ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                              : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {editForm.isRecurring && (
                    <p className="text-[11px] text-gray-500">
                      Applies to every payroll cycle until End Date or Cancelled.
                    </p>
                  )}
                </div>
                {editForm.isRecurring && (
                  <div className="space-y-1.5">
                    <Label>
                      End Date <span className="text-xs text-gray-500 font-normal">(blank = open-ended)</span>
                    </Label>
                    <DateInput
                      value={editForm.endDate ?? null}
                      min={editForm.startDate || undefined}
                      onChange={(v) => setEditForm({ ...editForm, endDate: v || undefined })}
                    />
                  </div>
                )}
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditTarget(null); setEditForm(null); }}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!editForm) return;
                if (!editForm.name.trim()) { toast.error('Name is required'); return; }
                if (!Number.isFinite(editForm.amount) || editForm.amount < 0) { toast.error('Amount must be ≥ 0'); return; }
                if (!editForm.startDate) { toast.error('Start date is required'); return; }
                if (editForm.isRecurring && editForm.endDate && editForm.endDate < editForm.startDate) {
                  toast.error('End Date must be on or after Start Date'); return;
                }

                if (USE_MOCKS) {
                  setDeductions(prev => prev.map(d => d.id === editForm.id ? editForm : d));
                  toast.success(`Updated "${editForm.name}"`);
                  setEditTarget(null);
                  setEditForm(null);
                  return;
                }

                try {
                  // Map row's `employeeId` (already a UUID in live mode) back to
                  // the backend create/update DTO. Fall back via the employees
                  // list in case the row originated client-side with empNo.
                  const emp = employees.find(
                    (e) => e.id === editForm.employeeId || e.apiId === editForm.employeeId,
                  );
                  const employeeIdForApi = emp?.apiId ?? emp?.id ?? editForm.employeeId;
                  await deductionsApi.update(editForm.id, {
                    employeeId: employeeIdForApi,
                    name: editForm.name.trim(),
                    type: editForm.type,
                    amount: editForm.amount,
                    isPercentage: editForm.isPercentage,
                    isRecurring: editForm.isRecurring,
                    startDate: editForm.startDate,
                    endDate: editForm.isRecurring && editForm.endDate ? editForm.endDate : null,
                    status: editForm.status,
                  });
                  // PUT on this endpoint may not honour status — patch it
                  // explicitly if the user changed it.
                  if (editTarget && editTarget.status !== editForm.status) {
                    await deductionsApi.setStatus(editForm.id, editForm.status);
                  }
                  toast.success(`Updated "${editForm.name}"`);
                  setEditTarget(null);
                  setEditForm(null);
                  await loadDeductions();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Failed to update deduction');
                }
              }}
            >
              <Save className="h-4 w-4 mr-2" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* V154 — per-page category card visibility. */}
      <CategoryCardVisibilityDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        scope="deduction"
        categories={deductionCategories.map((c) => ({ code: c.code, label: c.label }))}
        onSaved={(codes) => setHiddenCategoryCodes(new Set(codes))}
      />
    </div>
  );
}

/** Two-column label/value pair used by the View Details dialog.
 *  Mirrors the helper in {@code Increase.tsx} so the two pages render
 *  details identically. */
function DetailRow({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={`space-y-1 ${full ? 'col-span-2' : ''}`}>
      <Label className="text-[11px] uppercase tracking-wide text-gray-500">{label}</Label>
      <div className="text-sm">{children}</div>
    </div>
  );
}
