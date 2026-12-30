import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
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
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { DocAuditLine } from '../common/DocAuditLine';
import * as vendorsApi from '../../api/vendors';
import { Plus, Pencil, Trash2, Search, User, Building2, RefreshCw, Upload } from 'lucide-react';
import { BulkUploadVendorsDialog } from '../common/BulkUploadVendorsDialog';
import { toast } from 'sonner';
import { LEN, maskPhone, isPhone } from '../../utils/validation';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { DropdownSelect } from '../common/DropdownSelect';
import { Switch } from '../ui/switch';

const TYPE_FILTERS: ReadonlyArray<{ value: 'all' | vendorsApi.VendorType; label: string }> = [
  { value: 'all',         label: 'All' },
  { value: 'individual',  label: 'Individuals' },
  { value: 'business',    label: 'Businesses' },
];

/** A red asterisk, shown only while the field beside it is actually
 *  required. Requirements here move with the E-Filing switch, so a
 *  permanent star would lie half the time. */
function Star({ when }: { when: boolean }) {
  return when ? <span className="text-red-500"> *</span> : null;
}

/** The GDT annex sheets, read as code. Mirrors VendorService's
 *  requireAnnexFields so the user hears it before the round-trip, in
 *  the same words. */
function efilingProblem(f: vendorsApi.VendorRequest): string | null {
  const blank = (v?: string | null) => !v || !v.trim();
  const needs = (what: string) => `E-Filing is on for this vendor, so GDT requires ${what}.`;
  if (f.type === 'individual') {
    if (blank(f.cid))       return needs('an ID card number');
    if (blank(f.nameKhmer)) return needs('a name in Khmer');
    return null;
  }
  if (f.businessType === 'non_taxable') {
    return 'GDT files a company as Taxable or Overseas. A non-taxable person is an Individual, '
      + 'so change the type rather than reporting a non-taxable company.';
  }
  if (f.businessType === 'oversee') {
    if (blank(f.tin))         return needs('a foreign tax identification number');
    if (blank(f.nameKhmer))   return needs('the enterprise name in Khmer');
    if (blank(f.countryCode)) return needs('a country code');
    if (blank(f.phone))       return needs('a phone number');
    if (blank(f.email))       return needs('an email address');
    if (blank(f.address))     return needs('an address');
    return null;
  }
  if (blank(f.nameKhmer)) return needs('the company name in Khmer');
  return null;
}

/** V346 gave vendors a tax classification; V467 narrowed the choice to
 *  the two GDT files as a company. Code 2 — non-taxable — is a *person*
 *  on the GDT sheet, which is our Individual type, so offering it here
 *  only ever produced a row GDT cannot file. */
const COMPANY_TYPE_OPTIONS: ReadonlyArray<{ value: vendorsApi.VendorBusinessType; label: string; hint: string }> = [
  { value: 'taxable', label: 'Taxable',  hint: 'Registered for VAT — TIN required' },
  { value: 'oversee', label: 'Overseas', hint: 'Company outside Cambodia — foreign tax ID' },
];

const emptyForm: vendorsApi.VendorRequest = {
  type: 'individual',
  name: '',
  nameKhmer: '',
  phone: '',
  address: '',
  cid: '',
  email: '',
  tin: '',
  representative: '',
  site: '',
  businessType: undefined,
  countryCode: '',
  efiling: false,
};

/**
 * Accountant → Vendors. Two shapes:
 *   - Individual: name, phone, address
 *   - Business:   company name, company type, TIN, phone, address, site
 *
 * Backend enforces type-specific required fields (a business picks a
 * company type; a taxable one files a TIN) and, when E-Filing is on,
 * the GDT annex fields for that supplier type. The form mirrors that
 * with conditional inputs and the same client-side validation, so the
 * user sees the message before the round-trip.
 */
