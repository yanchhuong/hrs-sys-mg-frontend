import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Info, Plus, Pencil, Trash2, Loader2 } from 'lucide-react';

import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { NumericInput } from './NumericInput';
import { useAuth } from '../../context/AuthContext';
import * as api from '../../api/fixedAssets';

/**
 * Assets → Settings (v-asset-settings-popup).
 *
 * Categories used to be their own sidebar page. They are setup, not
 * daily work: you write them once and then never look at them again,
 * so they sat in the nav costing a slot and a decision every time
 * someone scanned the sidebar. They now live behind the gear on the
 * Assets page, the same place Items keeps its own setup.
 *
 * No left rail here, unlike Item settings: the house pattern is a rail
 * only once a dialog has several sections (Item/Accounting/Employee
 * settings have 3-5; Enrollment and PayWay settings have none). Add the
 * rail from StockItemUsageSettingsDialog when a second section lands.
 *
 * Editing a category does NOT re-base assets already registered under
 * it — each asset copied the defaults when it was created and owns them
 * from then on, so changing "Vehicles" from 60 to 72 months cannot
 * silently rewrite the book value of a van two years into its life.
 */

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fired after any category changes, so the Assets page can refresh
   *  the pickers that read from this list. */
  onSaved?: () => void;
}

interface FormState {
  categoryCode: string;
  categoryName: string;
  description: string;
  defaultUsefulLifeMonths: string;
  defaultDepreciationMethod: api.DepreciationMethod;
  defaultResidualValue: string;
  active: boolean;
}

const EMPTY_FORM: FormState = {
  categoryCode: '', categoryName: '', description: '',
  defaultUsefulLifeMonths: '', defaultDepreciationMethod: 'straight_line',
  defaultResidualValue: '', active: true,
};

/** Starters offered when the register has no categories at all — the
 *  ones in the spec, so a new tenant is not staring at a blank list
 *  wondering what a category is supposed to be. */
const STARTERS: { code: string; name: string; months: number }[] = [
  { code: 'IT',    name: 'Computers & IT Equipment', months: 36 },
  { code: 'VEH',   name: 'Vehicles',                 months: 60 },
  { code: 'FURN',  name: 'Office Furniture',         months: 96 },
  { code: 'MACH',  name: 'Machinery',                months: 120 },
  { code: 'OFFEQ', name: 'Office Equipment',         months: 60 },
  { code: 'BLDG',  name: 'Buildings',                months: 240 },
];

