import { useEffect, useMemo, useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { User, Briefcase, UserPlus, Info, Wallet } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { toast } from 'sonner';
import { notify } from '../../utils/notify';
import { LEN, NUM, maskNumber, maskPhone, isEmail, isPhone } from '../../utils/validation';
import {
  ID_TYPE_OPTIONS, tidTypeFor, visaExpireFor, type NationalityType,
} from '../../utils/idType';
import { Employee } from '../../types/hrms';
import { mockEmployees } from '../../data/mockData';
import * as employeesApi from '../../api/employees';
import * as departmentsApi from '../../api/departments';
import * as positionsApi from '../../api/positions';
import * as usersApi from '../../api/users';
import * as beneficiaryApi from '../../api/paywayBeneficiary';
import * as payoutSettingsApi from '../../api/employeePayoutSettings';
import { useTeamScope } from '../../hooks/useTeamScope';
import { USE_MOCKS, ApiError as ApiClientError } from '../../api/client';
import { SearchablePicker } from './SearchablePicker';
import { SeatCapDialog } from './SeatCapDialog';
import { PaymentMethodToggle, paymentMethodHint } from './PaymentMethodToggle';
import { PayFrequencySelect, useCompanyPayFrequency } from './PayFrequencySelect';
import { EDUCATION_OPTIONS } from '../../utils/education';
import { DropdownSelect } from './DropdownSelect';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { payrollSymbol } from '../../utils/payrollMoney';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (emp: Employee) => void;
  /** Live-mode source-of-truth lists. In mock mode the dialog falls back to
   *  bundled mocks so it still works standalone. */
  positions?: positionsApi.Position[];
  departments?: departmentsApi.Department[];
  employees?: Employee[];
}


const blank: Partial<Employee> = {
  id: '',
  name: '',
  khmerName: '',
  email: '',
  position: '',
  department: '',
  joinDate: new Date().toISOString().slice(0, 10),
  status: 'active',
  contactNumber: '',
  baseSalary: 0,
  gender: undefined,
  // Seeded so mock mode hands the parent the same shape live mode
  // persists; the select below shows this default to the operator
  // before they save, which is why defaulting is safe here and not in
  // the spreadsheet import (see utils/idType → parseIdTypeCell).
  nationalityType: 'national_id',
  paymentMethod: 'transfer',
};

