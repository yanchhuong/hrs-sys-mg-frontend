import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import {
  Loader2, Plus, RefreshCw, Trash2, Edit3, Search, Megaphone, Ticket, PackageSearch,
  Percent as PercentIcon, Banknote, Gift,
} from 'lucide-react';
import { promotions as api } from '../../api/promotions';
import type {
  Promotion, PromotionChannel, PromotionReward, PromotionScope, UpsertPromotion,
} from '../../api/promotions';
import * as itemsApi from '../../api/items';
import type { Item } from '../../api/items';
import { StatCard } from '../common/StatCard';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { FilterStrip } from '../common/FilterStrip';
import { FilterSelect } from '../common/FilterSelect';
import { NumericInput } from '../common/NumericInput';
import { PageHeading } from '../common/PageHeading';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { POS_PROMO_FILTER_KEY, type PosPromoFilter } from '../../utils/posPromoFilter';

/**
 * Promotions (v-marketing-promotion) — stage 2 of Customer Marketing.
 *
 * <p>Loyalty rewards a customer for coming back; a promotion moves
 * stock this week. They meet at the till, in the POS order's single
 * discount slot, which is why everything a campaign does here resolves
 * to a money amount rather than to a second price list.</p>
 *
 * <p>The list is deliberately a table and not the card list Loyalty
 * uses: a shop runs one loyalty programme and a dozen campaigns, and a
 * dozen of anything wants columns you can scan down.</p>
 */

