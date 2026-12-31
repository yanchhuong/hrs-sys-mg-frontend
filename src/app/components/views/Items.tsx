import { useCallback, useEffect, useMemo, useState, Suspense } from 'react';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Slider } from '../ui/slider';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Switch } from '../ui/switch';
import { Checkbox } from '../ui/checkbox';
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
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '../ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
// v-promotion-after-the-name — which items are on a campaign, said on
// the page you post an item to a channel from.
import {
  promotionsPos, shelfOfferFor, shelfOfferText, type PromotionShelfOffer,
} from '../../api/promotions';
import { usePagination } from '../../hooks/usePagination';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { primaryTotalText, switchItemAmountText, toPrimary, totalInPrimary, type CompanyCurrencyPair } from '../../utils/currencyMath';
import { formatCurrencyAmount, isWholeUnitCurrency } from '../../utils/format';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import { Pagination } from '../common/Pagination';
import { StatCard } from '../common/StatCard';
import { InlineTextCell } from '../common/InlineTextCell';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { TONE_CLASS } from '../../utils/statusTones';
import { useConfirm } from '../../context/ConfirmContext';
import { CategoryManagerDialog, type CategoryRename } from '../common/CategoryManagerDialog';
import { renamedValue } from '../../utils/categoryOrder';
import { DocAuditLine } from '../common/DocAuditLine';
import * as itemsApi from '../../api/items';
import * as consignmentsApi from '../../api/consignments';
import * as marketApi from '../../api/marketPrices';
import { resolveAssetUrl } from '../../api/client';
import * as warehousesApi from '../../api/warehouses';
import { Plus, Pencil, Trash2, RefreshCw, Info, PackagePlus, Settings, Warehouse as WarehouseIcon, Upload, ImageIcon, FileSpreadsheet, Camera, SlidersHorizontal, Coins, Tag, Package, Boxes, CheckCircle2, PackageX, ScanBarcode, Zap, Send, Loader2, BadgePercent } from 'lucide-react';
import { exportListToExcel } from '../../utils/excelExport';
import { BulkUploadItemsDialog } from '../common/BulkUploadItemsDialog';
import { toast } from 'sonner';
import { NumericInput } from '../common/NumericInput';
import { LEN, NUM, maskNumber } from '../../utils/validation';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { StockItemUsageSettingsDialog } from '../common/StockItemUsageSettingsDialog';
import * as itemTelegramApi from '../../api/itemTelegramChannels';
import { MultiImageDropZone } from '../common/MultiImageDropZone';
import { ThumbnailImage } from '../common/ThumbnailImage';
// v-perf-lazy-scanner — @zxing/library is ~250KB gz. Only loaded
// when the operator clicks the barcode-scan button.
const CameraBarcodeScanner = lazyWithReload(() =>
  import('../common/CameraBarcodeScanner')
    .then(m => ({ default: m.CameraBarcodeScanner })),
);
// Same deal for printing labels: jsbarcode + jspdf ride in this
// chunk, and neither is touched until somebody opens the sheet.
const BarcodeLabelsDialog = lazyWithReload(() =>
  import('../common/BarcodeLabelsDialog')
    .then(m => ({ default: m.BarcodeLabelsDialog })),
);
const BulkBarcodeLabelsDialog = lazyWithReload(() =>
  import('../common/BulkBarcodeLabelsDialog')
    .then(m => ({ default: m.BulkBarcodeLabelsDialog })),
);
import { SearchablePicker } from '../common/SearchablePicker';
import { SearchWithSuggestions } from '../common/SearchWithSuggestions';
import { FilterStrip } from '../common/FilterStrip';
import { FilterSelect } from '../common/FilterSelect';
import { makeThumbnailFromUrl } from '../../utils/imageCompress';

interface FormState {
  sku: string;
  name: string;
  description: string;
  unit: string;
  unitPrice: string;
  unitCost: string;
  stockQty: string;
  active: boolean;
  /** V121 — when true, picking this item on an invoice decrements
   *  stock and refuses to save when qty > on-hand. */
  deductionEnabled: boolean;
  /** Full ordered image list (V265) — up to 5 entries. First entry
   *  is the cover surfaced on the POS / shop card. */
  imageUrls: string[];
  /** POS category (V142). */
  category: itemsApi.ItemCategory;
  /** Per-item modifier groups (V142). Empty array = no modifiers,
   *  serialised to NULL on save. */
  modifierGroups: itemsApi.ModifierGroup[];
  /** Optional warehouse FK (V149). Empty string = unassigned. */
  warehouseId: string;
  /** Free-text Stock category (V151). */
  itemCategory: string;
  /** Reorder threshold (V151). */
  minStock: string;
  /** V302 — optional barcode. Empty string clears on save. */
  barcode: string;
  /** v-gold-items — Gold Market Price title ('' = fixed price), the
   *  weight as typed and in which unit, and the optional making fee. */
  goldTitle: string;
  weight: string;
  weightUnit: marketApi.GoldCalcUnit;
  makingFee: string;
  /** v-quick-items — a Quick Item: a fixed price, sold from the mobile
   *  Quick Order only. Never together with a gold title. */
  quick: boolean;
  /** v-quick-types — the Quick Item's system type code ('' = none yet). */
  quickType: string;
  /** v-quick-tanks — a Quick Item's max stock; for fuel, the tank size ('' = not set). */
  tankCapacity: string;
  /** v-item-currency — the price/cost currency; any item but a Market
   *  Based one (v-item-currency-any). A new item starts in the primary. */
  currency: itemsApi.ItemCurrency;
}

const EMPTY_FORM: FormState = {
  sku: '',
  name: '',
  description: '',
  unit: '',
  unitPrice: '0',
  unitCost: '0',
  stockQty: '0',
  active: true,
  // v-not-tracked — new items count their stock, as on mobile; turn it off
  // for services. An untracked item with a stock number misled a shop.
  deductionEnabled: true,
  imageUrls: [],
  // Blank: the server stores it as 'other'. Blank (not 'other') so a new
  // Market Based item still takes its gold title, as on mobile.
  category: '',
  modifierGroups: [],
  warehouseId: '',
  itemCategory: '',
  minStock: '0',
  barcode: '',
  goldTitle: '',
  weight: '',
  weightUnit: 'chi',
  makingFee: '',
  quick: false,
  quickType: '',
  tankCapacity: '',
  currency: 'KHR',
};

/** Two prefilled modifier groups the cashier sets up most often on
 *  a Drink — Size with S/M/L (price-adjustable) and Sugar Level. The
 *  "+ Add common Drink modifiers" button drops these in so the
 *  operator doesn't have to type them by hand every time. */
const DRINK_DEFAULT_MODIFIERS: itemsApi.ModifierGroup[] = [
  {
    name: 'Size', required: true,
    options: [
      { label: 'S', priceAdj: 0 },
      { label: 'M', priceAdj: 0.5 },
      { label: 'L', priceAdj: 1.0 },
    ],
  },
  {
    name: 'Sugar Level', required: false,
    options: [
      { label: '0%',   priceAdj: 0 },
      { label: '25%',  priceAdj: 0 },
      { label: '50%',  priceAdj: 0 },
      { label: '75%',  priceAdj: 0 },
      { label: '100%', priceAdj: 0 },
    ],
  },
];

/** v-item-currency-any — the same defaults on a riel-priced item:
 *  M +៛2,000 and L +៛4,000 instead of +$0.50 / +$1.00; on a won-priced
 *  one M +₩500 and L +₩1,000. */
function drinkDefaultModifiers(currency?: string | null): itemsApi.ModifierGroup[] {
  const per = currency === 'KHR' ? 4000 : currency === 'KRW' ? 1000 : 0;
  if (!per) return DRINK_DEFAULT_MODIFIERS;
  return DRINK_DEFAULT_MODIFIERS.map(g => ({
    ...g,
    options: g.options.map(o => ({ ...o, priceAdj: Math.round(o.priceAdj * per) })),
  }));
}

/** A riel / won modifier delta is whole units, and may be negative. */
const SIGNED_WHOLE = { int: 12, dec: 0, signed: true } as const;

/** v-single-currency-tenants — the currencies an item can be priced in
 *  at this company: its primary and secondary when riel or won, and
 *  dollars always (primary first); plus the item's own currency when it
 *  is an older one outside that set. */
function itemCurrencyChoices(
  company: { primary: string; secondary: string | null },
  current?: string | null,
): itemsApi.ItemCurrency[] {
  const out: itemsApi.ItemCurrency[] = [];
  for (const c of [company.primary, company.secondary, 'USD', current]) {
    if ((c === 'USD' || c === 'KHR' || c === 'KRW') && !out.includes(c)) out.push(c);
  }
  return out;
}

/** The currency chip labels. */
const ITEM_CURRENCY_LABEL: Record<itemsApi.ItemCurrency, string> = {
  USD: 'USD ($)', KHR: 'KHR (៛)', KRW: 'KRW (₩)',
};


/* -------------------------------------------------------------------------- */
/* Inline "Receive Stock" popover — anchored to the + button in each row's    */
/* Current Stock cell. Declared BEFORE Items() (not below) because Vite's     */
/* React Fast Refresh has a stale-module edge case when a helper referenced   */
/* inside the exported component's JSX is declared after it — plain function  */
/* hoisting is fine at runtime, but HMR sometimes serves the exported         */
/* component from cache before the helper's declaration has been re-evaluated */
/* and the browser reports "ReceiveStockPopover is not defined". Declaring    */
/* first sidesteps the whole class of issues.                                 */
/* -------------------------------------------------------------------------- */