export function Vendors() {
  const { t } = useI18n();
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd = canCreate('vendor');
  const canEdit = canUpdate('vendor');
  const canRemove = canDelete('vendor');

  const [rows, setRows] = useState<vendorsApi.Vendor[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | vendorsApi.VendorType>('all');

  // Edit-dialog state. `editing` null = closed.
  const [editing, setEditing] = useState<vendorsApi.Vendor | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<vendorsApi.VendorRequest>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<vendorsApi.Vendor | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Server-side pagination would matter at the 5k-row scale; for now
      // we pull a generous page and paginate client-side so the search +
      // filter stay snappy without round-trips per keystroke.
      const res = await vendorsApi.list({
        q: search.trim() || undefined,
        type: typeFilter === 'all' ? undefined : typeFilter,
        size: 200,
      });
      setRows(res.content ?? []);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load vendors');
    } finally {
      setLoading(false);
    }
  };

  // Type changes refetch at once; typing in Search refetches after a
  // short pause (it used to wait for Enter / blur, so the list looked
  // unfiltered while the box said otherwise).
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; void load(); return; }
    const t = setTimeout(() => { void load(); }, 300);
    return () => clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [typeFilter, search]);

  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void load();
  };
  const hasFilter = !!search.trim() || typeFilter !== 'all';
  const clearFilters = () => { setSearch(''); setTypeFilter('all'); };

  const filtered = useMemo(() => {
    // Server already filtered by type+q on the last fetch; this is just
    // a defensive re-filter so a stale prop doesn't show through.
    if (typeFilter === 'all') return rows;
    return rows.filter(r => r.type === typeFilter);
  }, [rows, typeFilter]);

  const pagination = usePagination(filtered, 25);

  const openAdd = (defaultType: vendorsApi.VendorType = 'individual') => {
    setEditing(null);
    setForm({ ...emptyForm, type: defaultType });
    setDialogOpen(true);
  };
  const openEdit = (c: vendorsApi.Vendor) => {
    setEditing(c);
    // Every field the server overwrites has to be loaded here: update
    // sends the whole form, so a field left out of this map is written
    // back as null (that is how cid / email / businessType used to be
    // wiped by any edit of a bulk-uploaded vendor).
    setForm({
      type: c.type,
      name: c.name,
      nameKhmer: c.nameKhmer ?? '',
      phone: c.phone ?? '',
      address: c.address ?? '',
      cid: c.cid ?? '',
      email: c.email ?? '',
      tin: c.tin ?? '',
      representative: c.representative ?? '',
      site: c.site ?? '',
      businessType: c.businessType ?? undefined,
      countryCode: c.countryCode ?? '',
      efiling: c.efiling ?? false,
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(form.type === 'business' ? 'Company name is required' : 'Name is required');
      return;
    }
    if (form.type === 'business') {
      // 'non_taxable' is still a legal value on the wire — old rows
      // carry it — but it is no longer something you can choose, so a
      // row that opens with it has to be resolved before it saves.
      if (!form.businessType || form.businessType === 'non_taxable') {
        toast.error('Pick a company type (Taxable / Overseas).'); return;
      }
      if (form.businessType === 'taxable' && !form.tin?.trim()) {
        toast.error('TIN is required for taxable businesses.'); return;
      }
    }
    if (!isPhone(form.phone)) { toast.error('Phone number looks wrong'); return; }
    if (form.efiling) {
      const problem = efilingProblem(form);
      if (problem) { toast.error(problem); return; }
    }
    setSaving(true);
    try {
      if (editing) {
        await vendorsApi.update(editing.id, form);
        toast.success('Vendor updated');
      } else {
        await vendorsApi.create(form);
        toast.success('Vendor created');
      }
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save vendor');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await vendorsApi.remove(deleteTarget.id);
      toast.success(`Deleted '${deleteTarget.name}'`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete');
      setDeleteTarget(null);
    }
  };

  /** Which GDT annex sheet this vendor would be filed on, or null when
   *  it is not reported at all. Every star on the form reads this. */
  const annex: 'person' | 'overseas' | 'taxable' | null =
    !form.efiling ? null
    : form.type === 'individual' ? 'person'
    : form.businessType === 'oversee' ? 'overseas'
    : form.businessType === 'taxable' ? 'taxable' : null;

  // Khmer name is GDT's ask, so it stays out of the way until the row
  // is reported — unless the row already has one, which would make
  // hiding it look like deletion.
  const showKhmerName = !!form.efiling || !!editing?.nameKhmer;

  const nameField = (
    <div className="space-y-1.5">
      <Label htmlFor="vend-name" className="text-xs">
        {form.type === 'business' ? 'Company name' : 'Name'}<span className="text-red-500"> *</span>
      </Label>
      <Input
        id="vend-name"
        value={form.name}
        onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
        maxLength={LEN.name}
        placeholder={form.type === 'business' ? 'Acme Co., Ltd.' : 'Vendor name'}
      />
    </div>
  );

  const khmerNameField = (
    <div className="space-y-1.5">
      <Label htmlFor="vend-name-km" className="text-xs">
        {annex === 'overseas' ? 'Enterprise name in Khmer' : 'Khmer name'}
        <Star when={annex !== null} />
      </Label>
      <Input
        id="vend-name-km"
        value={form.nameKhmer ?? ''}
        onChange={(e) => setForm(f => ({ ...f, nameKhmer: e.target.value }))}
        maxLength={LEN.name}
        placeholder="ឈ្មោះជាភាសាខ្មែរ"
      />
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{t('nav.vendors')}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canAdd && (
            <Button
              variant="outline"
              onClick={() => setBulkUploadOpen(true)}
              title="Bulk upload vendors from an Excel workbook"
            >
              <Upload className="h-4 w-4 mr-1.5" /> Bulk Upload
            </Button>
          )}
          {canAdd && (
            <Button onClick={() => openAdd('individual')}>
              <Plus className="h-4 w-4 mr-1.5" /> Add Vendor
            </Button>
          )}
        </div>
      </div>

      {/* Bulk upload from Excel — mirrors the Customer / Item /
          Invoice / Bill imports. Feeds the parser the current roster
          so Name / TIN dupes surface at parse time. */}
      <BulkUploadVendorsDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        existingVendors={rows}
        onImported={() => { void load(); }}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="filter-strip">
            <form onSubmit={onSearchSubmit} className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone, TIN…"
                className="h-9 pl-7 w-64 text-sm"
              />
            </form>
            <DropdownSelect
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value as typeof typeFilter)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by type"
            >
              {TYPE_FILTERS.map(f => (
                <option key={f.value} value={f.value}>Type : {f.label}</option>
              ))}
            </DropdownSelect>
            {hasFilter && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={clearFilters}>
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading && filtered.length === 0 ? (
            <TableRowsSkeleton rows={6} columns={7} />
          ) : loadError && filtered.length === 0 ? (
            <ListError message={loadError} onRetry={() => void load()} />
          ) : filtered.length === 0 ? (
            <ListEmpty noun="vendors" filtered={hasFilter} />
          ) : (
            <>
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[150px]">Type</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>TIN</TableHead>
                    <TableHead>Representative</TableHead>
                    <TableHead>Site</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagination.paginatedItems.map(c => (
                    <TableRow key={c.id}>
                      <TableCell>
                        {c.type === 'business' ? (
                          <Badge variant="outline" className="border-violet-300 text-violet-700 bg-violet-50 gap-1">
                            <Building2 className="h-3 w-3" /> Business
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50 gap-1">
                            <User className="h-3 w-3" /> Individual
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-medium">
                        {c.name}
                        {/* v-doc-audit-line — creator / last editor */}
                        <DocAuditLine compact createdBy={c.createdByName} updatedBy={c.updatedByName} className="max-w-[180px] font-normal" />
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">{c.phone || '—'}</TableCell>
                      <TableCell className="text-sm text-gray-600">{c.tin || '—'}</TableCell>
                      <TableCell className="text-sm text-gray-600">{c.representative || '—'}</TableCell>
                      <TableCell className="text-sm text-gray-600 max-w-[200px] truncate" title={c.site || ''}>
                        {c.site || '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex gap-1">
                          {canEdit && (
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(c)} title="Edit" aria-label="Edit vendor">
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canRemove && (
                            <Button
                              size="icon" variant="ghost"
                              className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => setDeleteTarget(c)}
                              title="Delete" aria-label="Delete vendor"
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
                <Pagination
                  currentPage={pagination.currentPage}
                  totalPages={pagination.totalPages}
                  onPageChange={pagination.goToPage}
                  startIndex={(pagination.currentPage - 1) * 25}
                  endIndex={Math.min(pagination.currentPage * 25, filtered.length)}
                  totalItems={filtered.length}
                />

              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!o) setDialogOpen(false); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'New vendor'}</DialogTitle>
            <DialogDescription>
              {form.type === 'business'
                ? 'Business vendor — a taxable one files its TIN.'
                : 'Individual vendor — only name is required.'}
            </DialogDescription>
            {/* v-doc-audit-line — creator / last editor, edit mode only */}
            {editing && (
              <DocAuditLine createdBy={editing.createdByName} updatedBy={editing.updatedByName} className="mt-1" />
            )}
          </DialogHeader>

          {/* Type picker — segmented control, disabled when editing so a
              row can't silently switch shape and orphan business-only
              fields. Edits stay within a type; create a new row to switch. */}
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

          {/* v-vendor-efiling-identity — off by default. Most of a
              shop's suppliers are never reported by name; the one that
              issues a proper tax invoice gets this turned on, and the
              form then asks for exactly what that supplier type's GDT
              annex sheet asterisks. */}
          <div className="flex items-center justify-between gap-3 rounded-md border border-gray-200 px-3 py-2">
            <div className="min-w-0">
              <Label htmlFor="vend-efiling" className="text-xs">E-Filing</Label>
              <div className="text-[10px] text-gray-500 leading-tight">
                {annex === 'person'
                  ? 'GDT files this supplier as a non-taxable person (code 2).'
                  : annex === 'overseas'
                  ? 'GDT files this supplier as an overseas company (code 3).'
                  : annex === 'taxable'
                  ? 'GDT files this supplier as a taxable person (code 1).'
                  : form.efiling
                  ? 'Pick a company type — it decides which fields GDT needs.'
                  : 'Report this supplier to GDT. Its type then decides which fields are required.'}
              </div>
            </div>
            <Switch
              id="vend-efiling"
              checked={!!form.efiling}
              onCheckedChange={(v) => setForm(f => ({
                ...f,
                efiling: v,
                // Switching off hides the Khmer name, so drop text
                // nobody can see any more. A value the row arrived
                // with is kept, and keeps the field on screen.
                nameKhmer: v || editing?.nameKhmer ? f.nameKhmer : '',
              }))}
            />
          </div>

          {/* Field order is by requirement, not by topic — see
              [[feedback-required-fields-first]]. The company type comes
              first of all because it decides whether the number below
              is a TIN or a foreign tax ID. */}
          <div className="space-y-3">
            {form.type === 'business' && (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Company type<span className="text-red-500"> *</span>
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {COMPANY_TYPE_OPTIONS.map((opt) => {
                    const active = form.businessType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setForm(f => ({
                          ...f,
                          businessType: opt.value,
                          tin: opt.value === 'non_taxable' ? '' : f.tin,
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
                {/* An old row saved as non-taxable matches no option,
                    so the picker opens empty. Said once, here. */}
                {form.businessType === 'non_taxable' && (
                  <div className="text-[10px] text-amber-700">
                    Saved as Non-taxable, which GDT does not file as a company. Pick one.
                  </div>
                )}
              </div>
            )}

            {/* The same name in two scripts is one thought, so they sit
                on one row whenever both are shown. */}
            {showKhmerName ? (
              <div className="grid grid-cols-2 gap-3">
                {nameField}
                {khmerNameField}
              </div>
            ) : nameField}

            {/* Right under the name for both types. For a person this
                IS the identifier GDT reads into journal column E; for a
                company that is the TIN below. */}
            <div className="space-y-1.5">
              <Label htmlFor="vend-cid" className="text-xs">
                {annex === 'person' ? 'ID card number (Vendor ID)' : 'Vendor ID'}
                <Star when={annex === 'person'} />
              </Label>
              <Input
                id="vend-cid"
                value={form.cid ?? ''}
                onChange={(e) => setForm(f => ({ ...f, cid: e.target.value }))}
                maxLength={LEN.tin}
                placeholder={form.type === 'individual' ? '012345678' : 'VID-001'}
              />
              <div className="text-[10px] text-gray-500">
                {annex === 'person'
                  ? 'GDT files this as the supplier’s ID card number.'
                  : form.type === 'individual'
                  ? 'Your internal reference, or the supplier’s ID card number.'
                  : 'Your internal reference (e.g. VID-001). Free-form text.'}
              </div>
            </div>

            {form.type === 'business' && (form.businessType === 'taxable' || form.businessType === 'oversee') && (
              <div className="space-y-1.5">
                <Label htmlFor="vend-tin" className="text-xs">
                  {form.businessType === 'oversee' ? 'Foreign tax ID' : 'TIN'}
                  <Star when={form.businessType === 'taxable' || annex === 'overseas'} />
                </Label>
                <Input
                  id="vend-tin"
                  value={form.tin ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, tin: e.target.value }))}
                  maxLength={LEN.tin}
                  placeholder={form.businessType === 'oversee' ? 'Tax number in the home country' : 'K001-1234567'}
                />
              </div>
            )}

            {/* Column E of the overseas annex. Free text: GDT publishes
                its own country-code list and we do not hold it. */}
            {form.type === 'business' && form.businessType === 'oversee' && (
              <div className="space-y-1.5">
                <Label htmlFor="vend-country" className="text-xs">
                  Country code<Star when={annex === 'overseas'} />
                </Label>
                <Input
                  id="vend-country"
                  value={form.countryCode ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, countryCode: e.target.value.toUpperCase() }))}
                  maxLength={8}
                  placeholder="e.g. SG"
                />
              </div>
            )}

            {form.type === 'business' && (
              <div className="space-y-1.5">
                <Label htmlFor="vend-rep" className="text-xs">Representative</Label>
                <Input
                  id="vend-rep"
                  value={form.representative ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, representative: e.target.value }))}
                  maxLength={LEN.representative}
                  placeholder="Name of the contact person"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="vend-phone" className="text-xs">Phone<Star when={annex === 'overseas'} /></Label>
                <Input
                  id="vend-phone"
                  type="tel"
                  inputMode="tel"
                  value={form.phone ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, phone: maskPhone(e.target.value) }))}
                  maxLength={LEN.phone}
                  placeholder="+855 12 345 678"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vend-email" className="text-xs">Email<Star when={annex === 'overseas'} /></Label>
                <Input
                  id="vend-email"
                  type="email"
                  value={form.email ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, email: e.target.value }))}
                  maxLength={LEN.email}
                  placeholder="billing@acme.com"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vend-addr" className="text-xs">Address<Star when={annex === 'overseas'} /></Label>
              <Textarea
                id="vend-addr"
                value={form.address ?? ''}
                onChange={(e) => setForm(f => ({ ...f, address: e.target.value }))}
                placeholder="Street, sangkat, khan, province"
                rows={2}
                maxLength={LEN.longText}
              />
            </div>

            {form.type === 'business' && (
              <div className="space-y-1.5">
                <Label htmlFor="vend-site" className="text-xs">Site</Label>
                <Input
                  id="vend-site"
                  value={form.site ?? ''}
                  onChange={(e) => setForm(f => ({ ...f, site: e.target.value }))}
                  maxLength={LEN.site}
                  placeholder="https://example.com or @social-handle"
                />
              </div>
            )}
          </div>

          <DialogFooter>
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
              The vendor record will be removed. References from future modules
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
    </div>
  );
}
