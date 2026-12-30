import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Switch } from '../ui/switch';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
import { DateInput } from '../common/DateInput';
import { InlineTextCell } from '../common/InlineTextCell';
import { DocAuditLine } from '../common/DocAuditLine';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import * as customersApi from '../../api/customers';
import * as telegramApi from '../../api/telegram';
import * as invoicesApi from '../../api/invoices';
import { Plus, Pencil, Trash2, Search, User, Building2, RefreshCw, Send, Copy, Check, Link2Off, CheckCircle2, Settings, Upload, Download, Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { BulkUploadCustomersDialog } from '../common/BulkUploadCustomersDialog';
import { exportListToExcel } from '../../utils/excelExport';
import { CustomerTelegramBotSettingsDialog } from '../common/CustomerTelegramBotSettingsDialog';
import { toast } from 'sonner';
import { LEN, NUM, maskNumber, maskPhone, isEmail, isPhone } from '../../utils/validation';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { DropdownSelect } from '../common/DropdownSelect';

const TYPE_FILTERS: ReadonlyArray<{ value: 'all' | customersApi.CustomerType; label: string }> = [
  { value: 'all',         label: 'All' },
  { value: 'individual',  label: 'Individuals' },
  { value: 'business',    label: 'Businesses' },
];

const emptyForm: customersApi.CustomerRequest = {
  type: 'individual',
  name: '',
  nameKhmer: '',
  phone: '',
  address: '',
  cid: '',
  email: '',
  tin: '',
  countryCode: '',
  efiling: false,
  representative: '',
  site: '',
  // Default new business rows to "taxable" since that's the historic
  // default — older V79 rows backfilled to taxable in V109. The
  // operator can pick another sub-type before saving.
  businessType: undefined,
  birthDate: null,
  sex: null,
  insurance: '',
  heightCm: null,
  weightKg: null,
  studentNo: '',
  guardianName: '',
  guardianPhone: '',
  guardianEmail: '',
};

/** Compute integer years between a birth date (YYYY-MM-DD) and today.
 *  Returns null when the date is missing / unparseable — the caller
 *  renders "—" in that case. Handles the "birthday not yet this year"
 *  edge so someone born in December this year doesn't show as 1yo in
 *  January. */
function ageInYears(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null;
  const parts = birthDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const today = new Date();
  let age = today.getFullYear() - y;
  const monthDiff = today.getMonth() + 1 - m;
  const dayDiff = today.getDate() - d;
  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) age -= 1;
  return age >= 0 && age < 200 ? age : null;
}

/** Sex picker shared by the Student and Patient blocks of the form.
 *  Radix Select can't hold an empty-string item, so "not set" travels
 *  as the sentinel `none` and maps back to null. */
function SexSelect({ id, value, onChange }: {
  id?: string;
  value: customersApi.PatientSex | null;
  onChange: (next: customersApi.PatientSex | null) => void;
}) {
  return (
    <Select
      value={value ?? 'none'}
      onValueChange={(v) => onChange(v === 'none' ? null : (v as customersApi.PatientSex))}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">—</SelectItem>
        <SelectItem value="male">Male</SelectItem>
        <SelectItem value="female">Female</SelectItem>
        <SelectItem value="other">Other</SelectItem>
      </SelectContent>
    </Select>
  );
}

/**
 * The company sub-types GDT recognises.
 *
 * v-customer-efiling-identity — there is no non-taxable *company*:
 * GDT code 2, បុគ្គលមិនជាប់អាករ, is a non-taxable PERSON, which in this
 * form is the Individual type. A company is Taxable (code 1) or
 * Overseas (code 3), and those are the only two the form will ever
 * offer — including on an old row that was saved as non-taxable,
 * which has to be re-typed rather than kept wrong. The string stays
 * legal on the wire (the Patients lens writes it, and old rows
 * round-trip through inline cell edits); it is simply not a choice
 * anyone can make here any more.
 */
const BUSINESS_TYPE_OPTIONS: ReadonlyArray<{ value: customersApi.BusinessSubType; label: string; hint: string }> = [
  { value: 'taxable', label: 'Taxable',  hint: 'Registered for VAT — TIN required' },
  { value: 'oversee', label: 'Overseas', hint: 'Company outside Cambodia — foreign tax ID' },
];

/** Red asterisk, rendered only while the field really is required.
 *  The GDT annex fields are mandatory for a row flagged for e-filing
 *  and optional for every other row, so the marker has to move. */
function Star({ when }: { when: boolean }) {
  return when ? <span className="text-red-500"> *</span> : null;
}

/**
 * v-customer-efiling-identity — the first GDT annex field this row is
 * missing, phrased exactly as the server phrases it so the operator
 * reads one sentence whichever side catches it. Null when complete.
 */
function efilingProblem(f: customersApi.CustomerRequest): string | null {
  const blank = (v?: string | null) => !v || !v.trim();
  const needs = (what: string) =>
    `E-Filing is on for this customer, so GDT requires ${what}.`;
  if (f.type === 'individual') {
    // Non-taxable person annex: ID card no, Khmer name, Latin name.
    // The ID card number shares the CID slot — one identifier per
    // person, labelled for the job it is doing.
    if (blank(f.cid)) return needs('an ID card number');
    if (blank(f.nameKhmer))  return needs('a name in Khmer');
    return null;
  }
  if (f.businessType === 'non_taxable') {
    return 'GDT files a company as Taxable or Overseas. A non-taxable person is an Individual, '
      + 'so change the type rather than reporting a non-taxable company.';
  }
  if (f.businessType === 'oversee') {
    // Overseas company annex: foreign tax ID, enterprise name in both
    // scripts, country code, phone, email, address.
    if (blank(f.tin))         return needs('a foreign tax identification number');
    if (blank(f.nameKhmer))   return needs('the enterprise name in Khmer');
    if (blank(f.countryCode)) return needs('a country code');
    if (blank(f.phone))       return needs('a phone number');
    if (blank(f.email))       return needs('an email address');
    if (blank(f.address))     return needs('an address');
    return null;
  }
  // Taxable company: the TIN it owes unconditionally, and its name in
  // Khmer.
  if (blank(f.nameKhmer)) return needs('the company name in Khmer');
  return null;
}

/**
 * Accountant → Customers. Two shapes:
 *   - Individual: name, phone, address
 *   - Business:   company name, TIN, representative, phone, address, site
 *
 * Backend enforces type-specific required fields (Business needs TIN +
 * representative); the form mirrors that with conditional inputs and
 * the same client-side validation, so the user sees the message before
 * the round-trip.
 *
 * <p>When mounted with {@code presentAs="patient"}, top-level labels
 * swap to Hospital terminology (Patients page under Healthcare group).
 * The underlying data lives in the same {@code customers} table —
 * Patient/Student/Customer are all Customer rows per
 * [[erp-core-engine-vision]]. Deep-in-form labels (Individual vs
 * Business, TIN, representative) stay unchanged since those are
 * cross-vertical accounting concepts.</p>
 */