function ReceiveStockPopover({
  item,
  onReceived,
  external,
}: {
  item: itemsApi.Item;
  /** Called with the fresh Item returned by itemsApi.stockIn (or the
   *  follow-up update when the operator also changed the Selling
   *  Price) so the parent can splice-in-place. Matches the same
   *  optimistic pattern the flag toggles + edit save use. */
  onReceived: (updated: itemsApi.Item) => void;
  /** v-items-scan-to-stock-in — externally-controlled open state.
   *  When set, the component skips its own trigger button and
   *  renders only the dialog. Used by the barcode-scan flow on the
   *  Items page toolbar: scan → lookup item → open this dialog
   *  from the parent without an anchor button. */
  external?: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = external ? external.open : innerOpen;
  const setOpen = external ? external.onOpenChange : setInnerOpen;
  const [qty, setQty] = useState<string>('');
  const [cost, setCost] = useState<string>('');
  const [price, setPrice] = useState<string>('');
  const [busy, setBusy] = useState(false);
  // v-items-primary — the cost and price are in the item's currency;
  // the labels say so when that is not the company's primary.
  const ccy = usePrimaryCurrency();
  const ownCur = itemsApi.itemCurrencyOf(item.currency);
  const curNote = ccy.known && ownCur !== ccy.primary ? ` (${ownCur})` : '';
  const ownWhole = isWholeUnitCurrency(ownCur);

  // Reset every time the popover opens so a previous partial entry
  // doesn't carry over. Pre-fill Cost / Selling Price with the item's
  // current values so the operator can leave them as-is or bump them.
  useEffect(() => {
    if (open) {
      setQty('');
      setCost(String(item.unitCost ?? 0));
      setPrice(String(item.unitPrice ?? 0));
    }
  }, [open, item.unitCost, item.unitPrice]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) {
      toast.error('Quantity must be positive');
      return;
    }
    const c = cost.trim() === '' ? undefined : Number(cost);
    if (c !== undefined && (!Number.isFinite(c) || c < 0)) {
      toast.error('Cost must be 0 or more');
      return;
    }
    const p = price.trim() === '' ? undefined : Number(price);
    if (p !== undefined && (!Number.isFinite(p) || p < 0)) {
      toast.error('Selling Price must be 0 or more');
      return;
    }
    setBusy(true);
    try {
      // Step 1 — bump the on-hand balance (and cost basis when set).
      // stockIn returns the fresh Item with the new stockQty already
      // applied, which we then use as the base for step 2.
      const stocked = await itemsApi.stockIn(item.id, { qty: q, unitCost: c });
      // Step 2 — only issue an update() when the Selling Price
      // actually changed. `unitPrice` isn't part of StockInRequest,
      // so it needs a separate PUT with a full payload (same shape
      // toggleItemFlag builds so unrelated fields don't wipe out).
      const priceChanged = p !== undefined && p !== (stocked.unitPrice ?? 0);
      const finalItem: itemsApi.Item = priceChanged
        ? await itemsApi.update(stocked.id, {
            sku: stocked.sku ?? undefined,
            name: stocked.name,
            description: stocked.description ?? undefined,
            unit: stocked.unit ?? undefined,
            unitPrice: p,
            unitCost: stocked.unitCost,
            active: stocked.active,
            deductionEnabled: stocked.deductionEnabled,
            imageUrls: itemsApi.resolveImages(stocked),
            category: stocked.category,
            modifiers: stocked.modifiers ?? '',
            warehouseId: stocked.warehouseId ?? null,
            itemCategory: stocked.itemCategory ?? '',
            minStock: stocked.minStock ?? 0,
          })
        : stocked;
      toast.success(`Stock increased +${q} · ${item.name}`);
      onReceived(finalItem);
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Stock update failed');
    } finally {
      setBusy(false);
    }
  };

  const currentStockLabel = Number(item.stockQty ?? 0)
    .toLocaleString('en-US', { maximumFractionDigits: 2 })
    + (item.unit ? ` ${item.unit}` : '');

  // v-items-increase-stock-dialog-shape — matches the row-image upload
  // and Modifier Groups dialogs verbatim: always a centered <Dialog>,
  // never a Popover, with the shared DialogHeader / DialogTitle /
  // DialogFooter chrome. Responsive width via `sm:max-w-md` — the
  // dialog fills the viewport on narrow screens and caps at `md`
  // above the sm breakpoint. Draggable-title behaviour dropped so all
  // three row-level dialogs read as one system.
  const trigger = (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 w-6 p-0 text-emerald-700 hover:bg-emerald-50"
      title="Increase stock"
      aria-label="Increase stock"
      onClick={() => setOpen(true)}
    >
      <PackagePlus className="h-3.5 w-3.5" />
    </Button>
  );

  return (
    <>
      {!external && trigger}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            {/* pr-8 pushes the truncation zone clear of the built-in
                X close (top-4 right-4 inside DialogContent). Without
                the reserve, a truncated Khmer / Chinese name's last
                chars can ride under the X. */}
            <DialogTitle className="flex items-center gap-2 min-w-0 pr-8">
              <PackagePlus className="h-4 w-4 text-emerald-600 shrink-0" />
              <span className="shrink-0">Increase Stock —</span>
              <span className="truncate min-w-0" title={item.name}>{item.name}</span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              Add on-hand quantity and optionally adjust cost or selling price for {item.name}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            {/* Row 1 — Current Stock (read-only) beside + Stock (qty
                input). Grid so both cells share the width equally
                even when the dialog stretches to `sm:max-w-md`. */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-gray-500">Current Stock</Label>
                <Input
                  readOnly
                  value={currentStockLabel}
                  className="h-8 text-sm bg-gray-50 text-gray-600 tabular-nums"
                  tabIndex={-1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">
                  + Stock <span className="text-red-500">*</span>
                </Label>
                <NumericInput
                  autoFocus
                  value={qty}
                  onChange={setQty}
                  placeholder="e.g. 50"
                  className="h-8 text-sm tabular-nums"
                  disabled={busy}
                />
              </div>
            </div>
            {/* Row 2 — New Cost beside Selling Price. Both prefilled
                with the item's current values; leave as-is to skip. */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">New Cost{curNote}</Label>
                <NumericInput
                  value={cost}
                  onChange={setCost}
                  decimals={ownWhole ? 0 : 2}
                  placeholder={ownWhole ? '0' : '0.00'}
                  className="h-8 text-sm tabular-nums"
                  disabled={busy}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Selling Price{curNote}</Label>
                <NumericInput
                  value={price}
                  onChange={setPrice}
                  decimals={ownWhole ? 0 : 2}
                  placeholder={ownWhole ? '0' : '0.00'}
                  className="h-8 text-sm tabular-nums"
                  disabled={busy}
                />
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline"
                      onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Increase'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* v-item-telegram-post — "Post to Telegram" for one item. Opened from the    */
/* row's sky paper-plane icon, which only shows while a channel is connected  */
/* (Items → Settings → Telegram). Same centred dialog shape as Increase       */
/* Stock. The dialog IS the confirmation: nothing goes out until Post.        */
/* v-item-telegram-no-ask — with one chat connected there is nothing to       */
/* choose: the dialog names it and offers "Don't show this again"; once       */
/* ticked, the row icon posts at once and only a failure opens the dialog.    */
/* Declared before Items() for the Fast Refresh reason noted above.           */
/* -------------------------------------------------------------------------- */

function ItemTelegramPostDialog({
  item,
  promoShelf,
  onClose,
  onLinkedCount,
  onPosted,
}: {
  item: itemsApi.Item | null;
  /** v-promotion-in-the-post — the live campaigns, so the preview shows
   *  the offer the caption will carry. The server builds the caption
   *  itself (online campaigns only); this is the same wording. */
  promoShelf?: PromotionShelfOffer[];
  onClose: () => void;
  /** v-item-telegram-post-count — the item's new Post count, after a
   *  Post that reached at least one chat, and (post-daily) when it may
   *  post again. */
  onPosted?: (itemId: string, timesPosted: number, nextPostAt: string | null) => void;
  /** The connected count as the dialog found it, so a channel removed
   *  elsewhere hides the row icons without a reload. */
  onLinkedCount: (count: number) => void;
}) {
  const [channels, setChannels] = useState<itemTelegramApi.ItemTelegramChannel[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** v-item-telegram-post-daily — chats this dialog already reached; they
   *  can't be sent the same post again today, only the ones that failed. */
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  /** "Don't show this again", ticked in this dialog. */
  const [dontAsk, setDontAsk] = useState(false);
  /** Posting without the dialog: it stays closed unless the post fails. */
  const [quiet, setQuiet] = useState(false);
  const open = !!item && !quiet;

  useEffect(() => {
    if (!item) return;
    setChannels(null);
    setErrors({});
    setSent(new Set());
    setDontAsk(false);
    // Stay closed while loading only if this browser may skip the dialog.
    setQuiet(itemTelegramApi.hasNoAskChoice());
    let cancelled = false;
    itemTelegramApi.listChannels()
      .then(d => {
        if (cancelled) return;
        const linked = d.channels.filter(c => c.linked);
        setChannels(linked);
        setPicked(new Set(linked.map(c => c.id)));
        onLinkedCount(linked.length);
        if (linked.length === 1 && itemTelegramApi.postsWithoutAsking(linked[0].id)) {
          void post([linked[0].id], linked);
        } else {
          setQuiet(false);
        }
      })
      .catch(e => {
        if (cancelled) return;
        setQuiet(false);
        setChannels([]);
        toast.error(e instanceof Error ? e.message : 'Failed to load Telegram channels');
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  const toggle = (id: string, on: boolean) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });

  const post = async (ids: string[] = [...picked], list = channels) => {
    if (!item || ids.length === 0) return;
    if (dontAsk && ids.length === 1) itemTelegramApi.setPostWithoutAsking(ids[0]);
    setBusy(true);
    setErrors({});
    try {
      const r = await itemTelegramApi.postItem(item.id, ids);
      if (r.sent > 0) {
        onPosted?.(item.id, r.timesPosted, r.nextPostAt);
        const failedIds = new Set(r.failed.map(f => f.channelId));
        setSent(prev => new Set([...prev, ...ids.filter(id => !failedIds.has(id))]));
      }
      if (r.failed.length === 0) {
        // The list rows carry no photo list, so the count comes back from
        // the post itself.
        const photos = r.photos === 0 ? '' : r.photos === 1 ? ' with 1 photo' : ` with ${r.photos} photos`;
        toast.success(r.sent === 1
          ? `Posted to «${list?.find(c => ids.includes(c.id))?.title ?? 'Telegram'}»${photos}`
          : `Posted to ${r.sent} chats${photos}`);
        onClose();
        return;
      }
      setErrors(Object.fromEntries(r.failed.map(f => [f.channelId, f.error])));
      if (r.sent > 0) toast.warning(`Posted to ${r.sent} of ${r.sent + r.failed.length}`);
      else toast.error('Not posted');
      // Leave only the ones that failed ticked, ready to try again.
      setPicked(new Set(r.failed.map(f => f.channelId)));
      setQuiet(false);   // a quiet post that failed shows why
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Post failed');
      setQuiet(false);
    } finally {
      setBusy(false);
    }
  };

  const cover = item ? resolveAssetUrl(itemsApi.tileImageOf(item)) : null;
  const ownCur = item ? itemsApi.itemCurrencyOf(item.currency) : 'USD';

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 min-w-0 pr-8">
            <Send className="h-4 w-4 text-sky-600 shrink-0" />
            <span className="truncate">Post to Telegram</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Post this item's photos, name, price and description to Telegram.
          </DialogDescription>
        </DialogHeader>
        {item && (
          <div className="space-y-4">
            {/* What goes out: the photo(s), the name, the price. */}
            <div className="flex items-center gap-3 rounded-md border p-2.5">
              {cover ? (
                <img src={cover} alt="" className="h-14 w-14 rounded object-cover shrink-0" />
              ) : (
                <div className="h-14 w-14 rounded bg-gray-100 flex items-center justify-center shrink-0">
                  <ImageIcon className="h-5 w-5 text-gray-400" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium truncate" title={item.name}>{item.name}</div>
                {Number(item.unitPrice ?? 0) > 0 && (
                  <div className="text-xs text-gray-600 tabular-nums">
                    {formatCurrencyAmount(Number(item.unitPrice), ownCur)}{item.unit ? ` / ${item.unit}` : ''}
                  </div>
                )}
                {/* v-promotion-in-the-post — the post goes out with the
                    campaign on it, so the preview says so before it is
                    sent rather than after. */}
                {(() => {
                  const o = shelfOfferFor(promoShelf, item);
                  return o ? (
                    <div className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[11px] font-medium text-pink-700" title={o.name}>
                      <BadgePercent className="h-3 w-3 shrink-0" />
                      <span className="truncate">{shelfOfferText(o)}</span>
                    </div>
                  ) : null;
                })()}
              </div>
            </div>

            {channels === null ? (
              <div className="py-3 text-center text-sm text-gray-500">
                <Loader2 className="h-4 w-4 mr-2 animate-spin inline" /> Loading…
              </div>
            ) : channels.length === 0 ? (
              <p className="text-sm text-gray-500">
                No channel connected. Connect one in Item settings → Telegram.
              </p>
            ) : channels.length === 1 ? (() => {
              // One chat: nothing to choose, so no checkbox list.
              const c = channels[0];
              return (
                <div className="space-y-3">
                  <div className="rounded-md border px-3 py-2 text-sm" data-itg-target={c.id}>
                    <div className="truncate">
                      To <span className="font-medium">«{c.title ?? 'Telegram chat'}»</span>
                      <span className="text-[11px] text-gray-400"> · {itemTelegramApi.chatKindLabel(c.chatType)}</span>
                      {sent.has(c.id) && <span className="text-[11px] text-emerald-600"> · Sent</span>}
                    </div>
                    {errors[c.id] && <div className="text-xs text-red-600 mt-0.5">{errors[c.id]}</div>}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                    <Checkbox checked={dontAsk} onCheckedChange={v => setDontAsk(v === true)} disabled={busy}
                      data-itg-dont-ask="" />
                    Don't show this again
                  </label>
                </div>
              );
            })() : (
              <div className="border rounded-md divide-y">
                {channels.map(c => (
                  <label key={c.id} className="flex items-start gap-2.5 px-3 py-2 cursor-pointer">
                    <Checkbox
                      className="mt-0.5"
                      checked={picked.has(c.id)}
                      onCheckedChange={v => toggle(c.id, v === true)}
                      disabled={busy || sent.has(c.id)}
                      aria-label={`Post to ${c.title ?? 'Telegram chat'}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm truncate">
                        {c.title ?? 'Telegram chat'}
                        <span className="text-[11px] text-gray-400"> · {itemTelegramApi.chatKindLabel(c.chatType)}</span>
                        {sent.has(c.id) && <span className="text-[11px] text-emerald-600"> · Sent</span>}
                      </div>
                      {errors[c.id] && <div className="text-xs text-red-600 mt-0.5">{errors[c.id]}</div>}
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={() => void post()}
            disabled={busy || !channels || channels.length === 0 || picked.size === 0}
            className="bg-sky-600 hover:bg-sky-700">
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
            {busy ? 'Posting…' : 'Post'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Inline image cell — click the thumbnail (or placeholder) to open a small   */
/* dialog that lets the operator upload / replace / remove the cover without  */
/* opening the full Edit dialog. Hover reveals a camera-icon overlay as the   */
/* discoverability cue. Read-only fallback when the user lacks stock.update.  */
/* Declared BEFORE Items() to sidestep the Vite Fast Refresh                  */
/* "helper-defined-after-caller" edge case (same reason ReceiveStockPopover   */
/* is up here).                                                               */
/* -------------------------------------------------------------------------- */

function RowImageCell({
  item,
  disabled,
  onSaved,
}: {
  item: itemsApi.Item;
  disabled: boolean;
  /** Called with the fresh Item returned by itemsApi.update so the
   *  parent can splice-in-place (matches ReceiveStockPopover). */
  onSaved: (updated: itemsApi.Item) => void;
}) {
  const [open, setOpen] = useState(false);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  /**
   * The full item, loaded when the dialog opens. Rows are fetched with
   * images=ref, so they carry no image data: seeding the editor from the
   * row would open it empty, and Save would then send imageUrls: [] —
   * which the server treats as "clear every image". Everything the
   * dialog edits or resends comes from this instead, and Save stays
   * disabled until it has arrived.
   */
  const [full, setFull] = useState<itemsApi.Item | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Keyed on the id, not the row object: the background 1000-row fetch
  // replaces every row object when it lands, and a dependency on `item`
  // would reload and reset an edit the user was in the middle of.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setFull(null);
    setLoadFailed(false);
    itemsApi.get(item.id)
      .then(f => {
        if (cancelled) return;
        setFull(f);
        setImageUrls(itemsApi.resolveImages(f));
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [open, item.id]);
  const ready = full !== null;

  // The small server thumbnail (~8 KB) by URL — not the inline cover.
  const cover = resolveAssetUrl(itemsApi.tileImageOf(item)) || '';

  const save = async () => {
    // Never write without the full item — see `full` above.
    if (!full) return;
    const base = full;
    setBusy(true);
    try {
      // Regenerate the small thumbnail from the first image (cover).
      // Empty list → clear both the thumb and cover columns.
      const first = imageUrls[0] ?? '';
      const imageThumbUrl = first
        ? await makeThumbnailFromUrl(first).catch(() => '')
        : '';
      // From the full item, not the row: the row may lack the
      // description too (the first page is slim), and update() writes
      // description unconditionally.
      const payload: itemsApi.ItemRequest = {
        sku: base.sku ?? undefined,
        name: base.name,
        description: base.description ?? undefined,
        unit: base.unit ?? undefined,
        unitPrice: base.unitPrice,
        unitCost: base.unitCost,
        // v-no-stale-stock — no stockQty: a sale since this row loaded would be undone.
        active: base.active,
        deductionEnabled: base.deductionEnabled,
        imageUrls,
        imageThumbUrl,
        category: base.category,
        modifiers: base.modifiers ?? '',
        warehouseId: base.warehouseId ?? null,
        itemCategory: base.itemCategory ?? '',
        minStock: base.minStock ?? 0,
      };
      const updated = await itemsApi.update(item.id, payload);
      onSaved(updated);
      toast.success('Image updated');
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const clear = () => setImageUrls([]);

  const trigger = (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setOpen(true)}
      className="group relative h-10 w-10 rounded-md overflow-hidden border border-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-default"
      title={disabled ? undefined : (cover ? 'Change image' : 'Upload image')}
      aria-label={disabled ? 'Item image' : (cover ? 'Change image' : 'Upload image')}
    >
      {cover ? (
        <ThumbnailImage
          src={cover}
          alt={item.name}
          className="h-full w-full object-cover"
          onError={() => { /* placeholder handled by parent CSS */ }}
        />
      ) : (
        <div className="h-full w-full bg-gray-100 flex items-center justify-center text-gray-400">
          <ImageIcon className="h-4 w-4" />
        </div>
      )}
      {!disabled && (
        <span className="absolute inset-0 hidden group-hover:flex items-center justify-center bg-black/40 text-white transition">
          <Camera className="h-4 w-4" />
        </span>
      )}
    </button>
  );

  if (disabled) return trigger;

  return (
    <>
      {trigger}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="min-w-0">
            {/* pr-8 keeps the truncated name clear of the built-in X
                close. Whole label + name lives in a single truncate
                span so long item names ellipsis-clip at that reserved
                zone instead of running under the X. */}
            <DialogTitle className="flex items-center gap-2 min-w-0 overflow-hidden pr-8">
              <Camera className="h-4 w-4 text-blue-600 shrink-0" />
              <span
                className="truncate min-w-0 block"
                title={`${cover ? 'Change image' : 'Upload image'} — ${item.name}`}
              >
                {cover ? 'Change image' : 'Upload image'} — {item.name}
              </span>
            </DialogTitle>
            {/* Keep DialogDescription mounted (Radix a11y expects one
                per DialogContent). sr-only makes it accessible-only
                so the visual header stays clean. */}
            <DialogDescription className="sr-only">
              Upload or change the cover image for {item.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {!ready && !loadFailed && (
              <p className="text-sm text-gray-500">Loading current images…</p>
            )}
            {loadFailed && (
              <p className="text-sm text-red-600">
                Couldn't load this item's current images, so saving is disabled
                to avoid overwriting them. Close and try again.
              </p>
            )}
            <MultiImageDropZone
              value={imageUrls}
              onChange={setImageUrls}
              max={5}
              disabled={busy || !ready}
              hint="First image is the product card cover. Drop or click to add."
            />
          </div>
          <DialogFooter className="flex justify-between sm:justify-between gap-2">
            <Button
              variant="ghost"
              className="text-red-600 hover:bg-red-50"
              onClick={clear}
              disabled={busy || !ready || imageUrls.length === 0}
            >
              <Trash2 className="h-3.5 w-3.5 mr-1.5" />
              Clear all
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={save} disabled={busy || !ready}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* v-items-row-modifiers — small SlidersHorizontal icon in the Item Name cell */
/* opens a per-row Modifier-groups editor without opening the full Edit dialog.*/
/* Uses the same `ModifiersEditor` shipped in the Edit dialog so options /    */
/* required flag / price adjustment behave identically. On save, sends a full */
/* ItemRequest with only `modifiers` swapped so unrelated fields (SKU,        */
/* price, warehouseId, etc) round-trip untouched. Splices the response into   */
/* rows[] via onSaved so the parent doesn't refetch.                          */
/*                                                                            */
/* v-items-modifiers-dialog-shape — matches the row-image upload dialog       */
/* shape: always a centered <Dialog> (never a Popover), with the shared       */
/* DialogHeader/DialogTitle/DialogFooter chrome the image dialog uses. This   */
/* keeps the two row-level "open a form for this row" surfaces visually       */
/* identical so operators build one muscle memory. Draggable-title behaviour  */
/* dropped for consistency with the image dialog (which isn't draggable).     */
/* Hoisted above Items() to sidestep the Vite Fast Refresh HMR edge case      */
/* (same reason ReceiveStockPopover + RowImageCell are up here).              */
/* -------------------------------------------------------------------------- */
function RowModifiersPopover({
  item,
  disabled,
  onSaved,
}: {
  item: itemsApi.Item;
  disabled?: boolean;
  onSaved: (updated: itemsApi.Item) => void;
}) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<itemsApi.ModifierGroup[]>(
    itemsApi.parseModifiers(item.modifiers)?.groups ?? [],
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setGroups(itemsApi.parseModifiers(item.modifiers)?.groups ?? []);
    }
  }, [open, item.modifiers]);

  const submit = async () => {
    setBusy(true);
    try {
      const payload: itemsApi.ItemRequest = {
        sku: item.sku ?? undefined,
        name: item.name,
        description: item.description ?? undefined,
        unit: item.unit ?? undefined,
        unitPrice: item.unitPrice,
        unitCost: item.unitCost,
        // v-no-stale-stock — no stockQty: a sale since this row loaded would be undone.
        active: item.active,
        deductionEnabled: item.deductionEnabled,
        // imageUrls deliberately omitted: absent means "leave the images
        // alone" server-side (V265), whereas resending the row's would
        // send [] for an images=ref row and clear every image.
        category: item.category,
        modifiers: itemsApi.serializeModifiers({ groups }) ?? '',
        warehouseId: item.warehouseId ?? null,
        itemCategory: item.itemCategory ?? '',
        minStock: item.minStock ?? 0,
      };
      const updated = await itemsApi.update(item.id, payload);
      toast.success(`Modifiers saved · ${item.name}`);
      onSaved(updated);
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  // Trigger — small SlidersHorizontal beside the item name. Purple
  // when the item already has at least one modifier group so the
  // icon reads as "has customisations"; muted gray otherwise so
  // operators can scan the column and see which items still need
  // groups configured. Emerald is reserved for the Increase Stock
  // trigger so the two never collide.
  //
  // Read from `item.modifiers` (the persisted prop) rather than the
  // local `groups` state so the trigger colour reflects what's saved
  // — not the operator's in-flight edits while the dialog is open.
  const hasGroups = (itemsApi.parseModifiers(item.modifiers)?.groups.length ?? 0) > 0;
  const trigger = (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className={`h-5 w-5 p-0 shrink-0 ${
        hasGroups
          ? 'text-purple-600 hover:bg-purple-50'
          : 'text-gray-400 hover:bg-gray-100'
      }`}
      title={hasGroups ? 'Modifier groups' : 'Add modifier groups'}
      aria-label={`${hasGroups ? 'Edit' : 'Add'} modifier groups for ${item.name}`}
      disabled={disabled}
      onClick={() => setOpen(true)}
    >
      <SlidersHorizontal className="h-3 w-3" />
    </Button>
  );

  if (disabled) return trigger;

  return (
    <>
      {trigger}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            {/* pr-8 keeps the truncated Khmer / Chinese name clear of
                the built-in X close (top-4 right-4). */}
            <DialogTitle className="flex items-center gap-2 min-w-0 pr-8">
              <SlidersHorizontal className="h-4 w-4 text-purple-600 shrink-0" />
              <span className="shrink-0">Modifier Groups —</span>
              <span className="truncate min-w-0" title={item.name}>{item.name}</span>
            </DialogTitle>
            {/* Keep DialogDescription mounted — Radix a11y expects one
                per DialogContent. sr-only keeps the visual header clean. */}
            <DialogDescription className="sr-only">
              Add or edit modifier groups for {item.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <ModifiersEditor
              groups={groups}
              onChange={setGroups}
              disabled={busy}
              currency={item.currency}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Stock → Items page. Catalog of sellable / purchasable items with
 * per-item price, cost, unit, and on-hand quantity. Phase 2 adds the
 * "Receive Stock" per-row action that bumps the on-hand balance.
 * Permissions are gated on the {@code stock} module key (V80 +
 * promoted to top-level in V118).
 */
export function Items() {
  // v-not-tracked — turning counting off on an item that holds stock is
  // asked: POS sales would stop reducing it, and the number would mislead.
  const confirm = useConfirm();
  // `unit` is 'pcs' for a gold item: its unit is a weight, its stock pieces.
  const confirmUntrack = (name: string, stock: number, unit?: string | null) =>
    stock > 0
      ? confirm({
          title: `Stop counting stock for ${name}?`,
          message: `POS sales will no longer reduce its ${stock.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit?.trim() || 'pcs'}.`,
          confirmLabel: 'Stop counting',
          cancelLabel: 'Keep counting',
          variant: 'destructive',
        })
      : Promise.resolve(true);
  const { t } = useI18n();
  const { canCreate, canUpdate, canDelete, isModuleAvailable } = useAuth();
  /** v-promotion-after-the-name — the live campaigns, so a row can say
   *  which items are on one. 'ALL' channels: this is the catalogue, not
   *  a till, and an online-only campaign still belongs on it. A tenant
   *  without the Promotion module gets nothing — the catch is the
   *  feature switch. */
  const [promoShelf, setPromoShelf] = useState<PromotionShelfOffer[]>([]);
  useEffect(() => {
    promotionsPos.shelf('ALL').then(setPromoShelf).catch(() => setPromoShelf([]));
  }, []);
  /** Units out with consignment holders, per item — still ours, not on
   *  the shelf. Empty when Consignment is off or the call is refused. */
  const [heldById, setHeldById] = useState<Map<string, number>>(() => new Map());
  const canAdd = canCreate('stock');
  const canEdit = canUpdate('stock');
  const canRemove = canDelete('stock');
  // Stock-in shares the update gate — receiving stock is a state
  // change on an existing row, not a fresh row.
  const canReceive = canEdit;

  const [rows, setRows] = useState<itemsApi.Item[]>([]);
  // v-items-cap-guard — mirror of the paged response's totalElements
  // so Add can refuse when the tenant is at the 1000-item ceiling
  // even if the loaded slice already contains those 1000 rows.
  const [totalRows, setTotalRows] = useState<number>(0);
  /** V302 phase 3 — server-computed summary totals returned by the
   *  first fetch alongside the initial 15-row slice. Fed to the
   *  stat cards so they paint the correct catalogue-wide numbers
   *  immediately without waiting on the background full-fetch to
   *  land. Null before the first response. */
  const [serverTotals, setServerTotals] = useState<{
    totalElements: number;
    totalOutOfStock: number;
    totalActive: number;
    totalStock: number;
    /** Price x quantity on hand, the same sum as totals.price below. */
    totalRetailValue: number;
    /** v-item-currency — the same over KHR items, kept apart. */
    totalRetailValueKhr: number;
    /** v-single-currency-tenants — and over KRW items. */
    totalRetailValueKrw: number;
  } | null>(null);
  const CATALOG_MAX = 1000;
  const [loading, setLoading] = useState(false);
  /** Inline load failure with Retry — a toast alone read as "No items yet." */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  /** v-items-suggestion-pick-by-id — id of the row the operator just
   *  picked from the search-suggestion dropdown. When set, the
   *  client-side `filtered` derivation narrows to only that row —
   *  bypassing the server-side `q` LIKE query, which mis-matches on
   *  non-ASCII names (Khmer combining marks / whitespace). Cleared
   *  the moment the operator types in the search box again. */
  const [pickedItemId, setPickedItemId] = useState<string | null>(null);
  // V149 — warehouse feature. The gate comes from the same per-tenant
  // usage settings row the picker toggles live on, so flipping it in
  // the settings dialog updates the gate here on the parent's onSaved
  // callback (no second fetch).
  const [warehouseFeatureOn, setWarehouseFeatureOn] = useState(false);
  /** V302 — barcode feature toggle. Off by default; the form's
   *  Barcode field + the table column render only when this is on. */
  const [barcodeFeatureOn, setBarcodeFeatureOn] = useState(false);
  /** V302 — camera-scan dialog open state for the Item edit form.
   *  Decoded value drops into form.barcode. */
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  /** Item whose barcode is being turned into a label sheet, or null.
   *  Only ever set for a row that HAS a barcode — there is nothing to
   *  print otherwise, so the action does not render. */
  const [labelsFor, setLabelsFor] = useState<itemsApi.Item | null>(null);
  // v-item-telegram-post — how many Telegram channels are connected (Item
  // settings → Telegram). The row's Post icon shows only while it is > 0,
  // so disconnecting the last one hides every Post icon at once.
  const [telegramLinked, setTelegramLinked] = useState(0);
  const [postFor, setPostFor] = useState<itemsApi.Item | null>(null);
  /** v-item-telegram-post-count — how many times each item was posted
   *  (the number on its Telegram button). */
  const [postCounts, setPostCounts] = useState<Record<string, itemTelegramApi.ItemTelegramPostCount>>({});
  useEffect(() => {
    // Posting is stock:update, so nobody else needs the list.
    if (!canEdit) { setTelegramLinked(0); return; }
    let cancelled = false;
    itemTelegramApi.listChannels()
      .then(d => { if (!cancelled) setTelegramLinked(d.channels.filter(c => c.linked).length); })
      .catch(() => { /* no list, no Post icon */ });
    itemTelegramApi.listPostCounts()
      .then(m => { if (!cancelled) setPostCounts(m); })
      .catch(() => { /* no counts, plain icons */ });
    return () => { cancelled = true; };
  }, [canEdit]);
  const onItemPosted = useCallback((itemId: string, timesPosted: number, nextPostAt: string | null) => {
    setPostCounts(prev => ({ ...prev, [itemId]: { times: timesPosted, lastPostedAt: new Date().toISOString(), nextPostAt } }));
  }, []);
  /** v-item-telegram-post-daily — re-read after the Post dialog closes:
   *  someone else may have posted the item today (the server said so). */
  const refreshPostCounts = useCallback(() => {
    itemTelegramApi.listPostCounts().then(setPostCounts).catch(() => { /* keep what we have */ });
  }, []);
  // At midnight (Phnom Penh) today's posts unlock: re-render then, so the
  // buttons come back and their numbers turn grey without a reload.
  const [, setPostClock] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = Object.values(postCounts)
      .map(pc => (pc.nextPostAt ? Date.parse(pc.nextPostAt) : NaN))
      .filter(t => Number.isFinite(t) && t > now)
      .sort((a, b) => a - b)[0];
    if (next === undefined) return;
    const timer = window.setTimeout(() => setPostClock(c => c + 1), Math.min(next - now + 1000, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [postCounts]);
  /** Bulk label sheet — snapshot of the filtered rows taken when the
   *  header button is pressed, so a background reload does not reshuffle
   *  the list while the operator is editing copies. */
  const [bulkLabels, setBulkLabels] = useState<{
    items: { id: string; name: string; sku?: string | null; barcode: string; stockQty?: number | null }[];
    skipped: number;
  } | null>(null);
  /** v-items-scan-to-stock-in — separate scanner state for the
   *  toolbar barcode icon (as opposed to the one inside the edit
   *  form). Decoded value routes through itemsApi.getByBarcode; on
   *  match the ReceiveStockPopover opens in external mode for that
   *  item; on miss a toast tells the operator to add the item
   *  first. */
  const [toolbarScannerOpen, setToolbarScannerOpen] = useState(false);
  const [scanStockInItem, setScanStockInItem] = useState<itemsApi.Item | null>(null);
  const [warehouses, setWarehouses] = useState<warehousesApi.Warehouse[]>([]);
  // Filter applied to the list query when the feature is on. Empty
  // string = "All" (no warehouse filter).
  const [warehouseFilter, setWarehouseFilter] = useState<string>('');
  // v-items-filter-strip — client-side filters. Category is free-text
  // (V269) so we derive the option list from the actual items on the
  // page. Stock IN/OUT toggles the deductionEnabled flag. Price + stock
  // are dual-handle range sliders — null = "user hasn't touched it yet"
  // and we fall through to the full min/max derived from the rows.
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [stockIoFilter, setStockIoFilter] = useState<'' | 'on' | 'off'>('');
  const [imageFilter, setImageFilter] = useState<'' | 'yes' | 'no'>('');
  // v-items-active-filter — Active Yes/No filter chip. Sits next to
  // Stock I/O so operators can flip between "everything shoppable"
  // and "inactive shelf" with two selects.
  const [activeFilter, setActiveFilter] = useState<'' | 'yes' | 'no'>('');
  const [priceRange, setPriceRange] = useState<[number, number] | null>(null);
  const [stockRange, setStockRange] = useState<[number, number] | null>(null);
  /** Range sliders are hidden until the operator opts in — they take
   *  up two extra columns in the filter strip and 90% of workflows
   *  never touch them. Clicking the "Price" / "Stock" pill reveals
   *  the slider; clearing filters snaps them back closed. */
  const [priceOpen, setPriceOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);

  const [editing, setEditing] = useState<itemsApi.Item | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // v-gold-items — gold titles an item can follow, loaded when the
  // dialog first opens (USD only for now).
  const [goldPrices, setGoldPrices] = useState<marketApi.MarketItem[] | null>(null);
  useEffect(() => {
    if (!dialogOpen || goldPrices) return;
    marketApi.dashboard({ all: true })
      .then(d => setGoldPrices(d.items.filter(i => i.category === 'gold' && marketApi.goldCurrency(i.unit) === 'USD')))
      .catch(() => setGoldPrices([]));
  }, [dialogOpen, goldPrices]);
  // v-quick-types — the system Quick Item types and which ones the company
  // has added; fetched each time the form opens, so a type just added shows
  // as taken.
  const [quickTypes, setQuickTypes] = useState<itemsApi.QuickType[] | null>(null);
  useEffect(() => {
    if (!dialogOpen) return;
    itemsApi.quickTypes().then(setQuickTypes).catch(() => setQuickTypes([]));
  }, [dialogOpen]);
  // v-category-order — the company's categories in its own order (the
  // Category picker and the list filter). Reloaded when the form opens
  // and after the Categories dialog saves.
  const [allCategories, setAllCategories] = useState<string[]>([]);
  const reloadCategories = () => {
    itemsApi.categories(false).then(setAllCategories).catch(() => { /* keep the last list */ });
  };
  useEffect(() => { reloadCategories(); }, []);
  useEffect(() => { if (dialogOpen) reloadCategories(); }, [dialogOpen]);
  /** The Categories dialog (order / rename the one shared list). */
  const [categorySheet, setCategorySheet] = useState(false);
  // v-shared-category — Fixed Price and Market Based share ONE Category
  // field and list, as on mobile. Older gold items carry their gold title
  // as the category; that is a price, not a category, so it drops out.
  const formCategories = useMemo(() => {
    const titles = new Set((goldPrices ?? []).map(o => o.title.trim().toLowerCase()));
    return allCategories.filter(c => !titles.has(c.trim().toLowerCase()));
  }, [allCategories, goldPrices]);
  // After the Categories dialog saves: reload the lists (they share one
  // order); a rename also moved items, so reload the rows, and the open
  // form follows a rename of the name it holds.
  const onCategoriesChanged = (renamed?: CategoryRename) => {
    reloadCategories();
    if (renamed) {
      setForm(f => ({
        ...f,
        category: renamedValue(f.category, renamed.from, renamed.to),
      }));
      void load();
    }
  };
  // Usage-settings dialog (V120) — controls which sale/purchase
  // document forms surface the StockItemPicker.
  const [usageSettingsOpen, setUsageSettingsOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const formCcy = usePrimaryCurrency();
  /** v-item-currency — the form's price currency (a gold item is USD). */
  const formCur: itemsApi.ItemCurrency = form.goldTitle ? 'USD' : form.currency;
  /** v-single-currency-tenants — riel / won prices are whole units. */
  const formWhole = isWholeUnitCurrency(formCur);
  /** v-items-primary — " (USD)" / " (KHR)" / " (KRW)" on the price labels
   *  whenever the item is not priced in the company's primary currency,
   *  so riel is never typed into a dollar field. */
  const formCurNote = formWhole || (formCcy.known && formCur !== formCcy.primary) ? ` (${formCur})` : '';
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<itemsApi.Item | null>(null);

  // v-items-receive-popover — stockIn state + receiving flag moved
  // into the ReceiveStockPopover component (each row's + button
  // owns its own transient form state now).

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    if (isModuleAvailable('consignment')) {
      consignmentsApi.held()
        .then(list => setHeldById(new Map(list.map(h => [h.stockItemId, Number(h.heldQty) || 0]))))
        .catch(() => setHeldById(new Map()));
    }
    const params = {
      q: search.trim() || undefined,
      warehouseId: warehouseFilter || undefined,
    };
    try {
      // V302 phase 3 — first fetch pulls 15 rows + summary totals
      // for the WHOLE filtered set in one round-trip. Stat cards
      // read from those totals so the tiles paint correct catalogue
      // numbers immediately, not after the background full-fetch
      // lands. Background size=1000 still runs so client-side
      // category / range filters + pagination past page 1 keep
      // working — dropped from a blocking gate to a nice-to-have.
      const first = await itemsApi.listWithTotals({ ...params, size: 15, slim: true, images: 'ref' });
      setRows(first.content ?? []);
      setTotalRows(first.totalElements ?? 0);
      setServerTotals({
        totalElements:   first.totalElements   ?? 0,
        totalOutOfStock: first.totalOutOfStock ?? 0,
        totalActive:     first.totalActive     ?? 0,
        totalStock:      Number(first.totalStock ?? 0),
        totalRetailValue: Number(first.totalRetailValue ?? 0),
        totalRetailValueKhr: Number(first.totalRetailValueKhr ?? 0),
        totalRetailValueKrw: Number(first.totalRetailValueKrw ?? 0),
      });
      setLoading(false);
      setTimeout(() => {
        // images=ref but NOT slim: the rows keep their description, which
        // the row-level edit paths resend and update() writes
        // unconditionally. Only the base64 images are dropped.
        itemsApi.list({ ...params, size: 1000, images: 'ref' })
          .then(full => {
            setRows(full.content ?? []);
            setTotalRows(full.totalElements ?? 0);
          })
          .catch(() => { /* keep the first-page slice on failure */ });
      }, 0);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load items');
      setLoading(false);
    }
  };

  /** Fetch the warehouse gate + warehouses list on mount and after a
   *  settings save. Soft-fails on 403 (e.g. an Items-only user without
   *  stock.view on warehouses) so the table itself stays usable. */
  const loadWarehouseContext = async () => {
    try {
      const usage = await itemsApi.getUsageSettings();
      setWarehouseFeatureOn(usage.enabledForWarehouse);
      setBarcodeFeatureOn(usage.enabledForBarcode);
      if (usage.enabledForWarehouse) {
        try {
          setWarehouses(await warehousesApi.list());
        } catch {
          setWarehouses([]);
        }
      } else {
        // Clear the filter so a stale state from a previously-on
        // tenant doesn't poison the next list call.
        setWarehouseFilter('');
      }
    } catch {
      // Defaults already cover the no-row case; ignore.
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [warehouseFilter]);
  useEffect(() => { void loadWarehouseContext(); }, []);

  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void load();
  };

  // Range bounds — derived from the loaded rows so a tenant with $2
  // items and one $2000 outlier sees a sensible full-width slider.
  // Ceil / floor by 1 so bounds always land on whole units.
  // v-item-currency-any — items are priced in dollars or riel, so the
  // range runs in the company's primary currency. An item with no rate
  // to convert it has no place on the range.
  const priceBounds = useMemo<[number, number]>(() => {
    const prices = rows.map(r => itemPriceInPrimary(r, formCcy)).filter((p): p is number => p != null);
    const hi = prices.length ? Math.ceil(Math.max(...prices)) : 100;
    return [0, Math.max(hi, 1)];
  }, [rows, formCcy]);
  const stockBounds = useMemo<[number, number]>(() => {
    const qtys = rows.map(r => r.stockQty ?? 0);
    const lo = qtys.length ? Math.floor(Math.min(0, ...qtys)) : 0;
    const hi = qtys.length ? Math.ceil(Math.max(0, ...qtys)) : 100;
    return [lo, Math.max(hi, lo + 1)];
  }, [rows]);

  // Effective values — the slider ALWAYS renders with a value, but
  // "not yet touched" means we don't filter on it. When touched the
  // stored range is the source of truth (clamped to current bounds if
  // the row set shifts).
  const effPrice: [number, number] = priceRange ?? priceBounds;
  const effStock: [number, number] = stockRange ?? stockBounds;

  const filtered = useMemo(() => {
    const cat = categoryFilter.trim().toLowerCase();
    return rows.filter(r => {
      // v-items-suggestion-pick-by-id — sticky filter after picking
      // a suggestion: narrow to only that row until the operator
      // types again (which clears pickedItemId in onChange).
      if (pickedItemId && r.id !== pickedItemId) return false;
      if (cat && ((r.category ?? '') as string).toLowerCase() !== cat) return false;
      if (stockIoFilter === 'on'  && !r.deductionEnabled) return false;
      if (stockIoFilter === 'off' &&  r.deductionEnabled) return false;
      if (activeFilter === 'yes' && !r.active) return false;
      if (activeFilter === 'no'  &&  r.active) return false;
      if (imageFilter) {
        // "Has image" is true when either the legacy single-image
        // slot OR the multi-image list carries a non-empty entry.
        // images=ref rows signal this through imagePath, not imageUrl.
        const hasImage = itemsApi.hasItemImage(r);
        if (imageFilter === 'yes' && !hasImage) return false;
        if (imageFilter === 'no'  &&  hasImage) return false;
      }
      if (priceRange) {
        const price = itemPriceInPrimary(r, formCcy);
        if (price == null || price < priceRange[0] || price > priceRange[1]) return false;
      }
      if (stockRange) {
        const stk = r.stockQty ?? 0;
        if (stk < stockRange[0] || stk > stockRange[1]) return false;
      }
      return true;
    });
  }, [rows, categoryFilter, stockIoFilter, activeFilter, imageFilter, priceRange, stockRange, pickedItemId, formCcy]);

  // Distinct category options for the dropdown — derived from the
  // items currently on the page so a tenant's custom labels (e.g.
  // "Pin", "Ceramic") show up automatically. "Other" always pinned
  // to the tail so the catch-all bucket sits after every named
  // category, matching the POS chip ordering.
  const categoryOptions = useMemo(() => {
    // v-category-order — the company's own list and order, as on mobile.
    if (allCategories.length > 0) return allCategories;
    const set = new Set<string>();
    for (const r of rows) {
      const c = (r.category ?? '').toString().trim().toLowerCase();
      if (c) set.add(c);
    }
    const all = Array.from(set).sort();
    const hasOther = all.includes('other');
    const named = all.filter(c => c !== 'other');
    return hasOther ? [...named, 'other'] : named;
  }, [rows, allCategories]);

  const filtersActive =
    !!categoryFilter || !!stockIoFilter || !!activeFilter || !!imageFilter
    || priceRange != null || stockRange != null || !!pickedItemId;
  // v-items-tiles-follow-filter — the stat tiles previously pinned to
  // `serverTotals` (server-computed cross-catalogue) which ignored
  // client-side filters like Image:No / category / stock range —
  // resulting in "Total Items 2" while the table showed 1 row.
  // Once a filter is active, prefer the client-computed totals so
  // the tiles reflect what the operator sees. When no filter is
  // active AND the background 1000-fetch hasn't landed yet, keep
  // serverTotals so the tiles stay accurate on first paint.
  const tilesUseFiltered = filtersActive;
  const clearFilters = () => {
    setCategoryFilter('');
    setStockIoFilter('');
    setActiveFilter('');
    setImageFilter('');
    setPriceRange(null);
    setStockRange(null);
    setPriceOpen(false);
    setStockOpen(false);
    // v-items-suggestion-pick-by-id — Clear also drops any sticky
    // suggestion pick so the operator gets a fresh view.
    setPickedItemId(null);
  };

  // v-items-summary-cards — inventory totals across the currently
  // filtered row set. Updates live as the operator narrows the list
  // (Category / Active / Stock I/O / Image / Price / Stock range),
  // so "Total Cost / Price / Stock" always answer "what is the
  // shelf I'm looking at right now worth?". Reads unitCost /
  // unitPrice / stockQty — same fields the row cells render.
  const totals = useMemo(() => {
    let cost = 0, price = 0, qty = 0, active = 0, outOfStock = 0, costKhr = 0, priceKhr = 0, costKrw = 0, priceKrw = 0;
    for (const r of filtered) {
      // v-not-tracked — stock figures count tracked items only, as the
      // server's do: an untracked item's number isn't kept up to date.
      const q = r.deductionEnabled ? Number(r.stockQty ?? 0) : 0;
      // v-stock-value-rule — the price (stock value) tile counts only what
      // countsForStockValue allows, as the server's total does.
      const pv = itemsApi.countsForStockValue(r) ? q * Number(r.unitPrice ?? 0) : 0;
      // v-item-currency — riel and won items are summed apart, never into dollars.
      if (r.currency === 'KHR') {
        costKhr  += q * Number(r.unitCost  ?? 0);
        priceKhr += pv;
      } else if (r.currency === 'KRW') {
        costKrw  += q * Number(r.unitCost  ?? 0);
        priceKrw += pv;
      } else {
        cost  += q * Number(r.unitCost  ?? 0);
        price += pv;
      }
      qty   += q;
      if (r.active) active += 1;
      // Out-of-stock definition mirrors isItemSellable's negation on
      // deduction-tracked rows: null / <= 0 counts as out. Service
      // items (deductionEnabled=false) never track inventory so
      // they're excluded from this bucket.
      if (r.deductionEnabled && (r.stockQty == null || Number(r.stockQty) <= 0)) {
        outOfStock += 1;
      }
    }
    return { cost, price, qty, active, outOfStock, costKhr, priceKhr, costKrw, priceKrw };
  }, [filtered]);
  // Total Cost has no server-side figure, so it is only trustworthy
  // once every row is loaded (or when the tiles already follow the
  // client-side filter, like every other tile does).
  const costTileComplete = tilesUseFiltered || serverTotals == null
    || rows.length >= serverTotals.totalElements;
  // v-primary-currency-everywhere — Total Cost / Total Price in the
  // company's primary currency: dollar and riel items converted at the
  // company rate, the other currency on the second line.
  const ccy = usePrimaryCurrency();
  // v-items-primary — money that could not be converted (no rate saved
  // for that currency) is listed apart on the tile; the hint says why.
  const noRateHint = (sums: Record<string, number | null | undefined>) => {
    const apart = Object.keys(totalInPrimary(sums, ccy).apart);
    if (apart.length === 0) return undefined;
    const names = apart.map(c => (c === 'KHR' ? 'riel' : c === 'KRW' ? 'won' : 'dollar')).join(' and ');
    return `No exchange rate for ${names} items — set one in Accounting settings to convert them.`;
  };
  // v-single-currency-tenants — dollar, riel and won sums, each kept apart.
  const costSums = { USD: totals.cost, KHR: totals.costKhr, KRW: totals.costKrw };
  const priceSums = tilesUseFiltered || !serverTotals
    ? { USD: totals.price, KHR: totals.priceKhr, KRW: totals.priceKrw }
    : { USD: serverTotals.totalRetailValue, KHR: serverTotals.totalRetailValueKhr, KRW: serverTotals.totalRetailValueKrw };
  const costApartHint = noRateHint(costSums);
  const priceApartHint = noRateHint(priceSums);
  const costTile = primaryTotalText(costSums, ccy, compactCurrencyAmount);
  const priceTile = primaryTotalText(priceSums, ccy, compactCurrencyAmount);
  // v-items-pagesize-15 — 15 per page keeps the row height above the
  // fold on a 1080p screen and shrinks the initial image payload (the
  // <img loading="lazy"> tag below only helps for rows below the fold).
  const pagination = usePagination(filtered, 15);

  /** id → display label, so the table cell renders the warehouse name
   *  (and short code, if set) without a per-row lookup pass. */
  const warehouseLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of warehouses) {
      m.set(w.id, w.code ? `${w.code} — ${w.name}` : w.name);
    }
    return m;
  }, [warehouses]);

  // v-items-inline-category — distinct itemCategory values across
  // the loaded rows feed the inline row picker. Free-text field: no
  // separate API endpoint, so the picker's onCreate just returns the
  // typed label as-is and the update PUT persists it. Named
  // `itemCategoryOptions` (not `categoryOptions`) because there's
  // already a `categoryOptions: string[]` above wired to the POS
  // taxonomy filter — different shape, different meaning.
  const itemCategoryOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ value: string; label: string }> = [];
    for (const r of rows) {
      const c = (r.itemCategory ?? '').trim();
      if (!c) continue;
      const key = c.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ value: c, label: c });
    }
    out.sort((a, b) => a.label.localeCompare(b.label));
    return out;
  }, [rows]);

  const openAdd = () => {
    // v-items-cap-guard — refuse to open the create dialog when the
    // tenant is at the catalogue ceiling. The BE list endpoint only
    // paginates the first CATALOG_MAX rows and every catalog
    // snapshot elsewhere (POS, doc forms) shares the same page cap
    // — creating a 1001st row would silently vanish from most
    // surfaces. Bump the cap centrally when this ships to more
    // tenants.
    if (totalRows >= CATALOG_MAX) {
      toast.error(`Max ${CATALOG_MAX} items in stock. Please contact Technician to help.`);
      return;
    }
    setEditing(null);
    // v-item-currency-any — a new item is priced in the company's primary
    // when that is riel or won, else in dollars.
    setForm({ ...EMPTY_FORM, currency: itemsApi.itemCurrencyOf(formCcy.primary) });
    setDialogOpen(true);
  };
  const openEdit = async (row: itemsApi.Item) => {
    // Rows are fetched with images=ref, so they carry no image data (and a
    // row from the slim first page has no description either). Seeding the
    // form from the row would open the editor with no images, and saving
    // would send imageUrls: [] — clearing every image. Load the full item
    // first, and refuse to open on a partial one.
    let it: itemsApi.Item;
    try {
      it = await itemsApi.get(row.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load the item');
      return;
    }
    setEditing(it);
    setForm({
      sku: it.sku ?? '',
      name: it.name,
      description: it.description ?? '',
      unit: it.unit ?? '',
      unitPrice: String(it.unitPrice ?? 0),
      unitCost: String(it.unitCost ?? 0),
      stockQty: String(it.stockQty ?? 0),
      active: it.active,
      deductionEnabled: it.deductionEnabled,
      imageUrls: itemsApi.resolveImages(it),
      // A Market Based item whose category is just its gold title has no
      // category of its own: the field starts blank.
      category: it.goldTitle && it.category
        && it.category.trim().toLowerCase() === it.goldTitle.trim().toLowerCase()
        ? '' : (it.category ?? 'other'),
      modifierGroups: itemsApi.parseModifiers(it.modifiers)?.groups ?? [],
      warehouseId: it.warehouseId ?? '',
      itemCategory: it.itemCategory ?? '',
      minStock: String(it.minStock ?? 0),
      barcode: it.barcode ?? '',
      goldTitle: it.goldTitle ?? '',
      quick: !!it.quick,
      quickType: it.quickType ?? '',
      tankCapacity: it.tankCapacity != null ? String(it.tankCapacity) : '',
      currency: itemsApi.itemCurrencyOf(it.currency),
      // Weight is stored in chi; shown in the unit it was saved in.
      weight: it.weightChi != null ? String(marketApi.chiInUnit(Number(it.weightChi), marketApi.goldUnitOf(it.unit))) : '',
      weightUnit: marketApi.goldUnitOf(it.unit),
      makingFee: it.makingFee ? String(it.makingFee) : '',
    });
    setDialogOpen(true);
  };

  const handleSubmit = async () => {
    const name = form.name.trim();
    if (!name) { toast.error('Name is required'); return; }
    const unitPrice = Number(form.unitPrice);
    const unitCost = Number(form.unitCost);
    const stockQty = Number(form.stockQty);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) { toast.error('Unit price must be 0 or more'); return; }
    if (!Number.isFinite(unitCost)  || unitCost  < 0) { toast.error('Unit cost must be 0 or more'); return; }
    if (!Number.isFinite(stockQty)) { toast.error('Stock quantity must be a number'); return; }
    // v-quick-types — a Quick Item is one of the system types.
    if (form.quick && !form.goldTitle.trim() && !form.quickType) { toast.error('Choose what this Quick Item is'); return; }
    // v-gold-items — a gold item is priced by its weight, so it needs one.
    const goldTitle = form.goldTitle.trim();
    let weightChi: number | undefined;
    let makingFee: number | undefined;
    if (goldTitle) {
      const w = Number(form.weight.replace(/,/g, ''));
      if (!Number.isFinite(w) || w <= 0) { toast.error('Enter the weight — a gold item is priced by its weight'); return; }
      weightChi = Math.round(marketApi.weightInChi(w, form.weightUnit) * 10000) / 10000;
      makingFee = form.makingFee.trim() === '' ? 0 : Number(form.makingFee.replace(/,/g, ''));
      if (!Number.isFinite(makingFee) || makingFee < 0) { toast.error('Making fee must be 0 or more'); return; }
    }

    setSaving(true);
    try {
      // V280 — small thumbnail stays in sync with imageUrls[0]. Only
      // regenerate when the cover ACTUALLY changed; a Name / Price /
      // Stock edit shouldn't pay the 500ms-2s canvas + base64 round-
      // trip that regenerating a full-size cover to a 200 px thumb
      // costs. This was the perceived-slowness on Edit Save.
      const coverForThumb = form.imageUrls[0] ?? '';
      const previousCover = editing ? (itemsApi.resolveImages(editing)[0] ?? '') : '';
      const coverChanged  = coverForThumb !== previousCover;
      const imageThumbUrl = coverChanged
        ? (coverForThumb
            ? await makeThumbnailFromUrl(coverForThumb).catch(() => '')
            : '')
        // Unchanged cover — carry the existing thumbnail through so
        // the update() payload doesn't null it out on the server.
        : (editing?.imageThumbUrl ?? '');

      const payload: itemsApi.ItemRequest = {
        sku: form.sku.trim() || undefined,
        name,
        description: form.description.trim() || undefined,
        // A gold item's unit is its weight unit (ជី, ហ៊ុន, …), as on mobile,
        // so every screen reads its weight back in the unit it was entered in.
        unit: goldTitle ? marketApi.goldWeightUnit(form.weightUnit).symbol : (form.unit.trim() || undefined),
        unitPrice,
        unitCost,
        // v-no-stale-stock — sent only on create, or when the user changed
        // the number. The server writes stockQty as given, so resending the
        // form's copy undid any sale made while the dialog was open.
        stockQty: !editing || stockQty !== Number(editing.stockQty ?? 0) ? stockQty : undefined,
        active: form.active,
        deductionEnabled: form.deductionEnabled,
        // v-gold-items — '' unlinks; the server prices a linked item from
        // the gold price in force, whatever unitPrice says.
        goldTitle,
        weightChi,
        makingFee,
        // v-quick-items — a gold title wins: a Quick Item has a fixed price.
        quick: !goldTitle && form.quick,
        ...(!goldTitle && form.quick && form.quickType ? { quickType: form.quickType } : {}),
        // v-quick-tanks — a Quick Item's max stock; '' clears it (0).
        ...(!goldTitle && form.quick ? { tankCapacity: Number(form.tankCapacity) || 0 } : {}),
        // v-item-currency-any — any item but a Market Based one (USD).
        currency: goldTitle ? 'USD' : form.currency,
        // V265 — send the full ordered list; the BE derives imageUrl
        // from imageUrls[0] so legacy readers keep working. An empty
        // array clears every image.
        imageUrls: form.imageUrls,
        imageThumbUrl,
        // Market Based: no category of its own ('' / 'other') saves as the
        // gold title, as on mobile.
        category: goldTitle ? (ownCategory(form.category) || goldTitle) : form.category,
        // Serialise the typed groups back to a JSON string. Empty
        // groups → '' so the server NULLs the column.
        modifiers: itemsApi.serializeModifiers({ groups: form.modifierGroups }) ?? '',
        // null = unassigned (server clears the FK); a UUID sets it.
        // Always include the field so a "Choose…" → "(none)" edit
        // round-trips correctly.
        warehouseId: form.warehouseId || null,
        itemCategory: form.itemCategory.trim(),
        minStock: Number(form.minStock) || 0,
        // V302 — always send the field so an intentional clear (edit
        // to blank) round-trips. Empty string tells the BE to null
        // the column; a non-empty value is stored verbatim.
        barcode: form.barcode.trim(),
      };
      // v-items-optimistic-save — splice the returned row into the
      // existing rows[] instead of refetching the whole list. Full
      // refetch flashed the table (setRows replaces the array so
      // the DOM churns even though the skeleton is skipped when
      // rows.length > 0). Now the edited row updates in place, the
      // created row prepends, and only one API round-trip is spent.
      if (editing) {
        const updated = await itemsApi.update(editing.id, payload);
        setRows(prev => prev.map(r => r.id === editing.id ? updated : r));
      } else {
        const created = await itemsApi.create(payload);
        setRows(prev => [created, ...prev]);
      }
      toast.success(editing ? 'Item updated' : 'Item created');
      setDialogOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await itemsApi.remove(deleteTarget.id);
      toast.success(t('items.delete.success').replace('{name}', deleteTarget.name));
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('items.delete.failed'));
    }
  };

  /**
   * v-items-inline-toggle — flip the Active or Stock IN/OUT flag
   * directly from the row without opening the Edit dialog.
   *
   * Optimistic: swap the row in-place first so the toggle feels
   * instant, fire the PUT, then reconcile on success (splice the
   * server response back — picks up any BE-side normalisation).
   * On failure, revert the local row and toast.
   *
   * Full payload is sent (not a bare patch) because ItemRequest
   * treats {@code warehouseId=undefined} as a NULL-out signal per
   * the API doc — we always re-emit every "safe" field to preserve
   * the current shape.
   */
  const toggleItemFlag = async (
    it: itemsApi.Item,
    patch: { active?: boolean; deductionEnabled?: boolean; warehouseId?: string | null; unit?: string; itemCategory?: string },
  ) => {
    const optimistic = { ...it, ...patch };
    setRows(prev => prev.map(r => r.id === it.id ? optimistic : r));
    const payload: itemsApi.ItemRequest = {
      sku: it.sku ?? undefined,
      name: it.name,
      description: it.description ?? undefined,
      unit: patch.unit ?? it.unit ?? undefined,
      unitPrice: it.unitPrice,
      unitCost: it.unitCost,
      // v-no-stale-stock — no stockQty: a sale since this row loaded would be undone.
      active: patch.active ?? it.active,
      deductionEnabled: patch.deductionEnabled ?? it.deductionEnabled,
      // imageUrls deliberately omitted — absent leaves the images alone
      // (V265); resending an images=ref row's would clear them all.
      category: it.category,
      modifiers: it.modifiers ?? '',
      // `warehouseId` in patch may legitimately be null (clearing the
      // FK), so we can't use ?? here — it would coerce null into the
      // existing value. Explicit hasOwnProperty check preserves the
      // "clear the warehouse" path.
      warehouseId: 'warehouseId' in patch ? patch.warehouseId ?? null : (it.warehouseId ?? null),
      itemCategory: patch.itemCategory ?? it.itemCategory ?? '',
      minStock: it.minStock ?? 0,
    };
    try {
      const updated = await itemsApi.update(it.id, payload);
      setRows(prev => prev.map(r => r.id === it.id ? updated : r));
    } catch (e) {
      // Revert the optimistic flip and surface the error.
      setRows(prev => prev.map(r => r.id === it.id ? it : r));
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  /** Convenience wrapper for the inline warehouse picker in the row.
   *  Empty string coming out of SearchablePicker means "cleared" →
   *  send null so the FK drops. */
  const toggleItemWarehouse = (it: itemsApi.Item, warehouseId: string | null) =>
    toggleItemFlag(it, { warehouseId });

  /* v-track-toggle — Stock +/- as a chip inside the Current Stock cell,
     matching the mobile rows: grey = off, blue = on beside the qty. It
     replaces the old Stock +/- switch column. On → off asks first, since
     sales stop reducing the count. */
  const trackChip = (it: itemsApi.Item) => (
    <button
      type="button"
      role="switch"
      aria-checked={it.deductionEnabled}
      aria-label={`Stock +/- for ${it.name}`}
      title={it.deductionEnabled
        ? 'Stock +/- is on — sales reduce the count. Click to turn off.'
        : 'Stock +/- is off — sales leave stock alone. Click to turn on.'}
      onClick={async (e) => {
        e.stopPropagation();
        if (it.deductionEnabled
          && !(await confirmUntrack(it.name, Number(it.stockQty ?? 0), it.goldTitle ? 'pcs' : it.unit))) return;
        void toggleItemFlag(it, { deductionEnabled: !it.deductionEnabled });
      }}
      className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none transition-colors ${
        it.deductionEnabled
          ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
          : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
      }`}
    >
      +/−
    </button>
  );

  // v-items-receive-popover — confirmStockIn moved into the
  // ReceiveStockPopover component. Each row's + button now runs its
  // own submit + toast loop against itemsApi.stockIn, calling back
  // via onReceived so this parent still owns the optimistic splice
  // into rows[].

  return (
    <div className="space-y-6">
      {/* Top toolbar — see .page-header-strip in styles/index.css. */}
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-2">
            {t('nav.items') || 'Items'}
            <TooltipProvider delayDuration={120}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                    aria-label="What are items?"
                  >
                    <Info className="h-4 w-4" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                  Catalog of sellable / purchasable items. Each row carries
                  a unit price, unit cost, and on-hand stock quantity. Invoices
                  decrement the balance on save; the Receive Stock button bumps
                  it back up.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {/* Settings gear — only admins/managers who can mutate the
              catalog should be able to flip the per-doc-type picker
              gate. Position matches Customers / Employees: between
              Refresh and the primary Add action. */}
          {canEdit && (
            <Button
              variant="outline"
              size="icon"
              onClick={() => setUsageSettingsOpen(true)}
              title="Item usage settings"
              aria-label="Item usage settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => {
              try {
                exportListToExcel({
                  filename: 'Items',
                  sheetName: 'Items',
                  columns: [
                    { header: 'SKU',            value: it => it.sku ?? '',                                     width: 14 },
                    { header: 'Name',           value: it => it.name,                                          width: 32 },
                    { header: 'Description',    value: it => it.description ?? '',                            width: 40 },
                    { header: 'Category',       value: it => it.itemCategory ?? it.category ?? '',            width: 16 },
                    { header: 'Unit',           value: it => it.unit ?? '',                                   width: 10 },
                    { header: 'Cost Price',     value: it => Number(it.unitCost ?? 0),                        width: 12 },
                    { header: 'Selling Price',  value: it => Number(it.unitPrice ?? 0),                       width: 12 },
                    { header: 'Currency',       value: it => it.currency ?? 'USD',                            width: 9 },
                    { header: 'Current Stock',  value: it => Number(it.stockQty ?? 0),                        width: 12 },
                    { header: 'Min Stock',      value: it => Number(it.minStock ?? 0),                        width: 10 },
                    { header: 'Warehouse',      value: it => it.warehouseId
                                                            ? (warehouseLabelById.get(it.warehouseId) ?? '')
                                                            : '',                                             width: 18 },
                    { header: 'Stock IN/OUT',   value: it => it.deductionEnabled ? 'Yes' : 'No',              width: 12 },
                    { header: 'Active',         value: it => it.active ? 'Yes' : 'No',                        width: 10 },
                    // The image's URL. This used to export the raw base64 — tens
                    // to hundreds of KB per cell, past Excel's 32,767-character
                    // cell limit, so it was truncated and unusable anyway.
                    { header: 'Image URL',      value: it => resolveAssetUrl(it.imagePath) ?? it.imageUrl ?? (it.imageUrls?.[0] ?? ''), width: 40 },
                  ],
                  rows: filtered,
                });
                toast.success(`Exported ${filtered.length} item${filtered.length === 1 ? '' : 's'}`);
              } catch (err) {
                console.error('[Items export]', err);
                toast.error(err instanceof Error ? err.message : 'Excel export failed');
              }
            }}
            disabled={rows.length === 0}
            size="icon"
            title={filtered.length === rows.length
              ? `Download all ${rows.length} items as an Excel workbook`
              : `Download filtered ${filtered.length} of ${rows.length} items as an Excel workbook`}
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
          </Button>
          {/* Bulk barcode labels — every barcoded item in the current
              filter, onto one PDF to print and stick on the products.
              Scoped to `filtered` like the Excel export beside it. */}
          {barcodeFeatureOn && (() => {
            const withCode = filtered.filter(it => !!it.barcode?.trim());
            return (
              <Button
                variant="outline"
                size="icon"
                disabled={withCode.length === 0}
                onClick={() => setBulkLabels({
                  items: withCode.map(it => ({
                    id: it.id, name: it.name, sku: it.sku,
                    barcode: it.barcode!.trim(), stockQty: it.stockQty,
                  })),
                  skipped: filtered.length - withCode.length,
                })}
                title={withCode.length === 0
                  ? 'No items in this list have a barcode'
                  : filtered.length === rows.length
                    ? `Print barcode labels for all ${withCode.length} barcoded items`
                    : `Print barcode labels for ${withCode.length} barcoded items in the current filter`}
                aria-label="Print barcode labels"
              >
                <ScanBarcode className="h-4 w-4 text-indigo-600" />
              </Button>
            );
          })()}
          {canAdd && (
            <Button
              variant="outline"
              onClick={() => setBulkUploadOpen(true)}
              title="Bulk upload items from an Excel workbook"
            >
              <Upload className="h-4 w-4 mr-1.5" /> Bulk Upload
            </Button>
          )}
          {canAdd && (
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4 mr-1.5" /> Add Item
            </Button>
          )}
        </div>
      </div>

      {/* Bulk upload from Excel — same pattern as Invoice/Bill. Feeds
          the parser the current catalog for client-side SKU-collision
          detection, then reloads on any successful import. */}
      <BulkUploadItemsDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        existingItems={rows}
        onImported={() => { void load(); }}
      />

      {/* V302 — camera-scan dialog for the Item edit form. Decoded
          value fills form.barcode, then closes. Mounted at the top
          level (not inside the edit Dialog) so it can portal above
          the item dialog's overlay without z-index gymnastics.
          v-perf-lazy-scanner — Suspense-mounted; @zxing only loads
          once one of the scanner dialogs first opens. Fallback is
          null because the dialog itself renders nothing until
          {@code open} is true. */}
      {barcodeScannerOpen && (
        <Suspense fallback={null}>
          <CameraBarcodeScanner
            open={barcodeScannerOpen}
            onOpenChange={setBarcodeScannerOpen}
            onDecoded={code => {
              setForm(f => ({ ...f, barcode: code.trim() }));
              setBarcodeScannerOpen(false);
            }}
          />
        </Suspense>
      )}

      {/* Barcode label sheet. Suspense-mounted beside the scanner
          dialogs for the same reason: jsbarcode + jspdf are a few
          hundred KB that only matter once somebody prints labels. */}
      {labelsFor?.barcode && (
        <Suspense fallback={null}>
          <BarcodeLabelsDialog
            item={{ name: labelsFor.name, sku: labelsFor.sku, barcode: labelsFor.barcode }}
            onClose={() => setLabelsFor(null)}
          />
        </Suspense>
      )}
      {bulkLabels && (
        <Suspense fallback={null}>
          <BulkBarcodeLabelsDialog
            items={bulkLabels.items}
            skippedNoBarcode={bulkLabels.skipped}
            onClose={() => setBulkLabels(null)}
          />
        </Suspense>
      )}

      {/* v-items-scan-to-stock-in — toolbar-driven scan. Decoded
          value is looked up by barcode against the full catalogue
          (including rows outside the currently-loaded window).
          Hits open the Increase Stock dialog for that item; misses
          toast the operator without stealing the search string. */}
      {toolbarScannerOpen && (
        <Suspense fallback={null}>
          <CameraBarcodeScanner
            open={toolbarScannerOpen}
            onOpenChange={setToolbarScannerOpen}
            onDecoded={async code => {
              const norm = code.trim();
              setToolbarScannerOpen(false);
              if (!norm) return;
              try {
                const hit = await itemsApi.getByBarcode(norm);
                setScanStockInItem(hit);
              } catch {
                toast.error(`No item matches barcode "${norm}"`);
              }
            }}
          />
        </Suspense>
      )}

      {scanStockInItem && (
        <ReceiveStockPopover
          item={scanStockInItem}
          external={{
            open: true,
            onOpenChange: (o) => { if (!o) setScanStockInItem(null); },
          }}
          onReceived={(updated) => {
            // Splice the fresh row into the currently-loaded list so
            // the stock cell updates without a full refetch. Same
            // pattern the row-level popover uses.
            setRows(prev => prev.map(r => r.id === updated.id ? updated : r));
            setScanStockInItem(null);
          }}
        />
      )}

      <ItemTelegramPostDialog
        item={postFor}
        promoShelf={promoShelf}
        onClose={() => { setPostFor(null); refreshPostCounts(); }}
        onLinkedCount={setTelegramLinked}
        onPosted={onItemPosted}
      />

      <StockItemUsageSettingsDialog
        open={usageSettingsOpen}
        onOpenChange={setUsageSettingsOpen}
        onTelegramLinkedCount={setTelegramLinked}
        onSaved={next => {
          // Mirror the saved warehouse flag immediately so flipping
          // it in the dialog updates the filter + column + picker
          // on the parent page without a refresh. Refetch the
          // warehouses list too because the operator may have just
          // created some.
          setWarehouseFeatureOn(next.enabledForWarehouse);
          setBarcodeFeatureOn(next.enabledForBarcode);
          if (next.enabledForWarehouse) {
            warehousesApi.list().then(setWarehouses).catch(() => {/* soft */});
          } else {
            setWarehouseFilter('');
          }
        }}
      />

      {/* v-items-summary-cards — inventory totals for the currently
          filtered row set. Six read-only stat pills on ONE horizontal-
          scroll strip. Cards were briefly clickable filters but
          reverted — the numbers already move as the operator narrows
          via the filter strip, so a second click surface added noise
          without a real workflow benefit. */}
      {!loading && rows.length > 0 && (
        <div className="stat-strip stat-cols-6 mb-3">
          <StatCard label="Total Items" icon={Boxes} tone="purple"
            value={(tilesUseFiltered ? filtered.length : (serverTotals?.totalElements ?? filtered.length)).toLocaleString('en-US')} />
          <StatCard label="Active" icon={CheckCircle2} tone="green"
            value={(tilesUseFiltered ? totals.active : (serverTotals?.totalActive ?? totals.active)).toLocaleString('en-US')} />
          <StatCard label="Out of Stock" icon={PackageX} tone="red"
            value={(tilesUseFiltered ? totals.outOfStock : (serverTotals?.totalOutOfStock ?? totals.outOfStock)).toLocaleString('en-US')} />
          {/* The server summary carries no cost total, so Total Cost is
              summed on the client. Until the whole catalogue has loaded
              that sum covers only the first page while the other tiles
              already show catalogue-wide figures — show "—" instead of
              a number that disagrees with its neighbours. */}
          <StatCard label="Total Cost" icon={Coins} tone="green"
            hint={costTileComplete ? costApartHint : 'Shown once the full item list has loaded.'}
            value={costTileComplete ? costTile.value : '—'}
            sub={costTileComplete ? costTile.sub : undefined} />
          {/* Price x quantity whichever figure is shown. The server's sum of
              unit prices counted an out-of-stock item at its price, so the
              unfiltered tile disagreed with In stock + Out. */}
          <StatCard label="Total Price" icon={Tag} tone="blue"
            hint={priceApartHint}
            value={priceTile.value}
            sub={priceTile.sub} />
          <StatCard label="Total Stock (QTY)" icon={Package} tone="amber"
            value={(tilesUseFiltered ? totals.qty : (serverTotals?.totalStock ?? totals.qty)).toLocaleString('en-US', { maximumFractionDigits: 3 })} />
        </div>
      )}

      <Card>
        {/* Filters on the left, search on the right, in ONE row. When
            they don't fit, the row scrolls sideways like a wide table's
            header: swipe on touch, or hold and drag a gap with the mouse.
            FilterStrip fades the edge that has more off screen — the cue
            the old hidden-scrollbar version lacked — and its
            touch-action fixes the iPad swipe that didn't move it (which
            is why this row wrapped onto two lines for a while). */}
        <CardHeader className="block space-y-0">
          <FilterStrip>
            {rows.length > 0 && (
              <>
                {/* v-filter-select-popover — FilterSelect opens in the
                    same rounded grey frame as the Price/Stock popovers
                    instead of the browser's square native list. */}
                <FilterSelect
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                  aria-label="Filter by category"
                  options={[
                    { value: '', label: 'All categories' },
                    ...categoryOptions.map(c => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })),
                  ]}
                />
                {/* Labels match the column header "Stock +/-" so the
                    operator sees this filter narrows by the Stock+/-
                    toggle — not by whether the item is out of stock.
                    "On" = tracking; "Off" = not tracking (service). */}
                <FilterSelect
                  value={stockIoFilter}
                  onChange={v => setStockIoFilter(v as '' | 'on' | 'off')}
                  aria-label="Filter by Stock +/-"
                  options={[
                    { value: '', label: 'Stock +/- : All' },
                    { value: 'on', label: 'Stock +/- : On' },
                    { value: 'off', label: 'Stock +/- : Off' },
                  ]}
                />
                {/* v-items-active-filter — Active Yes/No matches the
                    Stock I/O select shape so both flags read as a
                    pair in the strip. */}
                <FilterSelect
                  value={activeFilter}
                  onChange={v => setActiveFilter(v as '' | 'yes' | 'no')}
                  aria-label="Filter by Active"
                  options={[
                    { value: '', label: 'Active : All' },
                    { value: 'yes', label: 'Active : Yes' },
                    { value: 'no', label: 'Active : No' },
                  ]}
                />
                <FilterSelect
                  value={imageFilter}
                  onChange={v => setImageFilter(v as '' | 'yes' | 'no')}
                  aria-label="Filter by Image presence"
                  options={[
                    { value: '', label: 'Image : All' },
                    { value: 'yes', label: 'Image : Yes' },
                    { value: 'no', label: 'Image : No' },
                  ]}
                />
                {/* Range filters — pill in the strip, slider floats
                    above it in a Popover on click (iOS-style overlay).
                    Hidden entirely during the initial load so the
                    slider doesn't flash 0-0 before real bounds
                    resolve. When an active range is set the pill
                    turns solid + shows the current range and an ×
                    to clear. */}
                {!loading && (
                  <Popover open={priceOpen} onOpenChange={setPriceOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={`h-9 rounded-md border px-3 text-xs shrink-0 inline-flex items-center gap-1.5 ${
                          priceRange
                            ? 'border-solid border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                            : 'border-dashed border-gray-300 text-gray-600 hover:bg-gray-50'
                        }`}
                        title="Filter by price range"
                      >
                        <span>
                          {priceRange
                            ? `Price: ${formatCurrencyAmount(priceRange[0], formCcy.primary)} – ${formatCurrencyAmount(priceRange[1], formCcy.primary)}`
                            : '+ Price'}
                        </span>
                        {priceRange && (
                          <span
                            role="button"
                            aria-label="Clear price filter"
                            onClick={e => { e.stopPropagation(); setPriceRange(null); }}
                            className="text-blue-700/70 hover:text-blue-900 leading-none"
                          >
                            ×
                          </span>
                        )}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="bottom" align="start" className="w-64 p-3">
                      <div className="flex justify-between items-baseline text-xs text-gray-600 mb-2">
                        <Label className="text-xs">Price range</Label>
                        <span className="tabular-nums text-gray-500">
                          {formatCurrencyAmount(effPrice[0], formCcy.primary)} – {formatCurrencyAmount(effPrice[1], formCcy.primary)}
                        </span>
                      </div>
                      <Slider
                        min={priceBounds[0]}
                        max={priceBounds[1]}
                        step={1}
                        value={effPrice}
                        onValueChange={(v) => {
                          const a = Math.min(v[0] ?? priceBounds[0], v[1] ?? priceBounds[1]);
                          const b = Math.max(v[0] ?? priceBounds[0], v[1] ?? priceBounds[1]);
                          setPriceRange([a, b]);
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                )}
                {!loading && (
                  <Popover open={stockOpen} onOpenChange={setStockOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={`h-9 rounded-md border px-3 text-xs shrink-0 inline-flex items-center gap-1.5 ${
                          stockRange
                            ? 'border-solid border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                            : 'border-dashed border-gray-300 text-gray-600 hover:bg-gray-50'
                        }`}
                        title="Filter by stock range"
                      >
                        <span>
                          {stockRange
                            ? `Stock: ${stockRange[0].toLocaleString()} – ${stockRange[1].toLocaleString()}`
                            : '+ Stock'}
                        </span>
                        {stockRange && (
                          <span
                            role="button"
                            aria-label="Clear stock filter"
                            onClick={e => { e.stopPropagation(); setStockRange(null); }}
                            className="text-blue-700/70 hover:text-blue-900 leading-none"
                          >
                            ×
                          </span>
                        )}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="bottom" align="start" className="w-64 p-3">
                      <div className="flex justify-between items-baseline text-xs text-gray-600 mb-2">
                        <Label className="text-xs">Stock range</Label>
                        <span className="tabular-nums text-gray-500">
                          {effStock[0].toLocaleString()} – {effStock[1].toLocaleString()}
                        </span>
                      </div>
                      <Slider
                        min={stockBounds[0]}
                        max={stockBounds[1]}
                        step={1}
                        value={effStock}
                        onValueChange={(v) => {
                          const a = Math.min(v[0] ?? stockBounds[0], v[1] ?? stockBounds[1]);
                          const b = Math.max(v[0] ?? stockBounds[0], v[1] ?? stockBounds[1]);
                          setStockRange([a, b]);
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                )}
                {filtersActive && (
                  <Button size="sm" variant="ghost" className="h-9" onClick={clearFilters}>
                    Clear
                  </Button>
                )}
              </>
            )}
            <form onSubmit={onSearchSubmit} className="flex items-center gap-2 shrink-0 ml-auto">
              {/* Warehouse filter — shown only when the feature gate is
                  on. "All" = empty value, picks one warehouse otherwise.
                  Re-runs the list call via the warehouseFilter useEffect. */}
              {warehouseFeatureOn && (
                <div className="flex items-center gap-1.5">
                  <WarehouseIcon className="h-3.5 w-3.5 text-gray-500" />
                  <FilterSelect
                    value={warehouseFilter}
                    onChange={setWarehouseFilter}
                    aria-label="Filter by warehouse"
                    options={[
                      { value: '', label: 'All warehouses' },
                      ...warehouses.filter(w => w.enabled).map(w => ({
                        value: w.id,
                        label: w.code ? `${w.code} — ${w.name}` : w.name,
                      })),
                    ]}
                  />
                </div>
              )}
              {/* v-items-search-suggestions — typeahead over the loaded
                  rows; matched substring is highlighted in each row.
                  Source is `rows` (already loaded window) so the
                  dropdown doesn't need an extra fetch. Picking a
                  suggestion drops the name into the search box and the
                  table narrows to that row. */}
              <SearchWithSuggestions
                value={search}
                onChange={(v) => {
                  setSearch(v);
                  // v-items-suggestion-pick-by-id — any typing after a
                  // suggestion pick reverts to server-based search.
                  if (pickedItemId) setPickedItemId(null);
                }}
                placeholder="Search name or SKU…"
                wrapperClassName="w-64"
                className="h-9"
                suggestions={rows.map(r => ({
                  label: r.name,
                  secondary: r.sku || undefined,
                }))}
                /* v-items-suggestion-pick-by-id — display the name in
                   the search box (what the operator recognises), and
                   pin the client-side filter to the picked row's ID.
                   Server search is skipped — we already know which row
                   the operator wants. Reliable for non-ASCII names
                   that hit server LIKE mismatches. */
                onPick={(s) => {
                  const row = rows.find(r =>
                    r.name === s.label && (r.sku ?? undefined) === s.secondary,
                  );
                  if (row) {
                    setSearch(s.label);
                    setPickedItemId(row.id);
                  }
                }}
              />
              {/* v-items-scan-to-stock-in — camera scan button next to
                  the search input. Only surfaces when the barcode
                  feature is on. Decoded value routes through
                  getByBarcode; if the item exists we open the
                  Increase Stock dialog straight away (no click into
                  the row's + icon). */}
              {barcodeFeatureOn && canReceive && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  title="Scan barcode to increase stock"
                  aria-label="Scan barcode to increase stock"
                  onClick={() => setToolbarScannerOpen(true)}
                >
                  <ScanBarcode className="h-4 w-4" />
                </Button>
              )}
              <Button type="submit" variant="outline" size="sm">Search</Button>
            </form>
          </FilterStrip>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton rows={8} columns={7} hasThumbnail />
          ) : (
            <>
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">Code</TableHead>
                    {barcodeFeatureOn && (
                      <TableHead className="w-[140px]">Barcode</TableHead>
                    )}
                    <TableHead className="w-[64px]">Photo</TableHead>
                    <TableHead>Item Name</TableHead>
                    <TableHead className="w-[140px]">Category</TableHead>
                    <TableHead className="w-[80px] text-center">Unit</TableHead>
                    <TableHead className="text-right w-[110px]">Cost Price</TableHead>
                    <TableHead className="text-right w-[110px]">Selling Price</TableHead>
                    <TableHead className="text-right w-[110px]">Current Stock</TableHead>
                    <TableHead className="text-right w-[90px]">Min Stock</TableHead>
                    <TableHead className="text-center w-[90px]">Status</TableHead>
                    {warehouseFeatureOn && (
                      <TableHead className="w-[160px]">Warehouse</TableHead>
                    )}
                    <TableHead className="text-center w-[80px]">Active</TableHead>
                    <TableHead className="text-right w-[140px]">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 && loadError ? (
                    <ListError
                      colSpan={12 + (barcodeFeatureOn ? 1 : 0) + (warehouseFeatureOn ? 1 : 0)}
                      message={loadError}
                      onRetry={() => { void load(); }}
                    />
                  ) : filtered.length === 0 ? (
                    <ListEmpty
                      noun="items"
                      filtered={filtersActive || !!search.trim()}
                      colSpan={12 + (barcodeFeatureOn ? 1 : 0) + (warehouseFeatureOn ? 1 : 0)}
                    >
                      {canAdd && !filtersActive && !search.trim() && (
                        <p className="text-sm text-gray-500">Click <strong>Add Item</strong> to create the first one.</p>
                      )}
                    </ListEmpty>
                  ) : null}
                  {pagination.paginatedItems.map(it => {
                    const onHand = Number(it.stockQty ?? 0);
                    const minStock = Number(it.minStock ?? 0);
                    // Derived Status — Out / Low / Normal. "Low" only
                    // triggers when min_stock is set (> 0); without a
                    // threshold every row reads as Normal.
                    // v-not-tracked — no stock status for an untracked item.
                    const status = !it.deductionEnabled
                      ? { label: 'Not tracked', cls: TONE_CLASS.neutral }
                      : onHand <= 0
                      ? { label: 'Out',    cls: TONE_CLASS.danger }
                      : (minStock > 0 && onHand < minStock)
                        ? { label: 'Low',    cls: TONE_CLASS.attention }
                        : { label: 'Normal', cls: TONE_CLASS.success };
                    return (
                      <TableRow key={it.id} className="group">
                        <TableCell className="tabular-nums text-xs text-gray-600">
                          {it.sku || <span className="text-gray-300">—</span>}
                        </TableCell>
                        {barcodeFeatureOn && (
                          <TableCell className="tabular-nums text-xs text-gray-600">
                            {it.barcode || <span className="text-gray-300">—</span>}
                          </TableCell>
                        )}
                        <TableCell>
                          {/* v-items-row-image-upload — click the
                              thumbnail (or empty placeholder) to open a
                              small dialog for uploading / replacing the
                              cover without going through the full Edit
                              dialog. Hover reveals a camera-icon overlay
                              as the affordance. Read-only fallback when
                              the user lacks stock.update. */}
                          <RowImageCell
                            item={it}
                            disabled={!canEdit}
                            onSaved={(updated) =>
                              setRows(prev => prev.map(r => r.id === updated.id ? updated : r))}
                          />
                        </TableCell>
                        <TableCell className="font-medium">
                          {/* v-items-row-modifiers — SlidersHorizontal
                              trigger sits inline with the item name so
                              the modifier-groups editor is one click
                              away without opening the full Edit dialog.
                              Read-only when the operator lacks
                              stock.update. */}
                          <div className="flex items-center gap-1">
                            <span className="truncate">{it.name}</span>
                            {/* v-quick-items — a Quick Item, sold from the
                                mobile Quick Order only (not POS or the shop). */}
                            {it.quick && (
                              <span className="shrink-0" title="Quick Item — sold from Quick Order only">
                                <Zap className="h-3.5 w-3.5 text-amber-500" aria-label="Quick Item" />
                              </span>
                            )}
                            {/* v-quick-locked — a Quick Item has no modifiers. */}
                            {!it.quick && (
                              <RowModifiersPopover
                                item={it}
                                disabled={!canEdit}
                                onSaved={(updated) =>
                                  setRows(prev => prev.map(r => r.id === updated.id ? updated : r))}
                              />
                            )}
                            {/* v-promotion-after-the-name — which items are
                                on a campaign was a question this page could
                                not answer at all, and it is the page you
                                post an item to a channel from. Every live
                                campaign counts here whatever its channel:
                                a catalogue is not a till. */}
                            {(() => {
                              const o = shelfOfferFor(promoShelf, it);
                              return o ? (
                                <span
                                  className="shrink-0 inline-flex items-center gap-1 rounded-full bg-pink-50 border border-pink-200 px-1.5 py-0.5 text-[10px] font-semibold text-pink-700"
                                  title={o.name}
                                >
                                  <BadgePercent className="h-2.5 w-2.5" />
                                  {shelfOfferText(o)}
                                </span>
                              ) : null;
                            })()}
                          </div>
                          {it.description && (
                            <div className="text-[11px] text-gray-500 truncate max-w-md">{it.description}</div>
                          )}
                          {/* v-doc-audit-line — creator / last editor */}
                          <DocAuditLine compact createdBy={it.createdByName} updatedBy={it.updatedByName} className="max-w-[180px] font-normal" />
                        </TableCell>
                        <TableCell className="text-xs text-gray-700">
                          {/* v-items-inline-category — SearchablePicker
                              wired against the distinct itemCategory
                              values across the loaded rows. Typing a
                              new label shows "+ Create '<name>'" — the
                              picker returns the label immediately (no
                              API round-trip; itemCategory is free-text
                              stored on the item itself) and the update
                              PUT persists it. Same borderless styling
                              the warehouse picker uses so the cell
                              reads as plain text at rest.
                              POS-fallback badge stays for rows that
                              only carry the drink/snack/food/other
                              classification — read-only, no picker. */}
                          {canEdit ? (
                            <SearchablePicker
                              options={itemCategoryOptions}
                              value={it.itemCategory ?? ''}
                              onChange={(v) => { void toggleItemFlag(it, { itemCategory: v }); }}
                              placeholder={it.category
                                ? it.category[0].toUpperCase() + it.category.slice(1)
                                : '—'}
                              emptyLabel="—"
                              searchPlaceholder="Search or type new…"
                              allowClear
                              /* Trigger cell is narrow → widen the
                                 dropdown so option labels don't truncate. */
                              contentClassName="min-w-56"
                              /* Show selection via row highlight instead
                                 of the leading check icon so short labels
                                 don't waste the ~24 px column. */
                              showCheck={false}
                              onCreate={async (label) => {
                                const trimmed = label.trim();
                                return { value: trimmed, label: trimmed };
                              }}
                              className={
                                'h-8 border-transparent bg-transparent shadow-none px-2 transition '
                                + 'hover:border-input hover:bg-white '
                                + 'focus-visible:border-input focus-visible:bg-white '
                                + 'data-[state=open]:border-input data-[state=open]:bg-white '
                                + '[&>svg]:opacity-0 '
                                + 'hover:[&>svg]:opacity-50 '
                                + 'focus-visible:[&>svg]:opacity-50 '
                                + 'data-[state=open]:[&>svg]:opacity-50'
                              }
                            />
                          ) : (
                            it.itemCategory
                              ? it.itemCategory
                              : it.category
                                ? (
                                  <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-gray-100 text-gray-600 border border-gray-200 capitalize">
                                    {it.category}
                                  </span>
                                )
                                : <span className="text-gray-300">—</span>
                          )}
                        </TableCell>
                        <TableCell className="p-1 text-center text-xs text-gray-600">
                          {/* v-items-inline-unit — click to focus,
                              type, blur to save. Enter commits + blur;
                              Escape reverts. Empty save clears the
                              unit on the server. */}
                          <InlineTextCell
                            value={it.unit ?? ''}
                            disabled={!canEdit}
                            onSave={(next) => { void toggleItemFlag(it, { unit: next }); }}
                            align="center"
                            placeholder={canEdit ? "—" : ""}
                            ariaLabel="Unit"
                          />
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-gray-600">
                          {itemMoneyCell(it.unitCost, it.currency, ccy)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {it.goldTitle && (
                            // v-gold-items — the price follows the market.
                            <span className="mr-1.5 rounded bg-amber-50 px-1 py-0.5 text-[10px] font-semibold text-amber-700 align-middle"
                              title={goldTagTitle(it)}>
                              Gold
                            </span>
                          )}
                          {itemMoneyCell(it.unitPrice, it.currency, ccy)}
                        </TableCell>
                        <TableCell className={`text-right tabular-nums ${it.deductionEnabled && onHand <= 0 ? 'text-rose-700 font-medium' : ''}`}>
                          {/* v-items-receive-inline — Receive-stock
                              action now lives here (right of the
                              number) instead of down in the Actions
                              cell. Same permission gate (canReceive =
                              stock:update). Compact size so the
                              column doesn't grow. */}
                          {/* v-not-tracked — no number for an untracked item:
                              sales don't change it, so it would mislead. */}
                          {!it.deductionEnabled ? (
                            canEdit ? trackChip(it) : <span className="text-xs text-gray-400">Not tracked</span>
                          ) : (
                          <span className="inline-flex items-center gap-1.5 justify-end">
                            {canEdit && trackChip(it)}
                            <span>{onHand.toLocaleString('en-US', { maximumFractionDigits: 3 })}</span>
                            {(heldById.get(it.id) ?? 0) > 0 && (
                              <span className="text-[11px] font-normal text-teal-700"
                                title="Out with consignment holders — still ours, not on the shelf">
                                +{(heldById.get(it.id) ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 })} consigned
                              </span>
                            )}
                            {canReceive && (
                              <ReceiveStockPopover
                                item={it}
                                onReceived={(updated) =>
                                  setRows(prev => prev.map(r => r.id === updated.id ? updated : r))}
                              />
                            )}
                          </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-gray-500">
                          {minStock > 0 ? minStock.toLocaleString('en-US', { maximumFractionDigits: 3 }) : <span className="text-gray-300">—</span>}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge variant="outline" className={status.cls}>{status.label}</Badge>
                        </TableCell>
                        {warehouseFeatureOn && (
                          <TableCell className="text-sm text-gray-700">
                            {/* v-items-inline-warehouse — inline
                                SearchablePicker matches the Department
                                dropdown on the Employee edit form.
                                Type-ahead + "(none)" clear + inline
                                create ("+ Create '<name>'"). Change
                                fires toggleItemFlag → optimistic swap
                                + PUT, so the operator can re-assign
                                warehouses without opening the Edit
                                dialog. Disabled when the user lacks
                                stock.update — read-only text falls
                                back to the plain name / em-dash. */}
                            {canEdit ? (
                              <SearchablePicker
                                options={warehouses
                                  .filter(w => w.enabled || w.id === it.warehouseId)
                                  .map(w => ({
                                    value: w.id,
                                    label: w.name + (w.enabled ? '' : ' (disabled)'),
                                    secondary: w.code ?? undefined,
                                  }))}
                                value={it.warehouseId ?? ''}
                                onChange={(v) => { void toggleItemWarehouse(it, v || null); }}
                                /* Blank cell when unassigned — the
                                   Warehouse column reads cleaner on a
                                   long list where most items don't
                                   need a warehouse. The dropdown's
                                   emptyLabel still surfaces "(none)"
                                   so the operator can clear an
                                   assignment. */
                                placeholder=""
                                triggerEmptyLabel=""
                                emptyLabel="(none)"
                                searchPlaceholder="Search warehouse…"
                                allowClear
                                /* Match the Category picker — hide the
                                   leading check icon column so option
                                   text left-aligns to the edge, and
                                   show selection via a background
                                   highlight instead. */
                                showCheck={false}
                                // Inline "+ Create" = POST /warehouses → stock:create.
                                onCreate={canAdd ? async (label) => {
                                  const created = await warehousesApi.create({ name: label.trim() });
                                  setWarehouses(prev => [...prev, created]);
                                  return {
                                    value: created.id,
                                    label: created.name,
                                    secondary: created.code ?? undefined,
                                  };
                                } : undefined}
                                /* v-items-warehouse-borderless — trigger
                                   reads as plain text at rest. Border
                                   + chevron only show on hover / focus
                                   / open. Same "cell looks static until
                                   you interact" affordance the
                                   InlineTextCell uses. */
                                className={
                                  'h-8 border-transparent bg-transparent shadow-none px-2 transition '
                                  + 'hover:border-input hover:bg-white '
                                  + 'focus-visible:border-input focus-visible:bg-white '
                                  + 'data-[state=open]:border-input data-[state=open]:bg-white '
                                  + '[&>svg]:opacity-0 '
                                  + 'hover:[&>svg]:opacity-50 '
                                  + 'focus-visible:[&>svg]:opacity-50 '
                                  + 'data-[state=open]:[&>svg]:opacity-50'
                                }
                              />
                            ) : (
                              it.warehouseId
                                ? warehouseLabelById.get(it.warehouseId) ?? <span className="text-gray-300">—</span>
                                : <span className="text-gray-300">—</span>
                            )}
                          </TableCell>
                        )}
                        {/* v-track-toggle — the Stock +/- switch column is
                            gone; the chip in Current Stock replaced it. */}
                        <TableCell className="text-center">
                          {/* v-items-inline-toggle — flip Active
                              directly from the row. */}
                          <Switch
                            checked={it.active}
                            onCheckedChange={(v) => { void toggleItemFlag(it, { active: v }); }}
                            disabled={!canEdit}
                            aria-label={`Toggle Active for ${it.name}`}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          {/* v-items-hover-actions — Edit + Delete
                              icons are always present (so operators
                              on touch devices without a hover state
                              can still find them), but rendered at
                              ~40% opacity in the resting state. On
                              row hover / any child focus they lift
                              to full opacity. focus-within keeps
                              them lit while a popover / dialog
                              opened from the buttons is still
                              active.
                              v-item-telegram-post-count — only the
                              icons dim (ghost buttons show nothing
                              else at rest), so the sent-count bubble
                              stays readable without hovering. */}
                          <div className="inline-flex gap-1 [&_svg]:opacity-40 [&_svg]:transition-opacity group-hover:[&_svg]:opacity-100 focus-within:[&_svg]:opacity-100">
                            {canEdit && (
                              <Button size="sm" variant="ghost" className="h-7"
                                onClick={() => openEdit(it)} title="Edit" aria-label="Edit item">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {/* v-item-telegram-post — only while a
                                Telegram channel is connected. */}
                            {canEdit && telegramLinked > 0 && (() => {
                              // v-item-telegram-post-count — times sent, as a
                              // bubble on the icon so the column stays aligned.
                              // v-item-telegram-post-daily — once a day: posted
                              // today → button off, number blue; after midnight
                              // → button back, number grey.
                              const pc = postCounts[it.id];
                              const n = pc?.times ?? 0;
                              const locked = itemTelegramApi.isPostLocked(pc);
                              const sentLine = n > 0
                                ? `sent ${n} ${n === 1 ? 'time' : 'times'}${!locked && pc?.lastPostedAt ? ` · last ${new Date(pc.lastPostedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : ''}`
                                : '';
                              const title = locked
                                ? `Posted today — post again tomorrow · ${sentLine}`
                                : n > 0 ? `Post to Telegram — ${sentLine}` : 'Post to Telegram';
                              return (
                                <span className="relative inline-flex" title={title}>
                                  <Button size="sm" variant="ghost"
                                    className="h-7 text-sky-600 hover:text-sky-700 hover:bg-sky-50"
                                    onClick={() => setPostFor(it)}
                                    disabled={locked}
                                    aria-label={`Post ${it.name} to Telegram${locked ? ` — posted today, again tomorrow (${sentLine})` : n > 0 ? ` (${sentLine})` : ''}`}>
                                    <Send className="h-3.5 w-3.5" />
                                  </Button>
                                  {n > 0 && (
                                    <span aria-hidden data-post-count={locked ? 'today' : 'expired'}
                                      className={`pointer-events-none absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[10px] font-semibold leading-4 text-center tabular-nums ring-2 ring-white ${locked ? 'bg-sky-600' : 'bg-slate-400'}`}>
                                      {n > 99 ? '99+' : n}
                                    </span>
                                  )}
                                </span>
                              );
                            })()}
                            {/* Barcode labels — only where there is
                                a barcode to print, and only while the
                                barcode feature is on, matching the
                                column and the form field. */}
                            {barcodeFeatureOn && !!it.barcode && (
                              <Button size="sm" variant="ghost" className="h-7"
                                onClick={() => setLabelsFor(it)}
                                title="Download barcode labels"
                                aria-label={`Download barcode labels for ${it.name}`}>
                                <ScanBarcode className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {canRemove && (
                              <Button size="sm" variant="ghost"
                                className="h-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                                onClick={() => setDeleteTarget(it)} title="Remove" aria-label="Remove item">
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
              <Pagination
                currentPage={pagination.currentPage}
                totalPages={pagination.totalPages}
                onPageChange={pagination.goToPage}
                startIndex={pagination.startIndex}
                endIndex={pagination.endIndex}
                totalItems={pagination.totalItems}
              />
            </>
          )}
        </CardContent>
      </Card>

      <CategoryManagerDialog
        open={categorySheet}
        names={formCategories}
        onClose={() => setCategorySheet(false)}
        onChanged={onCategoriesChanged}
      />

      {/* Add / Edit single-entry dialog. Responsive layout:
       *  • DialogContent caps at 90vh and lays itself out as a column
       *    so the footer stays pinned while the body scrolls.
       *  • Grids collapse to single-column under the sm breakpoint
       *    so on a phone every input gets full width.
       *  • Body is a scrollable region; on desktops the contents
       *    rarely fill it, so nothing visible changes there. */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 gap-0">
          <DialogHeader className="px-6 pt-5 pb-3 border-b shrink-0">
            <DialogTitle>{editing ? 'Edit item' : 'Add item'}</DialogTitle>
            <DialogDescription className="sr-only">
              Catalog item with unit price, cost, unit, and stock quantity.
            </DialogDescription>
            {/* v-doc-audit-line — creator / last editor, edit mode only */}
            {editing && (
              <DocAuditLine createdBy={editing.createdByName} updatedBy={editing.updatedByName} className="mt-1" />
            )}
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-3">
              <div className="space-y-1.5">
                <Label>Name <span className="text-red-500">*</span></Label>
                <Input
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="Item or service name"
                  maxLength={LEN.name}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">SKU / Code</Label>
                <Input
                  value={form.sku}
                  onChange={e => setForm({ ...form, sku: e.target.value })}
                  placeholder="Optional"
                  maxLength={LEN.sku}
                  className="tabular-nums"
                />
              </div>
            </div>

            {/* Fixed Price | Market Based, then the Market Based fields —
                the order and the fields the mobile item form has. */}
            <MarketBasedFields
              form={form}
              setForm={setForm}
              goldPrices={goldPrices}
              quickTypes={quickTypes}
              editingId={editing?.id ?? null}
              quickOnly={!!editing?.quick}
              category={
                /* v-shared-category — one Category for both modes, right
                   under the mode tabs: pick one or type a new one; "Edit"
                   orders and renames them. Blank saves as 'other' (the
                   gold title on Market Based). */
                <div className="space-y-1.5">
                  <CategoryLabel label="Category"
                    onManage={canEdit ? () => setCategorySheet(true) : undefined} />
                  <SearchablePicker
                    options={pickerOptions(formCategories, form.category)}
                    value={form.category}
                    onChange={v => setForm({ ...form, category: v })}
                    placeholder="Pick one already used, or type a new one"
                    emptyLabel="(none)"
                    searchPlaceholder="Search or type a new one…"
                    emptyResultsLabel="No match — type to add it."
                    allowClear
                    disabled={saving}
                    onCreate={async label => ({ value: label.trim(), label: label.trim() })}
                  />
                </div>
              }
            />

            {/* V302 — barcode input + Generate button. Rendered only
                when the tenant has the barcode feature on (Items →
                Settings → Barcode). The Generate button synthesises
                a 12-digit numeric code — a lightweight placeholder
                for tenants that don't source barcodes from
                packaging (e.g. jewelry, hand-crafted goods). Real
                scanners can overwrite either freshly. */}
            {barcodeFeatureOn && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Label className="text-xs text-gray-600">Barcode</Label>
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="Barcode field help"
                          className="text-gray-400 hover:text-gray-600"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-xs">
                        Optional. Leave blank if the item has none — the field only appears when Barcode is enabled in Item Settings.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={form.barcode}
                    onChange={e => setForm({ ...form, barcode: e.target.value })}
                    placeholder="Scan or type"
                    maxLength={LEN.barcode}
                    className="tabular-nums flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => {
                      // 12-digit numeric — long enough to avoid
                      // collisions on any realistic catalogue.
                      const gen = String(Math.floor(100000000000 + Math.random() * 899999999999));
                      setForm(f => ({ ...f, barcode: gen }));
                    }}
                  >
                    Generate
                  </Button>
                  {/* V302 — camera scan into the input. Opens the same
                      CameraBarcodeScanner used on POS; decoded value
                      fills the barcode field instead of adding to a
                      cart, so HR can capture a code straight off the
                      packaging without leaving the Item edit dialog. */}
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    onClick={() => setBarcodeScannerOpen(true)}
                    title="Scan barcode with camera"
                    aria-label="Scan barcode with camera"
                  >
                    <ScanBarcode className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Description</Label>
              <Textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                placeholder="Optional"
                rows={2}
                maxLength={LEN.longText}
              />
            </div>

            {/* Market Based: the unit is the weight unit, picked in its box. */}
            {!form.goldTitle && (
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Unit</Label>
                <Input
                  value={form.unit}
                  onChange={e => setForm({ ...form, unit: e.target.value })}
                  placeholder="pcs, kg, hour…"
                  maxLength={LEN.unit}
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600 justify-end">Cost Price{formCurNote}</Label>
                <NumericInput
                  value={form.unitCost}
                  decimals={formWhole ? 0 : 2}
                  onChange={v => setForm({ ...form, unitCost: v })}
                />
              </div>
              {/* A gold item's selling price is in its Information panel above. */}
              {!form.goldTitle && (
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600 justify-end">Selling Price{formCurNote}</Label>
                  <NumericInput
                    value={form.unitPrice}
                    decimals={formWhole ? 0 : 2}
                    onChange={v => setForm({ ...form, unitPrice: v })}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:items-end">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600 flex items-center justify-end gap-1.5">
                  Current Stock
                  <TooltipProvider delayDuration={120}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                          aria-label="About Current Stock"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                        Use Receive Stock later to add to the balance; this is the starting amount.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </Label>
                <Input
                  type="text" inputMode="decimal"
                  className="tabular-nums text-right"
                  // v-not-tracked — no number while counting is off; the stored
                  // one is kept (and not sent) for when it is turned back on.
                  value={form.deductionEnabled ? form.stockQty : ''}
                  placeholder={form.deductionEnabled ? undefined : 'Not tracked'}
                  disabled={!form.deductionEnabled}
                  onChange={e => setForm({ ...form, stockQty: maskNumber(e.target.value, { ...NUM.signedMoney, dec: 3 }) })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600 flex items-center justify-end gap-1.5">
                  Min Stock
                  <TooltipProvider delayDuration={120}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                          aria-label="About Min Stock"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                        Reorder threshold. When current stock falls below this, the row badges as <strong>Low</strong>.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </Label>
                <NumericInput
                  value={form.minStock}
                  decimals={3}
                  onChange={v => setForm({ ...form, minStock: v })}
                />
              </div>
              <div className="flex items-center justify-between border rounded-md px-3 py-2 h-10">
                <Label className="text-sm">Active</Label>
                <Switch
                  checked={form.active}
                  onCheckedChange={v => setForm({ ...form, active: v })}
                />
              </div>
            </div>

            {/* V149 — warehouse picker. Surfaces only when the
                feature gate is on, so tenants that don't use
                warehouses never see the extra row. "(none)" = empty
                string, server clears the FK. */}
            {warehouseFeatureOn && (
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600 inline-flex items-center gap-1.5">
                  <WarehouseIcon className="h-3.5 w-3.5 text-gray-500" />
                  Warehouse
                </Label>
                {/* v-warehouse-searchable — matches the Position picker
                    on the Employee edit form. Typeahead + secondary
                    line (Code) + clear-to-(none) affordance. Disabled
                    warehouses stay pickable only if the current item
                    is already assigned to one, so a legacy assignment
                    isn't nulled just by opening the dialog. */}
                <SearchablePicker
                  options={warehouses
                    .filter(w => w.enabled || w.id === form.warehouseId)
                    .map(w => ({
                      value: w.id,
                      label: w.name + (w.enabled ? '' : ' (disabled)'),
                      secondary: w.code ?? undefined,
                    }))}
                  value={form.warehouseId}
                  onChange={v => setForm({ ...form, warehouseId: v })}
                  placeholder="(none)"
                  emptyLabel="(none)"
                  searchPlaceholder="Search warehouse…"
                  emptyOptionsHint={
                    <>No warehouses yet — type a name above and click "+ Create" to add one inline, or manage them under <span className="font-medium">Stock → Warehouses</span>.</>
                  }
                  disabled={saving}
                  allowClear
                  // Inline "+ Create" = POST /warehouses → stock:create.
                  onCreate={canAdd ? async (label) => {
                    const created = await warehousesApi.create({ name: label.trim() });
                    // Keep the local warehouses cache in sync so the
                    // picker + preview reverse-lookup pick up the new
                    // row without a page refresh.
                    setWarehouses(prev => [...prev, created]);
                    return {
                      value: created.id,
                      label: created.name,
                      secondary: created.code ?? undefined,
                    };
                  } : undefined}
                />
              </div>
            )}

            {/* V121 + v-bill-stock-in-two-way — per-item stock tracking
                toggle. When on, sale-side documents (Invoice + POS)
                decrement on-hand (OUT) and refuse to save if a line
                quantity exceeds the available balance; purchase-side
                documents (Bill) increment on-hand (IN). Off = picker
                is autofill-only, no movements recorded either way. */}
            <div className="flex items-center justify-between border rounded-md px-3 py-2 gap-3">
              <div className="flex-1 min-w-0 inline-flex items-center gap-1.5">
                <Label className="text-sm">Stock +/-</Label>
                <TooltipProvider delayDuration={120}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                        aria-label="How Stock IN/OUT works"
                      >
                        <Info className="h-3.5 w-3.5" />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                      When on: Invoices &amp; POS decrement on-hand (OUT),
                      Bills increment on-hand (IN). Sale is blocked if
                      the line quantity exceeds available stock.
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
              <Switch
                checked={form.deductionEnabled}
                onCheckedChange={async v => {
                  if (!v && editing && !(await confirmUntrack(form.name || editing.name, Number(editing.stockQty ?? 0), form.goldTitle.trim() ? 'pcs' : form.unit))) return;
                  setForm(f => ({ ...f, deductionEnabled: v }));
                }}
              />
            </div>

            {/* V132 + V138 + V265 — up to 5 images. First slot is the
                cover shown as the POS / shop card; the rest surface
                in the product detail carousel. Big source files are
                auto-compressed client-side. */}
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5">
                <Label className="text-xs text-gray-600">Images (optional, up to 5)</Label>
                <TooltipProvider delayDuration={120}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                        aria-label="Image upload rules"
                      >
                        <Info className="h-3.5 w-3.5" />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                      PNG / JPG · first image is the product card cover.
                      Files under 2 MB keep their original quality;
                      larger files are auto-compressed.
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
              <MultiImageDropZone
                value={form.imageUrls}
                onChange={next => setForm({ ...form, imageUrls: next })}
                max={5}
                disabled={saving}
                hint=""
              />
            </div>

            {/* V142 — modifier editor. Available for every category
                now (was Drink-only). Craft/Souvenir stores use it to
                offer Size / Color / Wrap variants the same way a
                coffee shop offers Size / Sugar Level. */}
            {/* v-quick-locked — not on a Quick Item: Quick Order has no modifiers. */}
            {!(form.quick && !form.goldTitle) && (
              <ModifiersEditor
                groups={form.modifierGroups}
                onChange={g => setForm({ ...form, modifierGroups: g })}
                disabled={saving}
                currency={formCur}
              />
            )}
          </div>

          {/* Pinned footer — sits outside the scrolling body so Save +
              Cancel stay reachable no matter how long the form
              content gets (e.g. many modifier groups on a Drink). */}
          <DialogFooter className="px-6 py-3 border-t bg-white shrink-0">
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receive stock dialog */}
      {/* v-items-receive-popover — old modal Dialog for Receive Stock
          was replaced by an inline Popover anchored to the + button
          in each row's Current Stock cell. See ReceiveStockPopover
          at the bottom of this file. */}

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={o => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('items.delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('items.delete.desc').replace('{name}', deleteTarget?.name ?? '')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('action.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 text-white hover:bg-red-700">
              {t('items.delete.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ====================================================================
 *  Modifiers editor — per-item groups (V142). A group has a name +
 *  required toggle + a list of options ({label, priceAdj}). The POS
 *  modifier picker on the cart side reads this same shape.
 * =================================================================== */

function ModifiersEditor({
  groups, onChange, disabled, currency,
}: {
  groups: itemsApi.ModifierGroup[];
  onChange: (next: itemsApi.ModifierGroup[]) => void;
  disabled?: boolean;
  /** v-item-currency-any — the item's currency; a riel item's deltas are
   *  riel, a won item's won. */
  currency?: string | null;
}) {
  const whole = isWholeUnitCurrency(currency);
  const adjSymbol = currency === 'KHR' ? '±៛' : currency === 'KRW' ? '±₩' : '±$';
  const setGroup = (idx: number, patch: Partial<itemsApi.ModifierGroup>) =>
    onChange(groups.map((g, i) => (i === idx ? { ...g, ...patch } : g)));
  const setOption = (gi: number, oi: number, patch: Partial<itemsApi.ModifierOption>) =>
    onChange(groups.map((g, i) => {
      if (i !== gi) return g;
      return { ...g, options: g.options.map((o, j) => j === oi ? { ...o, ...patch } : o) };
    }));
  const addGroup = () =>
    onChange([...groups, { name: '', required: false, options: [{ label: '', priceAdj: 0 }] }]);
  const removeGroup = (idx: number) => onChange(groups.filter((_, i) => i !== idx));
  const addOption = (gi: number) =>
    onChange(groups.map((g, i) => i === gi ? { ...g, options: [...g.options, { label: '', priceAdj: 0 }] } : g));
  const removeOption = (gi: number, oi: number) =>
    onChange(groups.map((g, i) => {
      if (i !== gi) return g;
      // Don't let the operator drop the last option — an empty group
      // can't be picked from at the counter.
      if (g.options.length <= 1) return g;
      return { ...g, options: g.options.filter((_, j) => j !== oi) };
    }));

  return (
    <div className="space-y-2 border rounded-md p-3 bg-gray-50">
      <div className="flex items-center gap-2 min-w-0">
        <Label className="text-xs text-gray-600 inline-flex items-center gap-1.5 shrink-0">
          Modifier groups
          <TooltipProvider delayDuration={120}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={-1} className="text-gray-400"><Info className="h-3.5 w-3.5" /></span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs text-xs">
                Customisations the cashier picks at ring-up. Each group surfaces a
                radio list of options — picking one can adjust the line's unit price.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </Label>
        {/* v-modifier-actions-slide — the two action buttons ran off
            the edge on narrow dialogs. Same slide-left-right pattern
            the Items filter strip uses: flex-1 + min-w-0 lets the
            container take the remaining width and scroll horizontally
            when the buttons don't fit. */}
        <div className="flex-1 min-w-0 flex justify-end gap-1.5 overflow-x-auto hover-scroll-x [&>*]:shrink-0">
          {groups.length === 0 && (
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs"
              onClick={() => onChange(drinkDefaultModifiers(currency))} disabled={disabled}>
              Use Size + Sugar defaults
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs"
            onClick={addGroup} disabled={disabled}>
            <Plus className="h-3 w-3 mr-1" /> Add group
          </Button>
        </div>
      </div>

      {groups.length === 0 ? null : (
        groups.map((g, gi) => (
          <div key={gi} className="rounded border bg-white p-2 space-y-1.5">
            <div className="flex items-center gap-2">
              <Input
                value={g.name}
                onChange={e => setGroup(gi, { name: e.target.value })}
                placeholder="Group name (e.g. Size)"
                className="h-7 text-sm flex-1"
                disabled={disabled}
                maxLength={32}
              />
              <label className="inline-flex items-center gap-1 text-xs text-gray-600">
                <Checkbox checked={g.required}
                  onCheckedChange={v => setGroup(gi, { required: v === true })}
                  disabled={disabled} />
                Required
              </label>
              <button type="button" onClick={() => removeGroup(gi)}
                className="text-gray-400 hover:text-red-600" disabled={disabled}
                title="Remove group">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1">
              {g.options.map((o, oi) => (
                <div key={oi} className="flex items-center gap-1.5">
                  <Input
                    value={o.label}
                    onChange={e => setOption(gi, oi, { label: e.target.value })}
                    placeholder="Option (e.g. M)"
                    className="h-7 text-sm flex-1"
                    disabled={disabled}
                    maxLength={32}
                  />
                  <span className="text-xs text-gray-500">{adjSymbol}</span>
                  <Input
                    type="number" step={whole ? '100' : '0.01'}
                    value={o.priceAdj}
                    onChange={e => setOption(gi, oi, { priceAdj: parseFloat(maskNumber(e.target.value, whole ? SIGNED_WHOLE : NUM.signedMoney)) || 0 })}
                    className="h-7 text-sm w-20 text-right"
                    disabled={disabled}
                  />
                  <button type="button" onClick={() => removeOption(gi, oi)}
                    className="text-gray-300 hover:text-red-600 disabled:opacity-30"
                    disabled={disabled || g.options.length <= 1}
                    title={g.options.length <= 1 ? 'Group must have at least one option' : 'Remove option'}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm"
                className="h-6 text-[11px] mt-1"
                onClick={() => addOption(gi)} disabled={disabled}>
                <Plus className="h-3 w-3 mr-1" /> Option
              </Button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/* ─────────────────────────── v-gold-items ─────────────────────────── */

const fmtUsd = (v: number) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Tooltip on the list's Gold tag: what the price follows. */
function goldTagTitle(it: itemsApi.Item): string {
  const unit = marketApi.goldUnitOf(it.unit);
  const parts = ['Follows ' + it.goldTitle,
    `${marketApi.chiInUnit(Number(it.weightChi ?? 0), unit)} ${marketApi.goldWeightUnit(unit).symbol}`];
  if (it.goldPriceDate) parts.push('price of ' + it.goldPriceDate);
  return parts.join(' · ');
}

/** The typed weight in chi, or null while it is not a positive number. */
function formChi(form: FormState): number | null {
  const w = Number(form.weight.replace(/,/g, ''));
  return Number.isFinite(w) && w > 0 ? marketApi.weightInChi(w, form.weightUnit) : null;
}

/** weight × a price per chi, to the cent — what the server will store. */
function goldValue(chi: number | null, perChi: number | null | undefined): number | null {
  return chi == null || perChi == null ? null : Math.round(chi * perChi * 100) / 100;
}

/** One line of a gold item's Information panel: label left, value right,
 *  and how it is made up ("3 chi × $480.00") under the value. */
/** One side of the gold value card: the name, the value under it, then how
 *  it was worked out. Sell sits left, Buy right. */
function GoldInfoLine({ label, tone, value, chi, perChi, align }: {
  label: string; tone: string; value: number | null; chi: number | null; perChi: number | null | undefined;
  align: 'left' | 'right';
}) {
  const made = perChi == null ? 'no price'
    : (chi == null ? '—' : String(Math.round(chi * 10000) / 10000)) + ' chi × ' + fmtUsd(perChi);
  return (
    <div className={'min-w-0 px-3 ' + (align === 'left' ? 'text-left' : 'text-right')}>
      <span className={'block text-xs font-medium ' + tone}>{label}</span>
      <span className="block truncate text-base font-semibold tabular-nums text-gray-900">{value == null ? '—' : fmtUsd(value)}</span>
      <span className="block text-[10px] tabular-nums text-gray-500">{made}</span>
    </div>
  );
}

/** A category label with "✎ Edit" at the end of the line when the role
 *  may order and rename categories (v-category-order), as on mobile. */
function CategoryLabel({ label, onManage }: { label: string; onManage?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label className="text-xs text-gray-600">{label}</Label>
      {onManage && (
        <button type="button" onClick={onManage} title="Order and rename categories"
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
          <Pencil className="h-3 w-3" /> Edit
        </button>
      )}
    </div>
  );
}

/** The category as the item's own, or '' when it has none: blank, or
 *  'other' (what the server stores for blank). A Market Based item with
 *  none saves its gold title instead. */
function ownCategory(category: string): string {
  const c = category.trim();
  return c.toLowerCase() === 'other' ? '' : c;
}

/** Picker options for a list of names, plus the current value when it is
 *  not one of them yet (a name typed just now), so it still shows. */
function pickerOptions(names: string[], current: string) {
  const list = names.map(n => ({ value: n, label: n }));
  const c = current.trim();
  return c && !names.includes(c) ? [{ value: c, label: c }, ...list] : list;
}

/**
 * Fixed Price | Market Based | Quick Item on the item form — the mobile
 * item form's layout (app/apps/item-edit.tsx), so both apps ask the same
 * things in the same order.
 *
 * `category` (the one Category field, v-shared-category) sits right
 * under the tabs in every mode.
 *
 * Quick Item (v-quick-items) = a fixed price, sold from the mobile Quick
 * Order only (never POS or the online shop); it asks what Fixed Price asks.
 *
 * Market Based = priced by weight from a gold price (Sell Out to sell,
 * Buy In to buy), so it asks:
 *   GOLD MARKET PRICE  the gold (chips); a blank category saves as it
 *   UNIT       the weight unit (chips) — it is the item's unit
 *   WEIGHT *   of one piece; stock stays a count of pieces
 *   MAKING FEE optional, sold on a line of its own
 *   INFORMATION what the weight is worth today, Sell / Buy
 * There is no Selling Price: the gold price is the price.
 *
 * The Market Based tab shows once the company has a USD gold price (or the
 * item already follows one), as on mobile; the other two always show.
 */
/** v-items-primary — a price or cost cell in the company's primary
 *  currency, symbol shown ("៛ 3,690"), with the item's own price under it
 *  in grey ("$0.90") when it is priced in the other currency. With no
 *  rate to convert at, the item's own price stays, symbol shown. */
/** v-item-currency-any — an item's selling price in the company's
 *  primary currency; null when there is no rate to convert it. */
function itemPriceInPrimary(r: itemsApi.Item, ccy: CompanyCurrencyPair): number | null {
  const own = itemsApi.itemCurrencyOf(r.currency);
  const p = r.unitPrice ?? 0;
  return own === ccy.primary ? p : toPrimary(p, own, ccy);
}

function itemMoneyCell(n: number | null | undefined, currency: string | null | undefined, ccy: CompanyCurrencyPair) {
  const own = itemsApi.itemCurrencyOf(currency);
  const v = Number(n ?? 0);
  const p = own === ccy.primary ? null : toPrimary(v, own, ccy);
  if (p == null) return formatCurrencyAmount(v, own);
  return (
    <>
      <div>{formatCurrencyAmount(p, ccy.primary)}</div>
      <div className="text-[10px] text-gray-400">{formatCurrencyAmount(v, own)}</div>
    </>
  );
}

function MarketBasedFields({ form, setForm, goldPrices, quickTypes, editingId, quickOnly, category }: {
  form: FormState;
  setForm: (f: FormState) => void;
  goldPrices: marketApi.MarketItem[] | null;
  /** v-quick-types — the system types; null while loading. */
  quickTypes: itemsApi.QuickType[] | null;
  /** The item being edited: its own type is never "taken". */
  editingId: string | null;
  /** v-quick-locked — editing a Quick Item: it stays one, so no price tabs. */
  quickOnly: boolean;
  /** The Category field, shown under the tabs in both modes. */
  category: React.ReactNode;
}) {
  const { lang } = useI18n();
  const options = goldPrices ?? [];
  const types = quickTypes ?? [];
  /** Another item of the company already is this type. */
  const taken = (q: itemsApi.QuickType) => !!q.itemId && q.itemId !== editingId;
  const pickType = (q: itemsApi.QuickType) => {
    const prev = types.find(x => x.code === form.quickType);
    const typed = form.name.trim();
    // Fill the name and unit the type suggests, unless the person has typed
    // their own (anything but the previous type's words).
    const keepName = typed && !(prev && (typed === prev.nameEn || typed === prev.nameKm));
    const keepUnit = form.unit.trim() && !(prev && form.unit === prev.unit);
    setForm({
      ...form, quickType: q.code,
      name: keepName ? form.name : itemsApi.quickTypeName(q, lang),
      unit: keepUnit || !q.unit ? form.unit : q.unit,
    });
  };
  const hasMarket = options.length > 0 || !!form.goldTitle;
  const ccy = usePrimaryCurrency();
  const currencyChoices = itemCurrencyChoices(ccy, form.currency);
  const market = !!form.goldTitle;
  const quick = !market && form.quick;
  const g = options.find(p => p.title === form.goldTitle);
  const chi = formChi(form);
  const sell = goldValue(chi, g?.sell.today);
  const buy = goldValue(chi, g?.buy.today);
  const goldChips = g || !form.goldTitle ? options : [...options, { title: form.goldTitle } as marketApi.MarketItem];

  const tab = (on: boolean) => `h-9 rounded-md text-sm transition ${
    on ? 'bg-white text-gray-900 font-semibold shadow-sm' : 'text-gray-500 hover:text-gray-700'}`;
  const chip = (on: boolean) => `px-3 h-8 rounded-full text-sm font-medium transition ${
    on ? 'bg-blue-700 text-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'}`;
  const label = 'text-[11px] font-semibold text-gray-500';

  return (
    <div className="space-y-3">
      {!quickOnly && (
      <div className={`grid ${hasMarket ? 'grid-cols-3' : 'grid-cols-2'} gap-1 rounded-lg bg-gray-100 p-1`}
        role="radiogroup" aria-label="Pricing">
        <button type="button" role="radio" aria-checked={!market && !quick} className={tab(!market && !quick)}
          onClick={() => setForm({ ...form, goldTitle: '', quick: false })}>
          Fixed Price
        </button>
        {hasMarket && (
          <button type="button" role="radio" aria-checked={market} className={tab(market)}
            onClick={() => {
              if (market) return;
              // The first gold, and its weight unit as the item's unit, as on mobile.
              const first = options[0]?.title ?? '';
              setForm({ ...form, goldTitle: first, quick: false, unit: marketApi.goldWeightUnit(form.weightUnit).symbol });
            }}>
            Market Based
          </button>
        )}
        <button type="button" role="radio" aria-checked={quick} className={tab(quick)}
          title="Sold from the mobile Quick Order only"
          onClick={() => setForm({ ...form, goldTitle: '', quick: true })}>
          Quick Item
        </button>
      </div>
      )}

      {/* v-quick-types — which Quick Item this is. A type the company
          already has shows, but can't be picked: each is added once. */}
      {quick && (
        <div className="space-y-1.5">
          <p className={label}>Quick Item type <span className="text-red-500">*</span></p>
          {quickTypes === null ? (
            <p className="text-sm text-gray-400">Loading…</p>
          ) : (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Quick Item type">
              {types.map(q => {
                const off = taken(q);
                const on = form.quickType === q.code;
                return (
                  <button key={q.code} type="button" role="radio" aria-checked={on} disabled={off}
                    title={off ? `Already added: ${q.itemName ?? ''}` : undefined}
                    className={off ? 'px-3 h-8 rounded-full text-sm font-medium bg-gray-100 text-gray-400 cursor-not-allowed' : chip(on)}
                    onClick={() => pickType(q)}>
                    {itemsApi.quickTypeName(q, lang)}{off && <span className="font-normal"> · Added</span>}
                  </button>
                );
              })}
            </div>
          )}
          {quickTypes !== null && types.length === 0 && (
            <p className="text-xs text-red-600">Could not load the Quick Item types. Close the form and try again.</p>
          )}
          {!form.quickType && types.length > 0 && types.every(taken) && (
            <p className="text-xs text-gray-500">Every Quick Item type is added. Edit the existing one instead.</p>
          )}
        </div>
      )}

      {/* v-item-currency-any — any item but a Market Based one is priced in
          dollars or the company's riel / won, the primary first. A
          dollar-only company sees no choice (unless the item already is in
          riel or won). */}
      {!market && (currencyChoices.length > 1 || form.currency !== 'USD') && (
        <div className="space-y-1.5">
          <p className={label}>Currency</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Currency">
            {currencyChoices.map(c => (
              <button key={c} type="button" role="radio" aria-checked={form.currency === c} className={chip(form.currency === c)}
                onClick={() => {
                  // v-item-currency-switch — keep the item's value: price,
                  // cost and modifier ±prices convert at the company rate
                  // ($19 → ៛77,900 at 4,100), as the list shows it.
                  if (c === form.currency) return;
                  const sw = (s: string) => switchItemAmountText(s, form.currency, c, ccy);
                  setForm({
                    ...form,
                    currency: c,
                    unitPrice: sw(form.unitPrice),
                    unitCost: sw(form.unitCost),
                    modifierGroups: form.modifierGroups.map(mg => ({
                      ...mg,
                      options: mg.options.map(o => ({ ...o, priceAdj: Number(sw(String(o.priceAdj))) || 0 })),
                    })),
                  });
                }}>
                {ITEM_CURRENCY_LABEL[c]}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* v-quick-tanks — a Quick Item's max stock; for fuel, the mobile Quick
          Order draws its tank from it. */}
      {quick && (
        <div className="space-y-1.5">
          <label htmlFor="item-tank-capacity" className={`${label} block text-right`}>Max stock ({form.unit.trim() || 'pcs'})</label>
          <NumericInput id="item-tank-capacity" value={form.tankCapacity} decimals={3}
            onChange={v => setForm({ ...form, tankCapacity: v })} placeholder={itemsApi.isFuelQuick(form.quickType, form.unit) ? '10,000' : '0'} />
          <p className="text-xs text-gray-500">
            {itemsApi.isFuelQuick(form.quickType, form.unit)
              ? 'Quick Order shows the tank: stock on hand is the level, Min Stock the dashed line.'
              : 'The most this item is stocked to.'}
          </p>
        </div>
      )}

      {category}

      {market && (
        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-3">
          <div className="space-y-1.5">
            <p className={label}>Gold market price</p>
            <div className="flex flex-wrap gap-2">
              {goldChips.map(o => (
                <button key={o.title} type="button" className={chip(form.goldTitle === o.title)}
                  aria-pressed={form.goldTitle === o.title}
                  onClick={() => setForm({ ...form, goldTitle: o.title })}>
                  {o.title}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className={label}>Unit</p>
            <div className="flex flex-wrap gap-2">
              {marketApi.GOLD_CALC_UNITS.map(u => (
                <button key={u.key} type="button" className={chip(form.weightUnit === u.key)}
                  aria-pressed={form.weightUnit === u.key}
                  // The weight unit is the item's unit.
                  onClick={() => setForm({ ...form, weightUnit: u.key, unit: u.symbol })}>
                  {u.label}
                </button>
              ))}
            </div>
          </div>

          {/* Weight | Making fee — one row, as on mobile. */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <p className={`${label} text-right`}>Weight <span className="text-red-500">*</span></p>
                <Input
                  value={form.weight}
                  onChange={e => setForm({ ...form, weight: maskNumber(e.target.value, NUM.goldWeight) })}
                  inputMode="decimal"
                  placeholder="0.0000"
                  aria-label="Weight"
                  className="text-right tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <p className={`${label} text-right`}>Making fee</p>
                <NumericInput value={form.makingFee} onChange={v => setForm({ ...form, makingFee: v })} aria-label="Making fee" />
              </div>
            </div>
            <p className="text-[11px] text-gray-500">Not part of the gold price: it is sold on a line of its own.</p>
          </div>

          {/* What the weight is worth today: Sell left, Buy right, each
              value under its name — no heading. The selling price IS the
              item's price, so there is no Selling Price field while it
              follows gold. Sell green, Buy red — money in / out. */}
          <div className="grid grid-cols-2 divide-x divide-gray-100 rounded-md border border-amber-200 bg-white py-2" aria-label="Gold value today">
            <GoldInfoLine label="Sell" tone="text-emerald-700" value={sell} chi={chi} perChi={g?.sell.today} align="left" />
            <GoldInfoLine label="Buy" tone="text-red-700" value={buy} chi={chi} perChi={g?.buy.today} align="right" />
          </div>
        </div>
      )}
    </div>
  );
}