export function AssetSettingsDialog({ open, onOpenChange, onSaved }: Props) {
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd    = canCreate('fixed_asset');
  const canEdit   = canUpdate('fixed_asset');
  const canRemove = canDelete('fixed_asset');

  const [rows, setRows] = useState<api.AssetCategory[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<api.AssetCategory | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<api.AssetCategory | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setRows(await api.listCategories());
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load categories');
    } finally {
      setLoaded(true);
    }
  }, []);

  // Only pay the network hop once the gear is actually opened.
  useEffect(() => {
    if (open && !loaded) void load();
  }, [open, loaded, load]);

  const openCreate = () => { setEditing(null); setForm(EMPTY_FORM); setFormOpen(true); };

  const openEdit = (c: api.AssetCategory) => {
    setEditing(c);
    setForm({
      categoryCode: c.categoryCode,
      categoryName: c.categoryName,
      description: c.description ?? '',
      defaultUsefulLifeMonths: c.defaultUsefulLifeMonths?.toString() ?? '',
      defaultDepreciationMethod: c.defaultDepreciationMethod,
      defaultResidualValue: c.defaultResidualValue?.toString() ?? '',
      active: c.active,
    });
    setFormOpen(true);
  };

  const save = async () => {
    if (!form.categoryCode.trim()) { toast.error('Give the category a short code'); return; }
    if (!form.categoryName.trim()) { toast.error('Give the category a name'); return; }
    setSaving(true);
    try {
      const req: api.AssetCategoryRequest = {
        categoryCode: form.categoryCode.trim(),
        categoryName: form.categoryName.trim(),
        description: form.description.trim() || null,
        defaultUsefulLifeMonths: form.defaultUsefulLifeMonths ? Number(form.defaultUsefulLifeMonths) : null,
        defaultDepreciationMethod: form.defaultDepreciationMethod,
        defaultResidualValue: form.defaultResidualValue ? Number(form.defaultResidualValue) : null,
        active: form.active,
      };
      if (editing) {
        await api.updateCategory(editing.id, req);
        toast.success('Category updated');
      } else {
        await api.createCategory(req);
        toast.success('Category added');
      }
      setFormOpen(false);
      await load();
      onSaved?.();
    } catch (e) {
      toast.error('Could not save', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const c = deleteTarget;
    if (!c) return;
    try {
      await api.removeCategory(c.id);
      toast.success('Category deleted');
      setDeleteTarget(null);
      await load();
      onSaved?.();
    } catch (e) {
      toast.error('Could not delete', { description: e instanceof Error ? e.message : undefined });
    }
  };

  const addStarters = async () => {
    setSeeding(true);
    try {
      for (const s of STARTERS) {
        await api.createCategory({
          categoryCode: s.code,
          categoryName: s.name,
          defaultUsefulLifeMonths: s.months,
          defaultDepreciationMethod: 'straight_line',
        });
      }
      toast.success('Added the usual categories');
      await load();
      onSaved?.();
    } catch (e) {
      toast.error('Could not add them all', { description: e instanceof Error ? e.message : undefined });
      await load();
      onSaved?.();
    } finally {
      setSeeding(false);
    }
  };

  /** "36 months · Straight line · 4 assets" — the three things you
   *  actually check when scanning the list, on one quiet line. */
  const summaryLine = (c: api.AssetCategory) => [
    c.defaultUsefulLifeMonths ? `${c.defaultUsefulLifeMonths} months` : 'No set life',
    c.defaultDepreciationMethod === 'none' ? 'Does not depreciate' : 'Straight line',
    `${c.assetCount} asset${c.assetCount === 1 ? '' : 's'}`,
  ].join(' · ');

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col p-0 gap-0">
          <DialogHeader className="px-6 pt-5 pb-4 border-b shrink-0">
            <DialogTitle className="flex items-center gap-2">
              Asset settings
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      tabIndex={-1}
                      className="text-gray-400 hover:text-gray-600"
                      aria-label="About asset settings"
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-xs">
                    How the company classifies its property, and the
                    depreciation defaults a new asset of each kind starts
                    from. Assets already registered keep their own numbers.
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </DialogTitle>
            <DialogDescription className="sr-only">
              Asset categories and their depreciation defaults.
            </DialogDescription>
          </DialogHeader>

          <div className="overflow-y-auto p-6 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Categories</h3>
              {canAdd && (
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" /> Add
                </Button>
              )}
            </div>

            {!loaded ? (
              <div className="text-center py-6 text-sm text-gray-400">
                <Loader2 className="h-4 w-4 animate-spin inline mr-1.5" /> Loading…
              </div>
            ) : loadError ? (
              <div className="text-center py-8 text-sm text-red-600 border rounded-md space-y-2">
                <div>{loadError}</div>
                <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
              </div>
            ) : rows.length === 0 ? (
              <div className="text-center py-8 px-4 text-sm text-gray-500 border rounded-md space-y-2">
                <p>Every asset belongs to a category. Start from the usual set, or add your own.</p>
                {canAdd && (
                  <Button size="sm" variant="outline" onClick={() => void addStarters()} disabled={seeding}>
                    {seeding ? 'Adding…' : 'Add the usual categories'}
                  </Button>
                )}
              </div>
            ) : (
              <div className="border rounded-md divide-y">
                {rows.map(c => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-gray-50">
                    <div className="min-w-0">
                      <div className="text-sm font-medium flex items-center gap-2">
                        <span className="truncate">{c.categoryName}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">{c.categoryCode}</Badge>
                        {!c.active && <Badge variant="outline" className="text-gray-500">Retired</Badge>}
                      </div>
                      {c.description && (
                        <div className="text-[11px] text-gray-500 truncate">{c.description}</div>
                      )}
                      <div className="text-[11px] text-gray-500 tabular-nums">{summaryLine(c)}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {canEdit && (
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                          onClick={() => openEdit(c)}
                          title="Edit" aria-label={`Edit ${c.categoryName}`}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canRemove && (
                        <Button size="sm" variant="ghost"
                          className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => setDeleteTarget(c)}
                          title="Remove" aria-label={`Delete ${c.categoryName}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Add / edit a category. Nested rather than routed, so closing it
          returns you to the list you were just reading. */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.categoryName}` : 'Add a category'}</DialogTitle>
            <DialogDescription>
              These defaults fill in a new asset's form. Assets already registered keep
              the numbers they were created with.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Code</Label>
                <Input className="font-mono" value={form.categoryCode} placeholder="IT"
                  onChange={e => setForm({ ...form, categoryCode: e.target.value })} />
              </div>
              <div className="space-y-1.5 col-span-2">
                <Label className="text-xs text-gray-600">Name</Label>
                <Input value={form.categoryName} placeholder="Computers & IT Equipment"
                  onChange={e => setForm({ ...form, categoryName: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Description</Label>
              <Textarea rows={2} value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Useful life (months)</Label>
                <Input type="text" inputMode="numeric" className="tabular-nums text-right"
                  value={form.defaultUsefulLifeMonths}
                  onChange={e => setForm({
                    ...form, defaultUsefulLifeMonths: e.target.value.replace(/[^0-9]/g, ''),
                  })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Residual value</Label>
                <NumericInput value={form.defaultResidualValue} decimals={2}
                  onChange={v => setForm({ ...form, defaultResidualValue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Method</Label>
                <Select value={form.defaultDepreciationMethod}
                  onValueChange={v => setForm({
                    ...form, defaultDepreciationMethod: v as api.DepreciationMethod,
                  })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="straight_line">Straight line</SelectItem>
                    <SelectItem value="none">Do not depreciate</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {editing && (
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">State</Label>
                <Select value={form.active ? 'active' : 'retired'}
                  onValueChange={v => setForm({ ...form, active: v === 'active' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="retired">Retired — keep its assets, hide it from pickers</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Nested AlertDialog rather than the global useConfirm(): the same
          choice StockItemUsageSettingsDialog makes for its in-dialog
          deletes, so the confirm does not fight the parent's focus trap. */}
      <AlertDialog open={!!deleteTarget} onOpenChange={o => { if (!o) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.categoryName}?</AlertDialogTitle>
            <AlertDialogDescription>
              {(deleteTarget?.assetCount ?? 0) > 0
                ? `${deleteTarget?.assetCount} asset(s) are classified here, so this will be refused. Retire it instead.`
                : 'No assets use it, so it can go.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={e => { e.preventDefault(); void remove(); }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