export function AddEmployeeDialog({
  open, onOpenChange, onCreated,
  positions = [], departments = [], employees,
}: Props) {
  const [tab, setTab] = useState<'personal' | 'employment' | 'payment'>('personal');
  // Transfer's bank details. They are not employee columns: on create
  // they are registered as the employee's PayWay beneficiary — the same
  // record the details drawer's Payment Method section edits.
  const [payBank, setPayBank] = useState<string>('ABA');
  const [payAccount, setPayAccount] = useState('');
  const [paywayEnabled, setPaywayEnabled] = useState(true);
  useEffect(() => {
    if (!open || USE_MOCKS) return;
    payoutSettingsApi.get().then(st => setPaywayEnabled(st.paywayEnabled)).catch(() => setPaywayEnabled(true));
  }, [open]);
  const [form, setForm] = useState<Partial<Employee>>(blank);
  // V383 — company payout type, for the "Company default (…)" option.
  const companyPayFrequency = useCompanyPayFrequency();
  const [submitting, setSubmitting] = useState(false);
  const [seatCapMessage, setSeatCapMessage] = useState<string | null>(null);

  const patch = (p: Partial<Employee>) => setForm({ ...form, ...p });
  // v-payroll-primary-currency — a new salary starts in the company's
  // primary; its other currency is the one alternative.
  const primaryCcy = usePrimaryCurrency();
  const asSalaryCcy = (c: string | null | undefined) =>
    c === 'USD' || c === 'KHR' || c === 'KRW' ? c : null;
  const salaryCcy = form.salaryCurrency || asSalaryCcy(primaryCcy.primary) || 'USD';
  const salaryCcyChoices = [...new Set([asSalaryCcy(primaryCcy.primary), asSalaryCcy(primaryCcy.secondary)]
    .filter((c): c is 'USD' | 'KHR' | 'KRW' => !!c))];

  // ---- Link an existing user account (the reverse of Create User's
  // employee picker). Admin-only, like user management itself; the
  // server enforces that too.
  const { isAdmin } = useTeamScope();
  const canLinkUser = isAdmin && !USE_MOCKS;
  const [linkUserId, setLinkUserId] = useState('');
  const [linkableUsers, setLinkableUsers] = useState<usersApi.User[]>([]);
  useEffect(() => {
    if (!open || !canLinkUser) return;
    let cancelled = false;
    void (async () => {
      try {
        // Every page — the list is capped at 200 per request.
        const all: usersApi.User[] = [];
        for (let page = 0; page < 50; page++) {
          const res = await usersApi.list({ page, size: 200 });
          all.push(...res.data);
          if (page + 1 >= (res.totalPages || 1)) break;
        }
        // Only accounts not yet linked to an employee can be picked.
        if (!cancelled) setLinkableUsers(all.filter(u => !u.employeeId && u.isActive));
      } catch {
        if (!cancelled) setLinkableUsers([]);
      }
    })();
    return () => { cancelled = true; };
  }, [open, canLinkUser]);

  const userOptions = useMemo(() => linkableUsers.map(u => ({
    value: u.id,
    label: u.name?.trim() || u.email,
    secondary: u.name?.trim() ? u.email : u.role,
    searchKey: [u.name, u.email, u.username].filter(Boolean).join(' '),
  })), [linkableUsers]);

  /** Picking a user fills the fields the account already knows — name
   *  (when the operator hasn't typed one) and email — so the employee
   *  record starts out matching the login it is linked to. */
  const pickUser = (id: string) => {
    setLinkUserId(id);
    const u = linkableUsers.find(x => x.id === id);
    if (!u) return;
    setForm(prev => ({
      ...prev,
      name: prev.name?.trim() ? prev.name : (u.name?.trim() || prev.name),
      email: u.email,
    }));
  };

  const reset = () => {
    setForm(blank); setTab('personal'); setSubmitting(false); setLinkUserId('');
    setPayBank('ABA'); setPayAccount('');
  };

  // One read of the chosen ID type for the select, the Visa Expire
  // gate and the payload, so the control and what gets stored can't
  // describe different documents.
  const idType: NationalityType = form.nationalityType ?? 'national_id';

  // Reports-To options: active employees minus the one being created. In
  // mock mode fall back to bundled mocks.
  const candidateManagers = useMemo<Employee[]>(() => {
    const src = employees ?? (USE_MOCKS ? mockEmployees as Employee[] : []);
    return src.filter(e => e.status === 'active' && e.id !== form.id);
  }, [employees, form.id]);

  const deptNameById = useMemo(
    () => new Map(departments.map(d => [d.id, d.name])),
    [departments],
  );

  const validateRequired = (): string | null => {
    if (!form.id?.trim())        return 'Employee ID is required';
    if (!form.name?.trim())      return 'Name is required';
    if (!form.email?.trim())     return 'Email is required';
    if (!isEmail(form.email)) return 'Email address looks wrong';
    if (!isPhone(form.contactNumber)) return 'Contact number looks wrong';
    // Department + Position optional — an operator may want to add a
    // new hire before the org chart / job title is finalised.
    if (!form.joinDate)          return 'Join date is required';
    if (!Number.isFinite(form.baseSalary) || (form.baseSalary as number) < 0) return 'Base salary must be ≥ 0';
    return null;
  };

  const handleSubmit = async () => {
    const err = validateRequired();
    if (err) { notify.validate(err); return; }

    if (USE_MOCKS) {
      if (mockEmployees.some(e => e.id === form.id)) {
        notify.validate(`Employee ID "${form.id}" already exists`);
        return;
      }
      if (mockEmployees.some(e => e.email.toLowerCase() === form.email!.toLowerCase())) {
        notify.validate(`Email "${form.email}" is already used`);
        return;
      }
      const emp: Employee = {
        ...blank,
        ...form,
        status: (form.status ?? 'active') as Employee['status'],
      } as Employee;
      onCreated(emp);
      toast.success(`Employee ${emp.id} created`);
      reset();
      onOpenChange(false);
      return;
    }

    setSubmitting(true);
    try {
      // Adapter Employee.department holds the department UUID in live mode.
      const created = await employeesApi.create({
        empNo: form.id!.trim(),
        name: form.name!.trim(),
        khmerName: form.khmerName?.trim() || undefined,
        email: form.email!.trim(),
        position: form.position!.trim(),
        departmentId: form.department || null,
        joinDate: form.joinDate!,
        contactNumber: form.contactNumber?.trim() || undefined,
        baseSalary: form.baseSalary as number,
        // Standing allowances — always send a number; server column is
        // NOT NULL DEFAULT 0.
        positionAllowance: form.positionAllowance ?? 0,
        evaluationAllowance: form.evaluationAllowance ?? 0,
        // V70 — skill level. Blank/null leaves the column unset on the
        // server; the Add Contract dialog falls back to 3-month probation
        // until HR fills it in.
        level: form.level ?? null,
        managerId: form.managerId || null,
        gender: form.gender || undefined,
        dateOfBirth: form.dateOfBirth || undefined,
        placeOfBirth: form.placeOfBirth?.trim() || undefined,
        currentAddress: form.currentAddress?.trim() || undefined,
        nffNo: form.nffNo?.trim() || undefined,
        tid: form.tid?.trim() || undefined,
        // v-id-type-single-source (V352) — the ID trio always travels
        // together. POST /employees is a full replace for these three
        // columns, so a key omitted here lands as NULL: every new hire
        // used to start with nationalityType and tidType unset, which is
        // why onboarding a passport holder took a second pass through the
        // details drawer. tidType is derived, never collected, so the
        // stored shorthand cannot contradict the type on screen.
        nationalityType: idType,
        tidType: tidTypeFor(idType),
        // National ID rows must not carry a visa date — the operator may
        // have typed one, then switched the select back.
        visaExpireDate: visaExpireFor(idType, form.visaExpireDate),
        contractExpireDate: form.contractExpireDate || undefined,
        status: form.status || 'active',
        linkUserId: linkUserId || undefined,
        paymentMethod: form.paymentMethod ?? 'transfer',
        // V383 — omitted = follow the company default.
        payFrequency: form.payFrequency || undefined,
        // V438 — the salary's currency; the primary unless changed.
        // Before the settings load, omitted: the server uses the primary.
        salaryCurrency: form.salaryCurrency || (primaryCcy.known ? salaryCcy : undefined),
        // Omitted rather than sent empty when not picked — the column
        // stays unrecorded instead of claiming a level.
        education: form.education || undefined,
      } as employeesApi.CreateEmployeeRequest);
      // Transfer with an account typed in → register it straight away, so
      // the new hire is payout-ready without a second visit. A failure
      // here must not undo the create: say so, and where to finish it.
      if ((form.paymentMethod ?? 'transfer') === 'transfer' && paywayEnabled && payAccount.trim()) {
        try {
          await beneficiaryApi.submit({
            employeeId: created.id,
            fullName: form.name!.trim(),
            bank: payBank,
            accountNumber: payAccount.trim(),
            phone: form.contactNumber?.trim() || undefined,
          });
        } catch (be) {
          toast.warning(`Employee created, but the bank account was not registered: ${be instanceof Error ? be.message : 'unknown error'}. Finish it in Employee details → Payment Method.`);
        }
      }
      toast.success(linkUserId
        ? `Employee ${created.empNo} created and linked to ${form.email}`
        : `Employee ${created.empNo} created`);
      // Pass a minimal Employee shape — parent refetches the live list anyway.
      onCreated({ ...(form as Employee), id: created.empNo, status: created.status as Employee['status'] });
      reset();
      onOpenChange(false);
    } catch (e) {
      // v-employee-seat-cap — plan cap reached returns HTTP 402. Open a
      // dedicated dialog instead of the generic toast so the operator
      // gets clear guidance to contact their platform admin.
      if (e instanceof ApiClientError && e.status === 402) {
        setSeatCapMessage(e.message || 'Employee seat cap reached for this plan.');
      } else {
        toast.error(e instanceof Error ? e.message : 'Failed to create employee');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Position options scope to the chosen department; cross-dept positions
  // (no departmentId) always pass through. In mock mode there's no API list,
  // so the picker is empty and the user falls back to typing freely — but
  // in mock mode the picker still renders the helper hint.
  const positionOptions = useMemo(() => {
    return positions
      .filter(p => !form.department || !p.departmentId || p.departmentId === form.department)
      .map(p => ({
        value: p.name,
        label: p.name,
        secondary: p.departmentId ? deptNameById.get(p.departmentId) : undefined,
      }));
  }, [positions, form.department, deptNameById]);

  const departmentOptions = useMemo(() => {
    if (USE_MOCKS) {
      // mock mode: department is stored as the name. Fall back to bundled
      // catalog when no live list is available.
      const list = departments.length > 0 ? departments : [];
      return list.map(d => ({ value: d.name, label: d.name }));
    }
    return departments.map(d => ({ value: d.id, label: d.name }));
  }, [departments]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="max-w-2xl p-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5" />
            Add Employee
          </DialogTitle>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="px-6 pt-4">
          <TabsList className="grid grid-cols-3 max-w-md">
            <TabsTrigger value="personal"><User className="h-3.5 w-3.5 mr-1.5" />Personal</TabsTrigger>
            <TabsTrigger value="employment"><Briefcase className="h-3.5 w-3.5 mr-1.5" />Employment</TabsTrigger>
            <TabsTrigger value="payment"><Wallet className="h-3.5 w-3.5 mr-1.5" />Payment</TabsTrigger>
          </TabsList>

          {/* Personal */}
          <TabsContent value="personal" className="space-y-4 pt-4">
            {canLinkUser && (
              <Field label="Link to user account (optional)">
                <SearchablePicker
                  options={userOptions}
                  value={linkUserId}
                  onChange={pickUser}
                  allowClear
                  placeholder="Create from an existing user…"
                  searchPlaceholder="Search name or email"
                  emptyResultsLabel="No matching user"
                  emptyOptionsHint="Every user account is already linked to an employee."
                />
                {linkUserId && (
                  <p className="text-xs text-gray-500">
                    Name and email are filled from the account. On create, that user signs in as this employee.
                  </p>
                )}
              </Field>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Employee ID" required>
                <Input
                  value={form.id ?? ''}
                  onChange={(e) => patch({ id: e.target.value.trim() })}
                  maxLength={LEN.empNo}
                  placeholder="EMP128"
                />
              </Field>
              <Field label="Status">
                <DropdownSelect
                  value={form.status ?? 'active'}
                  onChange={(e) => patch({ status: e.target.value as Employee['status'] })}
                  className="w-full h-9 px-3 border rounded-md text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </DropdownSelect>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Full Name" required>
                <Input
                  value={form.name ?? ''}
                  onChange={(e) => patch({ name: e.target.value })}
                  maxLength={LEN.name}
                  placeholder="Dara Sok"
                />
              </Field>
              <Field label="Khmer Name">
                <Input
                  value={form.khmerName ?? ''}
                  onChange={(e) => patch({ khmerName: e.target.value })}
                  maxLength={LEN.khmerName}
                  placeholder="តារា សុខ"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Gender">
                <DropdownSelect
                  value={form.gender ?? ''}
                  onChange={(e) => patch({ gender: e.target.value as 'male' | 'female' })}
                  className="w-full h-9 px-3 border rounded-md text-sm"
                >
                  <option value="">Not specified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </DropdownSelect>
              </Field>
              <Field label="Date of Birth">
                <Input
                  type="date"
                  value={form.dateOfBirth ?? ''}
                  onChange={(e) => patch({ dateOfBirth: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Email" required>
                <Input
                  type="email"
                  value={form.email ?? ''}
                  onChange={(e) => patch({ email: e.target.value })}
                  placeholder="dara@company.com"
                  maxLength={LEN.email}
                />
              </Field>
              <Field label="Contact Number">
                <Input
                  type="tel"
                  inputMode="tel"
                  value={form.contactNumber ?? ''}
                  onChange={(e) => patch({ contactNumber: maskPhone(e.target.value) })}
                  maxLength={LEN.phone}
                  placeholder="+855-12-345-678"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Place of Birth">
                <Input
                  value={form.placeOfBirth ?? ''}
                  onChange={(e) => patch({ placeOfBirth: e.target.value })}
                  maxLength={LEN.placeOfBirth}
                  placeholder="Phnom Penh"
                />
              </Field>
              <Field label="Current Address">
                <Input
                  value={form.currentAddress ?? ''}
                  onChange={(e) => patch({ currentAddress: e.target.value })}
                  maxLength={LEN.longText}
                  placeholder="Street, District, City"
                />
              </Field>
            </div>
          </TabsContent>

          {/* Employment */}
          <TabsContent value="employment" className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Department">
                <SearchablePicker
                  options={departmentOptions}
                  value={form.department ?? ''}
                  onChange={v => patch({ department: v })}
                  placeholder="Select department…"
                  searchPlaceholder="Search department…"
                  allowClear={false}
                />
              </Field>
              <Field label="Position">
                <SearchablePicker
                  options={positionOptions}
                  value={form.position ?? ''}
                  onChange={v => patch({ position: v })}
                  placeholder="Select position…"
                  searchPlaceholder="Search position…"
                  emptyOptionsHint={
                    <>No positions defined yet — add some in <span className="font-medium">Settings → Employee Settings → Positions</span>.</>
                  }
                  allowClear={false}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Join Date" required>
                <Input
                  type="date"
                  value={form.joinDate ?? ''}
                  onChange={(e) => patch({ joinDate: e.target.value })}
                />
              </Field>
              <Field label="Contract Expires">
                <Input
                  type="date"
                  value={form.contractExpireDate ?? ''}
                  onChange={(e) => patch({ contractExpireDate: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label={`Basic Salary (${payrollSymbol(salaryCcy)})`} required>
                <div className="flex gap-2">
                  {/* The salary's currency — only when the company uses two. */}
                  {salaryCcyChoices.length > 1 && (
                    <select
                      aria-label="Salary currency"
                      value={salaryCcy}
                      onChange={(e) => patch({ salaryCurrency: e.target.value as 'USD' | 'KHR' | 'KRW' })}
                      className="h-9 shrink-0 rounded-md border px-2 text-sm"
                    >
                      {salaryCcyChoices.map(c => <option key={c} value={c}>{payrollSymbol(c)} {c}</option>)}
                    </select>
                  )}
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={form.baseSalary ?? 0}
                    onChange={(e) => patch({ baseSalary: parseFloat(maskNumber(e.target.value, NUM.salary)) })}
                  />
                </div>
              </Field>
              {/* Only the direct leader is stored. The levels above are
                  derived by walking this chain (see utils/managerLadder),
                  so there is nothing else to pick here — and nothing that
                  can disagree with the hierarchy. */}
              <Field label="Manager 1">
                <SearchablePicker
                  options={candidateManagers.map(m => ({
                    value: m.apiId ?? m.id,
                    label: m.name,
                    secondary: m.position,
                    searchKey: `${m.name} ${m.id} ${m.position ?? ''}`,
                  }))}
                  value={form.managerId ?? ''}
                  onChange={v => patch({ managerId: v || undefined })}
                  placeholder="Select manager…"
                  emptyLabel="No manager"
                  searchPlaceholder="Search by name, ID, position…"
                />
              </Field>
            </div>
            {/* Standing earnings on the Employee record. NOT NULL DEFAULT 0
                on the server (V43): we always send a number, never blank. */}
            <div className="grid grid-cols-2 gap-4">
              <Field label={`Position Allowance (${payrollSymbol(salaryCcy)})`}>
                <Input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={form.positionAllowance ?? 0}
                  onChange={(e) => patch({ positionAllowance: parseFloat(maskNumber(e.target.value, NUM.salary)) || 0 })}
                />
              </Field>
              <Field label={`Evaluation Allowance (${payrollSymbol(salaryCcy)})`}>
                <Input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={form.evaluationAllowance ?? 0}
                  onChange={(e) => patch({ evaluationAllowance: parseFloat(maskNumber(e.target.value, NUM.salary)) || 0 })}
                />
              </Field>
            </div>
            {/* V70 — Cambodian Labour Law skill level. Drives the
                probation-max default on the Add Contract dialog. The
                probation breakdown lives in a tooltip on the label so
                the dropdown stays compact. */}
            <div className="grid grid-cols-2 gap-4">
              <Field
                label={
                  <TooltipProvider delayDuration={150}>
                    <span className="inline-flex items-center gap-1">
                      Level (Cambodian Labour Law)
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-blue-600 hover:bg-blue-50"
                            aria-label="Probation caps by level"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-xs text-left text-xs leading-relaxed">
                          <p className="font-semibold mb-1">Probation maximum (Cambodian Labour Law)</p>
                          <ul className="space-y-0.5">
                            <li>• <strong>Office Personnel</strong>: 3 months</li>
                            <li>• <strong>Specialized</strong>: 3 months</li>
                            <li>• <strong>Non-Specialized · Cook</strong>: 1 month</li>
                            <li>• <strong>Non-Specialized · Labour</strong>: 2 months</li>
                          </ul>
                          <p className="mt-1.5 opacity-80">The Add Contract dialog reads this to pre-fill the probation end date.</p>
                        </TooltipContent>
                      </Tooltip>
                    </span>
                  </TooltipProvider>
                }
              >
                <DropdownSelect
                  className="h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm"
                  value={form.level ?? ''}
                  onChange={(e) => patch({ level: (e.target.value || undefined) as typeof form.level })}
                >
                  <option value="">— not set —</option>
                  <option value="office">Office Personnel</option>
                  <option value="specialized">Specialized</option>
                  <option value="ns_cook">Non-Specialized · Cook</option>
                  <option value="ns_labour">Non-Specialized · Labour</option>
                </DropdownSelect>
              </Field>
              <Field label="Education">
                <DropdownSelect
                  className="h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm"
                  value={form.education ?? ''}
                  onChange={(e) => patch({ education: (e.target.value || undefined) as typeof form.education })}
                >
                  {/* Blank is a real answer here — "never recorded" is
                      not the same as the lowest level. */}
                  <option value="">— not set —</option>
                  {EDUCATION_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </DropdownSelect>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="NFF No">
                <Input
                  value={form.nffNo ?? ''}
                  onChange={(e) => patch({ nffNo: e.target.value })}
                  maxLength={LEN.nffNo}
                  placeholder="NFF000128"
                />
              </Field>
              {/* v-id-type-single-source (V352) — same merged control as the
                  details drawer (Employees.tsx → "ID Number" FieldRow): type and
                  number on one line, written in one patch. Kept identical on
                  purpose — a separate ID-type picker is exactly what let a
                  row claim "National ID" and "PA" at once. The select is
                  shrink-0 and Input is min-w-0 (its own base class), so in
                  this half-width grid cell "National ID" stays readable and
                  the number field absorbs the rest instead of the label
                  clipping. */}
              <Field label="ID Number">
                <div className="flex items-center gap-1.5">
                  <DropdownSelect
                    value={idType}
                    onChange={(e) => {
                      const next = e.target.value as NationalityType;
                      patch({
                        nationalityType: next,
                        // Drop a date typed before the operator switched back
                        // to National ID: visaExpireFor() would strip it from
                        // the payload anyway, but the field has to stop
                        // showing it too, or it reads as saved.
                        visaExpireDate: next === 'passport' ? form.visaExpireDate : undefined,
                      });
                    }}
                    className="h-9 shrink-0 rounded-md border border-input bg-transparent px-2 text-sm"
                    aria-label="ID type"
                  >
                    {ID_TYPE_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </DropdownSelect>
                  <Input
                    value={form.tid ?? ''}
                    onChange={(e) => patch({ tid: e.target.value })}
                    maxLength={LEN.tid}
                    // Bare digits on purpose. The prefix is RENDERED from the
                    // type select beside this input, so an example of
                    // "TID000128" teaches HR to type it in as well and the
                    // roster then prints it twice ("TID TID000128"). The
                    // spreadsheet template ships the same bare example.
                    placeholder="000128"
                  />
                </div>
              </Field>
            </div>
            {/* Passport-only, matching the drawer's gate: a visa expiry on a
                national-ID row has nothing to expire. */}
            {idType === 'passport' && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Visa Expire">
                  <Input
                    type="date"
                    value={form.visaExpireDate ?? ''}
                    onChange={(e) => patch({ visaExpireDate: e.target.value })}
                  />
                </Field>
              </div>
            )}
          </TabsContent>

          {/* Payment Method — Transfer (bank / wallet) or Cash */}
          <TabsContent value="payment" className="space-y-4 pt-4">
            <Field label="Payout type">
              <PayFrequencySelect
                value={form.payFrequency}
                company={companyPayFrequency}
                onChange={v => patch({ payFrequency: v || null })}
              />
            </Field>
            <Field label="Type">
              <PaymentMethodToggle
                value={form.paymentMethod}
                onChange={v => patch({ paymentMethod: v })}
              />
            </Field>
            {(form.paymentMethod ?? 'transfer') === 'cash' ? (
              <p className="text-xs text-gray-500">{paymentMethodHint('cash')}</p>
            ) : !paywayEnabled ? (
              <div className="rounded-md bg-gray-50 border p-3 text-xs text-gray-600">
                PayWay payout is turned off in Employee Payout Settings, so no bank account is registered here.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Bank / wallet">
                    <DropdownSelect
                      value={payBank}
                      onChange={(e) => setPayBank(e.target.value)}
                      className="w-full h-9 px-3 border rounded-md text-sm"
                    >
                      {beneficiaryApi.BANK_OPTIONS.map(b => (
                        <option key={b} value={b}>{b.replace(/_/g, ' ')}</option>
                      ))}
                    </DropdownSelect>
                  </Field>
                  <Field label="Account Number">
                    <Input
                      value={payAccount}
                      onChange={(e) => setPayAccount(e.target.value)}
                      maxLength={64}
                      inputMode="numeric"
                      placeholder="e.g. 001234567"
                    />
                  </Field>
                </div>
                <div className="rounded-md bg-gray-50 border p-3 text-xs text-gray-600">
                  Registered as the employee's PayWay beneficiary when you create the employee. Leave the account blank to add it later from Employee details → Payment Method.
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>

        <DialogFooter className="px-6 py-4 border-t bg-gray-50 gap-2">
          <Button variant="outline" onClick={() => { reset(); onOpenChange(false); }} disabled={submitting}>Cancel</Button>
          {tab !== 'payment' && (
            <Button variant="outline" onClick={() => setTab(tab === 'personal' ? 'employment' : 'payment')} disabled={submitting}>
              Next
            </Button>
          )}
          <Button onClick={handleSubmit} disabled={submitting}>
            <UserPlus className="h-4 w-4 mr-2" />
            {submitting ? 'Creating…' : 'Create Employee'}
          </Button>
        </DialogFooter>
      </DialogContent>
      <SeatCapDialog
        open={seatCapMessage != null}
        message={seatCapMessage}
        onClose={() => setSeatCapMessage(null)}
      />
    </Dialog>
  );
}

function Field({ label, required, children }: { label: React.ReactNode; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-gray-600">
        {label} {required && <span className="text-red-500">*</span>}
      </Label>
      {children}
    </div>
  );
}
