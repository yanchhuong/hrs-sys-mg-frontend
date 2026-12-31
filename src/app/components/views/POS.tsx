import { useCallback, useEffect, useMemo, useRef, useState, memo, Suspense, type MutableRefObject } from 'react';
import { lazyWithReload } from '../../utils/lazyWithReload';
import {
  ShoppingCart, Loader2, Search, Plus, Minus, X, FileText, CreditCard,
  Banknote, QrCode, Receipt, Printer, AlertCircle, Landmark,
  Package, Settings as SettingsIcon, StickyNote, Check, MonitorPlay, Share2,
  ClipboardList, Gift, Star, Stamp as StampIcon, Trash2, ChefHat,
  Maximize2, Minimize2, Warehouse as WarehouseIcon,
  ChevronRight, ScanBarcode, Ticket, Paperclip, UserPlus, Clock, ChevronsUp, ChevronsDown,
  BadgePercent, Ban,
} from 'lucide-react';
import * as attachmentsApi from '../../api/attachments';
import { AttachmentsPanel } from '../common/AttachmentsPanel';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { Label } from '../ui/label';
import { Skeleton } from '../ui/skeleton';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '../ui/sheet';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import { PosCategoryChips } from './PosCategoryChips';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import { SearchWithSuggestions } from '../common/SearchWithSuggestions';
import { NumericInput } from '../common/NumericInput';
// v-perf-lazy-scanner — @zxing/library is ~250KB gz. Deferred
// until the operator first opens the scanner dialog.
const CameraBarcodeScanner = lazyWithReload(() =>
  import('../common/CameraBarcodeScanner')
    .then(m => ({ default: m.CameraBarcodeScanner })),
);
import * as posApi from '../../api/pos';
import { useAuth } from '../../context/AuthContext';
import * as shopApi from '../../api/shop';
import { couponDiscount as spinCouponDiscount, fmtExpiry } from '../../utils/spinPrize';
import * as itemsApi from '../../api/items';
import { resolveAssetUrl } from '../../api/client';
import * as warehousesApi from '../../api/warehouses';
import * as customersApi from '../../api/customers';
import { loyaltyPos, type CustomerLoyaltyState, type EarnSummary, type CustomerBalanceSummary, type LoyaltyType } from '../../api/loyalty';
// v-marketing-promotion — campaigns are evaluated at the counter and
// recorded only once the sale is paid, exactly like a loyalty burn.
import {
  promotionsPos,
  shelfOfferFor, shelfOfferText,
  type PromotionEvaluation, type PromotionOffer, type PromotionCartLine,
  type PromotionShelfOffer,
} from '../../api/promotions';
// v-promotion-items-in-pos — the handoff the Promotions list leaves for
// "View items in POS".
import { POS_PROMO_FILTER_KEY, type PosPromoFilter } from '../../utils/posPromoFilter';
import * as settingsApi from '../../api/accountingSettings';
// {@code settingsApi.getCompanyInfo} lives in the sibling `settings.ts`
// module, not this one — pull it in under a separate alias so the
// POS receipt can render the tenant's address + phone.
import * as companyApi from '../../api/settings';
import * as posDisplayApi from '../../api/posDisplay';
import * as paywayApi from '../../api/payway';
import { ThumbnailImage } from '../common/ThumbnailImage';
import { AccountingSettingsDialog } from '../common/AccountingSettingsDialog';
import { ShareShopDialog } from '../common/ShareShopDialog';
import { ShareKitchenDialog } from '../common/ShareKitchenDialog';
import { KdsOrderCard, KdsStepChips, kdsVisible, type KdsFilter } from '../common/KdsOrderCard';
import { PairDisplayDialog } from '../common/PairDisplayDialog';
import { SearchablePicker, type PickerOption } from '../common/SearchablePicker';
import { printPosReceipt } from '../../utils/posReceipt';
import { invoiceTemplates } from '../../api/invoiceTemplates';
import type { TemplateConfig } from '../../api/invoiceTemplates';
import { deriveCategoryChips, normalCat } from '../../utils/categoryChips';
import { loadBankAccounts, loadBankAccountsSynced, type BankAccount } from '../../utils/bankAccount';
import {
  POS_DISPLAY_CHANNEL, POS_DISPLAY_PATH,
  type DisplayItem, type DisplayMessage, type DisplayState,
} from '../../utils/posCustomerDisplay';
import type { PosOrder, PosOrderItem, PosPaymentMethod } from '../../api/pos';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { companyRateBetween, convertAmount, roundConvertedPrice, type CompanyCurrencyPair } from '../../utils/currencyMath';
import { formatCurrencyAmount, isWholeUnitCurrency } from '../../utils/format';

/**
 * v-pos-cart-currency — a POS ticket sells in ONE currency, the cart
 * currency. A fresh sale: the company's primary when that is riel or won,
 * else dollars (v-single-currency-tenants: a won-only shop sells in won).
 * A resumed ticket (parked, or a public-shop order): the currency it was
 * saved in — its lines are already priced in it.
 * Same rules as the mobile POS (hrs-mobile-app src/lib/posMoney.ts).
 */
type PosCurrency = 'USD' | 'KHR' | 'KRW';
const newCartCurrency = (primary: string | null | undefined): PosCurrency =>
  (primary === 'KHR' || primary === 'KRW' ? primary : 'USD');
/** A saved order's currency as a cart currency; absent (older rows) is dollars. */
const posCurrencyOf = (currency: string | null | undefined): PosCurrency =>
  (currency === 'KHR' || currency === 'KRW' ? currency : 'USD');

/** Riel and won to the whole unit, dollars to the cent. */
function roundCartMoney(n: number, currency: string): number {
  const v = Number(n) || 0;
  return isWholeUnitCurrency(currency) ? Math.round(v) : Math.round(v * 100) / 100;
}

/** v-single-currency-tenants — the rates a till converts at: riel per $1
 *  from POS Setup, and the company's currencies for every other pair. */
interface CartRates {
  posRate: number;
  company: CompanyCurrencyPair;
}

/** The rate between two currencies at the till: dollars ↔ riel at the
 *  POS Setup rate (as before), any other pair at the company rate. Null
 *  when there is none (a won-only company has no dollar rate). */
function cartRateBetween(from: string, to: string, rates: CartRates): number | null {
  if (from === to) return 1;
  if ((from === 'USD' && to === 'KHR') || (from === 'KHR' && to === 'USD')) {
    return rates.posRate > 0 ? rates.posRate : null;
  }
  return companyRateBetween(from, to, rates.company);
}

/** A catalogue price — unitPrice, a modifier's priceAdj, or the two
 *  added, all in the ITEM's currency — as the cart charges it. Null when
 *  there is no rate to convert it: the caller refuses the line rather
 *  than charge the item's own number in the cart's currency. */
function priceInCart(
  price: number, itemCurrency: string | null | undefined, cartCurrency: string, rates: CartRates,
): number | null {
  const from = itemCurrency || 'USD';
  const v = convertAmount(Number(price) || 0, from, cartCurrency, cartRateBetween(from, cartCurrency, rates));
  if (v == null) return null;
  // v-round-100 — a converted amount lands on riel / won hundreds (their
  // smallest amount in use); one already in the cart's currency is kept.
  return from === cartCurrency ? roundCartMoney(v, cartCurrency) : roundConvertedPrice(v, cartCurrency);
}

/** The toast when an item's currency has no rate into the cart's. */
const NO_ITEM_RATE = 'No rate for this item\'s currency — set one in Settings → Currency.';
/** The same for a dollar amount (a loyalty reward, a Spin & Win prize). */
const NO_DOLLAR_RATE = 'No rate for dollars — set one in Settings → Currency.';

/** The symbol in front of a bare price field: "$", "៛". */
function moneySymbol(currency: string): string {
  return currency === 'USD' ? '$' : currency === 'KHR' ? '៛' : currency === 'KRW' ? '₩' : currency;
}

/**
 * Walk every page of the active catalogue and return the whole set.
 *
 * POS keeps the full catalogue in memory on purpose: the category
 * chip counts and the offline barcode lookup both read across all
 * items, not just the rendered window. A single size=1000 request
 * used to stand in for "everything", but the server clamps size to
 * 1000, so a tenant past that quietly lost rows.
 *
 * Rows are deduped by id. The server sorts by (name, id) which is a
 * total order, but the dedupe also covers a row genuinely changing
 * underneath a long walk, and it lets the loop stop early if a
 * server ever repeats a page rather than spinning forever.
 */
async function fetchAllActiveItems(): Promise<itemsApi.Item[]> {
  const PAGE_SIZE = 500;     // under the server clamp, few round-trips
  const MAX_PAGES = 40;      // 20k rows — a runaway guard, not a target
  const out: itemsApi.Item[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    // images=ref: the covers are base64 (~40 KB avg, up to ~390 KB) and
    // walking every page used to pull all of them. Tiles load a small
    // thumbnail by URL instead. Safe because POS never writes items.
    // v-category-order — every item of the first category, then the next.
    const res = await itemsApi.list({ page, size: PAGE_SIZE, slim: true, active: true, images: 'ref', sort: 'category' });
    const rows = res.content ?? [];
    const fresh = rows.filter(r => !seen.has(r.id));
    for (const r of fresh) seen.add(r.id);
    out.push(...fresh);
    const total = res.totalElements ?? out.length;
    if (rows.length === 0 || fresh.length === 0 || out.length >= total) break;
    if (res.totalPages !== undefined && page + 1 >= res.totalPages) break;
  }
  return out;
}

/**
 * POS (Point of Sale) page (V130 + V131).
 *
 * <p>Layout — items grid left (~60%), cart right (~40%).</p>
 *
 * <p>Flow:
 * <ol>
 *   <li>Cashier taps a tile → line added (or qty incremented).</li>
 *   <li>Edits qty / discount / tax-type in the cart.</li>
 *   <li>"Save Draft" persists the open ticket — first save mints the
 *       queue number, subsequent saves PUT the same row.</li>
 *   <li>"Checkout" opens the payment dialog; submit settles the order
 *       (spawns Invoice + Payment + decrements stock) and shows the
 *       receipt.</li>
 *   <li>"New Sale" clears the cart for the next customer.</li>
 *   <li>"Open Orders" drawer lists parked tickets — click resumes.</li>
 * </ol></p>
 */
