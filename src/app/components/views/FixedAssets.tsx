import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
import { StatCard } from '../common/StatCard';
import { FilterStrip } from '../common/FilterStrip';
import { FilterSelect } from '../common/FilterSelect';
import { DateInput } from '../common/DateInput';
import { NumericInput } from '../common/NumericInput';
import { TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import * as api from '../../api/fixedAssets';
import { toast } from 'sonner';
import {
  Boxes, Plus, Search, RefreshCw, Pencil, Trash2, Landmark, TrendingDown, Wallet, Settings,
} from 'lucide-react';
import { AssetDetail } from './fixedassets/AssetDetail';
import { AssetSettingsDialog } from '../common/AssetSettingsDialog';
import { PageHeading } from '../common/PageHeading';

/**
 * Fixed Assets → Register (v-fixed-assets).
 *
 * The company's own property, one row per physical thing. This is NOT
 * the Items page: an item has a quantity and a selling price, an asset
 * has a serial number, a holder and a book value that falls every
 * month. Ten identical laptops are ten rows here, because they are
 * assigned, repaired and disposed of one at a time.
 *
 * Book value and accumulated depreciation are read-only everywhere in
 * this screen — they are the sum of posted depreciation, and the only
 * way to move them is to post or reverse a period on the Depreciation
 * page.
 */

interface FormState {
  assetCode: string;
  assetName: string;
  categoryId: string;
  serialNumber: string;
  description: string;
  acquisitionDate: string;
  inServiceDate: string;
  acquisitionCost: string;
  residualValue: string;
  usefulLifeMonths: string;
  depreciationMethod: api.DepreciationMethod;
  location: string;
  notes: string;
  status: 'draft' | 'active';
}

const today = () => new Date().toISOString().slice(0, 10);

const EMPTY_FORM: FormState = {
  assetCode: '', assetName: '', categoryId: '', serialNumber: '', description: '',
  acquisitionDate: today(), inServiceDate: '', acquisitionCost: '', residualValue: '',
  usefulLifeMonths: '', depreciationMethod: 'straight_line',
  location: '', notes: '', status: 'draft',
};

/** Status pill colours, matching the house palette. */
const STATUS_TONE: Record<api.AssetStatus, string> = {
  draft:             'bg-gray-100 text-gray-600',
  active:            'bg-green-50 text-green-700',
  under_maintenance: 'bg-amber-50 text-amber-700',
  fully_depreciated: 'bg-blue-50 text-blue-700',
  disposed:          'bg-slate-100 text-slate-600',
  written_off:       'bg-red-50 text-red-700',
};

export function FixedAssets() {
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd    = canCreate('fixed_asset');
  const canEdit   = canUpdate('fixed_asset');
  const canRemove = canDelete('fixed_asset');
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();

  const [rows, setRows] = useState<api.Asset[]>([]);
  const [categories, setCategories] = useState<api.AssetCategory[]>([]);
  const [serverTotals, setServerTotals] = useState<api.AssetTotals | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  // v-asset-settings-popup — categories moved off the sidebar and in
  // behind this gear, the way Items keeps its own setup.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<api.Asset | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);

  const pagination = usePagination(rows);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [page, cats, tot] = await Promise.all([
        api.list({ status: statusFilter, categoryId: categoryFilter, q: query, size: 500 }),
        api.listCategories(),
        api.totals(),
      ]);
      setRows(page.content);
      setCategories(cats);
      setServerTotals(tot);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load the asset register');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, query]);

  useEffect(() => { void load(); }, [load]);

  const filtersActive = !!statusFilter || !!categoryFilter || !!query;

  /** Tiles follow the filter once one is on, so the numbers always
   *  describe the rows on screen (the Items page's rule). */
  const tiles = useMemo(() => {
    if (!filtersActive && serverTotals) return serverTotals;
    const live = rows.filter(r => r.status !== 'disposed' && r.status !== 'written_off');
    const cost = live.reduce((s, r) => s + Number(r.acquisitionCost || 0), 0);
    const accum = live.reduce((s, r) => s + Number(r.accumulatedDepreciation || 0), 0);
    return {
      assetCount: live.length,
      totalCost: cost,
      totalAccumulatedDepreciation: accum,
      totalBookValue: cost - accum,
    };
  }, [filtersActive, serverTotals, rows]);

  const paged = pagination.paginatedItems;

  const money = (v: number, currency = 'USD') =>
    `${currency === 'USD' ? '$' : ''}${Number(v || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    })}${currency === 'USD' ? '' : ' ' + currency}`;

  /* ------------------------------ dialog ------------------------------ */

  const openCreate = async () => {
    if (categories.length === 0) {
      // The old copy pointed at a sidebar page that no longer exists, so
      // the toast carries the way in rather than describing where to look.
      toast.error('Add an asset category first', {
        description: 'Categories carry the depreciation defaults a new asset starts from.',
        action: { label: 'Open settings', onClick: () => setSettingsOpen(true) },
      });
      return;
    }
    const next = await api.nextCode().catch(() => ({ assetCode: '' }));
    const firstCat = categories.find(c => c.active) ?? categories[0];
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      assetCode: next.assetCode,
      categoryId: firstCat?.id ?? '',
      usefulLifeMonths: firstCat?.defaultUsefulLifeMonths?.toString() ?? '',
      depreciationMethod: firstCat?.defaultDepreciationMethod ?? 'straight_line',
      residualValue: firstCat?.defaultResidualValue?.toString() ?? '',
    });
    setDialogOpen(true);
  };

  const openEdit = (a: api.Asset) => {
    setEditing(a);
    setForm({
      assetCode: a.assetCode,
      assetName: a.assetName,
      categoryId: a.categoryId,
      serialNumber: a.serialNumber ?? '',
      description: a.description ?? '',
      acquisitionDate: a.acquisitionDate,
      inServiceDate: a.inServiceDate ?? '',
      acquisitionCost: String(a.acquisitionCost ?? ''),
      residualValue: String(a.residualValue ?? ''),
      usefulLifeMonths: a.usefulLifeMonths?.toString() ?? '',
      depreciationMethod: a.depreciationMethod,
      location: a.location ?? '',
      notes: a.notes ?? '',
      status: a.status === 'active' ? 'active' : 'draft',
    });
    setDialogOpen(true);
  };

  /** Picking a category fills the depreciation defaults, but only for a
   *  NEW asset — an existing one owns its own basis. */
  const pickCategory = (categoryId: string) => {
    const c = categories.find(x => x.id === categoryId);
    setForm(f => ({
      ...f,
      categoryId,
      ...(editing || !c ? {} : {
        usefulLifeMonths: c.defaultUsefulLifeMonths?.toString() ?? f.usefulLifeMonths,
        depreciationMethod: c.defaultDepreciationMethod ?? f.depreciationMethod,
        residualValue: c.defaultResidualValue?.toString() ?? f.residualValue,
      }),
    }));
  };

  const save = async () => {
    if (!form.assetName.trim()) { toast.error('Give the asset a name'); return; }
    if (!form.categoryId) { toast.error('Pick a category'); return; }
    if (!form.acquisitionCost) { toast.error('Enter what it cost'); return; }
    setSaving(true);
    try {
      const req: api.AssetRequest = {
        assetCode: form.assetCode.trim() || null,
        assetName: form.assetName.trim(),
        categoryId: form.categoryId,
        serialNumber: form.serialNumber.trim() || null,
        description: form.description.trim() || null,
        acquisitionDate: form.acquisitionDate,
        inServiceDate: form.inServiceDate || null,
        acquisitionCost: Number(form.acquisitionCost),
        residualValue: form.residualValue ? Number(form.residualValue) : 0,
        usefulLifeMonths: form.usefulLifeMonths ? Number(form.usefulLifeMonths) : null,
        depreciationMethod: form.depreciationMethod,
        location: form.location.trim() || null,
        notes: form.notes.trim() || null,
        status: form.status,
      };
      if (editing) {
        await api.update(editing.id, req);
        toast.success('Asset updated');
      } else {
        await api.create(req);
        toast.success('Asset registered');
      }
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast.error('Could not save', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const removeAsset = async (a: api.Asset) => {
    const ok = await confirm({
      title: `Delete ${a.assetName}?`,
      message: 'Only use this for a record entered by mistake. An asset the company '
        + 'really owned should be disposed of instead, so its history stays on the books.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await api.remove(a.id);
      toast.success('Asset deleted');
      await load();
    } catch (e) {
      toast.error('Could not delete', { description: e instanceof Error ? e.message : undefined });
    }
  };

  /* ------------------------------ render ------------------------------ */

  return (
    <div className="p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <PageHeading size="sm"
          title="Assets"
          description="Company property — what it cost, who holds it, what it is worth now." />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {/* Settings gear — same placement as Items / Customers /
              Employees: between Refresh and the primary action. */}
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              className="px-2"
              onClick={() => setSettingsOpen(true)}
              title="Asset settings"
              aria-label="Asset settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
          {canAdd && (
            <Button size="sm" onClick={() => void openCreate()}>
              <Plus className="h-4 w-4 mr-1.5" />
              Register asset
            </Button>
          )}
        </div>
      </div>

      {!loading && rows.length > 0 && (
        <div className="stat-strip stat-cols-4 mb-3">
          <StatCard label="Assets" icon={Boxes} tone="purple"
            value={tiles.assetCount.toLocaleString('en-US')} />
          <StatCard label="Acquisition cost" icon={Landmark} tone="blue"
            value={money(tiles.totalCost)} />
          <StatCard label="Depreciation to date" icon={TrendingDown} tone="amber"
            value={money(tiles.totalAccumulatedDepreciation)} />
          <StatCard label="Net book value" icon={Wallet} tone="green"
            value={money(tiles.totalBookValue)} />
        </div>
      )}

      <Card>
        <CardHeader className="block space-y-0">
          <FilterStrip>
            <FilterSelect
              value={statusFilter}
              onChange={setStatusFilter}
              aria-label="Filter by status"
              options={[
                { value: '', label: 'Status : All' },
                ...(Object.keys(api.ASSET_STATUS_LABELS) as api.AssetStatus[])
                  .map(s => ({ value: s, label: api.ASSET_STATUS_LABELS[s] })),
              ]}
            />
            <FilterSelect
              value={categoryFilter}
              onChange={setCategoryFilter}
              aria-label="Filter by category"
              options={[
                { value: '', label: 'All categories' },
                ...categories.map(c => ({ value: c.id, label: c.categoryName })),
              ]}
            />
            {filtersActive && (
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs"
                onClick={() => { setStatusFilter(''); setCategoryFilter(''); setSearch(''); setQuery(''); }}>
                Clear
              </Button>
            )}
            <div className="relative ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                className="h-8 w-56 pl-8 text-sm"
                placeholder="Code, name or serial…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') setQuery(search.trim()); }}
                onBlur={() => setQuery(search.trim())}
              />
            </div>
          </FilterStrip>
        </CardHeader>

        <CardContent className="pt-0">
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[110px]">Code</TableHead>
                <TableHead>Asset</TableHead>
                <TableHead className="w-[150px]">Category</TableHead>
                <TableHead className="w-[160px]">Held by</TableHead>
                <TableHead className="w-[120px]">Acquired</TableHead>
                <TableHead className="text-right w-[120px]">Cost</TableHead>
                <TableHead className="text-right w-[130px]">Book value</TableHead>
                <TableHead className="w-[140px]">Status</TableHead>
                <TableHead className="text-right w-[100px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableBodySkeletonRows rows={5} columns={9} />
              ) : loadError ? (
                <ListError colSpan={9} message={loadError} onRetry={() => { void load(); }} />
              ) : paged.length === 0 ? (
                <ListEmpty noun="assets" filtered={filtersActive} colSpan={9}>
                  {canAdd && !filtersActive && (
                    <p className="text-sm text-gray-500">
                      Click <strong>Register asset</strong> to add the first one.
                    </p>
                  )}
                </ListEmpty>
              ) : paged.map(a => (
                <TableRow
                  key={a.id}
                  className="cursor-pointer"
                  onClick={() => setDetailId(a.id)}
                >
                  <TableCell className="font-mono text-xs">{a.assetCode}</TableCell>
                  <TableCell>
                    <div className="font-medium text-gray-900">{a.assetName}</div>
                    {a.serialNumber && (
                      <div className="text-xs text-gray-500">S/N {a.serialNumber}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-gray-600">{a.categoryName ?? '—'}</TableCell>
                  <TableCell className="text-sm text-gray-600">
                    {a.currentEmployeeName ?? a.currentDepartmentName ?? (
                      <span className="text-gray-400">Unassigned</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-gray-600">{formatDate(a.acquisitionDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(a.acquisitionCost, a.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">
                    {money(a.bookValue, a.currency)}
                  </TableCell>
                  <TableCell>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[a.status]}`}>
                      {api.ASSET_STATUS_LABELS[a.status]}
                    </span>
                  </TableCell>
                  <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      {canEdit && (
                        <Button variant="ghost" size="icon" className="h-8 w-8"
                          aria-label={`Edit ${a.assetName}`} onClick={() => openEdit(a)}>
                          <Pencil className="h-4 w-4 text-gray-500" />
                        </Button>
                      )}
                      {canRemove && (
                        <Button variant="ghost" size="icon" className="h-8 w-8"
                          aria-label={`Delete ${a.assetName}`} onClick={() => void removeAsset(a)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>

          {!loading && rows.length > 0 && (
            <Pagination
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              onPageChange={pagination.goToPage}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              totalItems={pagination.totalItems}
            />
          )}
        </CardContent>
      </Card>

      {/* ----------------------------- form ----------------------------- */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.assetName}` : 'Register an asset'}</DialogTitle>
            <DialogDescription>
              {editing
                ? 'Depreciation already posted against this asset locks its cost and useful life.'
                : 'One row per physical thing. Ten laptops are ten assets.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Asset code</Label>
                <Input value={form.assetCode} className="font-mono"
                  onChange={e => setForm({ ...form, assetCode: e.target.value })} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs text-gray-600">Name</Label>
                <Input value={form.assetName} placeholder="Dell Latitude 5420"
                  onChange={e => setForm({ ...form, assetName: e.target.value })} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Category</Label>
                <Select value={form.categoryId} onValueChange={pickCategory}>
                  <SelectTrigger><SelectValue placeholder="Pick a category" /></SelectTrigger>
                  <SelectContent>
                    {categories.map(c => (
                      <SelectItem key={c.id} value={c.id}>{c.categoryName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Serial number</Label>
                <Input value={form.serialNumber}
                  onChange={e => setForm({ ...form, serialNumber: e.target.value })} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Acquired on</Label>
                <DateInput value={form.acquisitionDate}
                  onChange={v => setForm({ ...form, acquisitionDate: v })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">In service from</Label>
                <DateInput value={form.inServiceDate}
                  onChange={v => setForm({ ...form, inServiceDate: v })} />
                <p className="text-[11px] text-gray-500">
                  Depreciation counts from here. Leave empty until it is actually in use.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Acquisition cost</Label>
                <NumericInput value={form.acquisitionCost} decimals={2}
                  onChange={v => setForm({ ...form, acquisitionCost: v })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Residual value</Label>
                <NumericInput value={form.residualValue} decimals={2}
                  onChange={v => setForm({ ...form, residualValue: v })} />
                <p className="text-[11px] text-gray-500">What it will still be worth at the end.</p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Useful life (months)</Label>
                <Input type="text" inputMode="numeric" className="tabular-nums text-right"
                  value={form.usefulLifeMonths}
                  onChange={e => setForm({ ...form, usefulLifeMonths: e.target.value.replace(/[^0-9]/g, '') })} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Depreciation</Label>
                <Select value={form.depreciationMethod}
                  onValueChange={v => setForm({ ...form, depreciationMethod: v as api.DepreciationMethod })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="straight_line">Straight line</SelectItem>
                    <SelectItem value="none">Do not depreciate</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Location</Label>
                <Input value={form.location} placeholder="Head office"
                  onChange={e => setForm({ ...form, location: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Status</Label>
                <Select value={form.status}
                  onValueChange={v => setForm({ ...form, status: v as 'draft' | 'active' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="active">In service</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Notes</Label>
              <Textarea rows={2} value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Register'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {detailId && (
        <AssetDetail
          assetId={detailId}
          onClose={() => setDetailId(null)}
          onChanged={() => { void load(); }}
        />
      )}

      {/* Categories live here now, not in the sidebar. Reload on save so
          the category filter and the register form pick up the change. */}
      <AssetSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onSaved={() => { void load(); }}
      />
    </div>
  );
}