const REWARD_META: Record<PromotionReward, { label: string; icon: React.ReactNode; cls: string }> = {
  PERCENT:     { label: 'Percent off', icon: <PercentIcon className="h-3 w-3" />, cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  AMOUNT:      { label: 'Amount off',  icon: <Banknote className="h-3 w-3" />,    cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  BUY_X_GET_Y: { label: 'Buy X get Y', icon: <Gift className="h-3 w-3" />,        cls: 'border-purple-200 bg-purple-50 text-purple-700' },
};

const CHANNEL_LABEL: Record<PromotionChannel, string> = {
  ALL: 'Everywhere', POS: 'In-store', ONLINE: 'Online',
};

export function Promotions({ onNavigate }: { onNavigate?: (view: string) => void } = {}) {
  const [rows, setRows] = useState<Promotion[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Promotion | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'live' | 'off' | 'coded' | 'auto'>('');
  const confirm = useConfirm();

  // v-visible-means-allowed — every write button is gated, and without
  // update the editor opens read-only rather than disappearing: a
  // cashier still needs to read a campaign to explain it.
  const { canCreate, canUpdate, canDelete, canView } = useAuth();
  /** v-promotion-items-in-pos — "which items is this on?" was a question
   *  the list could only half answer ("Coffee +2"). The row now opens the
   *  till on exactly those items. Offered only to someone who can open
   *  POS, and only for a campaign that names items — "Whole cart" has
   *  nothing to narrow to. */
  const openInPos = (p: Promotion) => {
    const payload: PosPromoFilter = {
      id: p.id, name: p.name,
      itemIds: p.eligibleItemIds ?? [],
      categories: p.eligibleCategories ?? [],
    };
    try { sessionStorage.setItem(POS_PROMO_FILTER_KEY, JSON.stringify(payload)); } catch { /* private mode */ }
    onNavigate?.('pos');
  };
  const canAdd    = canCreate('promotion');
  const canEdit   = canUpdate('promotion');
  const canRemove = canDelete('promotion');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [list, itemList, cats] = await Promise.all([
        api.list(),
        itemsApi.list({ size: 500, images: 'ref' }).catch(() => ({ content: [] as Item[] })),
        // The editor's category picker. A failure here costs the
        // picker its suggestions, not the page its campaigns.
        itemsApi.categories().catch(() => [] as string[]),
      ]);
      setRows(list);
      setItems(Array.isArray(itemList?.content) ? itemList.content : []);
      setCategories(Array.isArray(cats) ? cats : []);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load promotions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const today = new Date().toISOString().slice(0, 10);
  const isLive = useCallback((p: Promotion) => (
    p.active
    && (!p.startDate || p.startDate <= today)
    && (!p.endDate || p.endDate >= today)
    && !(p.usageLimit != null && p.usedCount >= p.usageLimit)
  ), [today]);

  const tiles = useMemo(() => ({
    live: rows.filter(isLive).length,
    total: rows.length,
    uses: rows.reduce((s, p) => s + (p.redemptionCount ?? 0), 0),
    given: rows.reduce((s, p) => s + (Number(p.totalDiscount) || 0), 0),
  }), [rows, isLive]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(p => {
      if (q && !(p.name.toLowerCase().includes(q) || (p.code ?? '').toLowerCase().includes(q))) return false;
      switch (statusFilter) {
        case 'live':  return isLive(p);
        case 'off':   return !isLive(p);
        case 'coded': return !!p.code;
        case 'auto':  return !p.code;
        default:      return true;
      }
    });
  }, [rows, search, statusFilter, isLive]);

  const filtersActive = !!search || !!statusFilter;

  const openNew  = () => { setEditing(null); setDialogOpen(true); };
  const openEdit = (p: Promotion) => { setEditing(p); setDialogOpen(true); };

  const doDelete = async (p: Promotion) => {
    // v-confirm-before-delete, with a number rather than a warning:
    // deleting a campaign cascades its redemption rows, and "this
    // cannot be undone" does not tell anyone what they are losing.
    let uses = p.redemptionCount ?? 0;
    try { uses = (await api.deleteImpact(p.id)).redemptions; } catch { /* fall back to the list's count */ }
    const extra = uses > 0
      ? ` Its ${uses} recorded use${uses === 1 ? '' : 's'} go with it, so the discount it gave disappears from the reports.`
      : '';
    if (!(await confirm({
      title: `Delete "${p.name}"?`,
      message: `The campaign is removed.${extra}`
        + (uses > 0 ? ' To stop it without losing the history, switch it off instead.' : ''),
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await api.remove(p.id);
      toast.success('Promotion deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const doToggle = async (p: Promotion) => {
    try {
      // PATCH replaces the record, so this sends the whole campaign
      // back with one field flipped — never a partial body.
      await api.update(p.id, { ...toUpsert(p), active: !p.active });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not switch it');
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
        <PageHeading
          size="sm"
          title="Promotions"
          description="Short-run offers that come off the price at the till: percent, amount, or buy X get Y. Leave the code empty and it applies by itself; give it one and the customer has to ask."
        />
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canAdd && (
            <Button size="sm" onClick={openNew}>
              <Plus className="h-4 w-4 mr-1.5" />
              New promotion
            </Button>
          )}
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4 mb-3" />
      ) : (
        <div className="stat-strip stat-cols-4 mb-3">
          <StatCard label="Running now" hint="Active, in date, and not used up"
            value={tiles.live} icon={Megaphone} tone="green" />
          <StatCard label="Campaigns" hint="Every campaign, running or not"
            value={tiles.total} icon={Ticket} tone="blue" />
          <StatCard label="Times used" hint="Redemptions recorded at the till"
            value={tiles.uses} icon={PercentIcon} tone="purple" />
          <StatCard label="Given away" hint="What the discounts have cost so far"
            value={money(tiles.given)} icon={Banknote} tone="amber" />
        </div>
      )}

      <Card>
        <CardHeader className="block space-y-0">
          <FilterStrip>
            <FilterSelect
              value={statusFilter}
              onChange={v => setStatusFilter(v as typeof statusFilter)}
              aria-label="Filter by state"
              options={[
                { value: '',      label: 'State : All' },
                { value: 'live',  label: 'Running now' },
                { value: 'off',   label: 'Not running' },
                { value: 'auto',  label: 'Automatic' },
                { value: 'coded', label: 'Needs a code' },
              ]}
            />
            {filtersActive && (
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs"
                onClick={() => { setStatusFilter(''); setSearch(''); }}>
                Clear
              </Button>
            )}
            <div className="relative ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                className="h-8 w-56 pl-8 text-sm"
                placeholder="Name or code…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
          </FilterStrip>
        </CardHeader>

        <CardContent className="pt-0">
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>Promotion</TableHead>
                <TableHead>Gives</TableHead>
                <TableHead>Applies to</TableHead>
                <TableHead>Runs</TableHead>
                <TableHead className="text-right">Used</TableHead>
                <TableHead className="text-right">Given away</TableHead>
                <TableHead className="w-28 text-right">On</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && rows.length === 0 ? (
                <TableBodySkeletonRows rows={6} columns={7} />
              ) : loadError && rows.length === 0 ? (
                <ListError message={loadError} onRetry={() => { void load(); }} colSpan={7} />
              ) : filtered.length === 0 ? (
                <ListEmpty noun="promotions" filtered={filtersActive} colSpan={7} />
              ) : filtered.map(p => {
                const meta = REWARD_META[p.rewardType];
                return (
                  <TableRow key={p.id} className={isLive(p) ? '' : 'opacity-60'}>
                    <TableCell>
                      <div className="font-medium text-gray-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-gray-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                        {p.code
                          ? <span className="font-mono tracking-wide">{p.code}</span>
                          : <span>Automatic</span>}
                        {p.stackable && <span>· Combinable</span>}
                        {p.channel !== 'ALL' && <span>· {CHANNEL_LABEL[p.channel]}</span>}
                        {p.minimumAmount != null && <span>· Min {money(p.minimumAmount)}</span>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-[10px] px-1.5 py-0 gap-1 ${meta.cls}`}>
                        {meta.icon}{givesLabel(p)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-gray-600">{appliesLabel(p, items)}</TableCell>
                    <TableCell className="text-xs text-gray-600">{runsLabel(p)}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {p.usedCount}{p.usageLimit != null ? ` / ${p.usageLimit}` : ''}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {money(p.totalDiscount)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Switch checked={p.active} onCheckedChange={() => void doToggle(p)}
                          disabled={!canEdit} aria-label={`Switch ${p.name}`} />
                        {canView('pos') && namesItems(p) && (
                          <Button variant="ghost" size="icon"
                            className="h-7 w-7 text-pink-600 hover:text-pink-700 hover:bg-pink-50"
                            onClick={() => openInPos(p)} title="View items in POS">
                            <PackageSearch className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-7 w-7"
                          onClick={() => openEdit(p)} title={canEdit ? 'Edit' : 'View'}>
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        {canRemove && (
                          <Button variant="ghost" size="icon"
                            className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                            onClick={() => void doDelete(p)} title="Delete">
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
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

      <PromotionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        items={items}
        categories={categories}
        readOnly={!canEdit && !!editing}
        onSaved={() => void load()}
      />
    </div>
  );
}

/* ==================== the editor ==================== */

function PromotionDialog({
  open, onOpenChange, editing, items, categories, readOnly, onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: Promotion | null;
  items: Item[];
  categories: string[];
  readOnly: boolean;
  onSaved: () => void;
}) {
  const isEdit = !!editing;
  const [name, setName]               = useState('');
  const [rewardType, setRewardType]   = useState<PromotionReward>('PERCENT');
  const [percentOff, setPercentOff]   = useState('10');
  const [amountOff, setAmountOff]     = useState('5');
  const [maxDiscount, setMaxDiscount] = useState('');
  const [buyQty, setBuyQty]           = useState('2');
  const [getQty, setGetQty]           = useState('1');
  const [scope, setScope]             = useState<PromotionScope>('CART');
  const [itemIds, setItemIds]         = useState<string[]>([]);
  const [cats, setCats]               = useState<string[]>([]);
  const [code, setCode]               = useState('');
  const [minimumAmount, setMinimumAmount] = useState('');
  const [startDate, setStartDate]     = useState('');
  const [endDate, setEndDate]         = useState('');
  const [channel, setChannel]         = useState<PromotionChannel>('ALL');
  const [usageLimit, setUsageLimit]   = useState('');
  const [perCustomerLimit, setPerCustomerLimit] = useState('');
  const [stackable, setStackable]     = useState(false);
  const [priority, setPriority]       = useState('0');
  const [active, setActive]           = useState(true);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setRewardType(editing.rewardType);
      setPercentOff(str(editing.percentOff ?? 10));
      setAmountOff(str(editing.amountOff ?? 5));
      setMaxDiscount(str(editing.maxDiscountAmount));
      setBuyQty(str(editing.buyQuantity ?? 2));
      setGetQty(str(editing.getQuantity ?? 1));
      setScope(editing.scope);
      setItemIds(editing.eligibleItemIds ?? []);
      setCats(editing.eligibleCategories ?? []);
      setCode(editing.code ?? '');
      setMinimumAmount(str(editing.minimumAmount));
      setStartDate(editing.startDate ?? '');
      setEndDate(editing.endDate ?? '');
      setChannel(editing.channel);
      setUsageLimit(str(editing.usageLimit));
      setPerCustomerLimit(str(editing.perCustomerLimit));
      setStackable(editing.stackable);
      setPriority(str(editing.priority ?? 0));
      setActive(editing.active);
      setDescription(editing.description ?? '');
    } else {
      setName(''); setRewardType('PERCENT');
      setPercentOff('10'); setAmountOff('5'); setMaxDiscount('');
      setBuyQty('2'); setGetQty('1');
      setScope('CART'); setItemIds([]); setCats([]);
      setCode(''); setMinimumAmount(''); setStartDate(''); setEndDate('');
      setChannel('ALL'); setUsageLimit(''); setPerCustomerLimit('');
      setStackable(false); setPriority('0'); setActive(true); setDescription('');
    }
  }, [open, editing]);

  // Buy X get Y is always about particular items — "buy 2 of anything"
  // is a cart rule wearing the wrong name — so the scope choice is not
  // offered for it, it is simply true.
  const bxgy = rewardType === 'BUY_X_GET_Y';
  const needsPicker = bxgy || scope === 'ITEMS';

  const save = async () => {
    if (!name.trim()) { toast.error('Name is required'); return; }
    if (startDate && endDate && endDate < startDate) {
      toast.error('Runs until is before Runs from');
      return;
    }
    if (needsPicker && itemIds.length === 0 && cats.length === 0) {
      toast.error('Pick at least one item or category');
      return;
    }
    setSaving(true);
    try {
      const payload: UpsertPromotion = {
        name: name.trim(),
        description: description.trim() || null,
        code: code.trim() ? code.trim().toUpperCase() : null,
        rewardType,
        percentOff: rewardType === 'PERCENT' ? numDec(percentOff) : null,
        amountOff: rewardType === 'AMOUNT' ? numDec(amountOff) : null,
        maxDiscountAmount: rewardType === 'PERCENT' ? numDec(maxDiscount) : null,
        buyQuantity: bxgy ? num(buyQty) : null,
        getQuantity: bxgy ? num(getQty) : null,
        scope: bxgy ? 'ITEMS' : scope,
        eligibleItemIds: needsPicker ? itemIds : [],
        eligibleCategories: needsPicker ? cats : [],
        minimumAmount: numDec(minimumAmount),
        startDate: startDate || null,
        endDate: endDate || null,
        channel,
        usageLimit: num(usageLimit),
        perCustomerLimit: num(perCustomerLimit),
        stackable,
        priority: num(priority) ?? 0,
        active,
      };
      if (isEdit && editing) await api.update(editing.id, payload);
      else                   await api.create(payload);
      toast.success(isEdit ? 'Promotion updated' : 'Promotion created');
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {readOnly ? 'Promotion' : isEdit ? 'Edit promotion' : 'New promotion'}
          </DialogTitle>
        </DialogHeader>

        {/* v-required-fields-first — what the promotion IS comes first
            (and decides which fields below are required), then the
            required fields, then everything optional. */}
        <fieldset disabled={readOnly || saving} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Name <span className="text-red-500">*</span></Label>
              <Input value={name} onChange={e => setName(e.target.value)} className="h-9 mt-1"
                placeholder="e.g. Weekend coffee, Grand opening" maxLength={120} autoFocus={!isEdit} />
            </div>
            <div>
              <Label className="text-xs">What it gives <span className="text-red-500">*</span></Label>
              <Select value={rewardType} onValueChange={v => setRewardType(v as PromotionReward)}>
                <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PERCENT">Percent off</SelectItem>
                  <SelectItem value="AMOUNT">Amount off</SelectItem>
                  <SelectItem value="BUY_X_GET_Y">Buy X get Y free</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {rewardType === 'PERCENT' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Percent off <span className="text-red-500">*</span></Label>
                <NumericInput value={percentOff} onChange={setPercentOff} decimals={2}
                  className="h-9 mt-1" placeholder="10" />
              </div>
              <div>
                <Label className="text-xs">Most it can take off (optional)</Label>
                <NumericInput value={maxDiscount} onChange={setMaxDiscount} decimals={2}
                  className="h-9 mt-1" placeholder="No ceiling" />
              </div>
            </div>
          )}

          {rewardType === 'AMOUNT' && (
            <div>
              <Label className="text-xs">Amount off <span className="text-red-500">*</span></Label>
              <NumericInput value={amountOff} onChange={setAmountOff} decimals={2}
                className="h-9 mt-1" placeholder="5" />
            </div>
          )}

          {bxgy && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Buy <span className="text-red-500">*</span></Label>
                <NumericInput value={buyQty} onChange={setBuyQty} decimals={0}
                  className="h-9 mt-1" placeholder="2" />
              </div>
              <div>
                <Label className="text-xs">Get free <span className="text-red-500">*</span></Label>
                <NumericInput value={getQty} onChange={setGetQty} decimals={0}
                  className="h-9 mt-1" placeholder="1" />
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center gap-2">
              <Label className="text-xs flex-1">
                Applies to {needsPicker && <span className="text-red-500">*</span>}
              </Label>
              {/* Two choices → tabs. Buy X get Y has no choice to make. */}
              {!bxgy && (
                <div role="tablist" aria-label="Applies to"
                  className="inline-flex h-7 rounded-full bg-gray-200/70 p-0.5">
                  {([['CART', 'Whole cart'], ['ITEMS', 'Selected items']] as const).map(([k, label]) => {
                    const on = scope === k;
                    return (
                      <button key={k} type="button" role="tab" aria-selected={on}
                        onClick={() => setScope(k)}
                        className={`rounded-full px-3 text-xs font-semibold transition ${
                          on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {needsPicker ? (
              <div className="mt-2 space-y-2">
                <MultiPicker
                  value={itemIds}
                  onChange={setItemIds}
                  options={items.map(i => ({ value: i.id, label: i.name }))}
                  placeholder="Pick items…"
                  addMore="Add another item…"
                />
                <MultiPicker
                  value={cats}
                  onChange={setCats}
                  options={categories.map(c => ({ value: c, label: c }))}
                  placeholder="Or pick whole categories…"
                  addMore="Add another category…"
                  tone="amber"
                />
              </div>
            ) : (
              <p className="text-[11px] text-gray-500 mt-1">Every line in the sale.</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs">Code (optional)</Label>
              <Input value={code} onChange={e => setCode(e.target.value.toUpperCase())}
                className="h-9 mt-1 font-mono tracking-wide" placeholder="Empty — applies by itself"
                maxLength={32} />
            </div>
            <div>
              <Label className="text-xs">Minimum cart (optional)</Label>
              <NumericInput value={minimumAmount} onChange={setMinimumAmount} decimals={2}
                className="h-9 mt-1" placeholder="No minimum" />
            </div>
            <div>
              <Label className="text-xs">Where (optional)</Label>
              <Select value={channel} onValueChange={v => setChannel(v as PromotionChannel)}>
                <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Everywhere</SelectItem>
                  <SelectItem value="POS">In-store only</SelectItem>
                  <SelectItem value="ONLINE">Online only</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <Label className="text-xs">Runs from (optional)</Label>
              <Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                className="h-9 mt-1" />
            </div>
            <div>
              <Label className="text-xs">Runs until (optional)</Label>
              <Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
                className="h-9 mt-1" />
            </div>
            <div>
              <Label className="text-xs">Total uses (optional)</Label>
              <NumericInput value={usageLimit} onChange={setUsageLimit} decimals={0}
                className="h-9 mt-1" placeholder="Unlimited" />
            </div>
            <div>
              <Label className="text-xs">Per customer (optional)</Label>
              <NumericInput value={perCustomerLimit} onChange={setPerCustomerLimit} decimals={0}
                className="h-9 mt-1" placeholder="Unlimited" />
            </div>
          </div>

          <div>
            <Label className="text-xs">Note (optional)</Label>
            <Textarea value={description} onChange={e => setDescription(e.target.value)}
              className="mt-1 min-h-[60px] text-sm"
              placeholder="Why this campaign exists — for whoever reads it in six months" />
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={stackable} onCheckedChange={setStackable} />
              <span>Can be combined with other offers</span>
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={active} onCheckedChange={setActive} />
              <span>Active</span>
            </label>
            <div className="flex items-center gap-2 text-xs ml-auto">
              <span>Priority</span>
              <NumericInput value={priority} onChange={setPriority} decimals={0}
                className="h-8 w-16" placeholder="0" />
            </div>
          </div>
        </fieldset>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button onClick={() => void save()} disabled={saving || !name.trim()}>
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {isEdit ? 'Save' : 'Create'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Chips above a dropdown of what is left — the same picker Loyalty uses
 * for its reward items, generalised so one component covers both the
 * item list and the category list.
 */
function MultiPicker({ value, onChange, options, placeholder, addMore, tone = 'blue' }: {
  value: string[];
  onChange: (v: string[]) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  addMore: string;
  tone?: 'blue' | 'amber';
}) {
  const picked = new Set(value);
  const labelByValue = new Map(options.map(o => [o.value, o.label] as const));
  const remaining = options.filter(o => !picked.has(o.value));
  const chip = tone === 'amber'
    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:text-amber-900'
    : 'border-blue-200 bg-blue-50 text-blue-800 hover:text-blue-900';

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(v => (
            <span key={v}
              className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full border ${chip}`}>
              {labelByValue.get(v) ?? v}
              <button type="button" onClick={() => onChange(value.filter(x => x !== v))}
                aria-label="Remove">×</button>
            </span>
          ))}
        </div>
      )}
      <Select value="" onValueChange={v => { if (v && !picked.has(v)) onChange([...value, v]); }}>
        <SelectTrigger className="h-9">
          <SelectValue placeholder={value.length === 0 ? placeholder : addMore} />
        </SelectTrigger>
        <SelectContent>
          {remaining.map(o => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
          {remaining.length === 0 && (
            <div className="px-2 py-1.5 text-xs text-gray-500">
              {options.length === 0 ? 'Nothing to pick yet.' : 'All picked.'}
            </div>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

/* ==================== row labels ==================== */

function givesLabel(p: Promotion): string {
  switch (p.rewardType) {
    case 'PERCENT': return `${trim(p.percentOff)}%${p.maxDiscountAmount != null ? ` up to ${money(p.maxDiscountAmount)}` : ''}`;
    case 'AMOUNT':  return money(p.amountOff);
    default:        return `Buy ${p.buyQuantity} get ${p.getQuantity}`;
  }
}

/** True when the campaign picks particular items — the only case where
 *  "view the items" means anything. A whole-cart campaign applies to
 *  everything, and a campaign that picked nothing gives nothing away. */
function namesItems(p: Promotion): boolean {
  return (p.eligibleItemIds?.length ?? 0) > 0 || (p.eligibleCategories?.length ?? 0) > 0;
}

function appliesLabel(p: Promotion, items: Item[]): string {
  if (p.scope === 'CART' && p.rewardType !== 'BUY_X_GET_Y') return 'Whole cart';
  const names: string[] = [];
  const byId = new Map(items.map(i => [i.id, i.name] as const));
  for (const id of p.eligibleItemIds ?? []) names.push(byId.get(id) ?? 'item');
  for (const c of p.eligibleCategories ?? []) names.push(c);
  if (names.length === 0) return 'Nothing picked';
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

function runsLabel(p: Promotion): string {
  if (!p.startDate && !p.endDate) return 'Always';
  if (p.startDate && p.endDate)   return `${p.startDate} → ${p.endDate}`;
  if (p.startDate)                return `From ${p.startDate}`;
  return `Until ${p.endDate}`;
}

/* ==================== helpers ==================== */

/** The whole campaign as the PATCH wants it — PATCH replaces, so a
 *  one-field change still has to send everything. */
function toUpsert(p: Promotion): UpsertPromotion {
  return {
    name: p.name,
    description: p.description,
    code: p.code,
    rewardType: p.rewardType,
    percentOff: p.percentOff,
    amountOff: p.amountOff,
    maxDiscountAmount: p.maxDiscountAmount,
    buyQuantity: p.buyQuantity,
    getQuantity: p.getQuantity,
    scope: p.scope,
    eligibleItemIds: p.eligibleItemIds,
    eligibleCategories: p.eligibleCategories,
    minimumAmount: p.minimumAmount,
    startDate: p.startDate,
    endDate: p.endDate,
    channel: p.channel,
    usageLimit: p.usageLimit,
    perCustomerLimit: p.perCustomerLimit,
    stackable: p.stackable,
    priority: p.priority,
    active: p.active,
  };
}

function money(v: number | null | undefined): string {
  const n = Number(v) || 0;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}
function trim(v: number | null | undefined): string {
  const n = Number(v) || 0;
  return String(n);
}
function str(v: number | string | null | undefined): string {
  if (v == null) return '';
  return String(v);
}
function num(v: string): number | null {
  if (!v.trim()) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}
function numDec(v: string): number | null {
  if (!v.trim()) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}