export function POS() {
  const { canView, canCreate, canUpdate, canDelete } = useAuth();
  const [usageOk, setUsageOk] = useState<boolean | null>(null);
  /** V302 phase 2 — barcode feature gate. Off = camera button + all
   *  barcode/SKU search behaviour hide. */
  const [barcodeFeatureOn, setBarcodeFeatureOn] = useState(false);
  /** V302 phase 2 — camera-scan dialog open state. */
  const [scannerOpen, setScannerOpen] = useState(false);
  /** Responsive collapse — on narrow screens the search input is
   *  hidden behind an icon so the category chips + warehouse dropdown
   *  keep breathing room. Tapping the icon reveals the input and
   *  autofocuses it; blur-with-empty or Escape collapses it back. */
  const [searchExpanded, setSearchExpanded] = useState(false);
  /** Set for ~450 ms right after a parked ticket is resumed into the
   *  cart. Triggers a one-shot scale pulse on the queueNo badge so
   *  the ticket "lands" visibly instead of just appearing. */
  const [cartJustLoaded, setCartJustLoaded] = useState(false);
  const [items, setItems] = useState<itemsApi.Item[]>([]);
  // v-category-order — the saved category order ranks the chips (the
  // items already come in it). [] when never set, or an older server.
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  useEffect(() => { itemsApi.categoryOrder().then(setCategoryOrder).catch(() => { /* default order */ }); }, []);
  /** v-promotion-on-the-shelf — the running campaigns, so every tile can
   *  wear its own offer instead of the cashier having to remember which
   *  items are on promotion this week. Fetched once; the list is tiny
   *  (one row per campaign, not per item) and goes empty by itself when
   *  a campaign expires or is switched off. A tenant without the
   *  Promotion module simply gets nothing — the catch is the feature
   *  switch. */
  const [promoShelf, setPromoShelf] = useState<PromotionShelfOffer[]>([]);
  useEffect(() => { promotionsPos.shelf().then(setPromoShelf).catch(() => setPromoShelf([])); }, []);
  /** v-promotion-items-in-pos — "View items in POS" on the Promotions
   *  list lands here: the grid narrows to that campaign's items and a
   *  chip says which campaign is holding it. The ids travel in the
   *  handoff rather than being read off the shelf, so a paused or
   *  coded campaign can be inspected the same way. Read once and
   *  cleared, so a later visit to POS opens on the whole catalogue. */
  const [promoFilter, setPromoFilter] = useState<PosPromoFilter | null>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(POS_PROMO_FILTER_KEY);
      if (!raw) return;
      sessionStorage.removeItem(POS_PROMO_FILTER_KEY);
      const f = JSON.parse(raw) as PosPromoFilter;
      if (f && typeof f.id === 'string') {
        setPromoFilter({ ...f, itemIds: f.itemIds ?? [], categories: f.categories ?? [] });
      }
    } catch { /* private mode, or a payload we don't recognise */ }
  }, []);
  const [customers, setCustomers] = useState<customersApi.Customer[]>([]);
  const [openOrders, setOpenOrders] = useState<PosOrder[]>([]);
  /** V165 — paid orders still moving through the kitchen pipeline
   *  (requested → accepted → in_progress → ready → done). Refreshed
   *  after each checkout and on a 15 s tick while the page is open. */
  const [activeOrders, setActiveOrders] = useState<PosOrder[]>([]);
  const [activeDrawerOpen, setActiveDrawerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  // V142 — category filter tabs. 'all' is the default; selecting a
  // specific category narrows the items grid below the search bar.
  // Kept as plain string so custom free-text categories (V269) that
  // aren't in the known-chip set can still be selected/deselected.
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  // Warehouse filter (V149 feature-on). Empty string = All warehouses.
  // Rendered on the right side of the category chip row and only
  // appears when the tenant has ≥2 warehouses configured — a single-
  // warehouse tenant gets zero clutter.
  const [warehouses, setWarehouses] = useState<warehousesApi.Warehouse[]>([]);
  const [warehouseFilter, setWarehouseFilter] = useState<string>('');

  // v-pos-infinite-scroll — render the tile grid in batches so a 200-
  // item tenant doesn't blow the initial DOM. First page is small
  // (10 tiles) so heavy legacy 1024px item images don't drown the
  // initial paint; each time the sentinel below the grid crosses
  // into view we bump the window by another batch. Reset to the
  // first page whenever the visible filter set changes.
  const POS_PAGE = 10;
  const [visibleCount, setVisibleCount] = useState<number>(POS_PAGE);
  useEffect(() => { setVisibleCount(POS_PAGE); }, [search, categoryFilter, promoFilter, warehouseFilter]);
  // Callback ref: attaches an IntersectionObserver the moment the
  // sentinel <div> mounts (which only happens once the loading/gate
  // guards below have passed). Kept ref-callback rather than useEffect
  // so we don't need to hoist the observer above the early-return
  // gates that follow this block.

  // v-pos-scroll-smooth — the sellable/filter pass is hoisted up here,
  // above the early-return gates further down, so it can be memoised.
  // It used to run as a plain `items.filter(...)` below those gates,
  // which meant a fresh array on EVERY render (every cart tap, every
  // 15 s refresh tick) — and a fresh array re-rendered every mounted
  // tile, which is what made scrolling stutter once the window had
  // grown to 60+ images.
  //
  // v-shared-category-chips / v-item-sellable-align notes live with
  // the predicate itself below.
  const filteredItems = useMemo(() => items.filter(i => {
    // v-item-sellable-align — shared isItemSellable() mirrors the
    // BE's inStock formula in ShopLinkService.publicMenu so POS and
    // the Public Shop show the same "in-stock" set for the same
    // tenant. Prior `(stockQty ?? 0) <= 0` treated null as 0 →
    // excluded, while the BE treats null as in-stock → included;
    // that gap caused Shop=82 vs POS=8 on tenants with legacy null-
    // qty rows.
    if (!itemsApi.isItemSellable(i)) return false;
    if (categoryFilter !== 'all' && normalCat(i.category) !== categoryFilter) return false;
    // v-promotion-items-in-pos — arrived from the Promotions list: only
    // what that campaign covers, by item or by category.
    if (promoFilter && !(promoFilter.itemIds.includes(i.id)
        || promoFilter.categories.includes(normalCat(i.category)))) return false;
    if (warehouseFilter && (i.warehouseId ?? '') !== warehouseFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    // Match display name OR SKU OR barcode (V302). A physical scanner
    // types the code straight into the same input, so widening the
    // match here means the tile lights up as the digits come in — no
    // separate scan field needed.
    return i.name.toLowerCase().includes(q)
        || (i.sku ?? '').toLowerCase().includes(q)
        || (i.barcode ?? '').toLowerCase().includes(q);
  }), [items, categoryFilter, promoFilter, warehouseFilter, search]);

  // The rendered window. Memoised for the same reason as above, and
  // so the memoised PosItemCard children actually hit their cache.
  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  // Sentinel observer — same shape as PublicShopPage (stable ref +
  // useEffect) rather than the callback ref this used to use. That
  // callback was a new function identity on every render, so React
  // detached and re-attached it each time and the observer was torn
  // down and rebuilt on every single render.
  //
  // `loading` / `usageOk` are in the dep list because the sentinel
  // only mounts once those gates open: without them the effect can
  // miss the mount (unchanged length + count) and infinite scroll
  // never arms.
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    if (visibleCount >= filteredItems.length) return;   // everything shown
    const io = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setVisibleCount(c => Math.min(c + POS_PAGE, filteredItems.length));
        }
      },
      { rootMargin: '200px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [filteredItems.length, visibleCount, loading, usageOk]);
  // Modifier picker (V142). When the cashier taps an item with
  // modifiers, this holds the item being configured; the picker
  // dialog reads it and commits the selection back into the cart.
  const [modifierTarget, setModifierTarget] = useState<itemsApi.Item | null>(null);

  // Cart state — local until "Save Draft" or "Checkout" persists it.
  const [cart, setCart] = useState<PosOrderItem[]>([]);
  /** v-pos-added-signal — bumped on every add that lands: the cart
   *  button flashes and pops, the line it went to flashes in the docked
   *  cart, and a screen reader hears what was added. `line` is the
   *  index the add went to (merged into, or appended); `at` when, so
   *  a row or button that mounts later (sheet opened, cart expanded)
   *  does not replay an old add. */
  const [added, setAdded] = useState<{ n: number; line: number; name: string; at: number }>({ n: 0, line: -1, name: '', at: 0 });
  const [currentOrder, setCurrentOrder] = useState<PosOrder | null>(null);
  // v-pos-cart-currency — see newCartCurrency. An unsaved cart keeps the
  // currency its first line was priced in (the lock), so a late answer
  // about the company currency cannot relabel lines already in it.
  const companyCcy = usePrimaryCurrency();
  const primaryCurrency = companyCcy.primary;
  const [cartCurrencyLock, setCartCurrencyLock] = useState<PosCurrency | null>(null);
  const cartCurrency: PosCurrency = currentOrder
    ? posCurrencyOf(currentOrder.currency)
    : (cartCurrencyLock ?? newCartCurrency(primaryCurrency));
  /** Currency of the sale on the customer display's "Thank you" splash —
   *  the cart has already reset to the next sale's currency by then. */
  const [paidCurrency, setPaidCurrency] = useState<PosCurrency>('USD');
  const [customerId, setCustomerId] = useState<string | null>(null);
  // v-loyalty-mvp — loyalty state for the currently picked customer.
  // Loaded when the customer flips; used by the customer panel below
  // the cart to show balances + apply Point-cost redeems as a cart
  // discount before payment.
  const [loyaltyState, setLoyaltyState] = useState<CustomerLoyaltyState | null>(null);
  // v-loyalty-mvp — bulk snapshot: one row per customer with a
  // balance. Keyed by customerId so the customer <Select> can
  // render "· 230 pts" / "· 3 stamps" inline without a per-row
  // network round-trip.
  const [loyaltyBalances, setLoyaltyBalances] = useState<Record<string, CustomerBalanceSummary>>({});
  // v-pos-customer-searchable — inline "add customer" dialog state.
  // The Ref bridges the SearchablePicker's onCreate promise (which
  // stays pending while the dialog is open) to the dialog's Save /
  // Cancel handlers. Resolve when the customer is created;
  // reject on Cancel so the picker doesn't select a phantom value.
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newCustomerSaving, setNewCustomerSaving] = useState(false);
  const pendingCustomerCreateRef: MutableRefObject<{
    resolve: (o: PickerOption) => void;
    reject: (e: unknown) => void;
  } | null> = useRef(null);
  const [discountType, setDiscountType] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState<number>(0);
  /** The part of discountValue that came from redeemed loyalty rewards
   *  (always amount-mode). Tracked apart from the cashier's manual
   *  discount because Show Discount only governs the MANUAL field: a
   *  reward the customer paid for with points must still come off the
   *  total when the Discount row is hidden — before this, the points
   *  were burned and the sale went through at full price. */
  const [loyaltyDiscount, setLoyaltyDiscount] = useState<number>(0);
  /** Rewards applied from the cart's LoyaltyPanel. Like the checkout
   *  dialog's ticks, they only take the discount off the cart — the
   *  balance is burned after Confirm Payment succeeds (onCheckoutSubmit),
   *  so an abandoned or cancelled sale never costs the customer points. */
  const [panelRewards, setPanelRewards] = useState<{
    customerId: string | null;
    entries: Map<string, { delta: number; programName: string }>;
  }>({ customerId: null, entries: new Map() });
  const panelRewardsRef = useRef(panelRewards);
  panelRewardsRef.current = panelRewards;
  const clearPanelRewards = () => {
    const empty = { customerId: null, entries: new Map<string, { delta: number; programName: string }>() };
    panelRewardsRef.current = empty;
    setPanelRewards(empty);
  };
  /** v-marketing-promotion — what this cart qualifies for, what the
   *  cashier has ticked, and the code they typed.
   *
   *  Same lifecycle as panelRewards above: ticking a campaign takes the
   *  discount off the cart now, and the redemption is written only
   *  after Confirm Payment succeeds — so an abandoned cart never spends
   *  a coupon, and a campaign limited to 100 uses is not burned by
   *  someone browsing.
   *
   *  Amounts here are in the cart's currency. The engine works in
   *  dollars (a campaign that says "$5 off" has to mean $5 in a riel
   *  shop too), so the cart is converted on the way out and the
   *  discount converted back on the way in. */
  const [promoEval, setPromoEval] = useState<PromotionEvaluation | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscount, setPromoDiscount] = useState<number>(0);
  const [appliedPromos, setAppliedPromos] = useState<Map<string, { amount: number; name: string }>>(new Map());
  const appliedPromosRef = useRef(appliedPromos);
  appliedPromosRef.current = appliedPromos;
  // v-promotion-auto-apply — campaigns come off by themselves, so the
  // only thing worth remembering is the ones the cashier took OFF by
  // hand. Without this the next evaluation would put each of them
  // straight back and a reset would be impossible to make stick.
  const promoOptOutRef = useRef<Set<string>>(new Set());
  const clearPromotions = () => {
    const empty = new Map<string, { amount: number; name: string }>();
    appliedPromosRef.current = empty;
    setAppliedPromos(empty);
    promoOptOutRef.current = new Set();
    setPromoDiscount(0);
    setPromoEval(null);
    setPromoCode('');
  };

  const [taxType, setTaxType] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // POS receipt + print preferences (V133). Loaded alongside items
  // and refreshed when the settings dialog closes so changes the
  // cashier just saved take effect on the next checkout.
  const [posSettings, setPosSettings] = useState<settingsApi.AccountingSettings>(
    () => settingsApi.defaultsFor('pos'),
  );
  /** Riel per $1 from POS Setup — saved on the order, and the rate a
   *  catalogue price converts at when its currency is not the cart's. */
  const posRate = posSettings.posExchangeRate > 0 ? posSettings.posExchangeRate : 4100;
  /** v-single-currency-tenants — every rate the cart prices at (stable,
   *  so the memoised item tiles keep their identity). */
  const cartRates = useMemo<CartRates>(() => ({
    posRate,
    company: {
      primary: companyCcy.primary,
      secondary: companyCcy.secondary,
      rate: companyCcy.rate,
      khrPerUsd: companyCcy.khrPerUsd,
    },
  }), [posRate, companyCcy.primary, companyCcy.secondary, companyCcy.rate, companyCcy.khrPerUsd]);
  /** The rate saved on the order: riel per $1 for a dollar or riel sale
   *  (V141, as before); for a won sale the company's won rate (to the
   *  dollar, else to the riel) — the POS rate only as harmless filler
   *  for a won-only company. */
  const orderRate = (currency: PosCurrency): number => {
    if (currency !== 'KRW') return posRate;
    return companyRateBetween('USD', 'KRW', cartRates.company)
      ?? companyRateBetween('KHR', 'KRW', cartRates.company)
      ?? posRate;
  };
  // Company profile (address + phone) — surfaced under the shop name
  // on the printed receipt so the tenant's contact info reaches the
  // customer without the operator hand-editing the POS Settings block.
  const [companyInfo, setCompanyInfo] = useState<companyApi.CompanyInfo | null>(null);
  /* v-receipt-follows-template — the tenant's default RECEIPT
   * template, which the printed receipt now follows. Null until it
   * loads, and null forever for a tenant who has not made one; the
   * builder treats that as "POS settings alone", which is how
   * receipts printed before. */
  const [receiptTpl, setReceiptTpl] = useState<TemplateConfig | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // V306 — Share to Kitchen dialog. Reached from a button inside
  // the Active Orders drawer header; the drawer stays open behind
  // the share dialog so the operator can flip between the two.
  const [shareKitchenOpen, setShareKitchenOpen] = useState(false);
  // KHQR bank-account cards (V133 settings dialog → Bank Account
  // section). Loaded once on mount + re-read when the settings dialog
  // closes so a newly-uploaded QR shows up on the next checkout.
  const [banks, setBanks] = useState<BankAccount[]>(() => loadBankAccounts('pos'));
  // v-shop-khqr-proof — then the server's list, which every till shares:
  // a KHQR uploaded on another device shows up here too.
  useEffect(() => {
    let live = true;
    void loadBankAccountsSynced('pos').then(b => { if (live) setBanks(b); });
    return () => { live = false; };
  }, []);

  // Dialog state.
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  // v-pos-mobile-drawer — on <lg widths the cart aside is hidden and
  // opens as a bottom sheet via the FAB. Boolean is unused on desktop.
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  // Lifted from PosCheckoutDialog so we can broadcast the active
  // payment method to the customer display — when set to 'khqr',
  // the display swaps to a fullscreen scan-to-pay overlay.
  const [checkoutMethod, setCheckoutMethod] = useState<PosPaymentMethod>('cash');
  // Reset to cash whenever the dialog reopens so a previous KHQR
  // pick doesn't carry over (and surprise the next customer).
  useEffect(() => { if (checkoutOpen) setCheckoutMethod('cash'); }, [checkoutOpen]);
  // v-khqr-setup-decides — the cards decide which KHQR checkout offers (or
  // none), so read them again each time it opens: an owner may have
  // changed them on another device since this page loaded.
  useEffect(() => {
    if (!checkoutOpen) return;
    let live = true;
    void loadBankAccountsSynced('pos').then(b => { if (live) setBanks(b); });
    return () => { live = false; };
  }, [checkoutOpen]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [receipt, setReceipt] = useState<PosOrder | null>(null);

  // v-pos-cart-collapsible — desktop-only fold on the right cart
  // aside. Collapsed → the 380 px panel disappears, a narrow 40 px
  // rail with a chevron + running item count stays pinned to the
  // right edge so the operator can bring it back with one click and
  // never loses "there's a cart here" context. State persists
  // in localStorage so a tab reload keeps the operator's layout.
  const CART_COLLAPSED_KEY = 'hrms:pos:cartCollapsed';
  const [cartCollapsed, setCartCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(CART_COLLAPSED_KEY) === '1'; }
    catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem(CART_COLLAPSED_KEY, cartCollapsed ? '1' : '0'); }
    catch { /* private-mode / disabled storage — silent no-op. */ }
  }, [cartCollapsed]);

  // v-pos-toolbar-fold — the whole POS header folds up out of the way (more
  // room for the grid and the cart) and a tab at the top brings it back.
  // Remembered per browser, like the cart's fold.
  const TOOLBAR_FOLDED_KEY = 'hrms:pos:toolbarFolded';
  const [toolbarFolded, setToolbarFolded] = useState<boolean>(() => {
    // Folded unless this browser chose to open it: the header is out of
    // the way by default and comes back from the tab (user, 2026-12-23).
    try { return localStorage.getItem(TOOLBAR_FOLDED_KEY) !== '0'; }
    catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem(TOOLBAR_FOLDED_KEY, toolbarFolded ? '1' : '0'); }
    catch { /* silent */ }
  }, [toolbarFolded]);

  // v-pos-cart-footer-fold — the cart's Total + Draft / Pay later /
  // Checkout fold down to one slim bar (total still showing) and come back
  // from it. Folded by default (user, 2026-12-23) unless this browser
  // opened it; remembered per browser.
  const FOOTER_FOLDED_KEY = 'hrms:pos:cartFooterFolded';
  const [footerFolded, setFooterFolded] = useState<boolean>(() => {
    try { return localStorage.getItem(FOOTER_FOLDED_KEY) !== '0'; }
    catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem(FOOTER_FOLDED_KEY, footerFolded ? '1' : '0'); }
    catch { /* silent */ }
  }, [footerFolded]);

  // Customer-display "mirror screen" plumbing. We keep a single
  // BroadcastChannel open for the page's lifetime; every relevant
  // state change re-builds a snapshot and broadcasts it. The display
  // page also pings us for the current state when it mounts, so a
  // mid-sale pop-out catches the in-flight cart immediately.
  const displayChannelRef = useRef<BroadcastChannel | null>(null);
  // Stash the latest snapshot so the request-state handler can
  // re-broadcast it without needing every dependency in scope.
  const latestSnapshotRef = useRef<DisplayState | null>(null);
  /** Pairing code for a Display running on a SEPARATE device.
   *  Null = no remote Display paired; snapshot updates only fire
   *  over BroadcastChannel (same-browser popup). When set, the
   *  same snapshot also POSTs to /api/v1/pos/display/{code}/state
   *  so the paired tablet sees the cart in real time over SSE. */
  const [pairedDisplayCode, setPairedDisplayCode] = useState<string | null>(null);
  const [pairDisplayOpen, setPairDisplayOpen] = useState(false);
  /** v-pos-fullscreen — mirror the browser's fullscreen state so the
   *  header icon flips between Enter / Exit. `fullscreenchange` also
   *  fires when the user hits Esc, so we stay in sync without
   *  polling. Fullscreen is per-window, so leaving POS mid-session
   *  is preserved by the natural DOM event on unmount. */
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    typeof document !== 'undefined' && !!document.fullscreenElement,
  );
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    // Best-effort — some browsers reject requestFullscreen when not
    // triggered by a user gesture, or the tenant is embedded in an
    // iframe. Silent-fail: the icon toggles based on the actual
    // fullscreenchange event, so nothing gets stuck.
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => { /* swallow */ });
    } else {
      document.exitFullscreen?.().catch(() => { /* swallow */ });
    }
  };
  // Latch the "paid" snapshot through the receipt dialog so the
  // customer screen keeps the thank-you splash visible until the
  // cashier starts a New Sale. Cleared on cart reset.
  const [paidSnapshot, setPaidSnapshot] = useState<DisplayState['paid']>(null);
  // Auto-dismiss timer for the customer-display Thank-You splash.
  // After PAID_SPLASH_MS elapses, the snapshot's paid field clears
  // and the display falls back to ads (when slides are configured
  // and the cart is still empty) or Welcome.
  const paidClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** How long the "Thank you!" splash stays before the customer
   *  display rolls back to ads / Welcome. 5 seconds keeps the slip
   *  visible long enough to read without the screen lingering empty
   *  between sales. */
  const PAID_SPLASH_MS = 5000;

  /* ----- initial load ----- */
  useEffect(() => {
    (async () => {
      try {
        const usage = await itemsApi.getUsageSettings();
        setUsageOk(usage.enabledForPos);
        setBarcodeFeatureOn(usage.enabledForBarcode);
        if (!usage.enabledForPos) {
          setLoading(false);
          return;
        }
        // v-pos-load-two-phase — the Promise.all previously blocked
        // POS paint on the SLOWEST of five fetches. The items(1000)
        // call carries base64 thumbs and dominates on the droplet
        // (200+ ms sustained). Split into:
        //   Phase 1 (blocking): items page-1 (50 rows) + pos settings.
        //     Enough to paint the grid + let the operator tap tiles.
        //   Phase 2 (background): the remaining ~950 items + customers
        //     + open orders + active fulfillment. Silently backfills;
        //     no spinner, no re-mount.
        const [firstPage, pos] = await Promise.all([
          // v-pos-active-only-server-filter — active=true pushes the
          // filter into SQL so the page budget is spent entirely on
          // rows POS will actually render. Without it, tenants with
          // many inactive items ended up with active rows past the
          // size cap missing from the grid (POS and Shop diverged
          // on same-tenant counts). Server sort is by name; matches
          // ShopLinkService.publicMenu so both surfaces align.
          itemsApi.list({ page: 0, size: 50, slim: true, active: true, images: 'ref', sort: 'category' }),
          settingsApi.get('pos'),
        ]);
        // v-quick-items — Quick Items sell from the mobile Quick Order only.
        setItems(firstPage.content.filter(i => i.active && !i.quick));
        setPosSettings(pos);
        // Release the loading gate now — operator can already work
        // with the first 50 tiles while the tail streams in.
        setLoading(false);

        // Phase 2 — backfill the rest of the catalogue + everything
        // else. This used to be a single size=1000 call, but the
        // server clamps size to 1000 (StockItemService), so a tenant
        // past 1000 active rows was silently truncated — the grid,
        // the category chip counts and the local barcode lookup all
        // read from this set. fetchAllActiveItems walks every page
        // instead, so the ceiling is gone.
        Promise.all([
          fetchAllActiveItems(),
          customersApi.list({ size: 200 }),
          posApi.listOpen(),
          posApi.listActiveFulfillment(),
        ]).then(([allItems, custList, open, active]) => {
          setItems(allItems.filter(i => i.active && !i.quick));
          setCustomers(custList.content);
          setOpenOrders(open);
          setActiveOrders(active);
        }).catch(() => { /* first-page tiles keep working on failure */ });
        // Fire-and-forget the company profile fetch — the receipt
        // renders without it if the request fails; no reason to
        // block POS load on a hiccup here.
        companyApi.getCompanyInfo()
          .then(setCompanyInfo)
          .catch(() => setCompanyInfo(null));
        // Same fire-and-forget: 404 (no default receipt template) is
        // the normal case, not an error.
        invoiceTemplates.getDefault('receipt')
          .then(t => setReceiptTpl(t.config))
          .catch(() => setReceiptTpl(null));
        // Same fire-and-forget shape for warehouses — the filter chip
        // row hides itself when fewer than 2 warehouses exist, so a
        // fetch failure is silently equivalent to "feature off".
        warehousesApi.list()
          .then(list => setWarehouses(list.filter(w => w.enabled)))
          .catch(() => setWarehouses([]));
        // v-loyalty-mvp — best-effort balance snapshot for the
        // customer picker chip. Never blocks POS load on a
        // loyalty-side hiccup (tenants without any programs get
        // an empty array anyway).
        loyaltyPos.balances()
          .then(rows => {
            const m: Record<string, CustomerBalanceSummary> = {};
            for (const r of rows) m[r.customerId] = r;
            setLoyaltyBalances(m);
          })
          .catch(() => setLoyaltyBalances({}));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Failed to load POS');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  /* ----- derived totals (echo server formula so the cart shows live
   *       numbers even before the first save). Toggles on the POS
   *       Settings dialog (showDiscount / showTax) zero out the
   *       contribution when off so a hidden field never silently
   *       applies a stale value. ----- */
  const subtotal = useMemo(
    () => cart.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
    [cart],
  );
  // Hiding the Discount row hides the CASHIER's field, not a discount
  // the customer has already earned: a redeemed reward and an applied
  // promotion must still come off the total when that row is off.
  const effectiveDiscountValue = posSettings.showDiscount
    ? discountValue
    : loyaltyDiscount + promoDiscount;
  const effectiveTaxType       = posSettings.showTax     ? taxType        : null;
  const discountAmount = useMemo(() => {
    // Hidden manual discount → only the loyalty amount remains, and that
    // is always an amount, whatever type the hidden field was left on.
    if (discountType === 'percent' && posSettings.showDiscount) return (subtotal * effectiveDiscountValue) / 100;
    return effectiveDiscountValue;
  }, [subtotal, discountType, effectiveDiscountValue, posSettings.showDiscount]);
  // POS tax simplifies to two options — no VAT (commercial receipt) or
  // VAT 10% (tax invoice). The choice drives both the tax line and the
  // invoiceKind sent to checkout, so the operator only picks once.
  const taxRate = useMemo(() => (effectiveTaxType === '1' ? 10 : 0), [effectiveTaxType]);
  const invoiceKind: 'commercial' | 'tax' = effectiveTaxType === '1' ? 'tax' : 'commercial';
  const taxable = Math.max(0, subtotal - discountAmount);
  const taxAmount = (taxable * taxRate) / 100;
  const total = taxable + taxAmount;
  /** v-promotion-total-after-discount — what the footer breaks the
   *  discount into. The three sources share one slot on the order, so
   *  they are split here in the order they are least likely to surprise:
   *  the campaign the customer was shown, then the reward they earned,
   *  then whatever the cashier keyed. Each is clamped against the total
   *  so a percent-mode cart (where promotions cannot be ticked anyway)
   *  can never print more than it takes off. */
  const promoPart   = Math.min(promoDiscount, discountAmount);
  const loyaltyPart = Math.min(loyaltyDiscount, Math.max(0, discountAmount - promoPart));
  const manualPart  = Math.max(0, discountAmount - promoPart - loyaltyPart);
  /** One campaign: name it. Several: count them — the checkout panel is
   *  where they are listed one by one. */
  const promoLabel = appliedPromos.size === 1
    ? [...appliedPromos.values()][0].name
    : appliedPromos.size > 1 ? `Promotions (${appliedPromos.size})` : 'Promotion';

  /* ----- customer-display mirror channel ----- */
  // Open the channel once on mount. Reply to request-state pings
  // by re-broadcasting whatever snapshot is in the ref — that's the
  // latest one the per-change effect below built.
  useEffect(() => {
    const ch = new BroadcastChannel(POS_DISPLAY_CHANNEL);
    displayChannelRef.current = ch;
    ch.onmessage = (ev: MessageEvent<DisplayMessage>) => {
      if (ev.data?.kind === 'request-state' && latestSnapshotRef.current) {
        ch.postMessage({ kind: 'state', state: latestSnapshotRef.current } satisfies DisplayMessage);
      }
    };
    return () => { ch.close(); displayChannelRef.current = null; };
  }, []);

  // v-loyalty-mvp — refresh loyalty state each time the customer
  // picker flips. Walk-in (customerId = null) clears the panel.
  // Best-effort — an error here never blocks the sale.
  useEffect(() => {
    // Customer switched with cart-panel rewards still pending → take
    // their discount back off; nothing was burned yet.
    const pending = panelRewardsRef.current;
    if (pending.entries.size > 0 && pending.customerId !== customerId) {
      const sum = [...pending.entries.values()].reduce((s, e) => s + e.delta, 0);
      setDiscountValue(v => Math.max(0, Number(v) - sum));
      setLoyaltyDiscount(v => Math.max(0, v - sum));
      clearPanelRewards();
    }
    if (!customerId) { setLoyaltyState(null); return; }
    let cancelled = false;
    loyaltyPos.state(customerId)
      .then(s => { if (!cancelled) setLoyaltyState(s); })
      .catch(() => { if (!cancelled) setLoyaltyState(null); });
    return () => { cancelled = true; };
  }, [customerId]);

  /* ----- v-marketing-promotion ----- */
  // The cart as the promotion engine reads it. The engine prices in
  // dollars — a campaign that says "$5 off" has to mean $5 in a riel
  // shop too — so every line is converted on the way out. A line with
  // no rate makes the whole question unanswerable, and we would rather
  // ask nothing than discount against a made-up base: null = don't ask.
  const promoLines = useMemo<PromotionCartLine[] | null>(() => {
    const byId = new Map(items.map(i => [i.id, i]));
    const out: PromotionCartLine[] = [];
    for (const l of cart) {
      const usd = priceInCart(l.unitPrice, cartCurrency, 'USD', cartRates);
      if (usd == null) return null;
      out.push({
        itemId: l.stockItemId ?? null,
        category: (l.stockItemId ? byId.get(l.stockItemId)?.category : null) ?? null,
        quantity: l.quantity,
        unitPrice: usd,
      });
    }
    return out;
  }, [cart, items, cartCurrency, cartRates]);

  // v-promotion-auto-apply — asked on every cart change, not only once
  // the checkout dialog is open. The campaign comes off by itself now,
  // so the cart footer has to show the real price while the customer is
  // still choosing: a tile promising "$1.50 off" over a total that has
  // not moved is worse than no badge at all. Debounced, so a burst of
  // taps is one round trip, not ten.
  // A failure (module not installed, no permission) leaves promoEval
  // null, which hides the panel: promotions never block a sale.
  useEffect(() => {
    if (!promoLines || promoLines.length === 0) { setPromoEval(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      promotionsPos.evaluate({
        lines: promoLines,
        customerId,
        channel: 'POS',
        code: promoCode.trim() || null,
      })
        .then(e => {
          if (cancelled) return;
          setPromoEval(e);
          // v-promotion-auto-apply — a campaign the cart qualifies for
          // comes off by itself. The tile already promised the price,
          // and a customer should not lose it because nobody ticked a
          // box. Only the engine's recommended set is taken, so the
          // stacking rule still decides; one the cashier reset stays
          // off, and one they ticked against the recommendation stays
          // on. Re-priced every time, because the cart moves under it:
          // an offer that no longer qualifies is dropped, so emptying
          // the cart can never leave its discount behind.
          const cur = appliedPromosRef.current;
          const optOut = promoOptOutRef.current;
          const before = [...cur.values()].reduce((s, x) => s + x.amount, 0);
          const next = new Map<string, { amount: number; name: string }>();
          for (const offer of e.offers) {
            const id = offer.promotionId;
            if (!cur.has(id) && !(offer.recommended && !optOut.has(id))) continue;
            const amt = priceInCart(Number(offer.discountAmount) || 0, 'USD', cartCurrency, cartRates);
            if (amt == null) continue;
            next.set(id, { amount: amt, name: offer.name });
          }
          const after = [...next.values()].reduce((s, x) => s + x.amount, 0);
          const same = next.size === cur.size && after === before
            && [...next.keys()].every(k => cur.has(k));
          if (same) return;
          appliedPromosRef.current = next;
          setAppliedPromos(next);
          setPromoDiscount(v => Math.max(0, v + (after - before)));
          // A promotion is always a flat amount off; a percent-mode
          // field would re-read the number as a percentage of the cart.
          if (next.size > 0) setDiscountType('amount');
          setDiscountValue(v => Math.max(0, Number(v) + (after - before)));
        })
        .catch(() => { if (!cancelled) setPromoEval(null); });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [promoLines, customerId, promoCode, cartCurrency, cartRates]);

  // Customer switched with campaigns ticked → take their discount back
  // off. Per-customer limits are judged against whoever is picked, so an
  // offer the previous customer earned must not ride along; the next
  // evaluation re-offers anything the new one is entitled to.
  useEffect(() => {
    const cur = appliedPromosRef.current;
    if (cur.size === 0) return;
    const sum = [...cur.values()].reduce((s, e) => s + e.amount, 0);
    const empty = new Map<string, { amount: number; name: string }>();
    appliedPromosRef.current = empty;
    setAppliedPromos(empty);
    // A new customer starts with a clean slate: the last one's resets
    // were about their offers, not these.
    promoOptOutRef.current = new Set();
    setPromoDiscount(v => Math.max(0, v - sum));
    setDiscountValue(v => Math.max(0, Number(v) - sum));
  }, [customerId]);

  /** Tick / untick a campaign. Like a loyalty reward, the discount comes
   *  off the cart now and the redemption is written only after Confirm
   *  Payment succeeds — an abandoned cart never spends a coupon. */
  const togglePromotion = (offer: PromotionOffer) => {
    const amount = priceInCart(Number(offer.discountAmount) || 0, 'USD', cartCurrency, cartRates);
    if (amount == null) { toast.error(NO_DOLLAR_RATE); return; }
    const cur = appliedPromosRef.current;
    const next = new Map(cur);
    let delta: number;
    if (cur.has(offer.promotionId)) {
      delta = -cur.get(offer.promotionId)!.amount;
      next.delete(offer.promotionId);
      // v-promotion-auto-apply — remember the reset, or the next
      // evaluation (a second later, on any cart change) puts it back.
      promoOptOutRef.current.add(offer.promotionId);
    } else {
      delta = amount;
      next.set(offer.promotionId, { amount, name: offer.name });
      promoOptOutRef.current.delete(offer.promotionId);
    }
    appliedPromosRef.current = next;
    setAppliedPromos(next);
    setPromoDiscount(v => Math.max(0, v + delta));
    // A promotion is always a flat amount off; a percent-mode field
    // would re-read the number as a percentage of the cart.
    setDiscountType('amount');
    setDiscountValue(v => Math.max(0, Number(v) + delta));
  };

  // Build + broadcast a snapshot on every cart / totals / settings
  // change. The display window treats this as the single source of
  // truth — it doesn't keep any derived state of its own.
  useEffect(() => {
    const customer = customers.find(c => c.id === customerId) ?? null;
    // Resolve each line's image from the catalog at snapshot time so
    // the customer screen + the cart thumbnail show the same picture
    // without each side maintaining its own lookup index.
    const itemById = new Map(items.map(i => [i.id, i]));
    const displayItems: DisplayItem[] = cart.map(l => ({
      name: l.name,
      qty: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      notes: l.notes,
      // An absolute thumbnail URL rather than the inline base64: this
      // snapshot is rebroadcast on EVERY cart change, so inline covers
      // made each tap ship every line's full image to the display. The
      // endpoint is public, so a display on another device can load it.
      imageUrl: (l.stockItemId && resolveAssetUrl(itemsApi.tileImageOf(itemById.get(l.stockItemId) ?? {}))) || null,
    }));
    // Logo fallback chain: POS-specific logo (posLogoUrl) wins so a
    // tenant can pick a compact / mono variant just for the customer
    // display; when unset, fall back to the tenant's company logo
    // (Settings → Company Info). Both empty → the display renders
    // the fork/knife glyph placeholder.
    const resolvedLogo =
      ((posSettings.posLogoUrl ?? '').trim() || null)
      // The company logo by absolute URL, not inline: this snapshot is
      // rebroadcast on EVERY cart change, and the inline logo is ~314 KB of
      // base64. The endpoint is public, so a display on another device can
      // load it. Inline only as a fallback for an API that predates logoPath.
      ?? (resolveAssetUrl(companyInfo?.logoPath) || (companyInfo?.logoUrl ?? '').trim() || null);
    const snapshot: DisplayState = {
      shopName: posSettings.posShopName?.trim() || 'Welcome',
      logoUrl: resolvedLogo,
      queueNo: currentOrder
        ? `#${String(currentOrder.queueSeq).padStart(3, '0')}`
        : null,
      customerName: customer?.name ?? null,
      items: displayItems,
      subtotal,
      discountAmount,
      taxAmount,
      total,
      // The cart's currency; the paid sale's while its splash shows on
      // an emptied cart (the next sale may sell in another currency).
      currency: paidSnapshot && cart.length === 0 ? paidCurrency : cartCurrency,
      // V141 — exchange rate snapshot. While the cart is still open
      // we use the live settings value; a saved order would carry
      // its own snapshot, but here we want edits to the rate to
      // reflect immediately on the customer display.
      exchangeRate: posSettings.posExchangeRate > 0 ? posSettings.posExchangeRate : 0,
      invoiceKind,
      // V143 — ads carousel toggle + media list. The display only
      // swaps to the carousel when there are no cart items + no
      // paid splash; the snapshot just carries the configuration.
      slideEnabled: posSettings.posSlideEnabled,
      slideMedia: settingsApi.parsePosSlideMedia(posSettings.posSlideMedia),
      // Checkout-in-progress payload. Non-null while the cashier has
      // the Checkout dialog open — the customer display reads this
      // and overlays the scan-to-pay QR when method='khqr'. We send
      // a slim view of the bank cards (only the fields the display
      // needs) so the broadcast stays small.
      checkout: checkoutOpen ? {
        method: checkoutMethod,
        // Uploaded-QR (manual) cards only, as the shop page and the mobile
        // till show them: an ABA PayWay card's image is never shown for
        // review in POS Settings, so it must not reach customers either.
        banks: banks
          .filter(b => (b.mode ?? 'manual') === 'manual' && b.qrDataUrl && b.qrDataUrl.length > 0)
          .map(b => ({
            id: b.id,
            bankName: b.bankName,
            accountName: b.accountName,
            accountNumber: b.accountNumber,
            qrDataUrl: b.qrDataUrl,
          })),
      } : null,
      paid: paidSnapshot,
    };
    latestSnapshotRef.current = snapshot;
    displayChannelRef.current?.postMessage({ kind: 'state', state: snapshot } satisfies DisplayMessage);
    // Cross-device push: if a tablet is paired, mirror the same
    // snapshot to the server so its SSE stream fans it out. Wrapped
    // in {kind:'state', state} so the Display side's handler can be
    // shape-identical to the BroadcastChannel path. Fire-and-forget;
    // a transient network error here shouldn't break the cashier's UI.
    if (pairedDisplayCode) {
      void posDisplayApi.publish(pairedDisplayCode, { kind: 'state', state: snapshot } satisfies DisplayMessage)
        .catch(() => { /* swallow — Display reconnect handles gaps */ });
    }
  }, [
    cart, customerId, customers, currentOrder, items,
    subtotal, discountAmount, taxAmount, total, invoiceKind, cartCurrency, paidCurrency,
    posSettings.posShopName, posSettings.posLogoUrl, posSettings.posExchangeRate,
    posSettings.posSlideEnabled, posSettings.posSlideMedia,
    // Re-broadcast when the company logo lands so a delayed
    // /company-info fetch flips the placeholder → real logo on the
    // display without waiting for the next cart edit.
    companyInfo?.logoUrl,
    checkoutOpen, checkoutMethod, banks,
    paidSnapshot, pairedDisplayCode,
  ]);

  // Clear the paid-splash timer on POS-page unmount so a navigation
  // away mid-splash doesn't fire setPaidSnapshot on a torn-down
  // component (no warning, just defensive hygiene).
  useEffect(() => {
    return () => {
      if (paidClearTimerRef.current) {
        clearTimeout(paidClearTimerRef.current);
        paidClearTimerRef.current = null;
      }
    };
  }, []);

  /** Open (or focus) the customer-display window. Same-origin pop-up
   *  with a stable {@code window.name} so a second click brings the
   *  existing window forward instead of spawning duplicates. */
  const openCustomerDisplay = () => {
    const w = window.open(POS_DISPLAY_PATH, 'pos-customer-display',
        'width=1024,height=720,menubar=no,toolbar=no,location=no,status=no');
    if (w) w.focus();
    else toast.error('Pop-up blocked — allow pop-ups to open the customer display.');
  };

  /* ----- cart actions ----- */
  // Merging rules (V134, v-pos-line-options): a tap on an existing SKU
  // only stacks into a prior line if that line has NO note. Options
  // ("Sugar 50%, Size M") stack only onto a line of the same item with
  // exactly the same options and price; different options of the same
  // drink stay on their own rows.
  /** v-pos-cart-stock-cap — max total quantity the cart is allowed
   *  to hold across ALL lines of a given stockItemId. Returns Infinity
   *  when the item isn't deduction-tracked (services / drinks that
   *  don't deplete inventory). Null when the item isn't in the loaded
   *  catalog (ad-hoc line typed into an invoice — no cap). */
  const stockCapFor = (stockItemId: string | null | undefined): number => {
    if (!stockItemId) return Infinity;
    const it = items.find(x => x.id === stockItemId);
    if (!it || !it.deductionEnabled) return Infinity;
    return Math.max(0, it.stockQty ?? 0);
  };

  /** Total quantity already committed for the given stockItemId across
   *  every line EXCEPT the one at excludeIdx. Used to figure out how
   *  much room is left on the target line before the merged sum hits
   *  the stock cap. */
  const cartQtyForItem = (
    lines: PosOrderItem[], stockItemId: string | null | undefined, excludeIdx?: number,
  ): number => {
    if (!stockItemId) return 0;
    let sum = 0;
    for (let i = 0; i < lines.length; i++) {
      if (i === excludeIdx) continue;
      if (lines[i].stockItemId === stockItemId) sum += lines[i].quantity;
    }
    return sum;
  };

  const addItem = (it: itemsApi.Item) => {
    // v-pos-cart-currency — the item's price in the cart's currency. No
    // rate for its currency: the line is refused, never added at the
    // item's own number.
    const price = priceInCart(it.unitPrice, it.currency, cartCurrency, cartRates);
    if (price == null) { toast.error(NO_ITEM_RATE); return; }
    // Cap check up-front — refuse to add a unit if the cart already
    // holds every unit the warehouse can ship for this SKU. Toasts
    // once and returns so the cashier sees why nothing happened.
    const cap = stockCapFor(it.id);
    if (Number.isFinite(cap)) {
      const already = cartQtyForItem(cart, it.id);
      if (already >= cap) {
        toast.error(`Only ${cap} ${it.unit ?? 'unit'}${cap === 1 ? '' : 's'} of "${it.name}" in stock — cart already has ${already}.`);
        return;
      }
    }
    // First item of a fresh ticket — drop the customer-display
    // "Thank you" splash so the new cart starts rendering live.
    // Also cancel the auto-dismiss timer so a stale firing doesn't
    // overwrite the next checkout's paidSnapshot.
    if (paidSnapshot) setPaidSnapshot(null);
    if (paidClearTimerRef.current) {
      clearTimeout(paidClearTimerRef.current);
      paidClearTimerRef.current = null;
    }
    if (!currentOrder) setCartCurrencyLock(l => l ?? cartCurrency);
    const mergeAt = cart.findIndex(l => l.stockItemId === it.id && !l.notes);
    setAdded(a => ({ n: a.n + 1, line: mergeAt >= 0 ? mergeAt : cart.length, name: it.name, at: Date.now() }));
    setCart(prev => {
      const at = prev.findIndex(l => l.stockItemId === it.id && !l.notes);
      if (at >= 0) {
        const next = [...prev];
        next[at] = { ...next[at], quantity: next[at].quantity + 1 };
        return recomputeLines(next);
      }
      return recomputeLines([
        ...prev,
        {
          id: null, stockItemId: it.id, itemId: null, name: it.name,
          quantity: 1, unit: it.unit ?? null, unitPrice: price,
          lineTotal: price, lineNo: prev.length + 1,
          notes: null,
        },
      ]);
    });
  };

  /** Tap router (V142): if the item has modifiers, open the picker
   *  popup so the cashier can pick Size / Sugar / … first; otherwise
   *  fall through to the direct add. */
  const onItemTap = (it: itemsApi.Item) => {
    // v-single-currency-tenants — no rate into the cart's currency: say
    // so before the modifier picker opens, not after.
    if (priceInCart(it.unitPrice, it.currency, cartCurrency, cartRates) == null) {
      toast.error(NO_ITEM_RATE);
      return;
    }
    const mods = itemsApi.parseModifiers(it.modifiers);
    if (mods && mods.groups.length > 0) setModifierTarget(it);
    else addItem(it);
  };

  // v-pos-scroll-smooth — PosItemCard is memoised, so it needs a tap
  // handler whose identity is stable; otherwise every tile re-renders
  // each time this closure is rebuilt (i.e. every render) and the memo
  // buys nothing. A latest-ref keeps the call fresh rather than
  // freezing it: addItem reads `cart` directly for its stock-cap
  // check, so invoking a stale closure could let the cashier add past
  // the cap.
  const onItemTapRef = useRef(onItemTap);
  useEffect(() => { onItemTapRef.current = onItemTap; });
  const stableOnItemTap = useCallback(
    (it: itemsApi.Item) => onItemTapRef.current(it),
    [],
  );

  /**
   * V302 phase 2 — resolve a raw code (from the search input on
   * Enter, or the camera scan dialog) into a cart line.
   *
   *   1. Try the loaded catalog first — exact match on barcode, then
   *      exact match on SKU. Zero network for the common case.
   *   2. Fall back to the backend {@link itemsApi.getByBarcode} in
   *      case the code belongs to an item outside the loaded slice.
   *   3. If nothing matches either place, toast + leave the search
   *      value alone so the cashier can retype / retry.
   */
  const handleScannedCode = async (code: string) => {
    const norm = code.trim();
    if (!norm) return;
    const bc = norm.toLowerCase();
    const local = items.find(i =>
      (i.barcode ?? '').toLowerCase() === bc
      || (i.sku ?? '').toLowerCase() === bc,
    );
    if (local) {
      onItemTap(local);
      setSearch('');
      return;
    }
    try {
      const remote = await itemsApi.getByBarcode(norm);
      // v-quick-items — a Quick Item sells from the mobile Quick Order
      // only (the loaded catalogue already leaves them out).
      if (remote.quick) { toast.error(`${remote.name} is a Quick Item — sold from Quick Order only.`); return; }
      onItemTap(remote);
      setSearch('');
    } catch {
      // v-pos-search-silent-miss — no toast on a search miss. The
      // "No items match your search." empty-state in the grid is
      // already the cashier's signal; a red toast for a
      // typo-in-progress felt punitive.
    }
  };

  /** Commit a modifier-configured selection. v-pos-line-options — the
   *  same item with the same options (note string) and price adds to
   *  that line; other options make a row of their own, so Ice Latte ·
   *  Sugar 30% and Ice Latte · Sugar 0% are listed separately. */
  const addItemWithModifiers = (it: itemsApi.Item, priceDelta: number, noteText: string) => {
    // v-pos-cart-currency — base + options are in the item's currency;
    // the line is in the cart's. No rate: refused (see addItem).
    const unitPrice = priceInCart(it.unitPrice + priceDelta, it.currency, cartCurrency, cartRates);
    if (unitPrice == null) { toast.error(NO_ITEM_RATE); return; }
    if (paidSnapshot) setPaidSnapshot(null);
    if (paidClearTimerRef.current) {
      clearTimeout(paidClearTimerRef.current);
      paidClearTimerRef.current = null;
    }
    if (!currentOrder) setCartCurrencyLock(l => l ?? cartCurrency);
    const notes = noteText.length ? noteText : null;
    const sameLine = (l: PosOrderItem) =>
      l.stockItemId === it.id && (l.notes ?? null) === notes && l.unitPrice === unitPrice;
    const mergeAt = cart.findIndex(sameLine);
    setAdded(a => ({ n: a.n + 1, line: mergeAt >= 0 ? mergeAt : cart.length, name: it.name, at: Date.now() }));
    setCart(prev => {
      const at = prev.findIndex(sameLine);
      if (at >= 0) {
        const next = [...prev];
        next[at] = { ...next[at], quantity: next[at].quantity + 1 };
        return recomputeLines(next);
      }
      return recomputeLines([
        ...prev,
        {
          id: null, stockItemId: it.id, itemId: null, name: it.name,
          quantity: 1, unit: it.unit ?? null,
          unitPrice,
          lineTotal: unitPrice,
          lineNo: prev.length + 1,
          notes,
        },
      ]);
    });
    setModifierTarget(null);
  };

  /** Patch a single cart line — used for inline price edits, note
   *  changes, and any other per-line tweak that isn't qty. */
  const patchLine = (idx: number, patch: Partial<PosOrderItem>) => {
    setCart(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return recomputeLines(next);
    });
  };

  const setLineQty = (idx: number, qty: number) => {
    if (qty <= 0) { removeLine(idx); return; }
    setCart(prev => {
      const line = prev[idx];
      const cap = stockCapFor(line?.stockItemId);
      // Cap the target line's qty at the stock cap minus whatever
      // sibling lines of the same SKU already reserve. If the
      // requested value exceeds that, clamp it and toast so the
      // cashier sees why the number they typed didn't stick.
      let effective = qty;
      if (Number.isFinite(cap)) {
        const others = cartQtyForItem(prev, line?.stockItemId, idx);
        const remaining = Math.max(0, cap - others);
        if (qty > remaining) {
          effective = remaining;
          const it = items.find(x => x.id === line?.stockItemId);
          toast.error(`Only ${cap} ${it?.unit ?? 'unit'}${cap === 1 ? '' : 's'} of "${it?.name ?? 'this item'}" in stock — capped at ${remaining}.`);
        }
      }
      const next = [...prev];
      next[idx] = { ...next[idx], quantity: effective };
      return recomputeLines(next);
    });
  };

  const removeLine = (idx: number) => setCart(prev => recomputeLines(prev.filter((_, i) => i !== idx)));

  const recomputeLines = (lines: PosOrderItem[]): PosOrderItem[] =>
    lines.map((l, i) => ({ ...l, lineTotal: l.quantity * l.unitPrice, lineNo: i + 1 }));

  const newSale = () => {
    setCart([]); setCurrentOrder(null); setCartCurrencyLock(null); setCustomerId(null);
    setDiscountType('amount'); setDiscountValue(0); setLoyaltyDiscount(0); setTaxType(null); setNotes('');
    clearPanelRewards();
    clearPromotions();
    // Intentionally don't reset paidSnapshot here — checkout calls
    // newSale() right after setting the splash and we want the
    // customer screen to keep showing "Thank you" until the cashier
    // either starts a new ticket (addItem clears it) or hits the
    // top-right New Sale button (which clears explicitly).
  };

  /* ----- save draft / checkout ----- */
  const buildRequest = (): posApi.PosOrderRequest => ({
    // v-pos-cart-currency — the lines are priced in the cart currency.
    customerId, currency: cartCurrency,
    // Snapshot the tenant's POS-scope rate (V141) onto the order so a
    // future rate change doesn't rewrite the receipt's KHR total. A won
    // sale saves the company's won rate instead (orderRate).
    exchangeRate: orderRate(cartCurrency),
    // Honour the Display toggles when persisting — a hidden Discount /
    // Tax / Notes field must not silently apply.
    discountType: posSettings.showDiscount ? discountType : 'amount',
    discountValue: effectiveDiscountValue,
    taxType: effectiveTaxType,
    notes: posSettings.showNotes ? (notes || null) : null,
    items: cart.map(l => ({
      stockItemId: l.stockItemId, itemId: l.itemId, name: l.name,
      quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice,
      // V134 — per-line modifier note.
      notes: l.notes,
    })),
  });

  // Save = POST /pos/orders (pos:create) or PUT (pos:update); Checkout
  // saves first, then POST …/checkout (pos:update); void = pos:delete.
  const canSaveOrder = currentOrder ? canUpdate('pos') : canCreate('pos');
  // v-pos-add-customer — same rule as POST /customers (customer, encounter or
  // enrollment create); without it neither the + button nor the picker's
  // "Add …" row shows.
  const canAddCustomer = canCreate('customer') || canCreate('encounter') || canCreate('enrollment');
  const canCheckout = canSaveOrder && canUpdate('pos');

  /** v-pos-total-row — the cart's quantity per unit: "3 × pcs · 1 × cup". */
  const cartUnits = useMemo(() => {
    const byUnit = new Map<string, number>();
    for (const l of cart) {
      const u = (l.unit || 'pcs').trim() || 'pcs';
      byUnit.set(u, (byUnit.get(u) ?? 0) + (Number(l.quantity) || 0));
    }
    return [...byUnit.entries()]
      .filter(([, n]) => n > 0)
      .map(([u, n]) => `${Number.isInteger(n) ? n : Number(n.toFixed(2))} × ${u}`)
      .join(' · ');
  }, [cart]);

  const saveDraft = async (): Promise<PosOrder | null> => {
    if (cart.length === 0) {
      toast.error('Add at least one item before saving.');
      return null;
    }
    setSaving(true);
    try {
      const saved = currentOrder
        ? await posApi.update(currentOrder.id, buildRequest())
        : await posApi.create(buildRequest());
      setCurrentOrder(saved);
      // Refresh the parked list so the resume drawer shows the latest.
      setOpenOrders(prev => {
        const others = prev.filter(o => o.id !== saved.id);
        return saved.status === 'open' ? [saved, ...others] : others;
      });
      toast.success(`Saved ${saved.queueNo}`);
      return saved;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const onCheckoutSubmit = async (method: PosPaymentMethod, received: number, spinCouponCode?: string): Promise<boolean> => {
    // Persist the cart first if it isn't already saved — the checkout
    // endpoint needs a real ticket to flip.
    let order = currentOrder;
    if (!order) order = await saveDraft();
    else if (saving) return false; // mid-save guard
    else order = await saveDraft(); // re-save in case the cart edited since last save
    if (!order) return false;
    setSaving(true);
    try {
      const checked = await posApi.checkout(order.id, { invoiceKind, paymentMethod: method, paymentReceived: received, spinCouponCode });
      // V360 — the server marked the coupon used together with the sale.
      if (spinCouponCode) toast.success(`Coupon ${spinCouponCode} marked as used`);
      // v-loyalty-mvp — fire the earn hook against the just-paid
      // invoice. AWAITED (not fire-and-forget) so the dialog can
      // chain a burn against the freshly-elevated balance (see
      // v-loyalty-projected-redeem). A loyalty hiccup still never
      // blocks the sale — errors are swallowed inline.
      if (checked.invoiceId && checked.customerId) {
        try {
          const summary: EarnSummary = await loyaltyPos.earn(checked.invoiceId);
          for (const l of summary.lines) {
            const parts: string[] = [];
            if (l.pointsEarned > 0) parts.push(`+${l.pointsEarned} pts`);
            if (l.stampsEarned > 0) parts.push(`+${l.stampsEarned} stamp${l.stampsEarned === 1 ? '' : 's'}`);
            if (l.note) parts.push(l.note);
            if (parts.length) toast.success(`${l.programName}: ${parts.join(' · ')}`);
          }
        } catch { /* silent — loyalty never blocks checkout */ }
      }
      // Burn the rewards applied from the cart's LoyaltyPanel now that
      // the sale is paid (deferred, same as the checkout dialog's ticks).
      const pendingPanel = panelRewardsRef.current;
      const burnCustomer = checked.customerId ?? pendingPanel.customerId;
      if (burnCustomer && pendingPanel.entries.size > 0) {
        for (const [programId, entry] of pendingPanel.entries.entries()) {
          try {
            await loyaltyPos.applyReward(burnCustomer, programId, { discountAmount: entry.delta });
          } catch (e) {
            toast.error(`Loyalty apply failed on "${entry.programName}": ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        clearPanelRewards();
      }
      // v-marketing-promotion — write the redemptions now that the sale
      // is paid. A failure here is reported but never undoes anything:
      // the goods are handed over and the invoice is settled, so the
      // worst case is a campaign counter that reads one use light.
      const pendingPromos = appliedPromosRef.current;
      if (pendingPromos.size > 0) {
        try {
          await promotionsPos.redeem({
            uses: [...pendingPromos.entries()].map(([promotionId, e]) => ({
              promotionId,
              // Back to dollars — the ledger is kept in one currency.
              discountAmount: priceInCart(e.amount, cartCurrency, 'USD', cartRates) ?? 0,
            })),
            customerId: checked.customerId ?? customerId,
            invoiceId: checked.invoiceId ?? null,
            posOrderId: checked.id,
            code: promoCode.trim() || null,
          });
        } catch (e) {
          toast.error(`Promotion could not be recorded: ${e instanceof Error ? e.message : String(e)}`);
        }
        clearPromotions();
      }
      setOpenOrders(prev => prev.filter(o => o.id !== checked.id));
      // V165 — the just-paid order enters the kitchen pipeline at
      // 'requested'. Prepend it so the Active Orders drawer reflects
      // the new ticket without waiting for the polling tick.
      //
      // V273 — when the tenant has disabled the cooking-progress
      // pipeline, skip enrolling into activeOrders entirely and
      // advance the fulfilment status straight to 'done' on the
      // backend. Failure is swallowed (best-effort) — the invoice is
      // already paid regardless of the pipeline flip.
      if (posSettings.posShowCookingProgress) {
        setActiveOrders(prev => [checked, ...prev.filter(o => o.id !== checked.id)]);
      } else {
        posApi.setFulfillmentStatus(checked.id, 'done').catch(() => {
          // Non-fatal — the order still shows as paid on receipts.
        });
      }
      setReceipt(checked);
      setCheckoutOpen(false);
      // Latch the paid splash on the customer display. The splash
      // auto-dismisses after PAID_SPLASH_MS so the screen rolls back
      // to ads / Welcome without the cashier having to click New
      // Sale on busy counters. Cashier-side addItem / New Sale still
      // clear early — the timer is just the floor.
      // v-pos-pay-later — nothing was paid: no "Paid" splash on the
      // customer display, just the cashier's note.
      if (method === 'later') {
        toast.success(`Pay later · invoice in Progress${checked.customerName ? ` · ${checked.customerName}` : ''}`);
        newSale();
        return true;
      }
      setPaidCurrency(posCurrencyOf(checked.currency));
      setPaidSnapshot({
        total: checked.total,
        method: checked.paymentMethod ?? method,
        change: checked.paymentChange ?? 0,
        queueNo: `#${String(checked.queueSeq).padStart(3, '0')}`,
      });
      if (paidClearTimerRef.current) clearTimeout(paidClearTimerRef.current);
      paidClearTimerRef.current = setTimeout(() => {
        setPaidSnapshot(null);
        paidClearTimerRef.current = null;
      }, PAID_SPLASH_MS);
      newSale();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Checkout failed');
      return false;
    } finally {
      setSaving(false);
    }
  };

  /**
   * v-pos-cart-pay-later — Pay later straight from the cart: the sale is
   * saved unpaid (invoice in Progress) without the Checkout dialog. Someone
   * has to owe it, so with no customer the "Who will pay later?" picker
   * opens first; picking one saves the sale. The Checkout dialog keeps its
   * own Pay later, which asks the same way.
   */
  const [laterPickOpen, setLaterPickOpen] = useState(false);
  const [laterPending, setLaterPending] = useState(false);
  const payLater = () => {
    if (cart.length === 0 || saving) return;
    if (!customerId) { setLaterPickOpen(true); return; }
    setMobileCartOpen(false);
    void onCheckoutSubmit('later', 0);
  };
  // After a pick, run once the new customer is in state (buildRequest reads it).
  useEffect(() => {
    if (!laterPending || !customerId) return;
    setLaterPending(false);
    setMobileCartOpen(false);
    void onCheckoutSubmit('later', 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laterPending, customerId]);

  /** V165 — bump a paid order to a new kitchen state. Optimistic
   *  update + reconcile from server response so the UI doesn't lag
   *  the click. A 'done' move drops the row from the active list. */
  const advanceFulfillment = async (id: string, next: posApi.PosFulfillmentStatus) => {
    // v-kds-recent-top — stamped now, so the card moves to the top at once.
    setActiveOrders(prev => prev.map(o => o.id === id ? { ...o, fulfillmentStatus: next, updatedAt: new Date().toISOString() } : o));
    try {
      const updated = await posApi.setFulfillmentStatus(id, next);
      setActiveOrders(prev => {
        const without = prev.filter(o => o.id !== updated.id);
        return updated.fulfillmentStatus === 'done' ? without : [updated, ...without];
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Status update failed');
      // Reconcile by refetching — the optimistic write may be stale.
      posApi.listActiveFulfillment().then(setActiveOrders).catch(() => { /* ignore */ });
    }
  };

  // Light polling so a second cashier / kitchen tablet sees fresh
  // status without manual refresh. 15 s strikes a balance between
  // responsiveness and noise; tick pauses while the drawer is closed
  // to keep idle-page traffic to zero.
  useEffect(() => {
    if (!activeDrawerOpen) return;
    const t = setInterval(() => {
      posApi.listActiveFulfillment().then(setActiveOrders).catch(() => { /* swallow */ });
    }, 15_000);
    return () => clearInterval(t);
  }, [activeDrawerOpen]);

  const resumeOrder = async (o: PosOrder) => {
    clearPanelRewards();
    clearPromotions();
    // v-pos-cart-currency — the ticket keeps its own currency (its lines
    // are already in it); cartCurrency now follows currentOrder.
    setCartCurrencyLock(null);
    setCurrentOrder(o);
    setCart(o.items.map(i => ({ ...i })));
    setCustomerId(o.customerId);
    setDiscountType(o.discountType);
    setDiscountValue(o.discountValue);
    // With the Discount row hidden, a saved discount can only have come
    // from a loyalty reward (the manual one is dropped on save).
    setLoyaltyDiscount(!posSettings.showDiscount && o.discountType === 'amount' ? Number(o.discountValue) || 0 : 0);
    setTaxType(o.taxType);
    setNotes(o.notes ?? '');
    setDrawerOpen(false);
    // Two-frame pulse on the queueNo badge — pop up briefly then
    // settle. Pair with the drawer row's fly-right exit for a
    // "ticket dropped into cart" feel.
    setCartJustLoaded(true);
    window.setTimeout(() => setCartJustLoaded(false), 450);
  };

  /** Discard-target state for the AlertDialog confirmation. Setting
   *  this triggers the dialog; the actual void runs on confirmDiscard.
   *  Kept as the whole PosOrder so the dialog can render the queueNo. */
  const [discardTarget, setDiscardTarget] = useState<PosOrder | null>(null);
  /** Reason typed into the confirm dialog. Cleared each time the
   *  dialog opens so a previous reason doesn't leak onto the next
   *  removal. Backend stores this on pos_orders.voided_reason and
   *  attaches it to the fan-out admin notification. */
  const [discardReason, setDiscardReason] = useState('');
  const discardOrder = (o: PosOrder) => { setDiscardReason(''); setDiscardTarget(o); };
  const confirmDiscard = async () => {
    const o = discardTarget;
    if (!o) return;
    const reason = discardReason.trim();
    setDiscardTarget(null);
    try {
      await posApi.voidOrder(o.id, reason || undefined);
      setOpenOrders(prev => prev.filter(x => x.id !== o.id));
      // If the operator was actively editing the ticket being
      // discarded, clear the cart back to a fresh state so the next
      // sale doesn't accidentally re-save the voided cart.
      if (currentOrder?.id === o.id) {
        setCurrentOrder(null);
        setCartCurrencyLock(null);
        setCart([]);
      }
      toast.success(`Removed ${o.queueNo}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to remove ticket.');
    }
  };

  // v-pos-added-signal — the floating cart buttons flash green and pop
  // on every add (whichever one is on screen). Above the gate states:
  // hooks must run on every render, the loading one included.
  const mobileFabRef = useRef<HTMLButtonElement>(null);
  const deskFabRef = useRef<HTMLButtonElement>(null);
  useAddedPulse(mobileFabRef, added.n, added.at, 'button');
  useAddedPulse(deskFabRef, added.n, added.at, 'button');

  /* ----- gate states ----- */
  if (loading) {
    // v-skeleton-loading — render placeholder tiles that match the
    // real PosItemCard layout (square image + name + price row) so
    // the operator sees the page shape immediately instead of a
    // centered spinner. 12 tiles cover a typical 4-col × 3-row viewport.
    return (
      <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 3xl:grid-cols-5 gap-3 p-3">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="rounded-lg border bg-white overflow-hidden">
            <Skeleton className="aspect-square w-full rounded-none" />
            <div className="p-2 space-y-2">
              <Skeleton className="h-3.5 w-4/5" />
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-14" />
                <Skeleton className="h-3 w-8" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (usageOk === false) {
    return (
      <div className="p-6">
        <div className="max-w-md rounded-md border bg-amber-50 border-amber-200 p-4 text-sm text-amber-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold"><AlertCircle className="h-4 w-4" /> POS items not enabled</div>
          <p>The POS items grid is off for this tenant. Open <b>Items → Settings</b> and turn on the <b>POS</b> toggle to make stock items available for counter checkout.</p>
        </div>
      </div>
    );
  }

  /* ----- main UI ----- */
  // v-item-category-free-text (V269) — categories are free-text.
  // v-shared-category-chips — chip derivation moved to
  // utils/categoryChips so POS and the Public Shop page share the
  // same ordering / normalisation / label lookup. Only `normalCat`
  // stays imported here because the OOS-hide filter below needs it
  // to compare item.category against the current chip key. Chip
  // labels come from `catLabel` at the render site (see the strip
  // below in this component).
  // (filteredItems is computed and memoised near the top of this
  //  component — see v-pos-scroll-smooth.)
  // V149 — warehouse counts drive the chip labels ("A (7)"). Only
  // computed / rendered when the tenant has 2+ warehouses; a single-
  // warehouse tenant sees no filter chips at all.
  //
  // Plain compute (not useMemo) — this block sits AFTER the early-
  // return guards at the top of the component, and adding a hook here
  // shifts the hook count between renders (loading branch: N; loaded
  // branch: N+1) → "Rendered more hooks than during the previous
  // render". Cost is trivial: capped at 200 items by the POS fetch.
  const showWarehouseFilter = warehouses.length >= 2;
  // v-pos-chip-counts-search — chip counts reflect the current search
  // + warehouse filters so "Drinks (3)" drops to "Drinks (0)" when the
  // operator types a query that matches nothing. Previously counts
  // came off the full sellable set and were misleading.
  //
  // Each dimension's counts EXCLUDE its own filter so its chip label
  // stays sticky when selected:
  //  • categoryCounts respect search + warehouse, ignore categoryFilter
  //  • warehouseCounts respect search + category, ignore warehouseFilter
  const searchLower = search.trim().toLowerCase();
  const matchesSearch = (i: itemsApi.Item) =>
    !searchLower
    || i.name.toLowerCase().includes(searchLower)
    || (i.sku ?? '').toLowerCase().includes(searchLower)
    || (i.barcode ?? '').toLowerCase().includes(searchLower);

  // Plain sellable — still needed by the SearchWithSuggestions
  // dropdown so typeahead can suggest items the operator hasn't
  // narrowed yet.
  const sellable = items.filter(itemsApi.isItemSellable);
  // v-promotion-items-in-pos — the campaign filter narrows the grid, so
  // the chip counts have to narrow with it; "All (2)" over a single tile
  // is the kind of small lie that makes an operator distrust the rest.
  const inPromoFilter = (i: itemsApi.Item) =>
    !promoFilter
    || promoFilter.itemIds.includes(i.id)
    || promoFilter.categories.includes(normalCat(i.category));
  const sellableSearched = sellable.filter(i => matchesSearch(i) && inPromoFilter(i));

  // v-perf-memo-pos — id → item lookup used by the cart-row image
  // resolver below. Building the map once per render (O(N)) beats
  // items.find() per cart row per render (O(N × M)). Not useMemo
  // because the plain-compute rationale for the sellable filters
  // above (hook count parity across early-return branches) applies
  // equally here — the map lives after the loading-guard early
  // return, so a hook here would shift the count between renders.
  const itemsById = new Map<string, itemsApi.Item>();
  for (const i of items) itemsById.set(i.id, i);

  const warehouseCounts = new Map<string, number>();
  {
    // Warehouse counts — apply search + category, drop warehouseFilter
    // itself so operators still see the other warehouses' totals.
    const base = sellableSearched.filter(i =>
      categoryFilter === 'all' || normalCat(i.category) === categoryFilter,
    );
    warehouseCounts.set('', base.length);
    for (const it of base) {
      if (!it.warehouseId) continue;
      warehouseCounts.set(it.warehouseId, (warehouseCounts.get(it.warehouseId) ?? 0) + 1);
    }
  }

  // Category chips + counts — shared derivation with the Public
  // Shop page (utils/categoryChips.ts). Same ordering / normalisation
  // so a tenant that customises "Pin" or "Hairpin" sees the same
  // strip in both surfaces. Feeds off sellableSearched + warehouse
  // filter so counts respect both dimensions.
  const categoryChipBase = sellableSearched.filter(i =>
    !warehouseFilter || (i.warehouseId ?? '') === warehouseFilter,
  );
  const { chipKeys, counts: categoryCounts } = deriveCategoryChips(categoryChipBase, categoryOrder);

  // Cart panel JSX — rendered inside the desktop aside AND inside the
  // mobile bottom Sheet, so both surfaces stay in sync without a
  // duplicated JSX tree. Kept as a plain variable (not a memo) because
  // the closures already track every state slice it reads.
  const cartQty = cart.reduce((n, l) => n + l.quantity, 0);
  // Read at render: true only on the renders an add itself causes, so
  // the "+1" and the spoken line never replay when something remounts.
  const addedFresh = added.n > 0 && Date.now() - added.at < ADDED_FRESH_MS;

  const cartBody = (
    <>
      <div className={`p-3 border-b bg-white shrink-0${toolbarFolded ? ' pt-8' : ''}`}>
        <div className="flex items-center gap-1.5">
        {/* v-pos-customer-searchable — search-as-you-type customer
            picker with an inline "+ Create '<name>'" item that
            opens a Name + Phone dialog. Replaces the plain Select
            so a busy cashier can add a walk-in-turned-repeat in
            one flow without navigating away. */}
        <SearchablePicker
          className={`h-8 flex-1 min-w-0${cart.length > 0 ? ' border-emerald-500 pos-attn-ring' : ''}`}
          placeholder="Walk-in"
          searchPlaceholder="Search name / phone…"
          emptyResultsLabel={canAddCustomer ? 'No customer matches — type a name to create.' : 'No customer matches.'}
          allowClear={false}
          value={customerId ?? '__walkin'}
          onChange={v => setCustomerId(v === '__walkin' ? null : v)}
          onCreate={canAddCustomer ? async (name) => {
            // Open the Name+Phone dialog and wait for the operator
            // to fill in phone. Resolves with the picker option
            // when the create succeeds; rejects on Cancel so the
            // picker stays open without a spurious selection.
            return new Promise<{ value: string; label: string; secondary?: string }>((resolve, reject) => {
              pendingCustomerCreateRef.current = { resolve, reject };
              setNewCustomerName(name);
              setNewCustomerPhone('');
              setNewCustomerOpen(true);
            });
          } : undefined}
          createLabel={q => `Add "${q}" as a new customer`}
          options={[
            { value: '__walkin', label: 'Walk-in' },
            ...customers
              .filter(c => (c.name ?? '').trim().toLowerCase() !== 'walk-in')
              .map(c => {
                const bal = loyaltyBalances[c.id];
                // v-pos-customer-searchable — last 4 digits of the
                // phone as a compact identifier suffix so two "John
                // Smith" rows are still distinguishable at a glance.
                // Full phone still searchable (see searchKey below).
                const phone = (c.phone ?? '').trim();
                const phoneTail = phone.length >= 4 ? '••' + phone.slice(-4) : phone || undefined;
                // Reward chips on the RIGHT edge — coloured so pts
                // (blue) and stamps (green) read like the loyalty
                // panel below the cart.
                const trailing = (bal && (bal.currentPoint > 0 || bal.currentStamp > 0)) ? (
                  <span className="inline-flex items-center gap-1">
                    {bal.currentPoint > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700">
                        {bal.currentPoint} pts
                      </span>
                    )}
                    {bal.currentStamp > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700">
                        {bal.currentStamp} stamp{bal.currentStamp === 1 ? '' : 's'}
                      </span>
                    )}
                  </span>
                ) : undefined;
                // Include the FULL phone (not just the tail) so
                // "01234" also matches — the display trims for
                // brevity, search stays permissive.
                const searchKey = `${c.name} ${phone} ${bal?.currentPoint ?? ''} ${bal?.currentStamp ?? ''}`;
                return {
                  value: c.id,
                  label: c.name,
                  secondary: phoneTail,
                  trailing,
                  searchKey,
                };
              }),
          ]}
        />
        {/* v-pos-add-customer — a visible way in; the picker's "Add …" row
            only appears once a name is typed. Same Name + Phone dialog. */}
        {canAddCustomer && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 shrink-0"
            title="Add new customer"
            aria-label="Add new customer"
            onClick={() => {
              pendingCustomerCreateRef.current = null;
              setNewCustomerName('');
              setNewCustomerPhone('');
              setNewCustomerOpen(true);
            }}
          >
            <UserPlus className="h-4 w-4" />
          </Button>
        )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {cart.length === 0 ? (
          <div className="text-center text-sm text-gray-400 mt-10 px-4">
            Tap an item to add it to the cart.
          </div>
        ) : (
          // v-pos-cart-cards — each line a card on the grey panel.
          <ul className="space-y-2 p-2">
            {cart.map((l, idx) => {
              // Per-line stock cap so the +/- controls can grey out
              // once the merged sum (this line + siblings for the
              // same SKU) hits the stock quantity. Infinity for
              // non-deduction items → no cap enforced.
              const cap = stockCapFor(l.stockItemId);
              const otherLinesTotal = cartQtyForItem(cart, l.stockItemId, idx);
              const maxQty = Number.isFinite(cap)
                ? Math.max(0, cap - otherLinesTotal)
                : Infinity;
              return (
                <CartLineRow
                  key={idx}
                  flash={added.line === idx ? added.n : 0}
                  flashAt={added.at}
                  line={l}
                  imageUrl={(l.stockItemId && resolveAssetUrl(itemsApi.tileImageOf(itemsById.get(l.stockItemId) ?? {}))) || null}
                  promo={(() => {
                    // v-promotion-after-the-name — the same campaign the
                    // tile wore, repeated on the row it became. Resolved
                    // from the catalogue item, so an ad-hoc line (no
                    // stock item behind it) simply carries none.
                    const src = l.stockItemId ? itemsById.get(l.stockItemId) : undefined;
                    const o = src ? shelfOfferFor(promoShelf, src) : null;
                    return o ? shelfOfferText(o) : undefined;
                  })()}
                  currency={cartCurrency}
                  maxQty={maxQty}
                  onQty={n => setLineQty(idx, n)}
                  onRemove={() => removeLine(idx)}
                  onPatch={patch => patchLine(idx, patch)}
                />
              );
            })}
          </ul>
        )}
      </div>

      <LoyaltyPanel
        state={loyaltyState}
        appliedProgramIds={new Set(panelRewards.entries.keys())}
        onApplyReward={(programId, discount, programName) => {
          if (!customerId) return;
          const cur = panelRewardsRef.current;
          const entries = new Map(cur.customerId === customerId ? cur.entries : []);
          const existing = entries.get(programId);
          // v-single-currency-tenants — a reward's amount is in dollars;
          // the cart's discount is in the cart's currency.
          const delta = existing ? existing.delta : priceInCart(Number(discount), 'USD', cartCurrency, cartRates);
          if (delta == null) { toast.error(NO_DOLLAR_RATE); return; }
          if (existing) {
            // Second click = undo. Nothing was burned, so just take the
            // discount back off.
            entries.delete(programId);
            setDiscountValue(v => Math.max(0, Number(v) - existing.delta));
            setLoyaltyDiscount(v => Math.max(0, v - existing.delta));
          } else {
            // Move the reward into the cart's own discount slot so
            // Total reflects it. Points are burned only after payment.
            entries.set(programId, { delta, programName });
            setDiscountType('amount');
            setDiscountValue(v => Number(v) + delta);
            setLoyaltyDiscount(v => v + delta);
            toast.success(`Applied ${formatCurrencyAmount(delta, cartCurrency)} loyalty discount — redeemed when payment is confirmed.`);
          }
          const next = { customerId, entries };
          panelRewardsRef.current = next;
          setPanelRewards(next);
        }}
      />

      {footerFolded ? (
        // v-pos-cart-footer-fold — folded: one bar, tap to bring it back.
        <button
          type="button"
          onClick={() => setFooterFolded(false)}
          title="Show total and checkout"
          aria-label="Show total and checkout"
          className="shrink-0 border-t bg-white px-3 h-10 flex items-center justify-between gap-2 hover:bg-gray-50"
        >
          <span className="min-w-0 truncate text-xs text-gray-500">
            <span className="font-semibold">Total</span>
            {cartUnits && <span className="ml-1.5 tabular-nums">· {cartUnits}</span>}
          </span>
          <span className="shrink-0 inline-flex items-center gap-1.5">
            <span className="text-sm font-bold tabular-nums text-red-600">{formatCurrencyAmount(total, cartCurrency)}</span>
            {/* Something to check out: the arrow turns green and bounces as a
                signal; an empty cart keeps it grey and still. */}
            <ChevronsUp className={`h-4 w-4 ${cart.length > 0 ? 'text-emerald-600 motion-safe:animate-bounce' : 'text-gray-400'}`} />
          </span>
        </button>
      ) : (
      <div className="relative border-t bg-white p-3 space-y-2 text-sm shrink-0">
        {/* v-pos-cart-footer-fold — fold this section down. */}
        <button
          type="button"
          onClick={() => setFooterFolded(true)}
          title="Hide total and checkout"
          aria-label="Hide total and checkout"
          className="absolute -top-3 left-1/2 -translate-x-1/2 z-10 h-6 w-10 rounded-full bg-white border border-gray-200 shadow-sm text-gray-500 hover:text-emerald-700 hover:border-emerald-300 flex items-center justify-center"
        >
          <ChevronsDown className="h-3.5 w-3.5" />
        </button>
        {/* v-promotion-total-after-discount — the button shows what is
            owed; on its own that is a number with no story. A cart of
            $16 that charges $14.40 has to say where the $1.60 went, or
            the cashier cannot answer the customer who asks. Shown only
            when there is something to explain, so a plain sale keeps
            the footer it had. */}
        {(discountAmount > 0 || taxAmount > 0) && (
          <div className="space-y-0.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-500">Subtotal</span>
              <span className="tabular-nums text-gray-700">{formatCurrencyAmount(subtotal, cartCurrency)}</span>
            </div>
            {promoPart > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-pink-700 inline-flex items-center gap-1">
                  <BadgePercent className="h-3 w-3 shrink-0" />
                  {promoLabel}
                </span>
                <span className="shrink-0 tabular-nums text-pink-700">−{formatCurrencyAmount(promoPart, cartCurrency)}</span>
              </div>
            )}
            {loyaltyPart > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-purple-700 inline-flex items-center gap-1">
                  <Gift className="h-3 w-3 shrink-0" />
                  Loyalty reward
                </span>
                <span className="shrink-0 tabular-nums text-purple-700">−{formatCurrencyAmount(loyaltyPart, cartCurrency)}</span>
              </div>
            )}
            {manualPart > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Discount</span>
                <span className="tabular-nums text-rose-700">−{formatCurrencyAmount(manualPart, cartCurrency)}</span>
              </div>
            )}
            {discountAmount > 0 && (
              <div className="flex items-center justify-between gap-2 font-semibold text-gray-700">
                <span>Total after discount</span>
                <span className="tabular-nums">{formatCurrencyAmount(taxable, cartCurrency)}</span>
              </div>
            )}
            {taxAmount > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Tax{invoiceKind === 'tax' ? ' (VAT 10%)' : ''}</span>
                <span className="tabular-nums text-gray-700">{formatCurrencyAmount(taxAmount, cartCurrency)}</span>
              </div>
            )}
          </div>
        )}

        {/* v-pos-total-row — "Total" and the items (number × unit, per unit)
            at 12px; the amount in red. v-pos-checkout-total — with a
            Checkout button the amount rides on it instead, so this row only
            shows for someone who cannot check out. */}
        {!canCheckout && (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 text-xs text-gray-500">
            <span className="font-semibold">Total</span>
            {cartUnits && <span className="ml-1.5 tabular-nums" title="Items in the cart">· {cartUnits}</span>}
          </div>
          <span className="shrink-0 text-lg font-bold tabular-nums text-red-600">{formatCurrencyAmount(total, cartCurrency)}</span>
        </div>
        )}

        {/* v-pos-cart-pay-later — two rows: three buttons in one ran past a
            narrow cart panel. Secondary pair on top, Checkout full width. */}
        <div className="flex gap-2 pt-1">
          {canSaveOrder && (
            <Button variant="outline" className="flex-1 min-w-0" onClick={saveDraft} disabled={saving || cart.length === 0}>
              {saving && !checkoutOpen ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <FileText className="h-4 w-4 mr-1.5" />}
              Draft
            </Button>
          )}
          {canCheckout && (
            <Button variant="outline" className="flex-1 min-w-0 text-blue-700 border-blue-200 hover:bg-blue-50" onClick={payLater} disabled={saving || cart.length === 0}>
              <Clock className="h-4 w-4 mr-1.5" />
              Pay later
            </Button>
          )}
        </div>
        {canCheckout && (
          <div className="flex">
            <Button
              className="relative flex-1 min-w-0 bg-emerald-600 hover:bg-emerald-700"
              onClick={() => { setMobileCartOpen(false); setCheckoutOpen(true); }}
              disabled={cart.length === 0}
            >
              <CreditCard className="h-4 w-4 mr-1.5" />
              Pay now
              {/* v-pos-checkout-total — the amount, no label, at the right end. */}
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-base font-bold tabular-nums" data-pos-checkout-total>
                {formatCurrencyAmount(total, cartCurrency)}
              </span>
            </Button>
          </div>
        )}
      </div>
      )}
    </>
  );

  return (
    // h-full sizes POS to the Layout main's content area (which already
    // has a bounded height from the parent flex column). No 100vh math
    // and no negative margin — those triggered main's overflow-y-auto.
    // The inner flex-1 panels with min-h-0 carry the two scrollable
    // regions (items grid + cart rows).
    // v-pos-compact-type — pos-compact: 14px text reads 12px on this page
    // (src/styles/index.css). Dialogs portal out and keep their sizes.
    <div className="pos-compact relative flex flex-col h-full bg-white">
      {/* overflow-x-auto + shrink-0 on both groups: when the viewport
          is narrower than the total button strip (mobile in portrait
          Safari, screenshot from a small-tablet cashier device),
          nothing wraps and nothing clips out of reach — the header
          scrolls horizontally so a finger-swipe brings the trailing
          buttons (Share, drawer, etc.) into view. */}
      {/* v-pos-toolbar-fold — folded, the header is gone and this tab
          (with the parked-ticket count) brings it back. */}
      {toolbarFolded && (
        <button
          type="button"
          onClick={() => setToolbarFolded(false)}
          title="Show POS header"
          aria-label="Show POS header"
          className="absolute top-0 right-4 z-20 h-6 px-2.5 inline-flex items-center gap-1 rounded-b-lg border border-t-0 border-gray-200 bg-white text-gray-600 shadow-sm hover:text-emerald-700"
        >
          <ChevronsDown className="h-3.5 w-3.5" />
          <span className="text-xs font-medium">POS</span>
          {openOrders.length > 0 && (
            <span className="min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold leading-4 text-center">{openOrders.length}</span>
          )}
        </button>
      )}
      <header
        aria-hidden={toolbarFolded}
        className={`flex items-center justify-between gap-2 px-4 bg-white shrink-0 overflow-x-auto transition-all duration-300 ease-out ${
          toolbarFolded ? 'max-h-0 py-0 border-b-0 opacity-0 overflow-hidden pointer-events-none' : 'max-h-24 py-3 border-b opacity-100'
        }`}
      >
        <div className="flex items-center gap-2 shrink-0">
          {/* The common page title size (text-3xl bold), as on every page. */}
          <ShoppingCart className="h-7 w-7 text-emerald-600" />
          <h1 className="text-2xl font-bold">POS</h1>
          {/* Gear icon — opens the POS-scope AccountingSettingsDialog
              where the cashier can toggle PAID stamp, auto-print, SKU
              prefix, paper size, and the printed shop name. */}
          {/* Settings save is PUT /pos/settings → pos:update. */}
          {canUpdate('pos') && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setSettingsOpen(true)}
              className="h-7 w-7 text-gray-500 hover:text-gray-700"
              aria-label="POS settings"
              title="POS settings"
            >
              <SettingsIcon className="h-4 w-4" />
            </Button>
          )}
          {currentOrder && (
            <span
              className={`ml-2 text-sm tabular-nums px-2 py-0.5 rounded border transition-all duration-300 ease-out ${
                cartJustLoaded
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 scale-125 shadow-sm'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 scale-100'
              }`}
            >
              {currentOrder.queueNo}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* v-pos-toolbar-fold — fold the header up. */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setToolbarFolded(true)}
            title="Hide POS header"
            aria-label="Hide POS header"
            className="shrink-0"
          >
            <ChevronsUp className="h-4 w-4" />
          </Button>
          {/* v-pos-fullscreen — hides browser chrome so the cashier
              gets max screen real estate. Icon-only to keep the top
              strip compact on tablets; tooltip carries the label
              plus the Esc-to-exit hint most POS operators haven't
              met yet. */}
          <Button
            variant="outline"
            size="sm"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Enter fullscreen'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
          {/* Customer-display "mirror screen". Pops out a second
              window the customer can see — cart + total update live
              via BroadcastChannel as the cashier rings up items. */}
          <Button variant="outline" size="sm" onClick={openCustomerDisplay} title="Open customer-facing display">
            <MonitorPlay className="h-4 w-4 mr-1.5" />
            Display
          </Button>
          {/* Cross-device pairing — mints a 5-char code + QR the
              second tablet can scan to subscribe to this POS's live
              cart over SSE. Distinct from the popup-Display above
              because that one works only same-browser. */}
          <Button
            variant={pairedDisplayCode ? 'default' : 'outline'}
            size="sm"
            onClick={() => setPairDisplayOpen(true)}
            title={pairedDisplayCode ? `Paired ${pairedDisplayCode}` : 'Open the camera app on the second tablet and scan this QR. It opens the customer-facing Display tuned to this POS — the cart updates live as you ring up items.'}
          >
            <QrCode className="h-4 w-4 mr-1.5" />
            {pairedDisplayCode ? `Paired ${pairedDisplayCode}` : 'Pair'}
          </Button>
          {/* Share menu — public /shop/{code} link a customer can scan
              or visit to browse the menu read-only. Mints the code on
              first open; rotate is a click in the dialog. */}
          {/* Every call behind Share is pos:view. */}
          {canView('pos') && (
          <Button variant="outline" size="sm" onClick={() => setShareOpen(true)} title="Share public menu link">
            <Share2 className="h-4 w-4 mr-1.5" />
            Share
          </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDrawerOpen(true)}
            title="Click a row to resume the cart."
          >
            <Receipt className="h-4 w-4 mr-1.5" />
            Open Orders ({openOrders.length})
          </Button>
          {/* V165 — paid orders moving through the kitchen pipeline.
              Hidden when no active rows so the toolbar doesn't carry
              dead buttons on slow days. */}
          {posSettings.posShowCookingProgress && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveDrawerOpen(true)}
              title="Paid orders moving through the kitchen — tap an order to advance its status."
              className={activeOrders.length > 0 ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : ''}
            >
              <ClipboardList className="h-4 w-4 mr-1.5" />
              Active Orders ({activeOrders.length})
            </Button>
          )}
          <Button
            variant="outline" size="sm"
            onClick={() => {
              if (paidClearTimerRef.current) {
                clearTimeout(paidClearTimerRef.current);
                paidClearTimerRef.current = null;
              }
              setPaidSnapshot(null);
              newSale();
            }}
            disabled={cart.length === 0 && !currentOrder && !paidSnapshot}
          >
            New Sale
          </Button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 flex-col lg:flex-row">
        {/* ---- Items grid ---- */}
        <section className="flex-1 flex flex-col lg:border-r min-w-0 min-h-0">
          <div className="p-3 border-b bg-white shrink-0">
            {/* v-pos-single-row-filter — search + categories +
                warehouse all live on ONE row now. Search sits between
                the category chips (left, flex-grow) and the warehouse
                dropdown (right) so a cashier's hand stays in one
                horizontal band. Categories still scroll independently
                inside their .chip-row; search + warehouse keep their
                natural widths.
                V142 — category filter pills. "All" is the default;
                tapping a chip narrows the items grid to that bucket.
                V149 — the warehouse dropdown sits on the right,
                gated on the tenant having 2+ warehouses. */}
            {/* @container — the search below collapses by this row's own
                width (v-pos-chip-fit), not the window's. */}
            <div className="@container flex items-center gap-3 min-w-0">
              {/* v-pos-chip-fit — as many category chips as the row holds;
                  the rest fold into "+N more" (it was a fixed 4). The
                  selected chip always stays in view. Empty buckets are
                  hidden unless selected; "All" is always in the list. */}
              {/* v-promotion-items-in-pos — arrived from the Promotions
                  list. The chip is the whole state: it names the campaign
                  holding the grid and its ✕ gives the catalogue back, so
                  a short grid is never a mystery. */}
              {promoFilter && (
                <button
                  type="button"
                  onClick={() => setPromoFilter(null)}
                  title={`Showing only ${promoFilter.name} — tap to show every item`}
                  className="shrink-0 inline-flex items-center gap-1.5 h-8 rounded-full bg-pink-600 pl-3 pr-2 text-xs font-semibold text-white shadow-sm hover:bg-pink-700 transition"
                >
                  <BadgePercent className="h-3.5 w-3.5" />
                  <span className="max-w-[10rem] truncate">{promoFilter.name}</span>
                  <X className="h-3.5 w-3.5 opacity-80" />
                </button>
              )}
              <PosCategoryChips
                keys={chipKeys.filter(key => key === 'all' || categoryFilter === key || (categoryCounts.get(key) ?? 0) > 0)}
                counts={categoryCounts}
                active={categoryFilter}
                onChange={setCategoryFilter}
              />
              {/* v-pos-search-suggestions — typeahead with matched-
                  substring highlighting. Sits between categories and
                  warehouse on the same row; fixed width so it doesn't
                  eat all the horizontal space the chips need. */}
              {/* V302 phase 2 — one search that matches name / SKU /
                  barcode. Enter with a non-empty query resolves via
                  handleScannedCode: local barcode/SKU exact hit
                  wins, else backend lookup. Physical scanners land
                  keystrokes here + tail a newline, so the item drops
                  straight into the cart without a mouse click. */}
              {/* Responsive search — on a row narrower than 24rem (a
                  phone, or a laptop with the sidebar and cart open),
                  collapse to a single icon-button so the category chips
                  + warehouse dropdown keep their space. Icon-only
                  carries a tooltip (feedback_icon_after_title_tooltip).
                  Tapping the icon expands into the full input with
                  autoFocus; blur-with-empty and Escape collapse back.
                  On a wider row the input is always visible. */}
              {!searchExpanded && (
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setSearchExpanded(true)}
                  title="Search items"
                  aria-label="Search items"
                  className="shrink-0 @sm:hidden"
                >
                  <Search className="h-4 w-4" />
                </Button>
              )}
              <div
                className={`shrink-0 w-full @sm:w-56 ${searchExpanded ? '' : 'hidden @sm:block'}`}
              >
                <SearchWithSuggestions
                  value={search}
                  onChange={setSearch}
                  onEnter={barcodeFeatureOn ? handleScannedCode : undefined}
                  autoFocus={searchExpanded}
                  onBlur={() => {
                    // Give any suggestion click 150 ms to land before
                    // we collapse; otherwise the mousedown on a row
                    // fires *after* the blur has already unmounted us.
                    setTimeout(() => {
                      setSearchExpanded(prev => (prev && !search.trim() ? false : prev));
                    }, 150);
                  }}
                  onEscape={() => { setSearch(''); setSearchExpanded(false); }}
                  placeholder={barcodeFeatureOn ? 'Search / scan barcode…' : 'Search items…'}
                  suggestions={sellable.map(i => ({
                    label: i.name,
                    secondary: i.barcode || i.sku || undefined,
                  }))}
                />
              </div>
              {/* Camera-scan button — opens a full-frame video decode
                  dialog. Physical readers don't need this at all; it's
                  the fallback for kiosks / tablets without a wired
                  scanner. Hidden when the barcode feature is off. */}
              {barcodeFeatureOn && (
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setScannerOpen(true)}
                  title="Scan barcode with camera"
                  aria-label="Scan barcode with camera"
                  className="shrink-0"
                >
                  <ScanBarcode className="h-4 w-4" />
                </Button>
              )}
              {showWarehouseFilter && (
                // v-pos-warehouse-dropdown — swapped the chip row for
                // a single Select. Chips were eating horizontal space
                // that the category row + product grid need more; the
                // dropdown collapses to one control that carries the
                // count inline and holds every warehouse (including
                // zero-count ones — the operator picks by name, not
                // by "is it non-empty").
                <div className="shrink-0 pl-3 border-l border-gray-200 flex items-center gap-1.5">
                  <WarehouseIcon
                    className="h-3.5 w-3.5 text-gray-400 shrink-0 cursor-help"
                    aria-label="Choose Warehouse"
                  >
                    <title>Choose Warehouse</title>
                  </WarehouseIcon>
                  <Select
                    value={warehouseFilter === '' ? '__all' : warehouseFilter}
                    onValueChange={(v) => setWarehouseFilter(v === '__all' ? '' : v)}
                  >
                    <SelectTrigger className="h-8 w-44 text-xs" aria-label="Filter by warehouse">
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all">
                        All ({warehouseCounts.get('') ?? 0})
                      </SelectItem>
                      {warehouses.map(w => {
                        const count = warehouseCounts.get(w.id) ?? 0;
                        return (
                          <SelectItem key={w.id} value={w.id}>
                            {w.name} ({count})
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3">
            {filteredItems.length === 0 ? (
              <div className="text-sm text-gray-500 text-center mt-8">
                {items.length === 0
                  ? 'No active items. Add items in Stock → Items.'
                  : promoFilter
                    // v-promotion-items-in-pos — the campaign, not the
                    // search, is what emptied the grid; say so, because
                    // the fix is the chip above, not the search box.
                    ? `Nothing on sale here is covered by ${promoFilter.name}.`
                    : 'No items match your search.'}
              </div>
            ) : (
              // v-pos-mobile-drawer — 3-per-row on <sm matches the
              // mobile launcher tile aesthetic; step up progressively.
              // v-pos-grid-xl — 4 up to ~24" (1920px, ~300px tiles); a 5th
              // column from 2400px (27" QHD and up), where 4 would draw
              // ~460px tiles.
              <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 3xl:grid-cols-5 gap-3 pb-24 lg:pb-3">
                {/* v-pos-infinite-scroll — slice the filtered list to
                    the current window so a 200-item tenant paints the
                    first screenful fast. The sentinel below expands
                    the window as the cashier scrolls. */}
                {visibleItems.map(it => (
                  <PosItemCard key={it.id} item={it} currency={cartCurrency} rates={cartRates} onAdd={stableOnItemTap} promos={promoShelf} />
                ))}
                {visibleCount < filteredItems.length && (
                  <div
                    ref={loadMoreRef}
                    className="col-span-full h-10 flex items-center justify-center text-xs text-gray-400"
                  >
                    Loading more…
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* ---- Cart panel ----
            v-pos-mobile-drawer — desktop (lg+) keeps the fixed 380px
            aside on the right. Mobile (<lg) hides the aside entirely;
            the cart opens as a bottom Sheet triggered by the FAB
            rendered outside the flex row. cartBody below is shared
            between the two so we don't fork the JSX.
            v-pos-cart-collapsible — the aside can be folded to a
            narrow rail so the items grid gets more room. Collapsed
            state persists per-user via localStorage. */}
        {/* Only render the aside when NOT collapsed. Collapsed state
            gives the items grid the full width; the operator brings
            the cart back via the floating FAB below (same shape as
            the mobile one, just gated on lg+ and cartCollapsed). */}
        {!cartCollapsed && (
          <aside className="hidden lg:flex w-[400px] xl:w-[440px] 2xl:w-[480px] shrink-0 flex-col bg-gray-50 min-h-0 relative">
            <button
              type="button"
              onClick={() => setCartCollapsed(true)}
              className="absolute top-3 -left-3 z-10 h-6 w-6 rounded-full bg-white border border-gray-200 shadow-sm text-gray-500 hover:text-emerald-700 hover:border-emerald-300 flex items-center justify-center"
              title="Collapse cart"
              aria-label="Collapse cart"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            {cartBody}
          </aside>
        )}
      </div>

      {/* Mobile-only FAB — hidden on lg+. Shows item count + running
          total; tapping opens the cart Sheet from the bottom. */}
      <Button
        type="button"
        ref={mobileFabRef}
        onClick={() => setMobileCartOpen(true)}
        className="lg:hidden fixed bottom-4 right-4 z-30 h-14 rounded-full pl-4 pr-5 shadow-lg bg-emerald-600 hover:bg-emerald-700 text-white"
        aria-label={`View cart, ${cartQty} ${cartQty === 1 ? 'item' : 'items'}`}
      >
        {addedFresh && <span key={added.n} aria-hidden className="pos-cart-plus">+1</span>}
        <ShoppingCart className="h-5 w-5 mr-2" />
        <span className="text-sm font-semibold">
          {cartQty} · {formatCurrencyAmount(total, cartCurrency)}
        </span>
      </Button>

      {/* v-pos-added-signal — what a screen reader hears on each add. */}
      <span className="sr-only" aria-live="polite">
        {addedFresh ? `Added ${added.name}. ${cartQty} in cart.` : ''}
      </span>

      {/* v-pos-cart-collapsible — desktop counterpart of the mobile
          FAB. Same visual shape (bottom-right green pill), but
          clicking it expands the aside back in place rather than
          opening a bottom-sheet. Only rendered when cartCollapsed
          is true AND we're on lg+ so it never fights the mobile FAB. */}
      {cartCollapsed && (
        <Button
          type="button"
          ref={deskFabRef}
          onClick={() => setCartCollapsed(false)}
          className="hidden lg:flex fixed bottom-4 right-4 z-30 h-14 rounded-full pl-4 pr-5 shadow-lg bg-emerald-600 hover:bg-emerald-700 text-white"
          title="Expand cart"
        >
          {addedFresh && <span key={added.n} aria-hidden className="pos-cart-plus">+1</span>}
          <ShoppingCart className="h-5 w-5 mr-2" />
          <span className="text-sm font-semibold">
            {cartQty} · {formatCurrencyAmount(total, cartCurrency)}
          </span>
        </Button>
      )}

      {/* Mobile cart drawer — same content as the desktop aside. */}
      <Sheet open={mobileCartOpen} onOpenChange={setMobileCartOpen}>
        <SheetContent side="bottom" className="pos-compact h-[85vh] p-0 flex flex-col lg:hidden">
          <SheetHeader className="px-4 pt-4 pb-2 shrink-0">
            <SheetTitle className="text-base">Cart</SheetTitle>
            <SheetDescription className="sr-only">
              Review items, adjust quantities, and continue to checkout.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 min-h-0 flex flex-col bg-gray-50">
            {cartBody}
          </div>
        </SheetContent>
      </Sheet>

      {/* v-pos-cart-pay-later — who owes it. Picking saves the sale. */}
      <Dialog open={laterPickOpen} onOpenChange={setLaterPickOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Who will pay later?</DialogTitle>
            <DialogDescription>Pick the customer who owes this sale.</DialogDescription>
          </DialogHeader>
          <SearchablePicker
            className="h-9 w-full"
            placeholder="Choose customer"
            searchPlaceholder="Search name / phone…"
            emptyResultsLabel="No customer matches."
            allowClear={false}
            value={customerId ?? ''}
            onChange={v => {
              if (!v || v === '__walkin') return;
              setCustomerId(v);
              setLaterPickOpen(false);
              setLaterPending(true);
            }}
            options={customers
              .filter(c => (c.name ?? '').trim().toLowerCase() !== 'walk-in')
              .map(c => {
                const phone = (c.phone ?? '').trim();
                return { value: c.id, label: c.name, secondary: phone || undefined, searchKey: `${c.name} ${phone}` };
              })}
          />
        </DialogContent>
      </Dialog>
      <PosCheckoutDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        total={total}
        currency={cartCurrency}
        rates={cartRates}
        saving={saving}
        invoiceKind={invoiceKind}
        banks={banks}
        method={checkoutMethod}
        onMethodChange={setCheckoutMethod}
        onSubmit={onCheckoutSubmit}
        subtotal={subtotal}
        discountAmount={discountAmount}
        taxAmount={taxAmount}
        discountType={discountType}
        onDiscountTypeChange={setDiscountType}
        discountValue={discountValue}
        onDiscountValueChange={setDiscountValue}
        onLoyaltyDiscountDelta={d => setLoyaltyDiscount(v => Math.max(0, v + d))}
        taxType={taxType}
        onTaxTypeChange={setTaxType}
        notes={notes}
        onNotesChange={setNotes}
        showDiscount={posSettings.showDiscount}
        showTax={posSettings.showTax}
        showNotes={posSettings.showNotes}
        customerId={customerId}
        onAskCustomer={() => { setCheckoutOpen(false); setLaterPickOpen(true); }}
        loyaltyState={loyaltyState}
        cartLines={cart}
        catalogItems={items}
        promoEval={promoEval}
        promoCode={promoCode}
        onPromoCodeChange={setPromoCode}
        appliedPromos={appliedPromos}
        onPromoToggle={togglePromotion}
        onLoyaltyChanged={() => {
          // Re-fetch balance snapshot + this customer's state so the
          // picker chip + LoyaltyPanel reflect the burn.
          if (customerId) {
            loyaltyPos.state(customerId).then(setLoyaltyState).catch(() => {});
          }
          loyaltyPos.balances().then(rows => {
            const m: Record<string, CustomerBalanceSummary> = {};
            for (const r of rows) m[r.customerId] = r;
            setLoyaltyBalances(m);
          }).catch(() => {});
        }}
      />

      {/* v-pos-customer-searchable — inline "Add customer" dialog.
          Pre-fills Name from the picker's typed query; Phone is
          optional but recommended so future returning customers
          fuzzy-match on the digits. Auto-selects the newly-created
          customer once the POST succeeds. */}
      <Dialog
        open={newCustomerOpen}
        onOpenChange={o => {
          if (!o && pendingCustomerCreateRef.current) {
            // Cancel path — reject the pending picker promise so
            // it doesn't select a phantom value.
            pendingCustomerCreateRef.current.reject(new Error('cancelled'));
            pendingCustomerCreateRef.current = null;
          }
          setNewCustomerOpen(o);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Add customer</DialogTitle>
            <DialogDescription className="sr-only">
              Create a new customer record so this ticket can be attached to it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <Label className="text-xs">Name</Label>
              <Input
                value={newCustomerName}
                onChange={e => setNewCustomerName(e.target.value)}
                className="h-9 mt-1"
                placeholder="Full name"
                maxLength={255}
                autoFocus
              />
            </div>
            <div>
              <Label className="text-xs">Phone (optional)</Label>
              <Input
                value={newCustomerPhone}
                onChange={e => setNewCustomerPhone(e.target.value)}
                className="h-9 mt-1"
                placeholder="012 345 678"
                inputMode="tel"
                maxLength={64}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              if (pendingCustomerCreateRef.current) {
                pendingCustomerCreateRef.current.reject(new Error('cancelled'));
                pendingCustomerCreateRef.current = null;
              }
              setNewCustomerOpen(false);
            }} disabled={newCustomerSaving}>Cancel</Button>
            <Button
              onClick={async () => {
                const name = newCustomerName.trim();
                if (!name) { toast.error('Name is required'); return; }
                setNewCustomerSaving(true);
                try {
                  const created = await customersApi.create({
                    type: 'individual',
                    kind: 'customer',
                    name,
                    phone: newCustomerPhone.trim() || undefined,
                  });
                  // Refresh the local customers list so the picker
                  // sees the new row on the next open and the
                  // upstream loyalty balance chip works.
                  setCustomers(prev => [...prev, created]);
                  setCustomerId(created.id);
                  toast.success(`Added ${created.name}`);
                  // Resolve the picker's pending onCreate promise
                  // so the SearchablePicker closes with the new
                  // option selected.
                  pendingCustomerCreateRef.current?.resolve({
                    value: created.id,
                    label: created.name,
                    secondary: created.phone ?? undefined,
                  });
                  pendingCustomerCreateRef.current = null;
                  setNewCustomerOpen(false);
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Failed to add customer');
                } finally {
                  setNewCustomerSaving(false);
                }
              }}
              disabled={newCustomerSaving || !newCustomerName.trim()}
            >
              {newCustomerSaving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Add customer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PosOpenOrdersDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        orders={openOrders}
        onResume={resumeOrder}
        onDiscard={canDelete('pos') ? discardOrder : undefined}
      />
      {/* Confirm-remove for a parked ticket. Shared AlertDialog
          pattern (matches Items/Employees/etc.) instead of the
          browser confirm() so the copy stays on-brand and the
          drawer's own Dialog isn't stolen by the native modal. */}
      <AlertDialog open={!!discardTarget} onOpenChange={o => !o && setDiscardTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this open ticket?</AlertDialogTitle>
            <AlertDialogDescription>
              {discardTarget?.queueNo} will be voided. Only unpaid
              tickets can be removed here — the row stays in the
              audit log but drops off Open Sale.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* Optional reason field. Saved to pos_orders.voided_reason
              and included in the fan-out notification sent to every
              tenant admin, so managers can spot recurring patterns
              (e.g. "wrong item" vs "customer left"). */}
          <div className="space-y-1.5 py-1">
            <Label className="text-xs text-gray-600">Reason (optional)</Label>
            <Textarea
              value={discardReason}
              onChange={e => setDiscardReason(e.target.value)}
              placeholder="e.g. Wrong item, customer changed mind"
              rows={2}
              maxLength={500}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDiscard} className="bg-red-600 text-white hover:bg-red-700">
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <PosActiveOrdersDrawer
        open={activeDrawerOpen}
        onOpenChange={setActiveDrawerOpen}
        orders={activeOrders}
        onAdvance={advanceFulfillment}
        onShareKitchen={() => setShareKitchenOpen(true)}
      />
      <ShareKitchenDialog open={shareKitchenOpen} onOpenChange={setShareKitchenOpen} />
      <PosReceiptDialog
        order={receipt}
        settings={posSettings}
        items={items}
        companyInfo={companyInfo}
        receiptTpl={receiptTpl}
        customer={receipt?.customerId ? customers.find(c => c.id === receipt.customerId) ?? null : null}
        onClose={() => setReceipt(null)}
      />

      <ModifierPickerDialog
        item={modifierTarget}
        currency={cartCurrency}
        rates={cartRates}
        onCancel={() => setModifierTarget(null)}
        onConfirm={addItemWithModifiers}
      />

      <AccountingSettingsDialog
        open={settingsOpen}
        onOpenChange={open => {
          setSettingsOpen(open);
          // Refresh the bank cards when the settings dialog closes, so a
          // newly-uploaded KHQR shows up on the next checkout — from the
          // server, as on mount (v-shop-khqr-proof-hardening): the local
          // copy is not always the list this till shows, and re-reading
          // it dropped the shop's current KHQR at checkout.
          if (!open) void loadBankAccountsSynced('pos').then(b => setBanks(b));
        }}
        scope="pos"
        onSaved={s => setPosSettings(s)}
      />

      <ShareShopDialog open={shareOpen} onOpenChange={setShareOpen} />

      <PairDisplayDialog
        open={pairDisplayOpen}
        onOpenChange={setPairDisplayOpen}
        currentCode={pairedDisplayCode}
        onPaired={setPairedDisplayCode}
        onUnpaired={() => setPairedDisplayCode(null)}
      />

      {/* V302 phase 2 — camera-scan dialog. Feeds decoded codes
          straight into the same handleScannedCode used by Enter on
          the search input, so the two paths add items identically.
          v-perf-lazy-scanner — Suspense-mounted so @zxing only
          loads when the operator first opens the dialog. */}
      {scannerOpen && (
        <Suspense fallback={null}>
          <CameraBarcodeScanner
            open={scannerOpen}
            onOpenChange={setScannerOpen}
            onDecoded={code => {
              setScannerOpen(false);
              void handleScannedCode(code);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/* ====================================================================
 *  Item card — image cover + name + price. Falls back to a Package
 *  glyph when the URL is missing or fails to load (e-commerce style).
 * =================================================================== */

// v-pos-scroll-smooth — memoised so growing the scroll window only
// renders the newly revealed tiles instead of every tile already on
// screen. Relies on `item` identity being stable (it comes straight
// from the memoised filteredItems array) and on `onAdd` being the
// stable wrapper above.
/**
 * v-pos-added-signal — "it went in": the cart button flashes green and
 * pops; a cart row flashes green and scrolls into view. Runs each time
 * `n` changes (0 = nothing yet). With reduced motion the colour still
 * flashes but nothing moves. The Web Animations API restarts cleanly on
 * every add, and the element keeps its own classes when it ends. An
 * add older than ADDED_FRESH_MS (a row mounting when the sheet opens)
 * is not replayed.
 */
const ADDED_FRESH_MS = 800;
function useAddedPulse(ref: MutableRefObject<HTMLElement | null>, n: number, at: number, kind: 'button' | 'row') {
  useEffect(() => {
    const el = ref.current;
    if (!n || !el || typeof el.animate !== 'function' || Date.now() - at > ADDED_FRESH_MS) return;
    const still = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (kind === 'button') {
      el.animate(still
        ? [
            { backgroundColor: '#34d399' },
            { backgroundColor: '#059669' },
          ]
        : [
            { transform: 'scale(1)', backgroundColor: '#059669', boxShadow: '0 0 0 0 rgba(52,211,153,0.8)' },
            { transform: 'scale(1.14)', backgroundColor: '#34d399', boxShadow: '0 0 0 8px rgba(52,211,153,0.45)', offset: 0.3 },
            { transform: 'scale(0.97)', offset: 0.6 },
            { transform: 'scale(1)', backgroundColor: '#059669', boxShadow: '0 0 0 18px rgba(52,211,153,0)' },
          ],
        { duration: still ? 600 : 560, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    } else {
      el.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
      el.animate(
        [{ backgroundColor: 'rgb(209, 250, 229)' }, { backgroundColor: 'rgba(209, 250, 229, 0)' }],
        { duration: 1100, easing: 'ease-out' },
      );
    }
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
}

const PosItemCard = memo(function PosItemCard({ item, currency, rates, onAdd, promos }: {
  item: itemsApi.Item;
  /** The cart's currency and its rates: the tile shows what a tap adds. */
  currency: PosCurrency;
  rates: CartRates;
  onAdd: (it: itemsApi.Item) => void;
  /** v-promotion-on-the-shelf - every running campaign; the tile picks
   *  its own. Passing the list rather than a per-item label keeps the
   *  memo intact: one stable array for the whole grid. */
  promos?: PromotionShelfOffer[];
}) {
  const promo = shelfOfferFor(promos, item);
  // v-single-currency-tenants — no rate into the cart's currency: the
  // item's own price, greyed (a tap explains why it is not added).
  const cartPrice = priceInCart(item.unitPrice, item.currency, currency, rates);
  // Track load failure so a broken URL doesn't keep retrying — once
  // the browser errors out we swap to the placeholder permanently.
  const [broken, setBroken] = useState(false);
  // The server thumbnail (~8 KB, generated and cached by the API) by URL.
  // Falls back to any inline image a row still carries.
  const coverSrc = resolveAssetUrl(itemsApi.tileImageOf(item));
  const showImage = !!coverSrc && !broken;
  return (
    <button
      type="button"
      onClick={() => onAdd(item)}
      className="group flex flex-col text-left rounded-lg border bg-white overflow-hidden hover:border-emerald-400 hover:shadow-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 p-0"
    >
      <div className="relative aspect-square w-full bg-gray-50 flex items-center justify-center overflow-hidden shrink-0">
        {/* v-promotion-no-double-badge — the badge that used to sit here
            said exactly what the line under the name says, so a till tile
            carried the same offer twice. The words stay; the sticker goes.
            The public shop keeps its badge: there the picture is the tile. */}
        {showImage ? (
          // v-pos-cover-sharpness — plain <img> like the Public Shop
          // card. Prior ThumbnailImage wrapper was built for legacy
          // 1024 px covers; today's pipeline pre-thumbnails on save
          // (v-image-sharpen — 768 / Q78 cover + 200 / Q65 thumb),
          // so the extra client-side canvas pass added noise without
          // saving bytes. Native <img> lets the browser paint the
          // base64 thumbnail as-is, matching the shop tile verbatim.
          <img
            src={coverSrc!}
            alt={item.name}
            loading="lazy"
            draggable={false}
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
            onError={() => setBroken(true)}
          />
        ) : (
          <Package className="h-12 w-12 text-gray-300" strokeWidth={1.25} />
        )}
      </div>
      <div className="p-2 flex-1">
        <div className="font-medium text-sm text-gray-900 line-clamp-2 leading-snug" title={item.name}>{item.name}</div>
        {/* v-promotion-after-the-name — the offer in words, under the name
            and above the price it changes. Readable over any photo, and
            present on a tile that has none. */}
        {promo && (
          <div className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[11px] font-medium text-pink-700">
            <BadgePercent className="h-3 w-3 shrink-0" />
            <span className="truncate">{shelfOfferText(promo)}</span>
          </div>
        )}
        <div className="mt-1 flex items-center justify-between">
          {cartPrice != null
            ? <span className="text-sm font-semibold text-emerald-700">{formatCurrencyAmount(cartPrice, currency)}</span>
            : <span className="text-sm font-semibold text-gray-400">{formatCurrencyAmount(item.unitPrice, item.currency || 'USD')}</span>}
          <span className="text-[11px] text-gray-500">{item.unit ?? ''}</span>
        </div>
        {item.deductionEnabled && (
          <div className={`text-[10px] mt-0.5 ${item.stockQty <= 0 ? 'text-red-600' : 'text-gray-500'}`}>
            Stock: {item.stockQty}
          </div>
        )}
      </div>
    </button>
  );
});

/* ====================================================================
 *  Cart line — qty stepper + inline editable unit price + per-line
 *  note (V134). Two lines for the same SKU with different notes stay
 *  on their own rows (see addItem in <POS>); the note + price are
 *  what drives the per-cup price differences the cashier needs for
 *  "Sugar 50% Size M" vs "Sugar 70% Size L" customisations.
 * =================================================================== */

function CartLineRow({
  line, imageUrl, promo, currency, maxQty, onQty, onRemove, onPatch, flash = 0, flashAt = 0,
}: {
  line: PosOrderItem;
  /** v-promotion-after-the-name — the campaign this item is on, worded
   *  as the tile words it ("$1.50 off", "20% off on $20+"), or undefined. */
  promo?: string;
  /** v-pos-added-signal — changes each time an add lands on this line:
   *  the row flashes green and scrolls into view. 0: nothing to show. */
  flash?: number;
  /** When that add happened; an older one is not replayed on mount. */
  flashAt?: number;
  /** Cover image resolved from the linked stock item, or null
   *  for ad-hoc lines / items without an image. */
  imageUrl: string | null;
  /** The cart's currency — the line's price is in it. */
  currency: PosCurrency;
  /** v-pos-cart-stock-cap — highest total this line may reach given
   *  the linked stock item's stock quantity + what siblings already
   *  reserve. Infinity for non-deduction items (services, etc.) — no
   *  cap enforced. */
  maxQty: number;
  onQty: (n: number) => void;
  onRemove: () => void;
  onPatch: (patch: Partial<PosOrderItem>) => void;
}) {
  // Track broken-URL state so a bad data URL falls back to the
  // Package glyph instead of retrying every render.
  const [imgBroken, setImgBroken] = useState(false);
  useEffect(() => { setImgBroken(false); }, [imageUrl]);
  const showImage = !!imageUrl && !imgBroken;
  // Local "open" state for the note editor — kept here rather than in
  // <POS> so each row owns its own toggle without an idx-keyed map.
  const [noteOpen, setNoteOpen] = useState(false);
  // Buffer the textarea so typing doesn't fire a setCart on every
  // keystroke (which would recompute totals across the whole cart).
  // Commit on blur / Save click.
  const [noteDraft, setNoteDraft] = useState(line.notes ?? '');
  useEffect(() => { setNoteDraft(line.notes ?? ''); }, [line.notes]);

  // Inline unit-price input — buffered so an in-progress number entry
  // ("12.5" typed as "1" → "12" → "12." → "12.5") doesn't reset
  // everything on each intermediate parseFloat.
  const [priceDraft, setPriceDraft] = useState(String(line.unitPrice));
  useEffect(() => { setPriceDraft(String(line.unitPrice)); }, [line.unitPrice]);

  // Riel and won are typed in whole units — no decimals.
  const wholeUnits = isWholeUnitCurrency(currency);
  const commitPrice = () => {
    const parsed = parseFloat(priceDraft);
    const n = wholeUnits && Number.isFinite(parsed) ? Math.round(parsed) : parsed;
    if (Number.isFinite(n) && n >= 0 && n !== line.unitPrice) onPatch({ unitPrice: n });
    else setPriceDraft(String(line.unitPrice));
  };

  const commitNote = () => {
    const t = noteDraft.trim();
    onPatch({ notes: t.length ? t : null });
    setNoteOpen(false);
  };

  const rowRef = useRef<HTMLLIElement>(null);
  useAddedPulse(rowRef, flash, flashAt, 'row');

  return (
    <li ref={rowRef} className="rounded-xl border border-gray-100 bg-white p-2.5 shadow-sm" data-cart-line={line.lineNo}>
      {/* v-pos-cart-cards — photo, the name on up to two lines with the
          line total beside it; the price with Note, the stepper and remove
          on its right. */}
      <div className="flex items-start gap-3">
        <div className="h-16 w-16 shrink-0 rounded-lg border border-gray-100 bg-gray-50 overflow-hidden flex items-center justify-center">
          {showImage ? (
            <ThumbnailImage
              src={imageUrl!}
              alt=""
              className="h-full w-full object-cover"
              onError={() => setImgBroken(true)}
            />
          ) : (
            <Package className="h-6 w-6 text-gray-300" strokeWidth={1.25} />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0 font-semibold text-sm leading-snug line-clamp-2 break-words" title={line.name}>{line.name}</div>
            <div className="shrink-0 font-semibold text-sm tabular-nums">{formatCurrencyAmount(line.lineTotal, currency)}</div>
          </div>
          {/* v-promotion-after-the-name — the offer the cashier saw on the
              tile, kept with the item once it is in the cart, so a
              customer asking "was that the one on offer?" can be answered
              without leaving the ticket. */}
          {!!promo && (
            <div className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[11px] font-medium text-pink-700">
              <BadgePercent className="h-3 w-3 shrink-0" />
              <span className="truncate">{promo}</span>
            </div>
          )}
          {/* Inline editable unit price — clicking the input updates
              the per-line price on blur. Different rows of the same
              SKU can carry different prices (Size M vs Size L). */}
          {/* Price on the left; Note, − qty + and remove on the right
              (wrapping under it, still right-aligned, in a narrow cart). */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <div className="text-xs text-gray-500 flex items-center gap-1">
            <span>{moneySymbol(currency)}</span>
            <Input
              value={priceDraft}
              onChange={e => setPriceDraft(wholeUnits ? e.target.value.replace(/[^\d]/g, '') : e.target.value)}
              onBlur={commitPrice}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              className="h-7 w-20 text-xs px-1.5 py-0"
              inputMode={wholeUnits ? 'numeric' : 'decimal'}
              aria-label="Unit price"
            />
            {line.unit && <span>/ {line.unit}</span>}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setNoteOpen(v => !v)}
              className={`h-8 px-2.5 inline-flex items-center gap-1 rounded-full border text-xs ${
                line.notes ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-gray-200 text-gray-500 hover:bg-gray-50'
              }`}
              title={line.notes ? 'Edit note' : 'Add note'}
            >
              <StickyNote className="h-3.5 w-3.5" />
              {line.notes ? 'Edit' : 'Note'}
            </button>
            {/* One pill: − qty +. */}
            <div className="inline-flex items-center rounded-full border border-gray-200 bg-gray-50">
              <button
                type="button"
                className="h-8 w-8 inline-flex items-center justify-center rounded-full text-gray-600 hover:bg-white disabled:opacity-40"
                onClick={() => onQty(line.quantity - 1)}
                aria-label="One less"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                value={line.quantity}
                onChange={e => {
                  const n = parseFloat(e.target.value);
                  if (Number.isFinite(n) && n >= 0) onQty(n);
                }}
                className="h-8 w-10 bg-transparent text-center text-sm font-semibold tabular-nums outline-none"
                // Native attr also blocks the browser's built-in
                // spinner from ticking past the cap on non-touch
                // clients — belt-and-suspenders with the JS clamp.
                max={Number.isFinite(maxQty) ? maxQty : undefined}
                inputMode="decimal"
                aria-label="Quantity"
              />
              <button
                type="button"
                className="h-8 w-8 inline-flex items-center justify-center rounded-full text-gray-600 hover:bg-white disabled:opacity-40"
                onClick={() => onQty(line.quantity + 1)}
                disabled={line.quantity >= maxQty}
                title={line.quantity >= maxQty ? `Reached stock limit (${maxQty})` : undefined}
                aria-label="One more"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={onRemove}
              className="h-8 w-8 inline-flex items-center justify-center rounded-full text-gray-400 hover:bg-red-50 hover:text-red-600"
              title="Remove"
              aria-label={`Remove ${line.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          </div>
          {/* Note line — shown when set so the cashier sees the
              modifier at a glance without opening the editor. */}
          {line.notes && !noteOpen && (
            <div className="text-xs italic text-emerald-700 mt-1 break-words">
              · {line.notes}
            </div>
          )}
        </div>
      </div>

      {noteOpen && (
        <div className="mt-2 space-y-1.5 bg-gray-50 rounded-md p-2 border">
          <Textarea
            value={noteDraft}
            onChange={e => setNoteDraft(e.target.value)}
            placeholder="e.g. Sugar 50%, Size M — Less ice"
            maxLength={500}
            rows={2}
            className="min-h-0 bg-white px-2 py-1 text-sm resize-y"
            autoFocus
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="outline" className="h-6 px-2 text-xs"
              onClick={() => { setNoteDraft(line.notes ?? ''); setNoteOpen(false); }}>
              Cancel
            </Button>
            <Button size="sm" className="h-6 px-2 text-xs bg-emerald-600 hover:bg-emerald-700"
              onClick={commitNote}>
              <Check className="h-3 w-3 mr-1" /> Save
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/* ====================================================================
 *  Checkout dialog
 * =================================================================== */

interface CheckoutProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  total: number;
  /** v-pos-cart-currency — every amount here (total, discount amount,
   *  received, PayWay) is in the cart's currency. */
  currency: PosCurrency;
  /** The cart's rates (POS rate for riel ↔ dollars, the company rate
   *  otherwise) — convert a catalogue price, a dollar coupon or reward,
   *  or cash tendered in dollars into the cart's currency. */
  rates: CartRates;
  saving: boolean;
  /** Derived from the cart's tax dropdown: 'tax' = VAT 10%,
   *  'commercial' = no VAT. Shown as a read-only label so the cashier
   *  knows which receipt the sale will produce. */
  invoiceKind: 'commercial' | 'tax';
  /** Bank account cards from POS Settings → Bank Account. Used to
   *  render the KHQR for scan-to-pay when the cashier picks KHQR. */
  banks: BankAccount[];
  /** Controlled payment method — POS.tsx owns this so the value can
   *  be broadcast to the customer-display window for the scan-to-pay
   *  overlay (V143 follow-up). */
  method: PosPaymentMethod;
  onMethodChange: (m: PosPaymentMethod) => void;
  /** Returns true on a successful checkout so the dialog can chain
   *  the loyalty burn after the earn hook has fired server-side. */
  onSubmit: (method: PosPaymentMethod, received: number, spinCouponCode?: string) => Promise<boolean>;
  /** Cart breakdown moved into this dialog (v-pos-cart-slim) so the
   *  left cart panel keeps room for the item list. Subtotal + tax
   *  amount are computed by POS.tsx; the rest are controlled inputs
   *  the cashier can still edit here. Display gates come from POS
   *  Settings — hiding a section here removes both the input and its
   *  contribution to the total. */
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  discountType: 'amount' | 'percent';
  onDiscountTypeChange: (v: 'amount' | 'percent') => void;
  discountValue: number;
  onDiscountValueChange: (v: number) => void;
  taxType: string | null;
  onTaxTypeChange: (v: string | null) => void;
  notes: string;
  onNotesChange: (v: string) => void;
  showDiscount: boolean;
  showTax: boolean;
  showNotes: boolean;
  /* -------------------- v-loyalty-redeem-at-checkout -------------------- */
  customerId: string | null;
  /** v-pos-pay-later — Pay later with no customer: close and ask who owes it. */
  onAskCustomer: () => void;
  loyaltyState: CustomerLoyaltyState | null;
  cartLines: posApi.PosOrderItem[];
  catalogItems: itemsApi.Item[];
  /** Parent re-fetches balance snapshot + customer state after
   *  Confirm so the LoyaltyPanel + picker chip reflect the burn. */
  onLoyaltyChanged: () => void;
  /** Adds (or, negative, removes) a ticked reward's amount from the
   *  parent's loyalty share of the discount. */
  onLoyaltyDiscountDelta: (delta: number) => void;
  /* -------------------- v-marketing-promotion -------------------- */
  /** What this cart qualifies for, straight from the engine — amounts
   *  in DOLLARS, converted for display with fromUsd. Null means the
   *  question was never answered (module off, no permission, no rate),
   *  and the whole panel stays hidden. */
  promoEval: PromotionEvaluation | null;
  /** The coupon code the cashier typed; re-evaluated as it changes. */
  promoCode: string;
  onPromoCodeChange: (v: string) => void;
  /** Campaign id → what it is taking off this cart, in the cart's
   *  currency. Owned by the parent so the discount survives closing
   *  the dialog, exactly like the loyalty panel's ticks. */
  appliedPromos: Map<string, { amount: number; name: string }>;
  onPromoToggle: (offer: PromotionOffer) => void;
}

function PosCheckoutDialog({
  open, onOpenChange, total, currency, rates, saving, invoiceKind, banks, method, onMethodChange, onSubmit,
  subtotal, discountAmount, taxAmount,
  discountType, onDiscountTypeChange, discountValue, onDiscountValueChange,
  taxType, onTaxTypeChange, notes, onNotesChange,
  showDiscount, showTax, showNotes,
  customerId, onAskCustomer, loyaltyState, cartLines, catalogItems, onLoyaltyChanged, onLoyaltyDiscountDelta,
  promoEval, promoCode, onPromoCodeChange, appliedPromos, onPromoToggle,
}: CheckoutProps) {
  const setMethod = onMethodChange;
  /** Riel / won money fields take whole units only ("6150", never "6150.00"). */
  const wholeUnits = isWholeUnitCurrency(currency);
  /** KHQR and PayWay carry dollars or riel only. */
  const khqrCurrency = currency === 'USD' || currency === 'KHR';
  /** A dollar amount (a Spin & Win prize, a loyalty reward) in the cart's
   *  currency; null when there is no rate to convert it. */
  const fromUsd = (n: number): number | null => priceInCart(n, 'USD', currency, rates);
  /** v-single-currency-tenants / v-pos-tender-switch — what the cash is
   *  handed over in: the cart's currency, or its other one when there is a
   *  rate — riel for a dollar sale (POS rate), dollars for a riel or won
   *  sale. Switched, the Total, Received and Change rows read in it; the
   *  server still gets the received amount in the cart's currency. */
  const altTender: string | null = currency === 'USD' ? 'KHR'
    : currency === 'KHR' || currency === 'KRW' ? 'USD' : null;
  const tenderRate = altTender
    ? cartRateBetween('USD', currency === 'USD' ? altTender : currency, rates)
    : null;
  const [tenderAlt, setTenderAlt] = useState(false);
  const tenderCurrency: string = tenderAlt && altTender && tenderRate != null ? altTender : currency;
  const tenderWhole = isWholeUnitCurrency(tenderCurrency);
  const moneyText = (n: number) => (tenderWhole ? String(Math.round(n)) : n.toFixed(2));
  /** String-first state so the input can show "0.90" with the
   *  trailing zero preserved. `<Input type="number">` strips
   *  formatting zeros on assignment; using type="text" +
   *  inputMode="decimal" lets us keep 2-decimal display parity
   *  with the Total / Change rows. Derived number is used for math
   *  and the submit callback. */
  const [receivedStr, setReceivedStr] = useState<string>('0.00');
  /** What was handed over, in the tender currency. */
  const tendered = Number(receivedStr) || 0;
  /** The same in the cart's currency — what change and the server see. */
  const received = tenderCurrency === currency
    ? tendered
    : roundCartMoney(convertAmount(tendered, tenderCurrency, currency, tenderRate) ?? 0, currency);
  const setReceived = (n: number) => setReceivedStr(moneyText(n));
  /**
   * v-pos-checkout-total-cents — snap the incoming {@code total} to
   * whole cents once. Upstream computes it as subtotal + tax + …,
   * which can drift into floating-point crumbs like 0.899999999999
   * for a nominally-$0.90 sale. If we let that value flow through
   * to the Received input, the cashier sees an ugly figure AND the
   * server-side {@code paymentReceived >= total} check trips against
   * its own clean-cents total. Rounding here fixes both without
   * chasing the artifact through every arithmetic upstream.
   *
   * v-pos-cart-currency — riel has nothing below ៛ 1, but the server
   * still keeps a riel total to the cent (VAT or a % discount can
   * leave ៛ 6,770.40). The customer pays it rounded UP to the riel,
   * which always covers the server's total.
   */
  const totalDue = useMemo(() => {
    const cents = Math.round(total * 100) / 100;
    return wholeUnits ? Math.ceil(cents - 1e-9) : cents;
  }, [total, wholeUnits]);
  const money = (n: number) => formatCurrencyAmount(n, currency);

  /* v-loyalty-redeem-at-checkout — local map of rewards the cashier
   *  has ticked "Use this time". Each entry carries the loyalty
   *  discount delta so Reset can subtract exactly what was added
   *  (avoids drift when the cashier also edits the manual discount).
   *  Rewards are ONLY committed BE-side (balance burned) at Confirm
   *  Payment — clicking Cancel drops the map with no side effects. */
  const [applied, setApplied] = useState<Map<string, {
    delta: number;
    rewardItemId?: string;
    programName: string;
    programType: LoyaltyType;
    /** v-loyalty-multi-card-redeem — Buy-5-Get-1 with 10 stamps in
     *  hand redeems TWO free items in one shot. BE burns
     *  count × buyQuantity stamps. Defaults to 1 for POINT. */
    count: number;
  }>>(new Map());

  // Reset applied when the dialog re-opens (fresh checkout) so a
  // prior sale's toggles don't carry over.
  useEffect(() => {
    if (open) setApplied(new Map());
  }, [open]);
  // Closed without paying → undo the ticked rewards' discount. Nothing
  // was burned (commitLoyalty only runs after Confirm Payment), so
  // leaving the amount behind gave the next checkout a free discount.
  const committedRef = useRef(false);
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  // String draft for the NumericInput so a half-typed "1." survives;
  // re-synced when the value changes from outside (loyalty ticks).
  const [discountDraft, setDiscountDraft] = useState(discountValue ? String(discountValue) : '');
  useEffect(() => {
    setDiscountDraft(d => ((parseFloat(d) || 0) === Number(discountValue) ? d : (discountValue ? String(discountValue) : '')));
  }, [discountValue]);
  const discountValueRef = useRef(discountValue);
  discountValueRef.current = discountValue;
  useEffect(() => {
    if (open) { committedRef.current = false; return; }
    if (committedRef.current) return;
    const total = [...appliedRef.current.values()].reduce((s, e) => s + e.delta, 0);
    if (total > 0) {
      onDiscountValueChange(Math.max(0, Number(discountValueRef.current) - total));
      onLoyaltyDiscountDelta(-total);
      setApplied(new Map());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* V360 — Spin & Win coupon. The cashier types the code and checks it
   * (it must exist and be unused); a checked coupon rides along with
   * Confirm Payment and the server marks it used in the same
   * transaction as the sale — a failed sale leaves it open. */
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState<shopApi.SpinCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  /** The Coupon row only shows while Spin & Win is switched on. */
  const [spinOn, setSpinOn] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCouponInput(''); setCoupon(null); setCouponError(null);
    let live = true;
    shopApi.getSpinSettings()
      .then(s => { if (live) setSpinOn(s.enabled); })
      .catch(() => { if (live) setSpinOn(false); });
    return () => { live = false; };
  }, [open]);
  const checkCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCheckingCoupon(true);
    setCouponError(null);
    setCoupon(null);
    try {
      const c = await shopApi.lookupSpinCoupon(code);
      if (c.redeemedAt) {
        const where = c.redeemedRef ? ` at checkout ${c.redeemedRef}` : '';
        const who = c.redeemedByName ? ` by ${c.redeemedByName}` : '';
        setCouponError(`${c.code} was already used${where} on ${new Date(c.redeemedAt).toLocaleString()}${who}.`);
      } else if (c.expired && c.expiresAt) {
        // V362 — the server refuses it too; say so before the cashier pays.
        setCouponError(`${c.code} expired on ${fmtExpiry(c.expiresAt)} and can no longer be used.`);
      } else {
        setCoupon(c);
        setCouponInput(c.code);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to check the code.';
      setCouponError(/not found/i.test(msg) ? 'No coupon with that code.' : msg);
    } finally {
      setCheckingCoupon(false);
    }
  };
  /** "10% off" / "$2 off" → a discount the cashier can apply in one tap.
   *  Never applied automatically — prizes like "Free drink" are free text. */
  const couponDiscount = useMemo(() => {
    const d = coupon ? spinCouponDiscount(coupon) : null;
    // A Spin & Win "amount" prize is in dollars ("$2 off"); the cart's
    // discount amount is in the cart's currency. No rate to convert it:
    // no one-tap discount (the cashier can still type one).
    if (d && d.type === 'amount') {
      const value = priceInCart(d.value, 'USD', currency, rates);
      return value == null ? null : { ...d, value };
    }
    return d;
  }, [coupon, currency, rates]);
  const couponDiscountApplied = !!couponDiscount
    && discountType === couponDiscount.type && discountValue === couponDiscount.value;

  /** v-loyalty-projected-redeem — walk each STAMP program and check
   *  if (current balance + stamps THIS cart is about to earn) crosses
   *  the target. When it does, synthesize a free_item reward so the
   *  cashier can burn it against this very sale. Points are already
   *  surfaced by the BE via {@code p.rewards}; we only project for
   *  STAMP here. */
  const renderableRewards = useMemo(() => {
    type Entry = {
      programId: string;
      programName: string;
      programType: LoyaltyType;
      reward: { kind: 'discount' | 'free_item'; discountAmount: number | null; rewardItemIds: string[]; label: string };
      /** v-loyalty-multi-card-redeem — how many completed cards
       *  are redeemable. STAMP-only; POINT rewards ignore this. */
      redeemableCount: number;
    };
    if (!loyaltyState) return [] as Entry[];
    const out: Entry[] = [];
    for (const p of loyaltyState.programs) {
      if (p.programType === 'STAMP') {
        // v-loyalty-multi-card-redeem — unify the "already at
        // target" and "will hit target with this cart" cases so
        // count always reflects the FULL post-earn balance. Prior
        // pass-through used currentStamp / target (missed cart
        // projection), so 4 prior + 10 in cart showed "1 free"
        // instead of "2 free". Fix: always add projected earn.
        if (p.stampTarget == null) continue;
        const set = new Set(p.rewardItemIds ?? []);
        let projected = 0;
        for (const l of cartLines) {
          if (l.stockItemId && set.has(l.stockItemId)) projected += l.quantity;
        }
        const totalAfterEarn = p.currentStamp + projected;
        // v-loyalty-free-item-earn-adjust — burn cost per redeem is
        // buyQuantity + rewardQuantity because the free item's earn
        // has to be netted out. Cap count by post-earn balance /
        // burn cost so we never offer a redeem the BE can't cover.
        const rewardQty = p.stampRewardQuantity && p.stampRewardQuantity > 0 ? p.stampRewardQuantity : 1;
        const stampsPerRedeem = p.stampTarget + rewardQty;
        const count = Math.floor(totalAfterEarn / stampsPerRedeem);
        if (count < 1) continue;
        out.push({
          programId: p.programId,
          programName: p.programName,
          programType: p.programType,
          reward: {
            kind: 'free_item',
            discountAmount: null,
            rewardItemIds: p.rewardItemIds ?? [],
            label: '', // label rendered inline (stamps → free items) — leave empty here
          },
          redeemableCount: count,
        });
      } else if (p.programType === 'POINT') {
        // v-loyalty-point-multi-redeem — project earn from cart
        // subtotal (pre-discount) and offer as many redemptions as
        // the post-earn balance covers. Ex: 90 pts prior, $10 sale
        // at 1 pt/$1 → 100 total → 1 × $5 off, 0 pts remain.
        if (!p.pointRedeemCost || !p.pointRedeemDiscount) continue;
        const perAmount = p.pointEarnPerAmount ?? 0;
        const projectedPts = perAmount > 0 ? Math.floor(subtotal / perAmount) : 0;
        const totalPtsAfterEarn = p.currentPoint + projectedPts;
        const count = Math.floor(totalPtsAfterEarn / p.pointRedeemCost);
        if (count < 1) continue;
        // v-single-currency-tenants — the reward is in dollars; offered in
        // the cart's currency, and not at all without a rate to convert it.
        const totalDiscount = fromUsd(p.pointRedeemDiscount * count);
        if (totalDiscount == null) continue;
        out.push({
          programId: p.programId,
          programName: p.programName,
          programType: p.programType,
          reward: {
            kind: 'discount',
            discountAmount: totalDiscount,
            rewardItemIds: [],
            label: '', // rendered inline as "N pts → M × $X off (R pts remain)"
          },
          redeemableCount: count,
        });
      } else {
        // BIRTHDAY — pass through BE-surfaced rewards; a dollar discount
        // in the cart's currency (skipped without a rate).
        for (const r of p.rewards) {
          let reward = r;
          if (r.kind === 'discount' && r.discountAmount != null) {
            const amount = fromUsd(Number(r.discountAmount));
            if (amount == null) continue;
            reward = { ...r, discountAmount: amount };
          }
          out.push({
            programId: p.programId,
            programName: p.programName,
            programType: p.programType,
            reward,
            redeemableCount: 1,
          });
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loyaltyState, cartLines, subtotal, currency, rates]);

  /** For a STAMP reward, pick the cheapest qualifying item from the
   *  cart (line's stockItemId in the reward's item set). Falls back
   *  to the cheapest matching catalog item if the cart has none
   *  (rare — cashier would then be redeeming without a matching
   *  line, meaning the free item can't be added to this sale).
   *  Returns { rewardItemId, unitPrice } or null when nothing
   *  qualifies. */
  const pickStampFreeItem = (rewardItemIds: string[]): { rewardItemId: string; price: number } | null => {
    if (!rewardItemIds || rewardItemIds.length === 0) return null;
    const set = new Set(rewardItemIds);
    // 1) Prefer a line already in the cart.
    let bestCart: { id: string; price: number } | null = null;
    for (const l of cartLines) {
      if (l.stockItemId && set.has(l.stockItemId)) {
        if (!bestCart || l.unitPrice < bestCart.price) {
          bestCart = { id: l.stockItemId, price: l.unitPrice };
        }
      }
    }
    if (bestCart) return { rewardItemId: bestCart.id, price: bestCart.price };
    // 2) Fallback to the catalog — its price in the cart's currency, as
    //    the cart lines above already are.
    let bestCat: { id: string; price: number } | null = null;
    for (const it of catalogItems) {
      if (set.has(it.id)) {
        const p = priceInCart(Number(it.unitPrice ?? 0), it.currency, currency, rates);
        if (p != null && p > 0 && (!bestCat || p < bestCat.price)) {
          bestCat = { id: it.id, price: p };
        }
      }
    }
    return bestCat ? { rewardItemId: bestCat.id, price: bestCat.price } : null;
  };

  /** Toggle a reward. On tick: bump the parent's discount by the
   *  reward amount + remember the delta. On untick: subtract the
   *  same delta. Forces amount-mode so percent + loyalty don't
   *  interact confusingly. */
  const toggleReward = (programId: string, programName: string, programType: LoyaltyType,
                        reward: { kind: 'discount' | 'free_item'; discountAmount: number | null; rewardItemIds: string[] },
                        redeemableCount: number) => {
    setApplied(prev => {
      const next = new Map(prev);
      if (next.has(programId)) {
        const entry = next.get(programId)!;
        next.delete(programId);
        onDiscountTypeChange('amount');
        onDiscountValueChange(Math.max(0, Number(discountValue) - entry.delta));
        onLoyaltyDiscountDelta(-entry.delta);
        return next;
      }
      let delta = 0;
      let rewardItemId: string | undefined;
      let count = 1;
      if (reward.kind === 'discount') {
        // v-loyalty-point-multi-redeem — discountAmount here is
        // already count × per-redeem discount (rendered synthetic
        // reward). Send the count to the BE so it burns the right
        // number of point-cost chunks.
        delta = Number(reward.discountAmount ?? 0);
        count = Math.max(1, redeemableCount);
      } else if (reward.kind === 'free_item') {
        const pick = pickStampFreeItem(reward.rewardItemIds);
        if (!pick) {
          toast.error('Add a qualifying item to the cart to redeem this reward.');
          return prev;
        }
        // v-loyalty-multi-card-redeem — apply ALL completed cards
        // in one shot. Buy-5-Get-1 with 10 qualifying items → 2
        // free items, discount = 2 × cheapest qualifying price.
        count = Math.max(1, redeemableCount);
        delta = pick.price * count;
        rewardItemId = pick.rewardItemId;
      }
      if (delta <= 0) return prev;
      next.set(programId, { delta, rewardItemId, programName, programType, count });
      onDiscountTypeChange('amount');
      onDiscountValueChange(Number(discountValue) + delta);
      onLoyaltyDiscountDelta(delta);
      return next;
    });
  };

  /** Fire the BE apply-reward calls for every ticked reward. Runs
   *  in sequence so a mid-chain failure surfaces cleanly (the
   *  earlier redeems have already burned balance; not rolling back
   *  by design — a rare case, cashier can manually ADJUST). */
  const commitLoyalty = async (): Promise<boolean> => {
    if (!customerId || applied.size === 0) return true;
    for (const [programId, entry] of applied.entries()) {
      try {
        await loyaltyPos.applyReward(customerId, programId, {
          discountAmount: entry.delta,
          rewardItemId: entry.rewardItemId,
          count: entry.count,
        });
      } catch (e) {
        toast.error(`Loyalty apply failed on "${entry.programName}": ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    }
    onLoyaltyChanged();
    return true;
  };
  /** Active PayWay session for the KHQR flow (V164). Null while no
   *  session is open. Polled at 2s intervals; flipping to status='paid'
   *  auto-fires onSubmit. The polling effect is also responsible for
   *  cancelling the session if the cashier closes the dialog before
   *  the customer scans. */
  const [paywaySession, setPaywaySession] = useState<paywayApi.PurchaseSession | null>(null);
  const [paywayBusy, setPaywayBusy] = useState(false);
  const [paywayError, setPaywayError] = useState<string | null>(null);
  // v-pos-khqr-mark-gate — resolve whether the tenant has active
  // PayWay credentials so the checkout dialog can show the RIGHT
  // KHQR variant: auto (green, PayWay session + bank callback) when
  // configured & enabled; manual mark (grey, cashier just marks the
  // sale paid) otherwise. Only ONE button ever renders, so the
  // cashier never has to reason about "which QR do I pick".
  const [paywayReady, setPaywayReady] = useState<boolean>(false);
  /** False until the probe below answers: the KHQR choice is not drawn
   *  (and a KHQR pick not undone) on a guess. */
  const [paywayKnown, setPaywayKnown] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPaywayKnown(false);
    // pos:view, like the purchase — getCredentials needs settings:view and
    // hid PayWay from every cashier.
    paywayApi.posAvailability()
      .then(ok => { if (!cancelled) setPaywayReady(ok); })
      .catch(() => { if (!cancelled) setPaywayReady(false); })
      .finally(() => { if (!cancelled) setPaywayKnown(true); });
    return () => { cancelled = true; };
  }, [open]);

  // Re-sync the "received" default to the order total whenever the
  // dialog re-opens — non-cash methods always equal the total, and a
  // fresh cash sale starts at total too so the cashier only types
  // when they're actually overpaying. Uses the cent-snapped total so
  // the Received input never shows a floating crumb.
  // A fresh checkout takes cash in the cart's own currency.
  useEffect(() => {
    if (open) setTenderAlt(false);
  }, [open]);
  /** The total due in the tender currency, rounded UP (to the cent, or to
   *  the whole riel) so it always covers the cart's total. */
  const totalInTender = (() => {
    if (tenderCurrency === currency) return totalDue;
    const v = convertAmount(totalDue, currency, tenderCurrency, tenderRate) ?? 0;
    return isWholeUnitCurrency(tenderCurrency)
      ? Math.ceil(v - 1e-9)
      : Math.ceil(Number((v * 100).toFixed(6))) / 100;
  })();
  const tenderMoney = (n: number) => formatCurrencyAmount(n, tenderCurrency);
  useEffect(() => {
    if (open) setReceived(totalInTender);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, totalInTender, tenderCurrency]);

  /** Tracks the last (open, method, total) tuple we attempted so a
   *  failed mint doesn't enter a retry storm. The previous version
   *  guarded with paywayBusy + paywaySession in the deps array, which
   *  re-fired the effect on every state flip the catch performed —
   *  burning through CPU + hammering the gateway with 400s. */
  const paywayAttemptKeyRef = useRef<string | null>(null);

  /** Mint a PayWay purchase session whenever the operator picks
   *  KHQR (or the dialog opens with KHQR pre-selected). One attempt
   *  per (open, method, total) tuple — a 4xx surfaces the error and
   *  stops; the operator must change a field (or reopen the dialog)
   *  to retry. */
  useEffect(() => {
    if (!open || method !== 'khqr' || !khqrCurrency) return;
    const key = `${open}:${method}:${total}:${currency}`;
    if (paywayAttemptKeyRef.current === key) return;
    paywayAttemptKeyRef.current = key;
    setPaywayError(null);
    setPaywayBusy(true);
    (async () => {
      try {
        // v-pos-cart-currency — the amount the customer pays (whole riel
        // for a riel cart), in the cart's currency.
        const s = await paywayApi.createPosPurchase({
          amount: totalDue,
          currency,
        });
        setPaywaySession(s);
      } catch (e) {
        setPaywayError(e instanceof Error ? e.message : 'PayWay session failed');
      } finally {
        setPaywayBusy(false);
      }
    })();
  }, [open, method, total, totalDue, currency, khqrCurrency]);

  /** Poll the gateway every 2s while a pending session is on screen.
   *  Auto-fires Confirm Payment when the push handler flips status
   *  to {@code paid} so the cashier doesn't have to click. */
  useEffect(() => {
    if (!paywaySession || paywaySession.status !== 'pending') return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const next = await paywayApi.getStatus(paywaySession.tranId);
        if (stopped) return;
        if (next.status !== paywaySession.status) setPaywaySession(next);
        if (next.status === 'paid') {
          clearInterval(timer);
          onSubmit('khqr', totalDue);
        }
      } catch { /* swallow — try again next tick */ }
    }, 2000);
    return () => { stopped = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paywaySession?.tranId, paywaySession?.status]);

  /** Reset PayWay state whenever the dialog closes OR the method
   *  switches away from KHQR. Cancels the pending session so a
   *  partial scan doesn't dangle on the gateway side. Also wipes
   *  the attempt-key ref so reopening with KHQR retries cleanly
   *  instead of being blocked by the previous attempt. */
  useEffect(() => {
    if (open && method === 'khqr') return;
    if (paywaySession && paywaySession.status === 'pending') {
      void paywayApi.cancelSession(paywaySession.tranId).catch(() => { /* best-effort */ });
    }
    setPaywaySession(null);
    setPaywayError(null);
    paywayAttemptKeyRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, method]);

  const change = Math.max(0, received - totalDue);
  const short  = received < totalDue;

  // v-pos-checkout-methods — six payment methods:
  //   Cash (Banknote)  · Transfer (Landmark bank wire)
  //   KHQR (QrCode — auto, spins the PayWay QR + waits for the
  //                  bank callback)
  //   KHQR (Mark) (StampIcon — customer paid via their own bank
  //                  app off-band; cashier just marks the sale
  //                  paid, no callback required. Same ledger
  //                  bucket as KHQR — the split matters only for
  //                  reconcile audits)
  //   Credit (CreditCard) · Cheque (ScrollText)
  // Only the auto KHQR button opens the QR panel below; the other
  // five just mark the sale paid with the picked method on the
  // receipt.
  const methodButton = (m: PosPaymentMethod, icon: React.ReactNode, label: string) => (
    <button
      type="button"
      onClick={() => setMethod(m)}
      className={`flex flex-col items-center gap-1 rounded-md border p-3 transition ${
        method === m ? 'border-emerald-600 bg-emerald-50 text-emerald-700' : 'border-gray-200 hover:border-gray-300'
      }`}
    >
      {icon}<span className="text-xs font-medium">{label}</span>
    </button>
  );

  // KHQR cards that actually have a QR image — empty rows are
  // ignored so the cashier doesn't see a blank "QR" placeholder. Uploaded
  // (manual) cards only: an ABA PayWay card's image is never shown for
  // review in POS Settings, so it must not reach customers.
  const qrCards = banks.filter(b => (b.mode ?? 'manual') === 'manual' && b.qrDataUrl && b.qrDataUrl.length > 0);
  /** v-khqr-setup-decides — POS Settings → Bank Account decides which KHQR
   *  this till offers: PayWay only with its ABA PayWay entry there (and
   *  PayWay switched on), the uploaded QR with a manual card, and none —
   *  no KHQR button at all — when neither is set up. */
  const khqrKind: 'auto' | 'manual' | null =
    // v-single-currency-tenants — KHQR and PayWay carry dollars or riel
    // only, so a won sale offers neither.
    !khqrCurrency ? null
      : paywayReady && banks.some(b => b.mode === 'auto') ? 'auto'
      : qrCards.length > 0 ? 'manual'
      : null;
  // A KHQR pick that is no longer offered goes back to Cash.
  useEffect(() => {
    if (!open || !paywayKnown) return;
    if ((method === 'khqr' && khqrKind !== 'auto') || (method === 'khqr_mark' && khqrKind !== 'manual')) setMethod('cash');
  }, [open, paywayKnown, khqrKind, method, setMethod]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pay now</DialogTitle>
          <DialogDescription className="sr-only">Pick payment method and confirm.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* v-pos-checkout-lean — no Receipt row: the kind still follows
              the Tax dropdown (Commercial unless VAT 10% is picked). */}
          <div>
            <Label className="text-xs text-gray-500">Payment method</Label>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {methodButton('cash',      <Banknote   className="h-5 w-5" />, 'Cash')}
              {methodButton('bank',      <Landmark   className="h-5 w-5" />, 'Transfer')}
              {/* v-pos-khqr-mark-gate — auto or manual, never both.
                  Inline colour on the icon (emerald for auto, gray
                  for manual) survives the button's own text-color
                  swap on active/inactive. */}
              {paywayKnown && khqrKind === 'auto' && methodButton('khqr',      <QrCode className="h-5 w-5" style={{ color: '#059669' }} />, 'KHQR')}
              {paywayKnown && khqrKind === 'manual' && methodButton('khqr_mark', <QrCode className="h-5 w-5" style={{ color: '#9CA3AF' }} />, 'KHQR')}
              {/* v-pos-pay-later — unpaid: the invoice stays Progress. */}
              {methodButton('later', <Clock className="h-5 w-5" />, 'Pay later')}
              {/* v-pos-checkout-lean — Credit and Cheque are hidden at the till. */}
            </div>
          </div>

          {/* KHQR scan-to-pay panel. Renders every saved bank card
              that has a QR image; on a single-bank setup there's just
              one big card, on multi-bank tenants the customer picks
              their preferred rail and scans. Empty-state warns the
              cashier to upload a QR in POS Settings before this
              method can be used. */}
          {method === 'khqr' && (
            <div className="rounded-md border bg-white p-3 space-y-2">
              <div className="text-xs text-gray-600 text-center">
                Show the customer this code to scan and pay <b>{money(totalDue)}</b>.
              </div>

              {/* Layer 1 — PayWay session in flight or succeeded.
                  Mint + poll handled above; we just render whatever
                  state we got back. */}
              {paywayBusy && (
                <div className="flex items-center justify-center gap-2 text-xs text-gray-500 py-6">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating QR…
                </div>
              )}

              {paywaySession?.qrDataUrl && (
                <div className="flex flex-col items-center gap-2">
                  <img
                    src={paywaySession.qrDataUrl}
                    alt="PayWay KHQR"
                    className="h-56 w-56 object-contain bg-white border rounded"
                  />
                  <div className="text-[11px] text-gray-500 font-mono">{paywaySession.tranId}</div>
                  {paywaySession.status === 'pending' && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-700">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Waiting for customer payment…
                    </div>
                  )}
                  {paywaySession.status === 'paid' && (
                    <div className="text-xs font-medium text-emerald-700">
                      ✓ Payment received — finalising…
                    </div>
                  )}
                </div>
              )}

              {/* Layer 2 — gateway error or no session: fall back to
                  the static bank-QR cards uploaded in POS Settings so
                  the cashier isn't blocked. */}
              {!paywayBusy && (!paywaySession?.qrDataUrl) && (
                <>
                  {paywayError && (
                    <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                      PayWay error: {paywayError}. Showing saved KHQR fallback.
                    </div>
                  )}
                  {qrCards.length === 0 ? (
                    <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                      No KHQR uploaded yet. Open <b>POS Settings → Bank Account</b> and add a QR before using this method.
                    </div>
                  ) : (
                    <div className={`grid gap-3 ${qrCards.length > 1 ? 'grid-cols-2' : 'grid-cols-1 justify-items-center'}`}>
                      {qrCards.map(b => (
                        <div key={b.id} className="rounded border bg-gray-50 p-2 text-center">
                          <img src={b.qrDataUrl} alt={b.bankName || 'KHQR'} className="mx-auto h-44 w-44 object-contain bg-white" />
                          <div className="mt-1 text-xs font-medium text-gray-800 truncate">{b.bankName || 'KHQR'}</div>
                          {b.accountName && <div className="text-[10px] text-gray-500 truncate">{b.accountName}</div>}
                          {b.accountNumber && <div className="text-[10px] tabular-nums text-gray-600 truncate">{b.accountNumber}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* v-marketing-promotion — the campaigns this cart qualifies
              for, in the same Use / Reset shape as the loyalty rewards
              below so a cashier who has learnt one has learnt both.
              Unlike loyalty this shows for walk-ins too: a promotion
              belongs to the cart, not to a named customer. The code
              box is always here, so a coupon is never a thing you have
              to go looking for. */}
          {promoEval && (
            <div className="rounded-md border border-pink-200 bg-pink-50/50 p-3 space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <div className="text-[11px] font-semibold text-pink-800 inline-flex items-center gap-1.5 shrink-0">
                  <BadgePercent className="h-3.5 w-3.5" />
                  Promotions
                </div>
                <input
                  value={promoCode}
                  onChange={e => onPromoCodeChange(e.target.value.toUpperCase())}
                  placeholder="Promo code"
                  className="ml-auto w-36 rounded border border-pink-200 bg-white px-2 py-1 text-[12px] uppercase tracking-wide outline-none placeholder:normal-case placeholder:tracking-normal placeholder:text-gray-400 focus:border-pink-400 focus:ring-2 focus:ring-pink-200"
                />
              </div>
              {promoEval.offers.length === 0 && promoEval.blocked.length === 0 && (
                <div className="text-[11px] text-gray-500">Nothing running for this cart.</div>
              )}
              {(promoEval.offers.length > 0 || promoEval.blocked.length > 0) && (
                <ul className="space-y-1.5">
                  {promoEval.offers.map(o => {
                    const amount = fromUsd(Number(o.discountAmount)) ?? 0;
                    const isApplied = appliedPromos.has(o.promotionId);
                    return (
                      <li key={o.promotionId} className={`flex items-center gap-2 text-[12px] ${isApplied ? '' : 'opacity-60'}`}>
                        <BadgePercent className="h-3 w-3 text-pink-700 shrink-0" />
                        <span className="flex-1 truncate" title={o.note ? `${o.explain} — ${o.note}` : o.explain}>
                          <span className="font-medium">{o.name}</span>
                          {o.code && <span className="text-gray-500"> · {o.code}</span>}
                          <span className="text-rose-700 font-medium"> · −{money(amount)}</span>
                          <span className="text-gray-500"> · {o.explain}</span>
                        </span>
                        {/* v-promotion-short-reason — a few words, not a
                            sentence that runs off the end of the row. The
                            whole of it is on hover, for the rare case the
                            cashier is asked. */}
                        {!isApplied && o.note && (
                          <span className="text-[10px] text-gray-500 shrink-0 hidden sm:inline">{o.note}</span>
                        )}
                        <button
                          type="button"
                          onClick={() => onPromoToggle(o)}
                          className={isApplied
                            ? 'text-[10px] px-2 py-0.5 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 shrink-0'
                            : 'text-[10px] px-2 py-0.5 rounded border border-pink-300 bg-white text-pink-800 hover:bg-pink-100 shrink-0'}
                        >
                          {isApplied ? 'Remove' : 'Use'}
                        </button>
                      </li>
                    );
                  })}
                  {/* Why a campaign did NOT apply, in the words the
                      cashier can repeat to the customer. */}
                  {promoEval.blocked.map((b, i) => (
                    <li key={b.promotionId ?? `blocked-${i}`} className="flex items-center gap-2 text-[12px] text-gray-500">
                      <Ban className="h-3 w-3 shrink-0" />
                      <span className="flex-1 truncate">
                        {b.name && <span className="font-medium">{b.name} · </span>}
                        {b.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* v-loyalty-redeem-at-checkout — per-reward "Use / Reset"
              toggles for the picked customer's redeemable rewards.
              Includes v-loyalty-projected-redeem: a Stamp program
              whose card completes WITH this sale (4 stamps + 2
              qualifying in cart >= 5 target) surfaces here too.
              Hidden entirely for walk-in checkouts. */}
          {customerId && renderableRewards.length > 0 && (
            <div className="rounded-md border border-purple-200 bg-purple-50/50 p-3 space-y-2 text-sm">
              <div className="text-[11px] font-semibold text-purple-800 inline-flex items-center gap-1.5">
                <Gift className="h-3.5 w-3.5" />
                Loyalty rewards
                <span className="text-purple-600 font-normal">— apply this time or save for later</span>
              </div>
              <ul className="space-y-1.5">
                {renderableRewards.map((entry, idx) => {
                  const { programId, programName, programType, reward: r, redeemableCount } = entry;
                  const key = `${programId}:${idx}`;
                  const isApplied = applied.has(programId);
                  const appliedDelta = isApplied ? applied.get(programId)!.delta : null;
                  // For STAMP rewards, surface the running stamp
                  // total (current + projected earn from this
                  // cart) alongside the reward count so the
                  // cashier can eyeball "10 stamps → 2 free" at
                  // a glance instead of parsing the label.
                  const stampProg = programType === 'STAMP'
                    ? loyaltyState?.programs.find(p => p.programId === programId)
                    : null;
                  let stampTotalForDisplay: number | null = null;
                  if (stampProg && stampProg.rewardItemIds) {
                    const set = new Set(stampProg.rewardItemIds);
                    let projected = 0;
                    for (const l of cartLines) {
                      if (l.stockItemId && set.has(l.stockItemId)) projected += l.quantity;
                    }
                    stampTotalForDisplay = stampProg.currentStamp + projected;
                  }
                  // Same idea for POINT: "N pts → M × $X off (R pts remain)"
                  // reads faster than a raw label.
                  const pointProg = programType === 'POINT'
                    ? loyaltyState?.programs.find(p => p.programId === programId)
                    : null;
                  let pointBreakdown: {
                    total: number; remain: number;
                    redeemCost: number; redeemDiscount: number;
                  } | null = null;
                  if (pointProg && pointProg.pointRedeemCost && pointProg.pointRedeemDiscount) {
                    const perAmount = pointProg.pointEarnPerAmount ?? 0;
                    const projectedPts = perAmount > 0 ? Math.floor(subtotal / perAmount) : 0;
                    const totalPts = pointProg.currentPoint + projectedPts;
                    pointBreakdown = {
                      total: totalPts,
                      remain: totalPts - redeemableCount * pointProg.pointRedeemCost,
                      redeemCost: pointProg.pointRedeemCost,
                      // In the cart's currency, like the reward itself
                      // (renderableRewards skips one with no rate).
                      redeemDiscount: fromUsd(pointProg.pointRedeemDiscount) ?? 0,
                    };
                  }
                  return (
                    <li key={key} className="flex items-center gap-2 text-[12px]">
                      {programType === 'STAMP'
                        ? <StampIcon className="h-3 w-3 text-emerald-700" />
                        : <Star className="h-3 w-3 text-blue-700" />}
                      <span className="flex-1 truncate">
                        <span className="font-medium">{programName}:</span>{' '}
                        {r.kind === 'free_item' && stampTotalForDisplay != null ? (
                          <>
                            <b className="text-emerald-800">{stampTotalForDisplay}</b> stamp{stampTotalForDisplay === 1 ? '' : 's'}
                            {' → '}
                            <b className="text-emerald-800">{redeemableCount}</b> free item{redeemableCount === 1 ? '' : 's'}
                          </>
                        ) : r.kind === 'discount' && pointBreakdown ? (
                          <>
                            <b className="text-blue-800">{pointBreakdown.total}</b> pt{pointBreakdown.total === 1 ? '' : 's'}
                            {' → '}
                            <b className="text-blue-800">{redeemableCount}</b>
                            {' × ' + money(pointBreakdown.redeemDiscount)} off
                            <span className="text-gray-500"> ({pointBreakdown.remain} pt{pointBreakdown.remain === 1 ? '' : 's'} remain)</span>
                          </>
                        ) : (
                          r.label
                        )}
                        {/* $ deduction — POINT uses the BE-declared
                            amount; STAMP uses the per-toggle delta
                            (only visible once applied). */}
                        {(r.kind === 'discount' && r.discountAmount != null) && (
                          <span className="text-rose-700 font-medium"> · −{money(Number(r.discountAmount))}</span>
                        )}
                        {(r.kind === 'free_item' && appliedDelta != null) && (
                          <span className="text-rose-700 font-medium"> · −{money(appliedDelta)}</span>
                        )}
                      </span>
                      {isApplied ? (
                        <button
                          type="button"
                          onClick={() => toggleReward(programId, programName, programType, r, redeemableCount)}
                          className="text-[10px] px-2 py-0.5 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1"
                        >
                          Applied — Reset
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleReward(programId, programName, programType, r, redeemableCount)}
                          className="text-[10px] px-2 py-0.5 rounded border border-purple-300 bg-white text-purple-800 hover:bg-purple-100"
                        >
                          Use this time
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="rounded-md bg-gray-50 p-3 space-y-2 text-sm">
            {/* v-pos-cart-slim — the cart's Subtotal / Discount / Tax
                / Notes block now lives here. Discount, Tax, Notes are
                editable in the same layout the cart panel used to
                show, so cashiers trained on the old placement don't
                have to relearn anything. Display toggles from POS
                Settings still gate each row. */}
            <div className="flex justify-between">
              <span className="text-gray-600">Subtotal</span>
              <span className="tabular-nums">{money(subtotal)}</span>
            </div>

            {/* v-loyalty-redeem-at-checkout — the Discount row
                stays visible when a loyalty reward is applied so
                the cashier sees exactly what's coming off the
                cart. A small "Reward" chip beside the input
                signals that the amount was populated by the
                loyalty panel (as opposed to the cashier keying a
                manual discount). The duplicate "Discount amount"
                readout below is suppressed while a reward is on
                — the Loyalty panel + this row together already
                convey both source and total. */}
            {!showDiscount && discountAmount > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-600 inline-flex items-center gap-1.5">
                  Loyalty reward
                  <span className="inline-flex items-center gap-1 text-[9px] font-semibold px-1.5 py-0.5 rounded-full border border-purple-300 bg-purple-50 text-purple-800">
                    <Gift className="h-2.5 w-2.5" /> Reward
                  </span>
                </span>
                <span className="tabular-nums text-rose-700">−{money(discountAmount)}</span>
              </div>
            )}
            {showDiscount && (
              <div className="flex items-center gap-2">
                <span className="text-gray-600 flex-1 inline-flex items-center gap-1.5">
                  Discount
                  {applied.size > 0 && (
                    <span className="inline-flex items-center gap-1 text-[9px] font-semibold px-1.5 py-0.5 rounded-full border border-purple-300 bg-purple-50 text-purple-800">
                      <Gift className="h-2.5 w-2.5" /> Reward
                    </span>
                  )}
                </span>
                {/* Two choices → tabs (amount in the cart's currency, or %). */}
                <div role="tablist" aria-label="Discount type" className="inline-flex h-7 rounded-full bg-gray-200/70 p-0.5">
                  {(['amount', 'percent'] as const).map(k => {
                    const on = discountType === k;
                    return (
                      <button key={k} type="button" role="tab" aria-selected={on}
                        onClick={() => onDiscountTypeChange(k)}
                        className={`min-w-[2.25rem] rounded-full px-2.5 text-sm font-semibold transition ${on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                        {k === 'amount' ? moneySymbol(currency) : '%'}
                      </button>
                    );
                  })}
                </div>
                {/* The amount is in the cart's currency: whole riel for a riel cart. */}
                <NumericInput
                  value={discountDraft}
                  onChange={raw => { setDiscountDraft(raw); onDiscountValueChange(parseFloat(raw) || 0); }}
                  decimals={discountType === 'amount' && wholeUnits ? 0 : 2}
                  className="h-7 w-20"
                />
                {/* v-pos-discount-amount — what comes off, once there is a discount. */}
                {discountAmount > 0 && (
                  <span className="text-xs font-medium text-red-600 w-20 text-right tabular-nums" data-pos-discount-amount>
                    −{money(discountAmount)}
                  </span>
                )}
              </div>
            )}

            {/* V360 — Spin & Win coupon; only while Spin & Win is on */}
            {spinOn && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-gray-600 flex-1 inline-flex items-center gap-1.5">
                  <Ticket className="h-3.5 w-3.5 text-pink-600" /> Coupon
                </span>
                <Input
                  value={couponInput}
                  onChange={e => {
                    // Editing a checked code drops it — and the discount it applied.
                    if (coupon && couponDiscountApplied) onDiscountValueChange(0);
                    setCouponInput(e.target.value.toUpperCase()); setCoupon(null); setCouponError(null);
                  }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void checkCoupon(); } }}
                  placeholder="SPIN-XXXXXX"
                  className="h-7 w-36 font-mono text-xs"
                  aria-label="Coupon code"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={checkingCoupon || !couponInput.trim() || !!coupon}
                  onClick={checkCoupon}
                >
                  {checkingCoupon ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Check'}
                </Button>
              </div>
              {coupon && (
                <div className="flex items-start gap-2 rounded-md border border-green-200 bg-green-50 px-2.5 py-1.5 text-xs">
                  <Check className="h-3.5 w-3.5 text-green-700 mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-green-800">{coupon.label} — valid, will be marked used</div>
                    {(coupon.winnerName || coupon.winnerPhone) && (
                      <div className="text-green-700 truncate">{[coupon.winnerName, coupon.winnerPhone].filter(Boolean).join(' · ')}</div>
                    )}
                    {coupon.expiresAt && <div className="text-green-700">Valid until {fmtExpiry(coupon.expiresAt)}</div>}
                    {couponDiscount && showDiscount && (
                      couponDiscountApplied ? (
                        <div className="text-green-700">{couponDiscount.text} discount applied</div>
                      ) : (
                        <button
                          type="button"
                          className="mt-0.5 font-semibold text-blue-700 hover:underline"
                          onClick={() => { onDiscountTypeChange(couponDiscount.type); onDiscountValueChange(couponDiscount.value); }}
                        >
                          Apply {couponDiscount.text} discount
                        </button>
                      )
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      // Take back the discount this coupon applied, if it's still the one set.
                      if (couponDiscountApplied) onDiscountValueChange(0);
                      setCoupon(null);
                      setCouponInput('');
                    }}
                    className="text-green-700 hover:text-green-900"
                    aria-label="Remove coupon"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {couponError && <div className="text-xs text-red-600">{couponError}</div>}
            </div>
            )}

            {showTax && (
              <div className="flex items-center gap-2">
                <span className="text-gray-600 flex-1">Tax</span>
                <Select value={taxType ?? '__none'} onValueChange={v => onTaxTypeChange(v === '__none' ? null : v)}>
                  <SelectTrigger className="h-7 w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No tax</SelectItem>
                    <SelectItem value="1">VAT 10%</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-xs text-gray-500 w-20 text-right tabular-nums">{money(taxAmount)}</span>
              </div>
            )}

            {showNotes && (
              <div className="space-y-1">
                <span className="text-gray-600 text-xs">Notes</span>
                {/* v-pos-notes-multiline — Textarea instead of Input
                    so cashiers can add multi-line context (Enter
                    inserts a newline; the note flows through to the
                    invoice + receipt exactly as typed). */}
                <Textarea
                  value={notes}
                  onChange={e => onNotesChange(e.target.value)}
                  placeholder="Order note (optional)"
                  rows={2}
                  className="text-sm min-h-[3rem]"
                />
              </div>
            )}

            <div className="flex justify-between border-t pt-1.5">
              <span className="text-gray-600">Total</span>
              <span className="font-semibold">{money(totalDue)}</span>
            </div>
            {method === 'cash' && tenderCurrency !== currency && (
              <div className="flex justify-between">
                <span className="text-gray-600">Total {tenderCurrency}</span>
                <span className="font-semibold tabular-nums" data-pos-total-tender>{tenderMoney(totalInTender)}</span>
              </div>
            )}
            {method === 'cash' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-gray-600 flex-1">Received</span>
                  {/* v-single-currency-tenants — a won sale may be paid in
                      dollars when the company has a dollar–won rate; the
                      change is still worked out (and given) in won. */}
                  {/* Two currencies → tabs, not a dropdown (one tap each). */}
                  {altTender && tenderRate != null && (
                    <div role="tablist" aria-label="Received in" className="inline-flex h-8 rounded-full bg-gray-200/70 p-0.5">
                      {[currency, altTender].map(c => {
                        const on = tenderCurrency === c;
                        return (
                          <button key={c} type="button" role="tab" aria-selected={on}
                            title={`Paid in ${c}`}
                            onClick={() => setTenderAlt(c === altTender)}
                            className={`min-w-[2.5rem] rounded-full px-3 text-sm font-semibold transition ${on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                            {moneySymbol(c)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <Input
                    type="text"
                    inputMode={tenderWhole ? 'numeric' : 'decimal'}
                    value={receivedStr}
                    // Sanitize as the cashier types — digits + one dot
                    // only (digits only for riel / won). Keeps live editing
                    // responsive (an in-flight "1." doesn't collapse to
                    // "1") while blocking letters and stray characters.
                    onChange={e => setReceivedStr(e.target.value.replace(tenderWhole ? /[^\d]/g : /[^\d.]/g, ''))}
                    // Snap to 2 decimals on blur (whole units for riel / won)
                    // so the field always reads $0.90 / $12.00 shape when the
                    // cashier is done typing, matching Total + Change.
                    onBlur={() => setReceivedStr(moneyText(Number(receivedStr) || 0))}
                    className="h-8 w-28 text-right"
                  />
                </div>
                {tenderCurrency !== currency && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Rate $1 = {(tenderRate ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} {currency === 'USD' ? tenderCurrency : currency}</span>
                    <span className="tabular-nums">{money(received)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t pt-1.5">
                  <span className="text-gray-600">Change</span>
                  <span className={`font-semibold ${short ? 'text-red-600' : 'text-emerald-700'}`} data-pos-change>
                    {tenderCurrency === currency ? money(change) : tenderMoney(Math.max(0, tendered - totalInTender))}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button
            onClick={async () => {
              // v-loyalty-redeem-at-checkout — order matters:
              //  1) onSubmit runs the checkout, which fires the earn
              //     hook server-side. For "projected balance" cases
              //     (customer arrives with 4 stamps, buys 2 more →
              //     card completes with THIS sale), the balance is
              //     only ≥ target AFTER earn runs.
              //  2) Once checkout succeeded, burn the applied
              //     rewards from the freshly-elevated balance. Any
              //     failure here is a soft error — the customer
              //     already paid the discounted total, so we just
              //     toast and let admin reconcile via ADJUST.
              // Send cent-snapped values only. `received` is already
              // snapped by the auto-fill effect; non-cash methods use
              // the same clean total so the BE's amount check never
              // trips on a floating-point crumb (see totalDue doc).
              // Pay later needs someone to owe it: no customer → ask first.
              if (method === 'later' && !customerId) { onAskCustomer(); return; }
              const ok = await onSubmit(method, method === 'cash' ? received : method === 'later' ? 0 : totalDue, coupon?.code);
              if (!ok) return;
              committedRef.current = true;
              await commitLoyalty();
            }}
            // A typed-but-unchecked code would be silently dropped — the
            // cashier checks it (or clears it) first.
            disabled={saving || (method !== 'later' && short) || total <= 0 || (!!couponInput.trim() && !coupon)}
            // v-mark-paid-red — settling a sale is red, as on mobile.
            className="bg-red-600 hover:bg-red-700"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : method === 'later' ? <Clock className="h-4 w-4 mr-1.5" /> : <CreditCard className="h-4 w-4 mr-1.5" />}
            {method === 'later' ? (customerId ? 'Save unpaid' : 'Pick customer') : 'Confirm Payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ====================================================================
 *  Open-orders drawer (parked tickets)
 * =================================================================== */

interface DrawerProps {
  /** Omitted when the user lacks pos:delete — hides the trash button. */
  onDiscard?: (o: PosOrder) => void;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orders: PosOrder[];
  onResume: (o: PosOrder) => void;
}

function PosOpenOrdersDrawer({ open, onOpenChange, orders, onResume, onDiscard }: DrawerProps) {
  // Row-exit animation state. Tapping a row triggers a brief "fly
  // to the right + fade + shrink" transform on that row so the ticket
  // visually leaves the drawer toward the cart panel before the
  // drawer closes. onResume is deferred until the transform finishes
  // (~260 ms) — matches the CSS duration below.
  const [droppingId, setDroppingId] = useState<string | null>(null);
  // Collapse-by-default so the drawer stays compact even when a
  // busy day has piled up 20+ parked tickets. First 5 render;
  // "Show N more" reveals the rest. Reset to collapsed each time
  // the drawer reopens.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!open) { setDroppingId(null); setExpanded(false); }
  }, [open]);

  // v-shop-khqr-proof — payment proofs online customers attached (they
  // paid the shop's uploaded KHQR), by order id, and the one on screen.
  const [proofCounts, setProofCounts] = useState<Record<string, number>>({});
  const [proofOf, setProofOf] = useState<PosOrder | null>(null);
  const orderIds = orders.map(o => o.id).join(',');
  useEffect(() => {
    if (!open || !orderIds) return;
    let live = true;
    attachmentsApi.counts('pos', orderIds.split(','))
      .then(c => { if (live) setProofCounts(c); })
      .catch(() => { /* no paperclips is the safe reading */ });
    return () => { live = false; };
  }, [open, orderIds]);

  const handleResume = (o: PosOrder) => {
    if (droppingId) return;
    setDroppingId(o.id);
    setTimeout(() => { onResume(o); }, 260);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4" /> Open tickets
          </DialogTitle>
          <DialogDescription>Click a row to resume the cart.</DialogDescription>
        </DialogHeader>
        {orders.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-6">No parked tickets.</p>
        ) : (() => {
          // Sort a local copy oldest-first, then trim to the first 5
          // unless the user has expanded the list. Everything below
          // uses `visible`; `hidden` drives the "Show N more" pill.
          const sorted = [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          const visible = expanded ? sorted : sorted.slice(0, 5);
          const hiddenCount = sorted.length - visible.length;
          return (
          <>
          <ul className="divide-y border rounded-md max-h-80 overflow-auto">
            {visible.map(o => {
              const dropping = droppingId === o.id;
              return (
              <li
                key={o.id}
                className={`flex items-stretch transition-all duration-[260ms] ease-out ${
                  dropping ? 'opacity-0 translate-x-10 scale-95' : 'opacity-100'
                }`}
              >
                <button
                  onClick={() => handleResume(o)}
                  disabled={dropping}
                  className="flex-1 text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-3 min-w-0 disabled:cursor-default"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-sm">{o.queueNo}</span>
                      {/* Ticket open-time. Kept next to the queueNo so
                          the operator can spot old / stuck tickets at
                          a glance when the list is sorted oldest-first. */}
                      <span className="text-[11px] text-gray-500 tabular-nums">
                        {new Date(o.createdAt).toLocaleString(undefined, {
                          month: 'short', day: 'numeric',
                          hour: 'numeric', minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 truncate">{o.customerName ?? 'Walk-in'} · {o.items.length} item(s)</div>
                  </div>
                  <div className="text-sm font-semibold shrink-0">{formatCurrencyAmount(o.total, o.currency)}</div>
                  <ChevronRight className="h-4 w-4 text-gray-400 shrink-0" />
                </button>
                {/* The customer's payment proof — outside the resume
                    button, like the trash, so opening it doesn't also
                    resume the cart. */}
                {!!proofCounts[o.id] && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setProofOf(o); }}
                    className="px-2.5 text-primary hover:bg-primary/10 flex items-center justify-center gap-0.5 shrink-0"
                    title="Payment proof"
                    aria-label={`Payment proof for ${o.queueNo}`}
                  >
                    <Paperclip className="h-4 w-4" />
                    {proofCounts[o.id] > 1 && <span className="text-[11px] font-semibold tabular-nums">{proofCounts[o.id]}</span>}
                  </button>
                )}
                {/* Discard the parked ticket. Void-only — the row stays
                    in the DB for audit but drops off Open Sale. Kept
                    outside the resume button so a click on the trash
                    doesn't also resume the cart. */}
                {onDiscard && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onDiscard(o); }}
                    className="px-3 text-gray-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center shrink-0"
                    title="Remove open ticket (only unpaid)"
                    aria-label="Remove open ticket"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </li>
              );
            })}
          </ul>
          {/* Reveal-more / collapse control. Shown only when the
              full list is longer than the visible window. Kept as a
              plain button so it inherits the app-wide focus ring
              and stays keyboard-navigable. */}
          {(hiddenCount > 0 || expanded) && sorted.length > 5 && (
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              className="mt-2 w-full text-center text-xs text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 py-1.5 rounded"
            >
              {expanded ? 'Show less' : `Show ${hiddenCount} more`}
            </button>
          )}
          </>
          );
        })()}
      </DialogContent>
      {/* The proof itself: the shared attachments panel, read-only —
          it is the customer's, the till only looks. */}
      <Dialog open={!!proofOf} onOpenChange={v => { if (!v) setProofOf(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Paperclip className="h-4 w-4" /> Payment proof · {proofOf?.queueNo}
            </DialogTitle>
            <DialogDescription>{proofOf?.customerName ?? 'Walk-in'} · {formatCurrencyAmount(proofOf?.total, proofOf?.currency)}</DialogDescription>
          </DialogHeader>
          {proofOf && <ProofImages orderId={proofOf.id} />}
          {proofOf && <AttachmentsPanel docType="pos" docId={proofOf.id} readOnly />}
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

/** v-shop-khqr-proof — the customer's payment screenshots, shown rather
 *  than only listed: the cashier checks the amount and the shop's name
 *  at a glance. Fetched with the token (the download needs it) and
 *  dropped when the dialog closes. Anything not an image stays in the
 *  file list below. */
function ProofImages({ orderId }: { orderId: string }) {
  const [shots, setShots] = useState<{ id: string; url: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    const made: string[] = [];
    (async () => {
      try {
        const rows = await attachmentsApi.list('pos', orderId);
        const out: { id: string; url: string; name: string }[] = [];
        for (const r of rows.filter(a => a.contentType?.startsWith('image/'))) {
          const blob = await attachmentsApi.fetchBlob(r.id);
          // Closed while downloading: make no URL nobody will revoke.
          if (!live) return;
          const url = URL.createObjectURL(blob);
          made.push(url);
          out.push({ id: r.id, url, name: r.filename });
        }
        if (live) setShots(out);
      } catch { /* the file list below still offers each one */ }
    })();
    return () => { live = false; made.forEach(u => URL.revokeObjectURL(u)); };
  }, [orderId]);
  if (shots.length === 0) return null;
  return (
    <div className="space-y-2">
      {shots.map(s => (
        <img key={s.id} src={s.url} alt={s.name}
          className="w-full max-h-[55vh] object-contain rounded-lg border bg-gray-50" />
      ))}
    </div>
  );
}

/* ====================================================================
 *  Active-orders drawer (paid → fulfillment pipeline)  V165
 *
 *  Lists every paid order still moving through the kitchen flow:
 *    requested → accepted → in_progress → ready → done
 *  Done rows drop off the list. Each card shows the queue no, customer,
 *  total and the current status as a coloured pill, plus an Advance
 *  button (forward) and a small Back link (corrects fat-finger jumps).
 * =================================================================== */

interface ActiveDrawerProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orders: PosOrder[];
  onAdvance: (id: string, next: posApi.PosFulfillmentStatus) => void;
  /** V306 — parent-owned "Share to Kitchen" opener. Rendered as a
   *  small button in the header next to the filter chips. Optional
   *  so callers that don't want the button (e.g. a future
   *  read-only variant) can omit it. */
  onShareKitchen?: () => void;
}

function PosActiveOrdersDrawer({ open, onOpenChange, orders, onAdvance, onShareKitchen }: ActiveDrawerProps) {
  // Advancing is PATCH /pos/orders/{id}/fulfillment-status → pos:update.
  const { canUpdate } = useAuth();
  // v-pos-active-queue-kds — 1s ticker so the elapsed-time counter
  // on every card increments live while the drawer is open. Only
  // runs when the drawer IS open — a closed drawer doesn't need to
  // re-render every second.
  const [nowMs, setNowMs] = useState<number>(Date.now());
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  // v-kds-steps — filter chips: All, then one per step (Order ·
  // Accepted · Cooking · Ready). v-kds-recent-top — the order changed
  // last is on top: a new sale, or one just moved a step.
  const [filter, setFilter] = useState<KdsFilter>('all');
  const filtered = kdsVisible(orders, filter);
  const inProgressCount = orders.filter(o => o.fulfillmentStatus === 'in_progress' || o.fulfillmentStatus === 'ready').length;
  const pendingCount    = orders.filter(o => o.fulfillmentStatus === 'requested' || o.fulfillmentStatus === 'accepted').length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[96vw] xl:max-w-6xl flex flex-col max-h-[92vh] p-0 gap-0">
        <DialogHeader className="px-6 pt-5 pb-4 border-b shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="flex items-center gap-2 text-2xl font-bold">
                <ClipboardList className="h-5 w-5 text-gray-500" />
                Active Queue
              </DialogTitle>
              <DialogDescription className="mt-1 text-xs text-gray-500">
                {inProgressCount} Order{inProgressCount === 1 ? '' : 's'} in Progress
                {' · '}
                {pendingCount} Pending
              </DialogDescription>
            </div>
            {/* Filter chips + Share to Kitchen. The share button
                mirrors the Share Menu affordance on the POS header;
                pinning it inside the drawer keeps the KDS discovery
                path tight (operator is already looking at the
                board they want to hand off). Wraps: five step chips
                plus Share outgrow a tablet-width header. */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
              {onShareKitchen && (
                <button
                  type="button"
                  onClick={onShareKitchen}
                  className="inline-flex items-center gap-1.5 px-3 h-7 rounded-full border border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100 text-xs font-medium transition"
                  title="Get a shareable kitchen URL"
                >
                  <ChefHat className="h-3.5 w-3.5" />
                  Share to Kitchen
                </button>
              )}
              <KdsStepChips orders={orders} filter={filter} onChange={setFilter} />
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
          {filtered.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-16">
              {orders.length === 0 ? 'No active orders.' : 'No orders match this filter.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map(o => (
                <KdsOrderCard key={o.id} order={o} nowMs={nowMs} onAdvance={onAdvance} canAdvance={canUpdate('pos')} />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ====================================================================
 *  Receipt dialog (post-checkout)
 * =================================================================== */

/** Look up the SKU for a line item from the loaded items catalog.
 *  Cart lines snapshot name + price but not the SKU, so we resolve
 *  it back from {@code stockItemId} on render. Returns null when no
 *  link or no match. */
function lineSku(line: PosOrderItem, items: itemsApi.Item[]): string | null {
  if (!line.stockItemId) return null;
  const it = items.find(i => i.id === line.stockItemId);
  return it?.sku ?? null;
}

interface ReceiptDialogProps {
  order: PosOrder | null;
  settings: settingsApi.AccountingSettings;
  /** Items catalog — needed so the receipt body can resolve SKUs back
   *  from {@code stockItemId} for the optional line prefix. */
  items: itemsApi.Item[];
  /** Tenant profile — used to render address + phone under the shop
   *  name on the receipt. Null when the fetch failed / isn't loaded
   *  yet; the receipt drops those lines silently. */
  companyInfo: companyApi.CompanyInfo | null;
  /** v-receipt-follows-template — the tenant's default RECEIPT
   *  template. Null when they have not made one, which the builder
   *  reads as "POS settings alone", i.e. how receipts printed
   *  before. Passed down rather than fetched here so one request
   *  serves the page instead of one per sale. */
  receiptTpl: TemplateConfig | null;
  /** The sale's customer record — its phone / address print on the
   *  receipt. Null for a walk-in or a name typed without a record. */
  customer: { phone?: string | null; address?: string | null } | null;
  onClose: () => void;
}

function PosReceiptDialog({ order, settings, items, companyInfo, receiptTpl, customer, onClose }: ReceiptDialogProps) {
  // Auto-print once when the dialog first appears for a given order
  // and the tenant opted in. Tracking the last-printed id stops a
  // re-render from re-firing the print job.
  const printedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!order) return;
    if (!settings.posAutoPrint) return;
    if (printedRef.current === order.id) return;
    printedRef.current = order.id;
    // Slight delay so the dialog has painted before window.open —
    // some browsers refuse a pop-up triggered mid-render.
    const t = setTimeout(() => {
      const ok = printPosReceipt({ order, settings, items, company: companyInfo, customer, shopNameFallback: companyInfo?.name ?? undefined, template: receiptTpl });
      if (!ok) toast.error('Failed to open the print dialog.');
    }, 200);
    return () => clearTimeout(t);
  }, [order, settings, items, companyInfo, customer]);

  if (!order) return null;

  const when = new Date(order.checkedOutAt ?? order.createdAt);
  const datePart = when.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timePart = when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: true });
  // No POS shop name set → the company's own name, as the printout uses.
  const shopName = settings.posShopName?.trim() || companyInfo?.name?.trim() || 'SHOP NAME';

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-center">Payment received</DialogTitle>
          <DialogDescription className="sr-only">Receipt summary for the completed POS sale.</DialogDescription>
        </DialogHeader>

        <PosReceiptBody order={order} settings={settings} items={items}
                        shopName={shopName}
                        companyInfo={companyInfo} customer={customer}
                        datePart={datePart} timePart={timePart} />

        <DialogFooter>
          <Button variant="outline" onClick={() => {
            const ok = printPosReceipt({ order, settings, items, company: companyInfo, customer, shopNameFallback: companyInfo?.name ?? undefined, template: receiptTpl });
            if (!ok) toast.error('Failed to open the print dialog.');
          }}>
            <Printer className="h-4 w-4 mr-1.5" /> Print
          </Button>
          <Button onClick={onClose} className="bg-emerald-600 hover:bg-emerald-700">Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Receipt body styled to match the sample design — centered "Receipt"
 *  header + logo + shop name, big red total, customer block, item
 *  table with "Item / Amount" header, totals with bold Total Due,
 *  date + tilted PAID stamp, friendly "Thank you!" footer. Identical
 *  shape used for both the in-dialog preview and the print window
 *  (innerHTML copy). */
function PosReceiptBody({
  order, settings, items, shopName, companyInfo, customer, datePart, timePart,
}: {
  order: PosOrder;
  settings: settingsApi.AccountingSettings;
  items: itemsApi.Item[];
  shopName: string;
  /** Tenant profile — address + phone go under the shop name so the
   *  printed receipt carries the same contact block that appears on
   *  the invoice PDF. Optional; the rows drop when unset. */
  companyInfo: companyApi.CompanyInfo | null;
  customer?: { phone?: string | null; address?: string | null } | null;
  datePart: string;
  timePart: string;
}) {
  // v-pos-pay-later — a sale checked out unpaid (V454): no PAID stamp.
  const payLater = order.paymentMethod === 'later';
  const methodLabel = payLater ? 'PAY LATER' : (order.paymentMethod ?? 'cash').toUpperCase();
  const received = order.paymentReceived ?? order.total;
  const change   = order.paymentChange ?? 0;
  const logoUrl  = (settings.posLogoUrl ?? '').trim() || null;
  const customerName = order.customerName || 'Walk-in';
  const receiptNo = `PO-${String(order.queueSeq).padStart(3, '0')}`;
  const cashierParts = [order.createdByName, order.createdByPhone].filter(Boolean).join(' · ');
  // discountValue is the raw input (10 for "10%"), not money — print the
  // amount it took off, using the same rule as the cart total.
  const receiptDiscountAmount = order.discountType === 'percent'
    ? (Number(order.subtotal) * Number(order.discountValue)) / 100
    : Number(order.discountValue) || 0;
  // v-pos-cart-currency — the sale's own currency ("$1.50", "៛ 6,150").
  const money = (n: number) => formatCurrencyAmount(n, order.currency);

  return (
    <div id="pos-receipt" className="tabular-nums text-sm leading-relaxed bg-white px-6 py-5 border rounded-md w-full">
      {/* Header — small "Receipt" label + logo + shop name */}
      <div className="text-center text-base font-semibold text-gray-800">Receipt</div>
      {logoUrl && (
        <div className="text-center mt-2 mb-1">
          <img src={logoUrl} alt="" className="inline-block max-h-[72px] max-w-full object-contain" />
        </div>
      )}
      <div className="text-center text-lg font-bold mt-1">{shopName}</div>
      {/* Tenant contact block — hidden per row when the field is
          blank so a lean profile still gets a clean receipt. */}
      {(companyInfo?.address ?? '').trim() && (
        <div className="text-center text-xs text-gray-600 mt-1 whitespace-pre-line leading-snug max-w-xs mx-auto">
          {companyInfo!.address}
        </div>
      )}
      {(companyInfo?.phone ?? '').trim() && (
        <div className="text-center text-xs text-gray-600 mt-0.5 tabular-nums">
          Tel: {companyInfo!.phone}
        </div>
      )}
      {cashierParts && (
        <div className="text-center text-xs text-gray-500 mt-1">Cashier: {cashierParts}</div>
      )}

      <div className="border-t my-4" />

      {/* Big red total — anchors the slip; matches the sample's
          "amount due" headline. */}
      <div className="text-red-600 text-4xl font-bold tabular-nums">{money(order.total)}</div>
      <div className="text-xs text-gray-600 mt-1">Date {datePart} · {timePart}</div>

      {/* Customer block — labels left, values right. */}
      <div className="space-y-1.5 text-sm mt-4">
        <div className="flex justify-between gap-2">
          <span className="text-gray-500">Customer</span>
          <span className="font-medium truncate">{customerName}</span>
        </div>
        {/* The customer record's phone / address — each only when set,
            so a walk-in reads as before. The date isn't repeated: it is
            printed once, under the total. */}
        {(customer?.phone ?? '').trim() && (
          <div className="flex justify-between gap-2">
            <span className="text-gray-500">Phone</span>
            <span className="font-medium tabular-nums">{customer!.phone}</span>
          </div>
        )}
        {(customer?.address ?? '').trim() && (
          <div className="flex justify-between gap-4">
            <span className="text-gray-500 shrink-0">Address</span>
            <span className="font-medium text-right whitespace-pre-line break-words">{customer!.address}</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-gray-500">Receipt No.</span>
          <span className="font-medium">{receiptNo}</span>
        </div>
      </div>

      <div className="border-t my-4" />

      {/* Item table — bold "Item / Amount" header with its own
          divider, then rows with the description sub-line in
          smaller grey text below. */}
      <div className="flex justify-between font-semibold text-sm">
        <span>Item</span>
        <span>Amount</span>
      </div>
      <div className="border-t border-gray-800 mt-1 mb-2" />

      {order.items.map((i, idx) => {
        const sku = lineSku(i, items);
        const label = settings.posShowSku && sku ? `${sku}  ${i.name}` : i.name;
        return (
          <div key={i.id ?? idx} className="mb-2.5">
            <div className="flex justify-between gap-2 text-sm">
              <span className="truncate pr-2 flex-1">{label}</span>
              <span className="shrink-0 tabular-nums">{money(i.lineTotal)}</span>
            </div>
            <div className="flex justify-between gap-2 text-xs text-gray-500">
              <span className="truncate pr-2 flex-1 italic">{i.notes || ''}</span>
              <span className="shrink-0">
                {i.quantity}{i.quantity > 1 ? ` × items` : ` × item`}
              </span>
            </div>
          </div>
        );
      })}

      <div className="border-t my-4" />

      {/* Totals block. Subtotal only when it differs from total (no
          tax / no discount), then a bold "Total Due" line and the
          Paid Amount underneath. */}
      {(order.subtotal !== order.total) && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Subtotal</span>
          <span className="tabular-nums">{money(order.subtotal)}</span>
        </div>
      )}
      {receiptDiscountAmount > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Discount{order.discountType === 'percent' ? ` (${Number(order.discountValue)}%)` : ''}</span>
          <span className="tabular-nums">−{money(receiptDiscountAmount)}</span>
        </div>
      )}
      {order.taxAmount > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Tax{order.invoiceKind === 'tax' ? ' (VAT 10%)' : ''}</span>
          <span className="tabular-nums">{money(order.taxAmount)}</span>
        </div>
      )}
      <div className="flex justify-between font-bold text-lg mt-1.5">
        <span>Total Due</span>
        <span className="tabular-nums">{money(order.total)}</span>
      </div>
      <div className="flex justify-between text-sm mt-1">
        <span className="text-gray-600">Paid Amount</span>
        <span className="tabular-nums">{money(received)}</span>
      </div>
      {change > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Change</span>
          <span className="tabular-nums">{money(change)}</span>
        </div>
      )}
      {order.currency === 'USD' && (order.exchangeRate ?? 0) > 0 && (
        <div className="flex justify-between text-sm mt-1">
          <span className="text-gray-600">Total KHR (@ {(order.exchangeRate ?? 0).toLocaleString('en-US')})</span>
          <span className="tabular-nums">៛ {(order.total * (order.exchangeRate ?? 0)).toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
        </div>
      )}
      <div className="flex justify-between text-xs text-gray-500 mt-1.5">
        <span>Method</span>
        <span>{methodLabel}</span>
      </div>

      {/* Date on left, tilted PAID stamp on right — matches the
          sample's red stamp in the bottom-right corner. */}
      <div className="flex items-center justify-between mt-6 min-h-[48px]">
        <span className="text-red-600 text-sm font-medium">{datePart}</span>
        {settings.posShowPaidStamp && !payLater && (
          <span className="inline-block border-2 border-red-500 px-4 py-1 font-bold tracking-widest text-red-600 -rotate-6 text-base">
            PAID
          </span>
        )}
      </div>

      <div className="text-center text-gray-700 text-sm mt-4">Thank you!</div>
      {settings.posShowQueueNo && (
        <div className="text-center text-gray-400 text-xs mt-1">
          #{String(order.queueSeq).padStart(3, '0')}
        </div>
      )}
    </div>
  );
}

/* ====================================================================
 *  Modifier picker dialog (V142). Opens when the cashier taps an
 *  item with modifier groups configured (typically Drinks with Size +
 *  Sugar Level). Lets them pick one option per group; the dialog
 *  computes the price delta + a "Size M, Sugar 50%" note and commits
 *  it as a new cart line.
 * =================================================================== */

function ModifierPickerDialog({
  item, currency, rates, onCancel, onConfirm,
}: {
  item: itemsApi.Item | null;
  /** The cart's currency and rates. Option deltas are in the item's
   *  currency; they show — and the line is priced — in the cart's. */
  currency: PosCurrency;
  rates: CartRates;
  onCancel: () => void;
  onConfirm: (item: itemsApi.Item, priceDelta: number, noteText: string) => void;
}) {
  const groups = useMemo(
    () => (item ? itemsApi.parseModifiers(item.modifiers)?.groups ?? [] : []),
    [item],
  );
  // Default selection per group: required → first option; optional
  // → null until the user picks. Keyed by group index.
  const [picks, setPicks] = useState<Record<number, number | null>>({});
  useEffect(() => {
    if (!item) return;
    const init: Record<number, number | null> = {};
    groups.forEach((g, gi) => { init[gi] = g.required ? 0 : null; });
    setPicks(init);
  }, [item, groups]);

  if (!item) return null;

  const priceDelta = groups.reduce((acc, g, gi) => {
    const oi = picks[gi];
    if (oi == null) return acc;
    return acc + (g.options[oi]?.priceAdj ?? 0);
  }, 0);

  const noteText = groups
    .map((g, gi) => {
      const oi = picks[gi];
      if (oi == null) return null;
      return `${g.name} ${g.options[oi]?.label ?? ''}`.trim();
    })
    .filter(Boolean)
    .join(', ');

  // Refuse confirm if any required group is still unpicked. Optional
  // groups can be left as null.
  const blockedByRequired = groups.some((g, gi) => g.required && picks[gi] == null);
  // What addItemWithModifiers will charge: base + options, converted.
  // (The picker only opens when there is a rate; without one the
  // amounts show in the item's own currency.)
  const itemCur = item.currency || 'USD';
  const converted = priceInCart(item.unitPrice + priceDelta, item.currency, currency, rates);
  const shownCur = converted == null ? itemCur : currency;
  const finalPrice = converted ?? item.unitPrice + priceDelta;

  return (
    <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription className="sr-only">Customise this item before adding it to the cart.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {groups.map((g, gi) => (
            <div key={gi}>
              <div className="text-xs font-semibold text-gray-700 mb-1.5 inline-flex items-center gap-2">
                {g.name}
                {g.required && <span className="text-[10px] text-red-600">Required</span>}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {g.options.map((o, oi) => {
                  const active = picks[gi] === oi;
                  // v-round-100 — the option's step as the line charges it:
                  // rounded (base + option) less the rounded base, so the
                  // label never says +៛492 on a line that moves by ៛500.
                  const withOpt = converted == null ? null
                    : priceInCart(item.unitPrice + o.priceAdj, item.currency, currency, rates);
                  const base = converted == null ? null
                    : priceInCart(item.unitPrice, item.currency, currency, rates);
                  const adj = withOpt != null && base != null ? withOpt - base : o.priceAdj;
                  return (
                    <button
                      key={oi}
                      type="button"
                      onClick={() => setPicks(p => ({ ...p, [gi]: oi }))}
                      className={`rounded-md border px-2 py-2 text-sm transition text-left ${
                        active
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <div className="font-medium">{o.label}</div>
                      {adj !== 0 && (
                        <div className={`text-[11px] ${active ? 'text-emerald-600' : 'text-gray-500'}`}>
                          {adj > 0 ? '+' : '−'}{formatCurrencyAmount(Math.abs(adj), shownCur)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Live preview of what the cart line will look like. */}
          <div className="rounded-md bg-gray-50 p-3 text-sm space-y-0.5">
            <div className="flex justify-between font-semibold">
              <span>{item.name}</span>
              <span>{formatCurrencyAmount(finalPrice, shownCur)}</span>
            </div>
            {noteText && (
              <div className="text-xs italic text-emerald-700">· {noteText}</div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button
            disabled={blockedByRequired}
            onClick={() => onConfirm(item, priceDelta, noteText)}
            className="bg-emerald-600 hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4 mr-1.5" /> Add to cart
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * v-loyalty-mvp — customer panel below the cart. Shows each active
 * program's balance (points / stamps) and any redeemable rewards.
 * Cashier clicks "Apply" on a reward to redeem — the discount
 * amount is patched into the cart's discount slot so Total updates
 * before payment. Silent when there's no picked customer OR no
 * balance yet (walk-in customers never see this block).
 */
function LoyaltyPanel({
  state, onApplyReward, appliedProgramIds,
}: {
  state: CustomerLoyaltyState | null;
  /** Adds (or, when already applied, removes) the reward discount on the
   *  cart. Nothing is redeemed until payment is confirmed. */
  onApplyReward: (programId: string, discountAmount: number, programName: string) => void;
  appliedProgramIds: Set<string>;
}) {
  if (!state) return null;
  const anyBalance = state.programs.some(p =>
    p.currentPoint > 0 || p.currentStamp > 0 || p.rewards.length > 0
  );
  if (!anyBalance) return null;
  return (
    <div className="border-t bg-purple-50/50 px-3 py-2 space-y-1.5 shrink-0">
      <div className="text-[11px] font-semibold text-purple-800 inline-flex items-center gap-1">
        <Gift className="h-3 w-3" /> Loyalty
      </div>
      {state.programs.map(p => {
        const isStamp = p.programType === 'STAMP';
        return (
          <div key={p.programId} className="flex items-center gap-2 text-[11px]">
            {isStamp
              ? <StampIcon className="h-3 w-3 text-emerald-600" />
              : <Star className="h-3 w-3 text-blue-600" />}
            <span className="flex-1 truncate">
              <span className="font-medium">{p.programName}:</span>{' '}
              {isStamp
                ? <>{p.currentStamp}{p.stampTarget ? ` / ${p.stampTarget}` : ''} stamps</>
                : <>{p.currentPoint} pts</>}
            </span>
            {p.rewards.map((r, idx) => {
              const applied = r.kind === 'discount' && appliedProgramIds.has(p.programId);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() =>
                    r.kind === 'discount' && r.discountAmount != null
                      ? onApplyReward(p.programId, Number(r.discountAmount), p.programName)
                      : undefined
                  }
                  disabled={r.kind !== 'discount'}
                  className={`text-[10px] px-1.5 py-0.5 rounded border disabled:opacity-60 disabled:cursor-not-allowed ${
                    applied
                      ? 'border-purple-500 bg-purple-100 text-purple-900 hover:bg-purple-200'
                      : 'border-purple-300 bg-white text-purple-800 hover:bg-purple-100'}`}
                  title={applied ? 'Applied — redeemed when payment is confirmed. Click to undo.' : r.label}
                >
                  {r.kind === 'discount' ? (applied ? `Applied ${r.label} ✕` : `Apply ${r.label}`) : r.label}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