export function Customers({ presentAs = 'customer' }: { presentAs?: 'customer' | 'patient' | 'student' } = {}) {
  const isPatient = presentAs === 'patient';
  const isStudent = presentAs === 'student';
  // Terms — only top-level, user-visible strings. Deep form labels
  // (TIN, representative, business type, address) stay as-is.
  const T = isStudent ? {
    pageTitle:     'Students',
    addButton:     'Add Student',
    newDialog:     'New student',
    bulkTooltip:   'Bulk upload students from an Excel workbook',
    editTooltip:   'Edit student',
    deleteTooltip: 'Delete student',
    toastCreated:  'Student created',
    toastUpdated:  'Student updated',
    toastSaveFail: 'Failed to save student',
    toastLoadFail: 'Failed to load students',
    exportFilename: 'Students',
    exportSheet:    'Students',
    /** Singular noun for the Telegram bot dialog's title. */
    botLabel:       'Student',
  } : isPatient ? {
    pageTitle:     'Patients',
    addButton:     'Add Patient',
    newDialog:     'New patient',
    bulkTooltip:   'Bulk upload patients from an Excel workbook',
    editTooltip:   'Edit patient',
    deleteTooltip: 'Delete patient',
    toastCreated:  'Patient created',
    toastUpdated:  'Patient updated',
    toastSaveFail: 'Failed to save patient',
    toastLoadFail: 'Failed to load patients',
    exportFilename: 'Patients',
    exportSheet:    'Patients',
    botLabel:       'Patient',
  } : {
    pageTitle:     null,          // fall through to t('nav.customers')
    addButton:     'Add Customer',
    newDialog:     'New customer',
    bulkTooltip:   'Bulk upload customers from an Excel workbook',
    editTooltip:   'Edit customer',
    deleteTooltip: 'Delete customer',
    toastCreated:  'Customer created',
    toastUpdated:  'Customer updated',
    toastSaveFail: 'Failed to save customer',
    toastLoadFail: 'Failed to load customers',
    exportFilename: 'Customers',
    exportSheet:    'Customers',
    botLabel:       'Customer',
  };
  const { t } = useI18n();
  const { canCreate, canUpdate, canDelete, canView } = useAuth();
  // Gate CRUD on the entity that OWNS the current lens, not on the
  // shared 'customer' entity. Patients is a Hospital-branded lens
  // over the same rows, but the tenant may have the Customer module
  // uninstalled while Hospital is on — in that case the Patients
  // page must still show its Add / Edit / Delete actions. Sidebar
  // visibility for Patients is already gated on 'encounter' in
  // {@link config/nav.ts}, so keying actions off the same entity
  // keeps the two layers consistent.
  const permEntity = isStudent ? 'enrollment' : isPatient ? 'encounter' : 'customer';
  const canAdd = canCreate(permEntity);
  const canEdit = canUpdate(permEntity);
  const canRemove = canDelete(permEntity);
  // Telegram column visibility + permissions. Hidden entirely when
  // the tenant lacks telegram.view so non-telegram users see the
  // original table shape.
  // v-hide-telegram-from-clinical-school — the Telegram bot surfaces
  // (Link column + bot-config gear) started as Sale-only affordances,
  // hidden from the Patient and Student lenses so a clinical roster
  // didn't advertise a customer touchpoint.
  //
  // Students now keep them: a school's whole reason to hold a student
  // record is to reach them (and their guardian) with invoices and
  // reminders, which is exactly what this bot does. Patients stay
  // hidden — pushing clinical documents down a chat channel is a
  // different decision, and nobody has asked for it.
  //
  // Role permissions unchanged — this is a per-lens display gate only,
  // and there is still ONE bot per tenant behind it.
  const telegramInLens    = !isPatient;
  const canViewTelegram   = telegramInLens && canView('telegram');
  // v-customer-bot-gate — Share also needs a customer bot to exist
  // (own or platform fallback); with none the link would be refused.
  // An unreadable status keeps Share as before (server still refuses).
  const [customerBotReady, setCustomerBotReady] = useState(true);
  useEffect(() => {
    let live = true;
    telegramApi.getStatus()
      .then(s => { if (live) setCustomerBotReady(s.source !== 'none'); })
      .catch(() => { /* unknown — keep Share */ });
    return () => { live = false; };
  }, []);
  const canShareTelegram  = telegramInLens && canCreate('telegram') && customerBotReady;
  const canUnlinkTelegram = telegramInLens && canDelete('telegram');
  const canManageTelegramBot = telegramInLens && canUpdate('telegram');

  // Bot-settings dialog open state. Moved here from the now-removed
  // Settings → Telegram tab so admins find the config next to the
  // customer rows that use it.
  const [botSettingsOpen, setBotSettingsOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);

  const [rows, setRows] = useState<customersApi.Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | customersApi.CustomerType>('all');
  // Student lens: date range on createdAt (registration date).
  // Matches [[feedback-filter-strip-consistency]] From/To pattern.
  const [fromDate, setFromDate] = useState('');
  const [toDate,   setToDate]   = useState('');
  // Per-customer Telegram linkage. Keyed by customerId so the row
  // cell can look up its own status in O(1). Loaded alongside the
  // customer list when the tenant has telegram.view.
  const [linkedById, setLinkedById] = useState<Map<string, telegramApi.TelegramCustomer>>(new Map());
  // Encounter-count per patient — only populated in the Patients lens.
  // Sale > Customer keeps this empty and never renders the column, so
  // there's no wasted round-trip.
  const [visitCountById, setVisitCountById] = useState<Map<string, number>>(new Map());

  // Edit-dialog state. `editing` null = closed.
  const [editing, setEditing] = useState<customersApi.Customer | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<customersApi.CustomerRequest>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<customersApi.Customer | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);

  /** `q` overrides the search box — Clear resets the box and reloads in
   *  the same tick, before the state update has landed. */
  const load = async (q: string = search) => {
    setLoading(true);
    try {
      // Server-side pagination would matter at the 5k-row scale; for now
      // we pull a generous page and paginate client-side so the search +
      // filter stay snappy without round-trips per keystroke.
      // v-customers-kind-separation — each lens filters the list to
       // its own kind so Sale > Customers, Healthcare > Patients, and
       // Education > Students never leak rows into each other.
      const res = await customersApi.list({
        q: q.trim() || undefined,
        type: typeFilter === 'all' ? undefined : typeFilter,
        kind: isStudent ? 'student' : isPatient ? 'patient' : 'customer',
        size: 200,
      });
      setRows(res.content ?? []);
      setLoadError(null);
    } catch (e) {
      // Shown inline with Retry instead of a toast over an empty table
      // that read as "no customers".
      setLoadError(e instanceof Error ? e.message : T.toastLoadFail);
    } finally {
      setLoading(false);
    }
    // Telegram linkage runs as a side-fetch so a 403 on the
    // telegram module (or the FE running pre-telegram-deploy) never
    // breaks the customer list itself. Soft-fail → empty map.
    if (canViewTelegram) {
      try {
        const links = await telegramApi.listLinkedCustomers();
        const m = new Map<string, telegramApi.TelegramCustomer>();
        for (const l of links) m.set(l.customerId, l);
        setLinkedById(m);
      } catch {
        setLinkedById(new Map());
      }
    }
    // Visit-count side-fetch — Patients lens only. Counts medical
    // invoices per customer so the "Visit" column can render the
    // number of encounters. Soft-fail: a 403 (encounter module off)
    // or empty response just leaves the column blank.
    if (isPatient) {
      try {
        const res = await invoicesApi.list({ kind: 'medical', size: 500 });
        const counts = new Map<string, number>();
        for (const inv of res.content ?? []) {
          counts.set(inv.customerId, (counts.get(inv.customerId) ?? 0) + 1);
        }
        setVisitCountById(counts);
      } catch {
        setVisitCountById(new Map());
      }
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [typeFilter]);

  // Debounce-light: search refetch fires on submit / blur rather than
  // per keystroke. Keeps the UI calm and the network quiet.
  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void load();
  };

  const filtered = useMemo(() => {
    // Server already filtered by type+q on the last fetch; this is just
    // a defensive re-filter so a stale prop doesn't show through.
    return rows.filter(r => {
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      // Student-lens date range on createdAt. ISO yyyy-mm-dd lex
      // ordering matches chronological ordering; slicing the ISO
      // timestamp to its date component sidesteps the `T` suffix.
      if (isStudent && (fromDate || toDate)) {
        const d = (r.createdAt ?? '').slice(0, 10);
        if (fromDate && d < fromDate) return false;
        if (toDate   && d > toDate)   return false;
      }
      return true;
    });
  }, [rows, typeFilter, isStudent, fromDate, toDate]);

  const pagination = usePagination(filtered, 25);

  const hasFilters = !!search.trim() || typeFilter !== 'all' || !!fromDate || !!toDate;
  const clearFilters = () => {
    const reloadNeeded = !!search.trim() && typeFilter === 'all';
    setSearch('');
    setFromDate('');
    setToDate('');
    // Changing typeFilter triggers a reload through its effect; otherwise
    // reload explicitly so the cleared search actually refetches.
    if (typeFilter !== 'all') setTypeFilter('all');
    else if (reloadNeeded) void load('');
  };
  /** Plural lens noun for the empty state. */
  const listNoun = isStudent ? 'students' : isPatient ? 'patients' : 'customers';
  const columnCount = (isStudent ? 9 : isPatient ? 10 : 8) + (canViewTelegram ? 1 : 0);

  /* v-customer-efiling-identity — which GDT annex this row has to
     satisfy, or null when it is not being reported. Drives both the
     required markers and which extra inputs appear; the Patient and
     Student lenses never file. */
  const annex: 'person' | 'overseas' | 'taxable' | null =
    isPatient || isStudent || !form.efiling
      ? null
      : form.type === 'individual'
      ? 'person'
      : form.businessType === 'oversee'
      ? 'overseas'
      : form.businessType === 'taxable'
      ? 'taxable'
      : null;

  /* v-customer-cid-reuse — Customer ID and "ID card number" were two
     inputs for one slot: the single number that identifies a person.
     Two inputs for one slot is how a row ends up with the number in
     whichever of them the operator happened to look at first. So
     there is one field, and it says which job it is doing. A company
     identifies itself with a TIN, so for a company this stays a plain
     internal reference and sits down in the optional tail. */
  /* v-customer-name-pair — the Khmer name is a GDT column, so it only
     appears when the row is being filed; a shop recording a walk-in
     does not need a second name box. It stays visible on a row that
     already has one — hiding stored text the operator cannot then
     edit is worse than one extra field — and on the Patient and
     Student lenses, where it is the person's own name rather than a
     tax column. The test is `editing`, the loaded row, not the live
     value: keying the field empty must not make it vanish mid-edit. */
  const showKhmerName = isPatient || isStudent || !!form.efiling || !!editing?.nameKhmer;

  const nameField = (
    <div className="space-y-1.5">
      <Label htmlFor="cust-name" className="text-xs">
        {isStudent ? 'Student name' : isPatient ? 'Patient name' : form.type === 'business' ? 'Company name' : 'Name'}
        <span className="text-red-500"> *</span>
      </Label>
      <Input
        id="cust-name"
        value={form.name}
        onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
        maxLength={LEN.name}
        placeholder={isStudent ? 'Sopheaktra Pich' : isPatient ? 'Sopheaktra Pich' : form.type === 'business' ? 'ACME Co., Ltd.' : 'Sopheaktra Pich'}
      />
    </div>
  );

  /* Its own column in the GDT journals, not a transliteration of the
     Latin one, so it is stored rather than derived. */
  const khmerNameField = (
    <div className="space-y-1.5">
      <Label htmlFor="cust-name-km" className="text-xs">
        {annex === 'overseas' ? 'Enterprise name in Khmer' : 'Khmer name'}
        <Star when={annex !== null} />
      </Label>
      <Input
        id="cust-name-km"
        value={form.nameKhmer ?? ''}
        onChange={(e) => setForm(f => ({ ...f, nameKhmer: e.target.value }))}
        maxLength={LEN.name}
        placeholder="ក្រុមហ៊ុន អេស៊ីអឹម"
      />
    </div>
  );

  const cidField = (
    <div className="space-y-1.5">
      <Label htmlFor="cust-cid" className="text-xs">
        {annex === 'person' ? 'ID card number (CID)' : 'Customer ID (CID)'}
        <Star when={annex === 'person'} />
      </Label>
      <Input
        id="cust-cid"
        value={form.cid ?? ''}
        onChange={(e) => setForm(f => ({ ...f, cid: e.target.value }))}
        maxLength={LEN.cid}
        placeholder={form.type === 'individual' ? '012345678' : 'CID-001'}
      />
      <div className="text-[10px] text-gray-500">
        {annex === 'person'
          ? 'GDT files this as the buyer’s ID card number.'
          : form.type === 'individual' && !isPatient
          ? 'Your internal reference, or the customer’s ID card number.'
          : <>Your internal reference (e.g. <code>CID-001</code>, <code>CUS-014</code>). Free-form text.</>}
      </div>
    </div>
  );

  const openAdd = (defaultType: customersApi.CustomerType = 'individual') => {
    setEditing(null);
    // Patients lens forces every new row to
    // {type: 'business', businessType: 'non_taxable'} so the shared
    // customers table gets a consistent shape and the TIN-required
    // validation (taxable business) never fires. Sale > Customer
    // keeps the caller-supplied defaultType.
    if (isPatient) {
      setForm({ ...emptyForm, type: 'business', businessType: 'non_taxable' });
    } else {
      setForm({ ...emptyForm, type: defaultType });
    }
    setDialogOpen(true);
  };
  /**
   * v-customers-inline-cell — save one field from a row-level input
   * without opening the full Edit dialog. Optimistic: splice the
   * patch into rows[] first so the cell reflects the change instantly,
   * fire the PUT, then reconcile with the server response. On error
   * revert and toast. Matches the pattern the Items page uses for
   * flag toggles + Unit / Category / Warehouse row edits.
   *
   * Full payload is sent (not a bare patch) because customersApi
   * update accepts `CustomerRequest` and unspecified fields have BE-
   * defined defaults; re-emitting every known field preserves the
   * row's current shape.
   */
  const patchCustomer = async (
    c: customersApi.Customer,
    patch: Partial<Pick<customersApi.Customer, 'phone' | 'tin' | 'representative' | 'site' | 'email' | 'address'>>,
  ) => {
    const optimistic = { ...c, ...patch };
    setRows(prev => prev.map(r => r.id === c.id ? optimistic : r));
    const payload: customersApi.CustomerRequest = {
      type: c.type,
      kind: c.kind,
      name: c.name,
      nameKhmer: c.nameKhmer ?? undefined,
      phone: patch.phone ?? c.phone ?? undefined,
      address: patch.address ?? c.address ?? undefined,
      cid: c.cid ?? undefined,
      email: patch.email ?? c.email ?? undefined,
      tin: patch.tin ?? c.tin ?? undefined,
      countryCode: c.countryCode ?? undefined,
      efiling: c.efiling ?? false,
      representative: patch.representative ?? c.representative ?? undefined,
      site: patch.site ?? c.site ?? undefined,
      businessType: c.businessType ?? undefined,
      birthDate: c.birthDate ?? null,
      sex: c.sex ?? null,
      insurance: c.insurance ?? null,
      heightCm: c.heightCm ?? null,
      weightKg: c.weightKg ?? null,
      studentNo: c.studentNo ?? null,
      guardianName: c.guardianName ?? null,
      guardianPhone: c.guardianPhone ?? null,
      guardianEmail: c.guardianEmail ?? null,
      remark: c.remark ?? null,
    };
    try {
      const updated = await customersApi.update(c.id, payload);
      setRows(prev => prev.map(r => r.id === c.id ? updated : r));
    } catch (e) {
      setRows(prev => prev.map(r => r.id === c.id ? c : r));
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  const openEdit = (c: customersApi.Customer) => {
    setEditing(c);
    setForm({
      type: c.type,
      name: c.name,
      nameKhmer: c.nameKhmer ?? '',
      phone: c.phone ?? '',
      address: c.address ?? '',
      cid: c.cid ?? '',
      email: c.email ?? '',
      tin: c.tin ?? '',
      countryCode: c.countryCode ?? '',
      efiling: c.efiling ?? false,
      representative: c.representative ?? '',
      site: c.site ?? '',
      businessType: c.businessType ?? undefined,
      birthDate: c.birthDate ?? null,
      sex: c.sex ?? null,
      insurance: c.insurance ?? '',
      heightCm: c.heightCm ?? null,
      weightKg: c.weightKg ?? null,
      studentNo: c.studentNo ?? '',
      guardianName: c.guardianName ?? '',
      guardianPhone: c.guardianPhone ?? '',
      guardianEmail: c.guardianEmail ?? '',
      // Omitting a field here wipes it: update sends the whole form
      // and the server writes null for anything absent.
      remark: c.remark ?? '',
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(form.type === 'business' && !isPatient ? 'Company name is required' : 'Name is required');
      return;
    }
    // Patients: the Business Type / Representative inputs are hidden
    // (see the form JSX), but the backend still enforces "business
    // customer requires representative". Seed the field with the
    // patient's own name so the row saves without an extra prompt —
    // the value is just a placeholder; the Representative table
    // column reads it back if we ever surface it.
    // v-school-students — Student lens forces {type: 'individual'}
    // so the backend's business-only constraints (TIN required for
    // taxable, representative required for business) don't fire.
    // Students are natural people; no business fields apply.
    // v-customers-kind-separation — stamp the lens on outbound so
    // the server drops the row into the right dataset. `kind` is
    // immutable on the FE (dialog never re-lenses); each lens's
    // load/save are self-consistent.
    const kindOverride: customersApi.CustomerKind =
      isStudent ? 'student' : isPatient ? 'patient' : 'customer';
    const outboundForm = isPatient
      ? {
          ...form,
          type: 'business' as const,
          businessType: 'non_taxable' as const,
          representative: form.representative?.trim() || form.name.trim(),
          // E-Filing is a Sale-lens concept; a patient row is never a
          // GDT buyer, so it can't carry the annex requirement.
          efiling: false,
          kind: kindOverride,
        }
      : isStudent
      ? {
          ...form,
          type: 'individual' as const,
          businessType: undefined,
          efiling: false,
          kind: kindOverride,
        }
      : { ...form, kind: kindOverride };
    if (!isPatient && !isStudent && form.type === 'business') {
      // A stored non-taxable company is no longer a type this form
      // offers, so saving through the dialog means picking a real
      // one — otherwise the picker would say "pick one" and the Save
      // button would disagree with it. Inline cell edits still
      // round-trip such a row untouched, which is the way to fix a
      // phone number on a legacy record without re-typing it.
      if (!form.businessType || form.businessType === 'non_taxable') {
        toast.error('Pick a company type (Taxable / Overseas).');
        return;
      }
      // A taxable company always files its TIN. An overseas company
      // files a foreign tax ID, but only the annex makes it
      // mandatory — see efilingProblem().
      if (form.businessType === 'taxable' && !form.tin?.trim()) {
        toast.error('TIN is required for taxable businesses.');
        return;
      }
    }
    if (!isPhone(form.phone)) { toast.error('Phone number looks wrong'); return; }
    if (!isEmail(form.email)) { toast.error('Email address looks wrong'); return; }
    // v-customer-efiling-identity — same rules the server enforces,
    // said here so the operator hears it before the round-trip.
    if (!isPatient && !isStudent && form.efiling) {
      const problem = efilingProblem(form);
      if (problem) { toast.error(problem); return; }
    }
    if (isStudent) {
      if (!isPhone(form.guardianPhone)) { toast.error('Guardian phone looks wrong'); return; }
      if (!isEmail(form.guardianEmail)) { toast.error('Guardian email looks wrong'); return; }
    }
    setSaving(true);
    try {
      if (editing) {
        await customersApi.update(editing.id, outboundForm);
        toast.success(T.toastUpdated);
      } else {
        await customersApi.create(outboundForm);
        toast.success(T.toastCreated);
      }
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : T.toastSaveFail);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await customersApi.remove(deleteTarget.id);
      toast.success(`Deleted '${deleteTarget.name}'`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete');
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{T.pageTitle ?? t('nav.customers')}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canManageTelegramBot && (
            <Button
              variant="outline"
              size="icon"
              title="Telegram bot settings"
              aria-label="Telegram bot settings"
              onClick={() => setBotSettingsOpen(true)}
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => exportListToExcel({
              filename: T.exportFilename,
              sheetName: T.exportSheet,
              columns: isStudent ? [
                { header: 'Name',            value: c => c.name },
                { header: 'Student No',      value: c => c.studentNo ?? '' },
                { header: 'Phone',           value: c => c.phone ?? '' },
                { header: 'Birth date',      value: c => c.birthDate ?? '' },
                { header: 'Age',             value: c => {
                    const y = ageInYears(c.birthDate);
                    return y == null ? '' : y;
                  } },
                { header: 'Sex',             value: c => c.sex ?? '' },
                { header: 'Guardian',        value: c => c.guardianName ?? '' },
                { header: 'Guardian Phone',  value: c => c.guardianPhone ?? '' },
                { header: 'Guardian Email',  value: c => c.guardianEmail ?? '' },
                { header: 'Address',         value: c => c.address ?? '' },
                { header: 'Remark',          value: c => c.remark ?? '' },
                { header: 'Enroll Count',    value: c => c.enrollmentCount ?? 0 },
                { header: 'Registered',      value: c => c.createdAt ? c.createdAt.slice(0, 10) : '' },
              ] : isPatient ? [
                { header: 'Name',       value: c => c.name },
                { header: 'Phone',      value: c => c.phone ?? '' },
                { header: 'Birth date', value: c => c.birthDate ?? '' },
                { header: 'Sex',        value: c => c.sex ?? '' },
                { header: 'Height cm',  value: c => c.heightCm ?? '' },
                { header: 'Weight kg',  value: c => c.weightKg ?? '' },
                { header: 'Insurance',  value: c => c.insurance ?? '' },
                { header: 'Address',    value: c => c.address ?? '' },
              ] : [
                { header: 'Type',           value: c => c.type },
                { header: 'Name',           value: c => c.name },
                { header: 'Phone',          value: c => c.phone ?? '' },
                { header: 'Email',          value: c => c.email ?? '' },
                { header: 'CID',            value: c => c.cid ?? '' },
                { header: 'TIN',            value: c => c.tin ?? '' },
                { header: 'Representative', value: c => c.representative ?? '' },
                { header: 'Site',           value: c => c.site ?? '' },
                { header: 'Address',        value: c => c.address ?? '' },
              ],
              rows: filtered,
            })}
            disabled={filtered.length === 0}
            title={filtered.length === 0 ? 'Nothing to export' : 'Download the visible rows as Excel'}
          >
            <Download className="h-4 w-4 mr-1.5" /> Export
          </Button>
          {canAdd && (
            <Button
              variant="outline"
              onClick={() => setBulkUploadOpen(true)}
              title={T.bulkTooltip}
            >
              <Upload className="h-4 w-4 mr-1.5" /> Bulk Upload
            </Button>
          )}
          {canAdd && (
            <Button onClick={() => openAdd('individual')}>
              <Plus className="h-4 w-4 mr-1.5" /> {T.addButton}
            </Button>
          )}
        </div>
      </div>

      {/* Bulk upload from Excel — mirrors the pattern used for
          Invoice / Bill / Item imports. Feeds the parser the current
          roster so Name / TIN dupes surface at parse time.
          v-bulk-upload-lens: pass presentAs so the dialog swaps
          Customers / Patients / Students labels AND stamps the right
          kind on every imported row. */}
      <BulkUploadCustomersDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        existingCustomers={rows}
        presentAs={isStudent ? 'student' : isPatient ? 'patient' : 'customer'}
        onImported={() => { void load(); }}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="filter-strip">
            {/* Type filter tabs — Individual / Business / All. Hidden
                on the Patients + Students lenses: those lenses each
                pin to a single stored shape so the operator has no
                reason to filter by shape. */}
            <form onSubmit={onSearchSubmit} className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onBlur={() => void load()}
                placeholder="Search name, phone, TIN…"
                className="h-9 pl-7 w-64 text-sm"
              />
            </form>
            {!isPatient && !isStudent && (
              <DropdownSelect
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
                className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
                aria-label="Filter by type"
              >
                {TYPE_FILTERS.map(f => (
                  <option key={f.value} value={f.value}>Type : {f.label}</option>
                ))}
              </DropdownSelect>
            )}
            {/* Student lens: From/To range on createdAt, matching
                [[feedback-filter-strip-consistency]]. */}
            {isStudent && (
              <>
                <Label className="text-xs text-gray-500 shrink-0">From</Label>
                <div className="shrink-0"><DateInput value={fromDate || null} onChange={v => setFromDate(v ?? '')} max={toDate || undefined} /></div>
                <Label className="text-xs text-gray-500 shrink-0">To</Label>
                <div className="shrink-0"><DateInput value={toDate || null} onChange={v => setToDate(v ?? '')} min={fromDate || undefined} /></div>
              </>
            )}
            {hasFilters && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={clearFilters}>
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton rows={8} columns={Math.min(columnCount, 7)} />
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => void load()} />
          ) : (
            <>
              <ListTable>
                <TableHeader>
                  <TableRow>
                    {/* Type + Name merged — the leading icon (B for
                        business / person for individual) carries the
                        type, the text carries the name. Saves a
                        column without losing the distinction. */}
                    <TableHead>Name</TableHead>
                    {/* v-student-column-merge — Students lens hides
                        the Phone column: the student's own phone is
                        stacked under the Name cell, and the Contact
                        column consolidates guardian name + phone. */}
                    {!isStudent && <TableHead>Phone</TableHead>}
                    {/* Patients page swaps the accounting-oriented TIN /
                        Representative / Site columns for clinical
                        columns. Representative gets auto-seeded to the
                        patient's own name on save (backend enforces
                        non-null on business customers) but never
                        surfaces on the Patients lens. */}
                    {!isPatient && !isStudent && <TableHead>TIN</TableHead>}
                    {!isPatient && !isStudent && <TableHead>Representative</TableHead>}
                    {!isPatient && !isStudent && <TableHead>Site</TableHead>}
                    {/* v-customer-columns-contact — Email + Address at
                        the tail of the identity columns so the tenant
                        can scan them without opening the row's Edit
                        dialog. Only on the Customers lens (Patients +
                        Students already surface contact fields via
                        Contact / Guardian columns). */}
                    {!isPatient && !isStudent && <TableHead>Email</TableHead>}
                    {!isPatient && !isStudent && <TableHead className="max-w-[220px]">Address</TableHead>}
                    {isStudent && <TableHead className="w-[120px]">Birth date</TableHead>}
                    {isStudent && <TableHead className="w-[70px] text-right">Age</TableHead>}
                    {isStudent && <TableHead className="w-[80px]">Sex</TableHead>}
                    {isStudent && <TableHead className="w-[200px]">Contact</TableHead>}
                    {isStudent && <TableHead className="w-[90px] text-right">Enroll Count</TableHead>}
                    {isStudent && <TableHead className="w-[160px]">Remark</TableHead>}
                    {isStudent && <TableHead className="w-[110px]">Date</TableHead>}
                    {isPatient && <TableHead className="w-[120px]">Birth date</TableHead>}
                    {isPatient && <TableHead className="w-[70px] text-right">Age</TableHead>}
                    {isPatient && <TableHead className="w-[80px]">Sex</TableHead>}
                    {isPatient && <TableHead className="w-[80px] text-right">Height</TableHead>}
                    {isPatient && <TableHead className="w-[80px] text-right">Weight</TableHead>}
                    {isPatient && <TableHead className="w-[160px]">Insurance</TableHead>}
                    {isPatient && <TableHead className="w-[80px] text-right">Visits</TableHead>}
                    {canViewTelegram && (
                      <TableHead className="w-[160px]">Link</TableHead>
                    )}
                    <TableHead className="text-right w-[88px]">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.length === 0 && (
                    <ListEmpty colSpan={columnCount} noun={listNoun} filtered={hasFilters} />
                  )}
                  {pagination.paginatedItems.map(c => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {/* Patients lens forces every row to business+non_taxable
                              underneath, but visually a hospital tenant thinks of
                              a patient as a person — use the individual icon here
                              regardless of the stored type. */}
                          {isPatient ? (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded bg-teal-100 text-teal-700 shrink-0"
                              title="Patient"
                            >
                              <User className="h-3 w-3" />
                            </span>
                          ) : c.type === 'business' ? (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded bg-violet-100 text-violet-700 shrink-0"
                              title="Business"
                            >
                              <Building2 className="h-3 w-3" />
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded bg-emerald-100 text-emerald-700 shrink-0"
                              title="Individual"
                            >
                              <User className="h-3 w-3" />
                            </span>
                          )}
                          {/* v-student-column-merge — Students lens
                              stacks Student No + own phone under the
                              name so the merged "Student" column is
                              the single go-to for identity. */}
                          {isStudent ? (
                            <span className="flex flex-col leading-tight">
                              <span>{c.name}</span>
                              <span className="text-[11px] text-gray-500 tabular-nums">
                                {c.studentNo || '—'}
                                {c.phone ? ` · ${c.phone}` : ''}
                              </span>
                            </span>
                          ) : (
                            <span>{c.name}</span>
                          )}
                        </div>
                        {/* v-doc-audit-line — creator / last editor (Students
                            lens shows it under its Date column instead) */}
                        {!isStudent && (
                          <DocAuditLine compact createdBy={c.createdByName} updatedBy={c.updatedByName} className="max-w-[180px] mt-0.5 font-normal" />
                        )}
                      </TableCell>
                      {/* v-customers-inline-cell — Phone / TIN /
                          Representative / Site edit in-place. Click
                          → type → Enter or blur to save; Escape
                          reverts. Individual rows render the SAME
                          input in disabled mode so row heights and
                          dash alignment stay consistent (server
                          strips TIN / Rep / Site for individuals —
                          see CustomerService.applyTypeRules). */}
                      {!isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600">
                          <InlineTextCell
                            value={c.phone ?? ''}
                            disabled={!canEdit}
                            inputType="tel"
                            ariaLabel={`Phone for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { phone: next }); }}
                          />
                        </TableCell>
                      )}
                      {!isPatient && !isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600">
                          <InlineTextCell
                            value={c.tin ?? ''}
                            disabled={!canEdit || c.type !== 'business'}
                            ariaLabel={`TIN for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { tin: next }); }}
                          />
                        </TableCell>
                      )}
                      {!isPatient && !isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600">
                          <InlineTextCell
                            value={c.representative ?? ''}
                            disabled={!canEdit || c.type !== 'business'}
                            ariaLabel={`Representative for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { representative: next }); }}
                          />
                        </TableCell>
                      )}
                      {!isPatient && !isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600 max-w-[200px]" title={c.site || ''}>
                          <InlineTextCell
                            value={c.site ?? ''}
                            disabled={!canEdit || c.type !== 'business'}
                            inputType="url"
                            ariaLabel={`Site for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { site: next }); }}
                          />
                        </TableCell>
                      )}
                      {/* v-customer-columns-contact — Email + Address
                          inline-editable via the same InlineTextCell
                          used by the earlier fields, so the whole
                          contact strip reads as one uniform surface. */}
                      {!isPatient && !isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600 max-w-[200px]" title={c.email || ''}>
                          <InlineTextCell
                            value={c.email ?? ''}
                            disabled={!canEdit}
                            inputType="email"
                            ariaLabel={`Email for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { email: next }); }}
                          />
                        </TableCell>
                      )}
                      {!isPatient && !isStudent && (
                        <TableCell className="p-1 text-sm text-gray-600 max-w-[220px]" title={c.address || ''}>
                          <InlineTextCell
                            value={c.address ?? ''}
                            disabled={!canEdit}
                            ariaLabel={`Address for ${c.name}`}
                            onSave={(next) => { void patchCustomer(c, { address: next }); }}
                          />
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-gray-600 tabular-nums">
                          {c.birthDate || '—'}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-right tabular-nums text-gray-600">
                          {(() => {
                            const y = ageInYears(c.birthDate);
                            return y == null ? '—' : `${y}y`;
                          })()}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-gray-600 capitalize">
                          {c.sex ?? '—'}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-gray-600 max-w-[200px]" title={c.guardianName || ''}>
                          {c.guardianName || c.guardianPhone ? (
                            <span className="flex flex-col leading-tight">
                              <span className="truncate">{c.guardianName || '—'}</span>
                              <span className="text-[11px] text-gray-500 tabular-nums">
                                {c.guardianPhone || '—'}
                              </span>
                            </span>
                          ) : '—'}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-right tabular-nums text-gray-600"
                          title="Lifetime enrollments (all statuses)">
                          {c.enrollmentCount ?? 0}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-gray-600 max-w-[160px] truncate" title={c.remark || ''}>
                          {c.remark || '—'}
                        </TableCell>
                      )}
                      {isStudent && (
                        <TableCell className="text-sm text-gray-600 tabular-nums">
                          {c.createdAt ? c.createdAt.slice(0, 10) : '—'}
                          {/* v-doc-audit-line — creator / last editor */}
                          <DocAuditLine compact createdBy={c.createdByName} updatedBy={c.updatedByName} className="max-w-[180px]" />
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-gray-600 tabular-nums">
                          {c.birthDate || '—'}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-right tabular-nums text-gray-600">
                          {(() => {
                            const y = ageInYears(c.birthDate);
                            return y == null ? '—' : `${y}y`;
                          })()}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-gray-600 capitalize">
                          {c.sex ?? '—'}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-right tabular-nums text-gray-600">
                          {c.heightCm != null ? `${c.heightCm} cm` : '—'}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-right tabular-nums text-gray-600">
                          {c.weightKg != null ? `${c.weightKg} kg` : '—'}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-gray-600 max-w-[160px] truncate" title={c.insurance || ''}>
                          {c.insurance || '—'}
                        </TableCell>
                      )}
                      {isPatient && (
                        <TableCell className="text-sm text-right tabular-nums">
                          {visitCountById.get(c.id) ?? 0}
                        </TableCell>
                      )}
                      {canViewTelegram && (
                        <TableCell>
                          <TelegramCell
                            customer={c}
                            linked={linkedById.get(c.id) ?? null}
                            canShare={canShareTelegram}
                            canUnlink={canUnlinkTelegram}
                            audienceLabel={T.botLabel.toLowerCase()}
                            onChanged={() => { void load(); }}
                          />
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <div className="inline-flex gap-1">
                          {canEdit && (
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(c)}
                              title={T.editTooltip}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canRemove && (
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => setDeleteTarget(c)}
                              title={T.deleteTooltip}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ListTable>
              {pagination.totalPages > 1 && (
                <div className="mt-4">
                  <Pagination
                    currentPage={pagination.currentPage}
                    totalPages={pagination.totalPages}
                    onPageChange={pagination.goToPage}
                    startIndex={(pagination.currentPage - 1) * 25}
                    endIndex={Math.min(pagination.currentPage * 25, filtered.length)}
                    totalItems={filtered.length}
                  />
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit dialog. Column-flex + max-h on the content keeps
          the dialog from overflowing a 14"-class laptop screen where
          the form (esp. business with all conditional fields open) is
          taller than the viewport. Header + footer stay pinned; the
          middle scrolls. */}
      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!o) setDialogOpen(false); }}>
        <DialogContent className="max-w-lg max-h-[90vh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-6 pb-3 shrink-0">
            {/* Description text used to sit under the title. On the
                Patients lens the wording is short enough to fit a
                tooltip, keeping the header compact — same pattern as
                InvoiceFormDialog. Sale > Customer keeps the visible
                description because the type-branched hint is
                genuinely useful mid-form. */}
            <DialogTitle className="flex items-center gap-1.5">
              {editing ? `Edit ${editing.name}` : T.newDialog}
              {/* Every branch (Patient / Student / Business /
                  Individual) surfaces its hint through the same Info
                  tooltip pattern so the dialog header stays compact.
                  The visible DialogDescription is sr-only below. */}
              <TooltipProvider delayDuration={120}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="text-gray-400 hover:text-gray-600"
                      aria-label="Form description"
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-xs">
                    {isStudent
                      ? 'Only the student name is required. Add contact + guardian details as available.'
                      : isPatient
                        ? 'Only the patient name is required. Add contact + clinical fields as available.'
                        : form.type === 'business'
                          ? 'Business customer — a taxable one files its TIN.'
                          : 'Individual customer — only name is required.'}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </DialogTitle>
            {/* SR-only across every branch now — the tooltip on the
                Info button surfaces the same copy visually. */}
            <DialogDescription className="sr-only">
              {isStudent
                ? 'Only the student name is required. Add contact + guardian details as available.'
                : isPatient
                  ? 'Only the patient name is required. Add contact + clinical fields as available.'
                  : form.type === 'business'
                    ? 'Business customer — a taxable one files its TIN.'
                    : 'Individual customer — only name is required.'}
            </DialogDescription>
            {/* v-doc-audit-line — creator / last editor, edit mode only */}
            {editing && (
              <DocAuditLine createdBy={editing.createdByName} updatedBy={editing.updatedByName} className="mt-1" />
            )}
          </DialogHeader>

          {/* Scrollable form body — overflow-y-auto here, not on the
              root, so the footer remains visible no matter how tall
              the body gets. */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 space-y-4">

          {/* Type picker — segmented control, disabled when editing so a
              row can't silently switch shape and orphan business-only
              fields. Edits stay within a type; create a new row to switch.
              Hidden on Patients + Students lenses: those force the
              underlying type / businessType (see submit()) so the
              business validation never fires and the clinical /
              guardian form stays uncluttered by accounting concepts. */}
          {!isPatient && !isStudent && (
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!!editing}
                  onClick={() => setForm(f => ({ ...f, type: 'individual' }))}
                  className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${
                    form.type === 'individual'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                      : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                  } ${editing ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <User className="h-4 w-4" /> Individual
                </button>
                <button
                  type="button"
                  disabled={!!editing}
                  onClick={() => setForm(f => ({ ...f, type: 'business' }))}
                  className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${
                    form.type === 'business'
                      ? 'bg-violet-50 border-violet-300 text-violet-700'
                      : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                  } ${editing ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <Building2 className="h-4 w-4" /> Business
                </button>
              </div>
            </div>
          )}

          {/* v-customer-efiling-identity — off by default. A shop
              records a hundred walk-ins a day and will not stop to ask
              each one for an ID card; the buyer who wants a proper tax
              invoice gets this turned on, and the form then asks for
              exactly what that buyer type's GDT annex sheet asterisks. */}
          {!isPatient && !isStudent && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-gray-200 px-3 py-2">
              <div className="min-w-0">
                <Label htmlFor="cust-efiling" className="text-xs">E-Filing</Label>
                <div className="text-[10px] text-gray-500 leading-tight">
                  {annex === 'person'
                    ? 'GDT files this buyer as a non-taxable person (code 2).'
                    : annex === 'overseas'
                    ? 'GDT files this buyer as an overseas company (code 3).'
                    : annex === 'taxable'
                    ? 'GDT files this buyer as a taxable person (code 1).'
                    : form.efiling
                    ? 'Pick a company type — it decides which fields GDT needs.'
                    : 'Report this buyer to GDT. Its type then decides which fields are required.'}
                </div>
              </div>
              <Switch
                id="cust-efiling"
                checked={!!form.efiling}
                onCheckedChange={(v) => setForm(f => ({
                  ...f,
                  efiling: v,
                  // Switching off hides the Khmer name, so drop text
                  // nobody can see any more — what you see is what
                  // gets saved. A value the row arrived with is kept,
                  // and keeps the field on screen.
                  nameKhmer: v || editing?.nameKhmer ? f.nameKhmer : '',
                }))}
              />
            </div>
          )}

          {/* Field order is by requirement, not by topic: whatever the
              operator MUST fill comes first, and what decides what else
              is required comes first of all — here the company type,
              which chooses between a TIN and a foreign tax ID. Optional
              fields follow in descending usefulness. Same rule in every
              form; see [[feedback-required-fields-first]]. */}
          <div className="space-y-3">
            {form.type === 'business' && !isPatient && !isStudent && (
              <>
                {/* Company type — Taxable or Overseas, the only two
                    companies GDT knows. The third code, non-taxable
                    person, is the Individual type above. Hidden on the
                    Patients lens, which forces businessType='non_taxable'. */}
                <div className="space-y-1.5">
                  <Label className="text-xs">
                    Company type<span className="text-red-500"> *</span>
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    {BUSINESS_TYPE_OPTIONS.map((opt) => {
                      const active = form.businessType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm(f => ({
                            ...f,
                            businessType: opt.value,
                            // Both taxable and overseas companies file
                            // an identification number, so the TIN
                            // survives that switch; only a non-taxable
                            // row has none to carry.
                            tin: opt.value === 'non_taxable' ? '' : f.tin,
                            // Country code is an overseas-only column.
                            countryCode: opt.value === 'oversee' ? f.countryCode : '',
                          }))}
                          className={`text-left rounded-md border px-3 py-2 transition-colors ${
                            active
                              ? 'bg-violet-50 border-violet-300 text-violet-700'
                              : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                          }`}
                          title={opt.hint}
                        >
                          <div className="text-sm font-medium">{opt.label}</div>
                          <div className="text-[10px] text-gray-500 leading-tight">{opt.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                  {/* An old row saved as non-taxable now matches no
                      option, so the picker opens empty. Said once,
                      here, rather than leaving it looking like the
                      choice was lost. */}
                  {form.businessType === 'non_taxable' && (
                    <div className="text-[10px] text-amber-700">
                      Saved as Non-taxable, which GDT does not file as a company. Pick one.
                    </div>
                  )}
                </div>
              </>
            )}

            {/* The two names are one thought — the same name in two
                scripts — so they sit on one row whenever both are
                shown, rather than with half the form between them. */}
            {showKhmerName ? (
              <div className="grid grid-cols-2 gap-3">
                {nameField}
                {khmerNameField}
              </div>
            ) : nameField}

            {/* Right under the name for every type. For a person this
                IS the identifier GDT reads into journal column E; for a
                company that is the TIN below, and this stays the shop's
                own reference — but it belongs beside the name either
                way, so the form reads the same whichever type is on. */}
            {!isStudent && cidField}


            {form.type === 'business' && !isPatient && !isStudent && (
              <>
                {(form.businessType === 'taxable' || form.businessType === 'oversee') && (
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-tin" className="text-xs">
                      {form.businessType === 'oversee' ? 'Foreign tax ID' : 'TIN'}
                      <Star when={form.businessType === 'taxable' || annex === 'overseas'} />
                    </Label>
                    <Input
                      id="cust-tin"
                      value={form.tin ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, tin: e.target.value }))}
                      placeholder={form.businessType === 'oversee' ? 'Tax number in the home country' : 'K001-1234567'}
                      maxLength={LEN.tin}
                    />
                  </div>
                )}

                {/* Column E of the overseas annex. Free text: GDT
                    publishes its own country-code list and we do not
                    hold it, so the operator enters what the sheet
                    asks for rather than picking from an invented one. */}
                {form.businessType === 'oversee' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-country" className="text-xs">
                      Country code<Star when={annex === 'overseas'} />
                    </Label>
                    <Input
                      id="cust-country"
                      value={form.countryCode ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, countryCode: e.target.value.toUpperCase() }))}
                      placeholder="e.g. SG"
                      maxLength={8}
                    />
                  </div>
                )}
              </>
            )}

            {form.type === 'business' && !isPatient && !isStudent && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="cust-rep" className="text-xs">Representative</Label>
                  <Input
                    id="cust-rep"
                    value={form.representative ?? ''}
                    onChange={(e) => setForm(f => ({ ...f, representative: e.target.value }))}
                    placeholder="Name of the contact person"
                    maxLength={LEN.representative}
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-phone" className="text-xs">Phone<Star when={annex === 'overseas'} /></Label>
                <Input
                  id="cust-phone"
                  type="tel"
                  inputMode="tel"
                  value={form.phone ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, phone: maskPhone(e.target.value) }))}
                  maxLength={LEN.phone}
                  placeholder="+855 12 345 678"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cust-email" className="text-xs">Email<Star when={annex === 'overseas'} /></Label>
                <Input
                  id="cust-email"
                  type="email"
                  value={form.email ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, email: e.target.value }))}
                  placeholder="name@example.com"
                  maxLength={LEN.email}
                />
              </div>
            </div>

            {/* Patients lens — clinical block: DoB (→ derived age),
                Height, Weight, Insurance. Sale > Customer skips
                everything in here. */}
            {/* v-school-students — Student-only fields. Mirrors the
                Patient block except Height + Weight (see
                v-school-students-patient-parity). Layout:
                  row 1: Student No + DoB (with derived age)
                  row 2: Sex + Insurance
                  row 3: Guardian trio (name / phone / email)
                Business + Height/Weight are entirely skipped. */}
            {isStudent && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-student-no" className="text-xs">Student No</Label>
                    <Input
                      id="cust-student-no"
                      value={form.studentNo ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, studentNo: e.target.value }))}
                      placeholder="e.g. STU-001"
                      maxLength={LEN.studentNo}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-student-dob" className="text-xs">
                      Date of birth
                      {(() => {
                        const y = ageInYears(form.birthDate);
                        return y == null ? null : (
                          <span className="text-gray-500 font-normal"> · {y} years</span>
                        );
                      })()}
                    </Label>
                    <DateInput
                      value={form.birthDate ?? null}
                      onChange={(v) => setForm(f => ({ ...f, birthDate: v || null }))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-student-sex" className="text-xs">Sex</Label>
                    <SexSelect
                      id="cust-student-sex"
                      value={form.sex ?? null}
                      onChange={(sex) => setForm(f => ({ ...f, sex }))}
                    />
                  </div>
                  {/* V214 / v-student-remark-swap — Insurance
                      dropped for students (belongs to Patients).
                      Remark takes its slot for a free-text note. */}
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-student-remark" className="text-xs">Remark</Label>
                    <Input
                      id="cust-student-remark"
                      value={form.remark ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, remark: e.target.value }))}
                      maxLength={LEN.longText}
                      placeholder="Optional note"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600">Contact</Label>
                  <div className="grid grid-cols-3 gap-3">
                    <Input
                      value={form.guardianName ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, guardianName: e.target.value }))}
                      placeholder="Full name"
                      maxLength={LEN.guardianName}
                    />
                    <Input
                      type="tel"
                      inputMode="tel"
                      value={form.guardianPhone ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, guardianPhone: maskPhone(e.target.value) }))}
                      placeholder="+855 12 345 678"
                      maxLength={LEN.phone}
                    />
                    <Input
                      type="email"
                      value={form.guardianEmail ?? ''}
                      onChange={(e) => setForm(f => ({ ...f, guardianEmail: e.target.value }))}
                      placeholder="guardian@example.com"
                      maxLength={LEN.email}
                    />
                  </div>
                </div>
              </div>
            )}

            {isPatient && (
              <div className="space-y-3">
                <div className="grid grid-cols-4 gap-3">
                  <div className="space-y-1.5 col-span-2">
                    <Label htmlFor="cust-birth-date" className="text-xs">
                      Date of birth
                      {(() => {
                        const y = ageInYears(form.birthDate);
                        return y == null ? null : (
                          <span className="text-gray-500 font-normal"> · {y} years</span>
                        );
                      })()}
                    </Label>
                    <DateInput
                      value={form.birthDate ?? null}
                      onChange={(v) => setForm(f => ({ ...f, birthDate: v || null }))}
                    />
                  </div>
                  <div className="space-y-1.5 col-span-2">
                    <Label htmlFor="cust-sex" className="text-xs">Sex</Label>
                    <SexSelect
                      id="cust-sex"
                      value={form.sex ?? null}
                      onChange={(sex) => setForm(f => ({ ...f, sex }))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-height" className="text-xs">Height (cm)</Label>
                    <Input
                      id="cust-height"
                      type="number" step="0.1" min="0" max="999.9"
                      className="tabular-nums"
                      value={form.heightCm == null ? '' : String(form.heightCm)}
                      onChange={(e) => {
                        const v = maskNumber(e.target.value, NUM.measure);
                        setForm(f => ({ ...f, heightCm: v === '' ? null : Number(v) }));
                      }}
                      placeholder="e.g. 168"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cust-weight" className="text-xs">Weight (kg)</Label>
                    <Input
                      id="cust-weight"
                      type="number" step="0.1" min="0" max="999.9"
                      className="tabular-nums"
                      value={form.weightKg == null ? '' : String(form.weightKg)}
                      onChange={(e) => {
                        const v = maskNumber(e.target.value, NUM.measure);
                        setForm(f => ({ ...f, weightKg: v === '' ? null : Number(v) }));
                      }}
                      placeholder="e.g. 62"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cust-insurance" className="text-xs">Insurance</Label>
                  <Input
                    id="cust-insurance"
                    value={form.insurance ?? ''}
                    onChange={(e) => setForm(f => ({ ...f, insurance: e.target.value }))}
                    placeholder="Provider / policy number"
                    maxLength={LEN.insurance}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="cust-addr" className="text-xs">Address<Star when={annex === 'overseas'} /></Label>
              <Textarea
                id="cust-addr"
                value={form.address ?? ''}
                onChange={(e) => setForm(f => ({ ...f, address: e.target.value }))}
                placeholder="Street, sangkat, khan, province"
                rows={2}
                maxLength={LEN.longText}
              />
            </div>

            {form.type === 'business' && !isPatient && !isStudent && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="cust-site" className="text-xs">Site</Label>
                  <Input
                    id="cust-site"
                    value={form.site ?? ''}
                    onChange={(e) => setForm(f => ({ ...f, site: e.target.value }))}
                    placeholder="https://example.com or @social-handle"
                    maxLength={LEN.site}
                  />
                </div>
              </>
            )}
          </div>

          </div>

          <DialogFooter className="px-6 py-4 border-t shrink-0">
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete '{deleteTarget?.name}'?</AlertDialogTitle>
            <AlertDialogDescription>
              The customer record will be removed. References from future modules
              (invoices, receipts) won't backfill — delete only when you're sure.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 text-white hover:bg-red-700">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {canManageTelegramBot && (
        <CustomerTelegramBotSettingsDialog
          open={botSettingsOpen}
          onOpenChange={setBotSettingsOpen}
          audienceLabel={T.botLabel}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Telegram column cell                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Renders the Telegram linkage state for one customer row.
 *
 *   • Not linked yet → "Share link" button. Click mints a 24-hour
 *     deep-link URL and pops a dialog with a Copy button so the
 *     operator can paste it to the customer.
 *   • Linked         → "@username" pill + a quiet "Unlink" action
 *     that drops the chat binding (the customer can be re-shared
 *     afterwards with a fresh link).
 *
 * Permissions: parent gates {@code canShare} on telegram.create and
 * {@code canUnlink} on telegram.delete; we just respect them.
 */
function TelegramCell({
  customer, linked, canShare, canUnlink, audienceLabel = 'customer', onChanged,
}: {
  customer: customersApi.Customer;
  linked: telegramApi.TelegramCustomer | null;
  canShare: boolean;
  canUnlink: boolean;
  /** Lowercase lens noun ("customer" / "student") for the unlink
   *  confirmation, so a school page doesn't call its students
   *  customers. */
  audienceLabel?: string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // Unlink is destructive (chat binding goes away — the customer
  // would need a fresh deep-link to reconnect), so the click opens
  // a confirmation prompt before firing the API.
  const [confirmUnlinkOpen, setConfirmUnlinkOpen] = useState(false);

  const share = async () => {
    setBusy(true);
    try {
      const res = await telegramApi.generateLink(customer.id);
      setLinkUrl(res.url);
      setExpiresAt(res.expiresAt);
      setCopied(false);
      setOpen(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Generate link failed');
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    try {
      await telegramApi.unlinkCustomer(customer.id);
      toast.success(`${customer.name} unlinked from Telegram`);
      setConfirmUnlinkOpen(false);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unlink failed');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!linkUrl) return;
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
      toast.success('Link copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Failed to copy to clipboard');
    }
  };

  // Connected — show a compact "Connected" pill; hover / tap-focus
  // reveals the actual Telegram identity (display name + @handle +
  // chat id) as a tooltip. Display name is what Telegram returned
  // for first_name+last_name, falling back to @username; both are
  // shown in the tooltip so the operator can tell "Mr Dara
  // (@dara_tg)" from another Dara with a different chat.
  if (linked) {
    const display =
      linked.displayName?.trim()
      || (linked.telegramUsername ? `@${linked.telegramUsername}` : `Chat #${linked.chatId}`);
    const handle = linked.telegramUsername ? `@${linked.telegramUsername}` : null;
    return (
      <div className="flex items-center gap-1.5">
        {/* v-telegram-linked-tooltip — inline stacked "Name / @handle"
            replaced with a single-badge + tooltip so the Link column
            width doesn't wobble with the longest name in view.
            Radix Tooltip mounts via portal so the row's overflow
            doesn't clip it. */}
        <TooltipProvider delayDuration={120}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5 cursor-help"
                aria-label={`Connected as ${display}${handle ? ' ' + handle : ''}`}
              >
                <CheckCircle2 className="h-3 w-3" />
                Connected
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
              <div className="font-medium">{display}</div>
              {handle && <div className="tabular-nums text-gray-300">{handle}</div>}
              <div className="tabular-nums text-gray-300">Chat #{linked.chatId}</div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {canUnlink && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
            onClick={() => setConfirmUnlinkOpen(true)}
            disabled={busy}
            title="Unlink this Telegram chat"
            aria-label="Unlink this Telegram chat"
          >
            <Link2Off className="h-3.5 w-3.5" />
          </Button>
        )}
        {/* Confirm-before-destructive — the chat binding is per-bot,
            so re-linking later means generating a fresh deep-link
            and the customer clicking /start again. Worth a 1-click
            "are you sure?" interstitial. */}
        <AlertDialog open={confirmUnlinkOpen} onOpenChange={setConfirmUnlinkOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Unlink {customer.name} from Telegram?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {linked?.telegramUsername
                  ? <>The chat <span className="tabular-nums">@{linked.telegramUsername}</span> will no longer receive invoices from this {audienceLabel}.</>
                  : <>This chat will no longer receive invoices from this {audienceLabel}.</>}
                {' '}You can re-share a fresh link later — the {audienceLabel} will need to click <strong>Start</strong> on Telegram again to reconnect.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={unlink}
                className="bg-red-600 hover:bg-red-700"
                disabled={busy}
              >
                Unlink
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          {canShare ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={share}
              disabled={busy}
            >
              <Send className="h-3 w-3 mr-1" />
              {busy ? 'Generating…' : 'Share'}
            </Button>
          ) : (
            <span className="text-xs text-gray-400">—</span>
          )}
          {/* Recheck — useful right after sharing a link so the
              operator can poll for the customer's /start click
              without refreshing the whole page. */}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0 text-gray-400 hover:text-gray-700"
            onClick={() => onChanged()}
            disabled={busy}
            title="Check if the customer has connected"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Generated-link dialog. Pops once the API returns; the
          operator copies the URL and pastes it to the customer.
          On close we refresh the parent so a customer who clicks
          /start while the dialog is open shows up as connected
          without a manual page refresh. */}
      <Dialog open={open} onOpenChange={(next) => {
        setOpen(next);
        if (!next) onChanged();
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share Telegram link</DialogTitle>
            <DialogDescription>
              Send this link to <span className="font-medium">{customer.name}</span>.
              After they click <strong>Start</strong> on Telegram, their chat
              will be bound to this customer record.
            </DialogDescription>
          </DialogHeader>
          {linkUrl && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input value={linkUrl} readOnly className="tabular-nums text-xs" />
                <Button variant="outline" size="sm" onClick={copyLink}>
                  {copied
                    ? <><Check className="h-3.5 w-3.5 mr-1" /> Copied</>
                    : <><Copy className="h-3.5 w-3.5 mr-1" /> Copy</>}
                </Button>
              </div>
              {expiresAt && (
                <div className="text-[11px] text-gray-500">
                  Expires {new Date(expiresAt).toLocaleString()}. Generate a fresh one if it lapses.
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { onChanged(); toast.success('Checked'); }}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              Check connection
            </Button>
            <Button onClick={() => setOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
