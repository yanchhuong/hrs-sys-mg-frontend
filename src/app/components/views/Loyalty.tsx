import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  Loader2, Plus, RefreshCw, Trash2, Edit3, Star, Stamp as StampIcon, Cake,
  Users, Hourglass,
} from 'lucide-react';
import { loyalty, loyaltyPos } from '../../api/loyalty';
import type {
  LoyaltyProgram, LoyaltyType, LoyaltyScope, UpsertLoyaltyProgram, CustomerBalanceSummary,
} from '../../api/loyalty';
import * as itemsApi from '../../api/items';
import { TableRowsSkeleton, StatCardsSkeleton } from '../common/LoadingSkeletons';
import { StatCard } from '../common/StatCard';
import { PageHeading } from '../common/PageHeading';
import { ListError } from '../common/ListStates';
import { NumericInput } from '../common/NumericInput';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import type { Item } from '../../api/items';

const TYPE_META: Record<LoyaltyType, { label: string; icon: React.ReactNode; hint: string; cls: string }> = {
  POINT:    { label: 'Point',    icon: <Star className="h-4 w-4" />,      hint: 'Spend $X = earn N points; redeem points for cash discount.', cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  STAMP:    { label: 'Stamp',    icon: <StampIcon className="h-4 w-4" />, hint: 'Buy N of a specific item = one free item (Buy X Get Y).',    cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  BIRTHDAY: { label: 'Birthday', icon: <Cake className="h-4 w-4" />,      hint: 'Automatic free item on the customer\'s birth day.',           cls: 'border-pink-200 bg-pink-50 text-pink-700' },
};

/**
 * v-loyalty-mvp — Loyalty programmes. One flat list across all three
 * types; per-row Edit / Toggle-active / Delete. The New / Edit dialog
 * swaps its fields based on the picked type so someone configuring a
 * Stamp card isn't quizzed on point rates.
 *
 * v-marketing-loyalty-app — this was a POS Settings section. It is now
 * its own app under Customer Marketing, because a rewards programme is
 * a business decision, not a till setting: it owes customers money and
 * it needs its own permission. Promotion and Segments join it next.
 */
export function Loyalty() {
  const [rows, setRows] = useState<LoyaltyProgram[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [members, setMembers] = useState<CustomerBalanceSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<LoyaltyProgram | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const confirm = useConfirm();
  // v-marketing-loyalty-app — permissions, not roles. The API moved
  // from hasAnyRole('ADMIN','MANAGER') to @perm.allow('loyalty',…),
  // so a tenant can let a shop supervisor run the programme without
  // making them a manager of everything else.
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd    = canCreate('loyalty');
  const canEdit   = canUpdate('loyalty');
  const canRemove = canDelete('loyalty');
  const canManage = canEdit;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [list, itemList, balances] = await Promise.all([
        loyalty.list(),
        itemsApi.list({ size: 500, images: 'ref' }).catch(() => ({ content: [] as Item[] })),
        // v-marketing-loyalty-app — the member count is the one number
        // that says whether the programme is alive at all. A failure
        // here must not take the page down with it: the programme list
        // is what the operator came for.
        loyaltyPos.balances().catch(() => [] as CustomerBalanceSummary[]),
      ]);
      setRows(list);
      setMembers(Array.isArray(balances) ? balances : []);
      // itemsApi.list returns a PagedResponse<Item> with `content`.
      // Coerce defensively so a shape change doesn't crash the memo
      // below with "items is not iterable".
      setItems(Array.isArray(itemList?.content) ? itemList.content : []);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load programs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const itemName = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) m.set(i.id, i.name);
    return m;
  }, [items]);

  /* v-loyalty-expiry — what the programme currently owes, and whether
     any of it lapses. Both read off data the page already loaded, so
     the strip costs no extra request. */
  const pointsOutstanding = useMemo(
    () => members.reduce((s, m) => s + (m.currentPoint ?? 0), 0), [members]);
  const stampsOutstanding = useMemo(
    () => members.reduce((s, m) => s + (m.currentStamp ?? 0), 0), [members]);
  /* Expiry is a POINT-programme promise only: a half-filled stamp card
     is a different promise to the customer and does not lapse here. */
  const expiryProgram = useMemo(
    () => rows.find(r => r.type === 'POINT' && (r.expireDays ?? 0) > 0) ?? null, [rows]);
  const hasExpiry = expiryProgram != null;
  const expiryValue = expiryProgram ? `${expiryProgram.expireDays} days` : 'Never';
  const expiryHint = !expiryProgram
    ? 'Points stay spendable forever'
    : expiryProgram.lastExpirySweepAt
      ? `Last swept ${new Date(expiryProgram.lastExpirySweepAt).toLocaleDateString()}`
      : 'The nightly sweep has not run yet';

  /* The sweep runs itself at 03:05 every night. This button is for the
     operator who has just set an expiry and wants to watch it bite. */
  const runSweep = async () => {
    setSweeping(true);
    try {
      const res = await loyalty.sweepExpiry();
      toast.success(res.pointsExpired === 0
        ? 'Nothing had lapsed'
        : `${res.pointsExpired} points expired across ${res.customersAffected} member${res.customersAffected === 1 ? '' : 's'}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sweep failed');
    } finally {
      setSweeping(false);
    }
  };

  const openNew  = () => { setEditing(null); setDialogOpen(true); };
  const openEdit = (r: LoyaltyProgram) => { setEditing(r); setDialogOpen(true); };
  const doDelete = async (r: LoyaltyProgram) => {
    if (!(await confirm({
      title: 'Delete this loyalty program?',
      message: `"${r.name}" is removed. Customer balances tied to this program keep their history but new earns stop.`,
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await loyalty.remove(r.id);
      toast.success('Program deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };
  const doToggle = async (r: LoyaltyProgram) => {
    try {
      await loyalty.update(r.id, {
        name: r.name, type: r.type, active: !r.active,
        rewardType: r.rewardType, buyQuantity: r.buyQuantity, rewardQuantity: r.rewardQuantity,
        rewardItemIds: r.rewardItemIds, itemScope: r.itemScope,
        earnPointPerAmount: r.earnPointPerAmount,
        earnPointPerItem: r.earnPointPerItem, redeemPointCost: r.redeemPointCost,
        redeemDiscountAmount: r.redeemDiscountAmount, minimumAmount: r.minimumAmount,
        expireDays: r.expireDays, startDate: r.startDate, endDate: r.endDate,
      });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Toggle failed');
    }
  };

  return (
    <div className="space-y-4">
      {/* v-page-heading-tooltip — title plus an ⓘ whose tooltip carries
          the sentence; never a paragraph under the title. Same shape as
          every other app, so learning one heading teaches the rest. */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PageHeading
          title="Loyalty"
          size="sm"
          description="Point, stamp and birthday programmes. Members earn at checkout and spend at the counter, and every movement is kept in a ledger you can replay."
        />
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {/* v-loyalty-expiry — the nightly sweep runs at 03:05, but an
              operator who has just set an expiry wants to see it bite
              now rather than tomorrow. Only shown when a programme
              actually has one: elsewhere the button would do nothing
              and mean nothing. */}
          {canEdit && hasExpiry && (
            <Button variant="outline" size="sm" onClick={() => void runSweep()} disabled={sweeping}>
              <Hourglass className={`h-4 w-4 mr-1.5 ${sweeping ? 'animate-spin' : ''}`} />
              Run expiry now
            </Button>
          )}
          {/* v-loyalty-item-scope — more than one programme may run
              now. What stops a customer earning twice is the overlap
              guard on the API, not a cap on how many exist. */}
          {canAdd && (
            <Button size="sm" onClick={openNew}>
              <Plus className="h-4 w-4 mr-1.5" />
              New program
            </Button>
          )}
        </div>
      </div>

      {/* v-stat-strip-columns — .stat-strip defaults to two columns and
          takes the real count from the stat-cols-N modifier. */}
      {loading && rows.length === 0 ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4" />
      ) : (
        <div className="stat-strip stat-cols-4">
          <StatCard label="Members" hint="Customers holding a balance" value={members.length} icon={Users} tone="blue" />
          <StatCard label="Points outstanding" hint="Points you still owe customers" value={pointsOutstanding} icon={Star} tone="amber" />
          <StatCard label="Stamps outstanding" hint="Cards part-filled" value={stampsOutstanding} icon={StampIcon} tone="green" />
          <StatCard label="Point expiry" hint={expiryHint} value={expiryValue} icon={Hourglass} tone="purple" />
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Programs
            <span className="text-xs text-gray-500 font-normal ml-2">({rows.length})</span>
          </CardTitle>
          {rows.length > 0 && (
            <p className="text-[11px] text-gray-500 mt-1">
              Several programs can run at once — but one item cannot earn
              twice, so two that overlap in both <b>items</b> and <b>dates</b>
              {' '}will be refused.
            </p>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {loading && rows.length === 0 ? (
            <div className="px-4 py-4"><TableRowsSkeleton rows={6} columns={5} /></div>
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => { void load(); }} />
          ) : rows.length === 0 ? (
            <p className="text-sm text-gray-500 px-6 py-6">
              No loyalty programs yet. Click <b>New program</b> to create your first Point or Stamp card.
            </p>
          ) : (
            <ul className="divide-y">
              {rows.map(r => {
                const meta = TYPE_META[r.type];
                return (
                  <li key={r.id} className={`px-6 py-3 flex items-center gap-3 ${!r.active ? 'opacity-60' : ''}`}>
                    <div className="w-9 h-9 rounded-md flex items-center justify-center shrink-0 border border-gray-200 bg-gray-50 text-gray-600">
                      {meta.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-gray-900 truncate">{r.name}</div>
                      <div className="text-[11px] text-gray-500 mt-0.5 flex flex-wrap gap-x-2">
                        <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${meta.cls}`}>{meta.label}</Badge>
                        {r.type === 'POINT' && r.earnPointPerAmount != null && (
                          <span>Every ${r.earnPointPerAmount} = 1 pt</span>
                        )}
                        {r.type === 'POINT' && r.redeemPointCost != null && r.redeemDiscountAmount != null && (
                          <span>· Redeem {r.redeemPointCost} pts → ${r.redeemDiscountAmount} off</span>
                        )}
                        {r.type === 'STAMP' && r.buyQuantity != null && r.rewardQuantity != null && (
                          <span>Buy {r.buyQuantity} → get {r.rewardQuantity} free ({itemsLabel(r.rewardItemIds, itemName)})</span>
                        )}
                        {r.type === 'BIRTHDAY' && (
                          <span>Free {itemsLabel(r.rewardItemIds, itemName)} on birthday</span>
                        )}
                        {/* v-loyalty-item-scope — what this program
                            claims, because that is what decides whether
                            another one can run beside it. */}
                        {r.type !== 'BIRTHDAY' && (
                          <span>· Earns on {r.itemScope === 'ITEMS'
                            ? itemsLabel(r.rewardItemIds, itemName)
                            : 'all items'}</span>
                        )}
                      </div>
                    </div>
                    <Switch checked={r.active} onCheckedChange={() => void doToggle(r)} disabled={!canManage} />
                    {canManage && (
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(r)} title="Edit">
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {canRemove && (
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => doDelete(r)} title="Delete">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <ProgramDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        items={items}
        onSaved={() => void load()}
      />
    </div>
  );
}

function ProgramDialog({ open, onOpenChange, editing, items, onSaved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: LoyaltyProgram | null;
  items: Item[];
  onSaved: () => void;
}) {
  const isEdit = !!editing;
  const [name, setName]         = useState('');
  const [type, setType]         = useState<LoyaltyType>('POINT');
  const [active, setActive]     = useState(true);
  const [buyQuantity, setBuyQuantity]           = useState<string>('');
  const [rewardQuantity, setRewardQuantity]     = useState<string>('1');
  const [rewardItemIds, setRewardItemIds]       = useState<string[]>([]);
  /* v-loyalty-item-scope — which lines earn. A Point program had no
     item field at all before this, so "points on coffee only" could
     not be expressed; a Stamp one could only name items, so "any item
     counts" could not be either. */
  const [itemScope, setItemScope]               = useState<LoyaltyScope>('ALL');
  const [earnPointPerAmount, setEarnPointPerAmount] = useState<string>('1');
  const [redeemPointCost, setRedeemPointCost]   = useState<string>('100');
  const [redeemDiscountAmount, setRedeemDiscountAmount] = useState<string>('5');
  const [minimumAmount, setMinimumAmount]       = useState<string>('');
  /* v-loyalty-window-fix — the run window and the expiry were missing
     from this form while the API's PATCH replaces the whole record, so
     every edit silently wiped whatever window had been set. Showing the
     fields is the fix: what the form sends is now what the programme
     is. */
  const [startDate, setStartDate]   = useState<string>('');
  const [endDate, setEndDate]       = useState<string>('');
  const [expireDays, setExpireDays] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setType(editing.type);
      setActive(editing.active);
      setBuyQuantity(str(editing.buyQuantity));
      setRewardQuantity(str(editing.rewardQuantity ?? 1));
      setRewardItemIds(editing.rewardItemIds ?? []);
      setItemScope(editing.itemScope ?? 'ALL');
      setEarnPointPerAmount(str(editing.earnPointPerAmount ?? 1));
      setRedeemPointCost(str(editing.redeemPointCost ?? 100));
      setRedeemDiscountAmount(str(editing.redeemDiscountAmount ?? 5));
      setMinimumAmount(str(editing.minimumAmount));
      setStartDate(editing.startDate ?? '');
      setEndDate(editing.endDate ?? '');
      setExpireDays(str(editing.expireDays));
    } else {
      setName(''); setType('POINT'); setActive(true);
      setBuyQuantity(''); setRewardQuantity('1'); setRewardItemIds([]);
      setItemScope('ALL');
      setEarnPointPerAmount('1'); setRedeemPointCost('100'); setRedeemDiscountAmount('5');
      setMinimumAmount('');
      setStartDate(''); setEndDate(''); setExpireDays('');
    }
  }, [open, editing]);

  /** Earning is limited to a named set of items. Birthday never earns
   *  per line — its list is the reward it hands out — so it has no
   *  choice to make here. */
  const scoped = type !== 'BIRTHDAY' && itemScope === 'ITEMS';

  const save = async () => {
    if (!name.trim()) { toast.error('Name is required'); return; }
    if (startDate && endDate && endDate < startDate) {
      toast.error('Runs until is before Runs from');
      return;
    }
    if (scoped && rewardItemIds.length === 0) {
      toast.error('Pick at least one item, or switch back to All items');
      return;
    }
    setSaving(true);
    try {
      const rewardType = type === 'POINT' ? 'DISCOUNT'
                       : type === 'STAMP' ? 'FREE_ITEM'
                       : 'FREE_ITEM';
      const payload: UpsertLoyaltyProgram = {
        name: name.trim(), type, active, rewardType,
        buyQuantity: type === 'STAMP' ? num(buyQuantity) : null,
        rewardQuantity: type === 'STAMP' ? num(rewardQuantity) : null,
        // A Point program keeps its list only while it is scoped to
        // items; Stamp keeps it either way, because under "All items"
        // the list is still what the full card pays out. Birthday's
        // list is purely the reward.
        rewardItemIds: type === 'BIRTHDAY' || type === 'STAMP' ? rewardItemIds
                     : scoped ? rewardItemIds : [],
        itemScope: type === 'BIRTHDAY' ? 'ALL' : itemScope,
        earnPointPerAmount: type === 'POINT' ? numDec(earnPointPerAmount) : null,
        earnPointPerItem: null,
        redeemPointCost: type === 'POINT' ? num(redeemPointCost) : null,
        redeemDiscountAmount: type === 'POINT' ? numDec(redeemDiscountAmount) : null,
        minimumAmount: numDec(minimumAmount),
        // v-loyalty-window-fix — send the window every time. PATCH on
        // the API replaces the record, so an omitted date is not "leave
        // it alone", it is "clear it".
        startDate: startDate || null,
        endDate: endDate || null,
        // Expiry is a POINT promise only; a stamp card does not lapse.
        expireDays: type === 'POINT' ? num(expireDays) : null,
      };
      if (isEdit && editing) await loyalty.update(editing.id, payload);
      else                   await loyalty.create(payload);
      toast.success(isEdit ? 'Program updated' : 'Program created');
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const meta = TYPE_META[type];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit program' : 'New loyalty program'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div>
            <Label className="text-xs">Name <span className="text-red-500">*</span></Label>
            <Input value={name} onChange={e => setName(e.target.value)} className="h-9 mt-1"
                   placeholder="e.g. Coffee Stamp, Customer Point" maxLength={120} autoFocus={!isEdit} />
          </div>
          <div>
            <Label className="text-xs">Type</Label>
            <Select value={type} onValueChange={v => setType(v as LoyaltyType)}>
              <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="POINT">    <span className="inline-flex items-center gap-1.5"><Star className="h-3.5 w-3.5" /> Point</span></SelectItem>
                <SelectItem value="STAMP">    <span className="inline-flex items-center gap-1.5"><StampIcon className="h-3.5 w-3.5" /> Stamp (Buy X Get Y)</span></SelectItem>
                <SelectItem value="BIRTHDAY"> <span className="inline-flex items-center gap-1.5"><Cake className="h-3.5 w-3.5" /> Birthday</span></SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[10px] text-gray-500 mt-1">{meta.hint}</p>
          </div>

          {type === 'POINT' && (
            <>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs">Earn 1 pt every $</Label>
                <NumericInput value={earnPointPerAmount} onChange={setEarnPointPerAmount} decimals={2}
                       className="h-9 mt-1" placeholder="5" />
              </div>
              <div>
                <Label className="text-xs">Redeem cost</Label>
                <NumericInput value={redeemPointCost} onChange={setRedeemPointCost} decimals={0}
                       className="h-9 mt-1" placeholder="100" />
              </div>
              <div>
                <Label className="text-xs">Discount $</Label>
                <NumericInput value={redeemDiscountAmount} onChange={setRedeemDiscountAmount} decimals={2}
                       className="h-9 mt-1" placeholder="5" />
              </div>
            </div>
            {/* Live preview so cashiers understand what the numbers
                actually do — the old "$ per point" label was
                ambiguous and led operators to enter 1 (meaning
                "1 pt per $1") when they wanted 5 (meaning "1 pt
                per $5"). Preview mirrors real earn + redeem math. */}
            {(() => {
              const perAmt = numDec(earnPointPerAmount);
              const cost = num(redeemPointCost);
              const disc = numDec(redeemDiscountAmount);
              if (!perAmt || perAmt <= 0 || !cost || cost <= 0) return null;
              const sample5 = Math.floor(5 / perAmt);
              const sample10 = Math.floor(10 / perAmt);
              const sample50 = Math.floor(50 / perAmt);
              return (
                <div className="text-[10px] text-gray-600 bg-gray-50 border rounded px-2 py-1.5 mt-1 leading-relaxed">
                  <b>Preview:</b>{' '}
                  $5 sale earns <b>{sample5}</b> pt{sample5 === 1 ? '' : 's'}
                  {' · '}
                  $10 → <b>{sample10}</b>
                  {' · '}
                  $50 → <b>{sample50}</b>
                  {disc != null && disc > 0 && (
                    <>. Redeem <b>{cost}</b> pts for <b>${disc}</b> off.</>
                  )}
                </div>
              );
            })()}
            </>
          )}

          {type === 'STAMP' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Buy</Label>
                  <NumericInput value={buyQuantity} onChange={setBuyQuantity} decimals={0}
                         className="h-9 mt-1" placeholder="5" />
                </div>
                <div>
                  <Label className="text-xs">Reward</Label>
                  <NumericInput value={rewardQuantity} onChange={setRewardQuantity} decimals={0}
                         className="h-9 mt-1" placeholder="1" />
                </div>
              </div>
              <div>
                <Label className="text-xs">
                  {scoped ? 'Qualifying + free item (SKU)' : 'Free item (SKU)'}
                  {' '}<span className="text-red-500">*</span>
                </Label>
                <MultiItemPicker value={rewardItemIds} onChange={setRewardItemIds} items={items} />
                <p className="text-[10px] text-gray-500 mt-1">
                  {scoped
                    ? 'These items stamp the card, and one of them is what the full card gives free.'
                    : 'Every line stamps the card; these are what the full card gives free.'}
                </p>
              </div>
            </>
          )}

          {/* v-loyalty-item-scope — two choices, so tabs. Birthday has
              no choice to make: it hands out a reward, it does not earn
              on the lines of the sale. */}
          {type !== 'BIRTHDAY' && (
            <div>
              <div className="flex items-center gap-2">
                <Label className="text-xs flex-1">Earns on</Label>
                <div role="tablist" aria-label="Earns on"
                  className="inline-flex h-7 rounded-full bg-gray-200/70 p-0.5">
                  {([['ALL', 'All items'], ['ITEMS', 'Specific items']] as const).map(([k, label]) => {
                    const on = itemScope === k;
                    return (
                      <button key={k} type="button" role="tab" aria-selected={on}
                        onClick={() => setItemScope(k)}
                        className={`rounded-full px-3 text-xs font-semibold transition ${
                          on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {/* Stamp already shows its list above — naming the items
                  twice would only ask the same question twice. */}
              {scoped && type !== 'STAMP' ? (
                <div className="mt-2">
                  <MultiItemPicker value={rewardItemIds} onChange={setRewardItemIds} items={items} />
                </div>
              ) : (
                <p className="text-[11px] text-gray-500 mt-1">
                  {scoped
                    ? 'Only the items listed above earn.'
                    : 'Every line in the sale earns.'}
                </p>
              )}
            </div>
          )}

          {type === 'BIRTHDAY' && (
            <div>
              <Label className="text-xs">Reward item (SKU)</Label>
              <MultiItemPicker value={rewardItemIds} onChange={setRewardItemIds} items={items} />
              <p className="text-[10px] text-gray-500 mt-1">
                Fires on the customer's birth day (checked at POS checkout).
              </p>
            </div>
          )}

          {(type === 'POINT') && (
            <div>
              <Label className="text-xs">Minimum invoice amount (optional)</Label>
              <NumericInput value={minimumAmount} onChange={setMinimumAmount} decimals={2}
                     className="h-9 mt-1" placeholder="0" />
            </div>
          )}

          {type === 'POINT' && (
            <div>
              <Label className="text-xs">Points expire after (days, optional)</Label>
              <NumericInput value={expireDays} onChange={setExpireDays} decimals={0}
                     className="h-9 mt-1" placeholder="Empty — points never expire" />
              <p className="text-[10px] text-gray-500 mt-1">
                Counted from the day each point was earned, oldest spent first.
                Points earned before you switch this on are never swept.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">Runs from (optional)</Label>
              <Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="h-9 mt-1" />
            </div>
            <div>
              <Label className="text-xs">Runs until (optional)</Label>
              <Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="h-9 mt-1" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs">
            <Switch checked={active} onCheckedChange={setActive} />
            <span>Active</span>
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            {isEdit ? 'Save' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * v-loyalty-multi-reward-items — multi-select item picker. Selected
 * items render as removable chips above a dropdown of unselected
 * items. Adding an item clears the dropdown so the operator can
 * pick another one immediately.
 */
function MultiItemPicker({ value, onChange, items }: {
  value: string[]; onChange: (v: string[]) => void; items: Item[];
}) {
  const picked = new Set(value);
  const nameById = new Map(items.map(i => [i.id, i.name] as const));
  const remaining = items.filter(i => !picked.has(i.id));

  const add = (id: string) => {
    if (!id || picked.has(id)) return;
    onChange([...value, id]);
  };
  const remove = (id: string) => {
    onChange(value.filter(v => v !== id));
  };

  return (
    <div className="mt-1 space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(id => (
            <span
              key={id}
              className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-800"
            >
              {nameById.get(id) ?? id.slice(0, 8)}
              <button
                type="button"
                onClick={() => remove(id)}
                className="hover:text-blue-900"
                aria-label="Remove"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <Select value="" onValueChange={add}>
        <SelectTrigger className="h-9">
          <SelectValue placeholder={value.length === 0 ? 'Pick items…' : 'Add another item…'} />
        </SelectTrigger>
        <SelectContent>
          {remaining.map(i => (
            <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>
          ))}
          {remaining.length === 0 && (
            <div className="px-2 py-1.5 text-xs text-gray-500">
              {items.length === 0 ? 'No items yet.' : 'All items already picked.'}
            </div>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Comma-separated list of item names for row rendering. Truncates
 *  after 3 to keep row heights reasonable. */
function itemsLabel(ids: string[] | null | undefined, nameMap: Map<string, string>): string {
  if (!ids || ids.length === 0) return 'item';
  const names = ids.map(id => nameMap.get(id) ?? 'item');
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} +${names.length - 3}`;
}

/* -------------------- helpers -------------------- */
function str(v: number | string | null | undefined): string {
  if (v == null) return '';
  return String(v);
}
function num(v: string): number | null {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}
function numDec(v: string): number | null {
  if (!v.trim()) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}
