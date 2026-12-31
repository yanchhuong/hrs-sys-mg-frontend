import { useEffect, useMemo, useRef, useState, Suspense } from 'react';
import { lazyWithReload } from '../../utils/lazyWithReload';
import {
  Loader2, Search, MapPin, AlertCircle, Store, Package,
  ShoppingCart, Plus, Minus, X, CheckCircle2, StickyNote,
  Navigation, ExternalLink, Info, Truck, Hand, QrCode, Banknote,
  Phone, Mail, ChevronLeft, ChevronRight, ArrowUp, Paperclip, ChevronDown,
} from 'lucide-react';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { toast } from 'sonner';
import * as shopApi from '../../api/shop';
import { PublicShopSpin } from './PublicShopSpin';
import { parseModifiers, type ItemModifiers } from '../../api/items';
// v-promotion-on-the-shelf — the shop payload carries the running
// campaigns; these two match a tile to its offer and word it.
import { shelfOfferFor, shelfOfferText, type PromotionShelfOffer } from '../../api/promotions';
import { deriveCategoryChips, normalCat, catLabel, KNOWN_LABELS } from '../../utils/categoryChips';
import { useI18n } from '../../i18n/I18nContext';
import { LanguageSwitcher } from '../common/LanguageSwitcher';
import { DropdownSelect } from '../common/DropdownSelect';
// v-shop-money-format — every price on this page reads in the shop's
// currency: "$1,234.50", or "៛ 6,150" for a riel shop (v-pos-cart-currency).
import { formatCurrencyAmount, isWholeUnitCurrency } from '../../utils/format';
// v-perf-lazy-map — customer-facing storefront page; most customers
// never open the delivery-location picker. Deferring leaflet keeps
// the shop menu's cold-load fast on mobile.
const MapPicker = lazyWithReload(() =>
  import('../common/MapPicker').then(m => ({ default: m.MapPicker })),
);

/** Customer's pick inside one modifier group. The cashier sees these
 *  baked into the line's notes field so they can fulfil the order
 *  without a side channel. */
interface SelectedModifier {
  group: string;
  label: string;
  priceAdj: number;
}

/** Render a stable key for a set of modifier picks so two cart rows
 *  for the same item with different picks don't collapse into one.
 *  Sorted to make the key order-independent. */
function modifierKey(mods: SelectedModifier[]): string {
  if (mods.length === 0) return '';
  return mods
    .map(m => `${m.group}=${m.label}`)
    .sort()
    .join('|');
}

/** Serialise the modifier picks + customer note into the single
 *  `notes` field the BE accepts. The cashier sees this on the cart
 *  row when they open the ticket: "Size: Large, Sugar: 50% | extra ice". */
function composeLineNotes(mods: SelectedModifier[], note: string): string | undefined {
  const modText = mods.map(m => `${m.group}: ${m.label}`).join(', ');
  const noteText = note.trim();
  if (!modText && !noteText) return undefined;
  if (modText && noteText) return `${modText} | ${noteText}`;
  return modText || noteText;
}

/**
 * Anonymous /shop/{code} landing page (V145).
 *
 * <p>Two slices:</p>
 * <ul>
 *   <li>Browse — fetches the tenant's menu, renders POS-style cards.
 *       Out-of-stock items (deduction-aware, mirrors POS) are filtered
 *       out before the grid.</li>
 *   <li>Order — tap a card to add 1, tap again to add another. A
 *       sticky cart bar at the bottom shows the count + running total
 *       and opens a checkout sheet where the customer types an
 *       optional name / phone / note and submits. The order lands on
 *       the cashier's Open Orders queue as an open PosOrder.</li>
 * </ul>
 */

// v-shop-dynamic-categories — chip list now mirrors the POS page:
// known categories in their brand-defined order, then any custom
// free-text labels the tenant has used alphabetically, then "Other"
// pinned to the tail. Category is a plain string (was a strict enum)
// so a tenant-typed "Pin" or "Hairpin" flows straight through.
// v-shared-category-chips — the well-known set, normalisation, label
// lookup, and chip-derivation moved to utils/categoryChips so POS and
// the Public Shop page share exactly one implementation. Importing
// here so a tenant's custom "Hairpin" / "Ring" category shows on
// both surfaces with the same order + label.
// Direct imports below (KNOWN_POS_CATEGORIES, normalCat, catLabel,
// deriveCategoryChips). No local re-declarations.

/** Per-item line in the local cart state. The map key is a composite
 *  of {@code item.id} + modifier signature so the same item with two
 *  different modifier sets keeps two separate rows. */
/** What the receipt shows, captured at submit — the cart is cleared the
 *  moment the order lands, and the server's answer carries only the
 *  queue number and total. */
interface ReceiptSnapshot {
  lines: Array<{ key: string; name: string; qty: number; unit: number; detail?: string }>;
  mode: 'pickup' | 'delivery';
  /** Delivery only: how the customer said they will pay. */
  payment?: string;
  name?: string;
  phone?: string;
  note?: string;
  placedAt: Date;
}

interface CartLine {
  /** Composite key the cart Map is indexed by — also the React key
   *  on each rendered row. Stable for a given (item, modifier set). */
  key: string;
  item: shopApi.PublicShopItem;
  qty: number;
  /** Customer picks inside each modifier group on the item. Empty
   *  array for items without modifiers. */
  modifiers: SelectedModifier[];
  /** Per-line note ("ice cubes please") — separate from the
   *  whole-order note at the bottom of the checkout sheet. */
  notes: string;
}

/** Set / update a document <meta> tag by name (or property when isProperty=true).
 *  Creates the element if missing; overwrites the content if present. Used
 *  for SEO + social preview crawlers on the public shop page. */
function setMeta(name: string, content: string, isProperty = false) {
  if (typeof document === 'undefined') return;
  const attr = isProperty ? 'property' : 'name';
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/** Set / update a document <link rel="..."> tag. Used for canonical URL. */
function setLink(rel: string, href: string) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

/** Inject / update a JSON-LD structured-data <script> in the document
 *  head. `id` keys the element so re-mounts overwrite rather than
 *  duplicate. Removes any {@code undefined} branches before
 *  serialising so the resulting JSON doesn't ship stray "undefined"
 *  literals that Google's parser rejects. */
function setJsonLd(id: string, data: unknown) {
  if (typeof document === 'undefined') return;
  const attrId = `ld-${id}`;
  let el = document.head.querySelector<HTMLScriptElement>(`script[data-ld-id="${attrId}"]`);
  if (!el) {
    el = document.createElement('script');
    el.type = 'application/ld+json';
    el.setAttribute('data-ld-id', attrId);
    document.head.appendChild(el);
  }
  // Drop undefined leaves so JSON.stringify doesn't leave holes.
  const clean = JSON.parse(JSON.stringify(data));
  el.textContent = JSON.stringify(clean);
}

/** Page size for the shop's infinite-scroll grid. Tiles are cheap to
 *  render but 200+ at once punishes low-end phones — 24 fills 4-5 rows
 *  on desktop, ~8-12 rows on mobile. */
const SHOP_PAGE_SIZE = 10;

/** Per-line unit price = base + sum of selected modifier price deltas. */
function lineUnitPrice(line: CartLine): number {
  return Number(line.item.unitPrice) + line.modifiers.reduce((s, m) => s + Number(m.priceAdj || 0), 0);
}

/** The extra prices an item's options add, positive ones only. */
function optionPrices(item: shopApi.PublicShopItem): number[] {
  return (parseModifiers(item.modifiers)?.groups ?? [])
    .flatMap(g => g.options.map(o => Number(o.priceAdj) || 0))
    .filter(p => p > 0);
}

/** The price a shop card shows. An item at $0.00 whose options carry the
 *  price (Size S +$1.50 / M +$2.00) shows its cheapest option. One with
 *  no price at all shows none ('') — a $0.00 on the card reads as free.
 *  Some shops price at the counter (jewellery by weight and the day's
 *  gold rate), so those items stay listed, just unpriced
 *  (v-shop-unpriced). */
function shopPriceLabel(item: shopApi.PublicShopItem, t: Translate, currency: string): string {
  const base = Number(item.unitPrice) || 0;
  if (base > 0) return formatCurrencyAmount(base, currency);
  const adds = optionPrices(item);
  return adds.length ? fill(t('shop.from'), { price: formatCurrencyAmount(Math.min(...adds), currency) }) : '';
}

/* v-shop-i18n — the shop speaks English / ខ្មែរ / 中文 (the globe in its
 * header). What the shop wrote itself — item names, descriptions, its
 * own categories — stays as written; notes sent to the cashier stay in
 * English for the staff. */
type Translate = (key: string, fallback?: string) => string;
/** `{name}` placeholders filled in. */
const fill = (text: string, vars: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
/** A category chip: the built-in ones translated, a shop's own as typed. */
function shopCatLabel(key: string, t: Translate): string {
  return key === 'all' || key in KNOWN_LABELS ? t(`shop.cat.${key}`) : catLabel(key);
}

export function PublicShopPage() {
  const { t } = useI18n();
  // v-shop-photo-wall — columns of the photo grid; follows the window width.
  const photoCols = useShopColumns();
  /** V315 — the pathname can now take two shapes:
   *    /shop/{tenantCode}           — tenant-wide QR
   *    /shop/table/{tableCode}      — per-table QR
   *  The router matches both under {@code /shop/*}; we parse the tail
   *  to pick which API call to make. When the "table" prefix is present
   *  we track {@code tableCode} instead of {@code code}. */
  const { code, tableCode } = useMemo(() => {
    if (typeof window === 'undefined') return { code: '', tableCode: '' };
    const parts = window.location.pathname.split('/').filter(Boolean);
    const i = parts.indexOf('shop');
    if (i < 0) return { code: '', tableCode: '' };
    if (parts[i + 1] === 'table' && parts[i + 2]) {
      return { code: '', tableCode: parts[i + 2] };
    }
    return { code: parts[i + 1] ?? '', tableCode: '' };
  }, []);
  const isTableMode = tableCode !== '';

  const [data, setData] = useState<shopApi.PublicShopPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Bumped by the "Try again" button on the unavailable screen so a
   *  network blip doesn't strand the customer on a dead page. */
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  // Phone: search starts as an icon at the end of the chip row, as on
  // the mobile app's Items screen; tapping it opens a full-width box
  // with the chips under it. It stays open while it holds text.
  const [searchOpen, setSearchOpen] = useState(false);
  const phoneSearchShown = searchOpen || search.length > 0;
  const phoneSearchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchOpen) phoneSearchRef.current?.focus(); }, [searchOpen]);
  const closePhoneSearch = () => { setSearch(''); setSearchOpen(false); };
  const [category, setCategory] = useState<string>('all');
  // v-shop-warehouse-filter — filter by warehouse name. Empty string
  // means "All warehouses"; matches the shape POS uses so the two
  // surfaces read as one system. Only surfaces on the UI when the
  // tenant has ≥ 2 distinct warehouse names in the loaded menu.
  const [warehouse, setWarehouse] = useState<string>('');
  // Infinite-scroll pagination — current cap on how many filtered
  // items are actually rendered. Bumped by SHOP_PAGE_SIZE when the
  // sentinel div at the bottom of the grid intersects the viewport.
  // Resets to SHOP_PAGE_SIZE whenever search or category changes so
  // a fresh filter always starts from the top.
  const [visibleCount, setVisibleCount] = useState<number>(SHOP_PAGE_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  // v-shop-chip-scroll-arrows — visible left / right chevron buttons
  // that slide the category strip on click. The strip is already
  // touch-swipeable via .chip-row, but a mouse-only laptop customer
  // on a narrow window has no obvious affordance to reach the chips
  // that fell off-screen. The arrows appear only in the direction
  // that has hidden content and hide when the strip fits entirely
  // (so wide screens with a short chip set stay clean).
  // "Back to top" FAB — appears once the customer has scrolled past
  // ~one viewport so the button never shows on short menus.
  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);
  // Cloudflare Turnstile — invisible captcha shown in the checkout
  // sheet. Token is emitted by the widget's onSuccess callback and
  // sent with the order submit. Cleared after each successful submit
  // + when the widget is reset (see effect below).
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);

  /** Cart keyed by stockItemId so a re-tap on the same item increments
   *  the qty without duplicating the row. Reset on a successful
   *  submit so the customer can place another order if they want. */
  const [cart, setCart] = useState<Map<string, CartLine>>(new Map());
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** Set after a successful submit — drives the receipt screen. */
  const [confirmed, setConfirmed] = useState<shopApi.PublicOrderResult | null>(null);
  /** The order as the customer placed it, for the receipt (see ReceiptSnapshot). */
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null);

  // Customer-typed fields. All optional; the server falls back to
  // "Walk-in (Online)" if name is blank.
  const [custName, setCustName] = useState('');
  /** v-shop-checkout-fold — optional fields (item notes, the pickup
   *  contact, the order note) stay folded until "More details". */
  const [moreOpen, setMoreOpen] = useState(false);
  const [custPhone, setCustPhone] = useState('');
  const [custNote, setCustNote] = useState('');
  /** Google Maps-style URL for pickup / delivery — either captured
   *  via the browser's geolocation API ("Use my location") or pasted
   *  by the customer (any maps.google.com / maps.app.goo.gl share
   *  link works). Appended to the order's notes on submit so the
   *  cashier can click straight through to Google Maps from the
   *  ticket. */
  const [pickupLocation, setPickupLocation] = useState('');
  /** v-shop-pin-map — modal for picking a delivery location on a
   *  Leaflet map. Confirmed pin becomes a google.com/maps?q=lat,lng
   *  URL which lands in {@link pickupLocation}. */
  const [pinOpen, setPinOpen] = useState(false);
  const [pinLatLng, setPinLatLng] = useState<{ lat: number; lng: number } | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  /** Fulfilment mode. {@code pickup} keeps the contact fields
   *  optional; {@code delivery} marks Name + Phone + Location as
   *  required AND surfaces the payment-method picker. */
  const [orderMode, setOrderMode] = useState<'pickup' | 'delivery'>('pickup');
  /** Customer's payment preference for delivery orders. Cash means
   *  "Cash on hand" — they pay the delivery person on arrival.
   *  KHQR means they'll scan a QR sent by the merchant. Recorded
   *  in the order's notes so the cashier knows which channel to
   *  arrange. Pickup orders keep "Payment happens in person" and
   *  skip this picker. */
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'khrqr'>('cash');
  /** Active PayWay session for the KHQR flow. Null while no
   *  session is open. Polled at 2s intervals; flipping to
   *  status='paid' marks the order as pre-paid before submit. */
  const [paywaySession, setPaywaySession] = useState<shopApi.PublicPayWaySession | null>(null);
  const [paywayBusy, setPaywayBusy] = useState(false);
  const [paywayError, setPaywayError] = useState<string | null>(null);
  /** One-attempt guard so a failed mint doesn't retry-storm the
   *  gateway on every state flip. Reset when (cart total, method,
   *  mode) changes. Pattern mirrors the POS checkout dialog. */
  const paywayAttemptKeyRef = useRef<string | null>(null);
  /** v-shop-khqr-proof — the screenshot of a payment to the shop's
   *  uploaded KHQR, sent with the order. Optional: the cashier can still
   *  check the bank app. PayWay needs none — it confirms by itself. */
  const [proofFile, setProofFile] = useState<File | null>(null);

  /** One-tap geolocation → composed Google Maps URL. Soft-fails on
   *  permission denied / unsupported / timeout so the customer can
   *  fall back to pasting a link manually. */
  const useMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error(t('shop.geo_unavailable'));
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        // Maps URLs API — opens a pin at the supplied coordinates on
        // both desktop google.com/maps AND the Maps mobile app.
        setPickupLocation(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`);
        setGeoBusy(false);
        toast.success(t('shop.location_captured'));
      },
      err => {
        setGeoBusy(false);
        const msg = err.code === err.PERMISSION_DENIED
          ? t('shop.location_denied')
          : t('shop.location_failed');
        toast.error(msg);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  };

  useEffect(() => {
    if (!code && !tableCode) {
      setError(t('shop.missing_code'));
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = isTableMode
          ? await shopApi.getPublicMenuByTable(tableCode)
          : await shopApi.getPublicMenu(code);
        if (!cancelled) {
          setData(r);
          // ── SEO metadata ────────────────────────────────────────
          // Populate <title>, meta description, Open Graph + Twitter
          // Card tags so Google (and social preview crawlers) can
          // index the shop by its display name + address, and any
          // shared link surfaces a rich card. Googlebot executes JS
          // and reads these post-hydration values.
          const shopName = r.shopName || 'Shop';
          const desc = [
            `${shopName} — online menu.`,
            r.address ? `📍 ${r.address}` : null,
            `${r.items.length} products available.`,
          ].filter(Boolean).join(' ');
          document.title = `${shopName} — Menu`;
          setMeta('description', desc);
          setMeta('og:title', `${shopName} — Menu`, true);
          setMeta('og:description', desc, true);
          setMeta('og:type', 'website', true);
          setMeta('og:url', window.location.href, true);
          if (r.logoUrl) setMeta('og:image', r.logoUrl, true);
          setMeta('twitter:card', 'summary');
          setMeta('twitter:title', `${shopName} — Menu`);
          setMeta('twitter:description', desc);
          // Canonical link so Google doesn't treat query-string
          // variants (?utm=…) as duplicate pages.
          setLink('canonical', window.location.origin + window.location.pathname);
          // JSON-LD structured data — LocalBusiness schema. Tells
          // Google this is a real business, not a generic web page.
          // Unlocks rich results (map card, phone tap, address block)
          // and improves ranking for name + address searches. Values
          // are shallow-copied — no PII beyond what's already on the
          // banner. Injected as a <script type="application/ld+json">
          // in <head>.
          setJsonLd('shop-localbusiness', {
            '@context': 'https://schema.org',
            '@type': 'Store',
            name: shopName,
            url: window.location.href,
            image: r.logoUrl || undefined,
            telephone: r.phone || undefined,
            email: r.email || undefined,
            address: r.address ? {
              '@type': 'PostalAddress',
              streetAddress: r.address,
              addressCountry: r.country || undefined,
            } : undefined,
            hasOfferCatalog: {
              '@type': 'OfferCatalog',
              name: `${shopName} menu`,
              numberOfItems: r.items.length,
            },
          });
        }
      } catch (e) {
        if (cancelled) return;
        // v-api-unreachable-redirect — network-layer failure ("Failed
        // to fetch") means the backend is down or the customer's
        // connection dropped. Show a friendly maintenance toast + a
        // matching full-page banner instead of the raw error string —
        // a customer sitting on someone's menu shouldn't see the
        // scary "TypeError: Failed to fetch" default. Other errors
        // (404 shop-not-found, 5xx from a live server, etc.) keep
        // their original message so real bugs still surface.
        const isNetworkError = e instanceof TypeError;
        if (isNetworkError) {
          toast.error(t('shop.maintenance_toast'));
          setError(t('shop.maintenance'));
        } else {
          setError(e instanceof Error ? e.message : t('shop.not_found'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, tableCode, reloadKey]);

  // Browse page is shopper-facing: hide anything we couldn't actually
  // sell right now. Out-of-stock items add noise without a use case —
  // the customer can't order them and the cashier can't fulfil them.
  // A $0.00 item stays listed: some shops price at the counter
  // (jewellery by weight), and hiding them emptied those shops
  // entirely. Its card just shows no price (shopPriceLabel).
  const inStockItems = useMemo(() => {
    return data ? data.items.filter(it => it.inStock) : [];
  }, [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inStockItems.filter(it => {
      if (category !== 'all' && normalCat(it.category) !== category) return false;
      if (warehouse && (it.warehouseName ?? '') !== warehouse) return false;
      if (!q) return true;
      return it.name.toLowerCase().includes(q)
          || (it.description ?? '').toLowerCase().includes(q);
    });
  }, [inStockItems, search, category, warehouse]);

  // v-shop-warehouse-filter — distinct warehouse names present in the
  // loaded menu, sorted for a stable dropdown order. Only rendered
  // when the tenant has ≥ 2; a single-warehouse tenant sees no
  // filter (matches the POS single-warehouse behaviour).
  const warehouseOptions = useMemo(() => {
    const set = new Set<string>();
    for (const it of inStockItems) {
      const w = (it.warehouseName ?? '').trim();
      if (w) set.add(w);
    }
    return Array.from(set).sort();
  }, [inStockItems]);
  const showWarehouseFilter = warehouseOptions.length >= 2;

  // Load Cloudflare's Turnstile script once per page. The onload
  // callback is queued via cf-turnstile's implicit-loading contract
  // (see api.js docs). We attach an onload listener so the mount
  // effect below knows when the global `turnstile` object is ready.
  useEffect(() => {
    if (!data?.turnstile?.enabled) return;
    if (typeof document === 'undefined') return;
    const existing = document.querySelector<HTMLScriptElement>('script[data-cf-turnstile]');
    if (existing) return;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.setAttribute('data-cf-turnstile', 'true');
    document.head.appendChild(s);
  }, [data?.turnstile?.enabled]);

  // Mount the widget when the checkout sheet opens; unmount when it
  // closes. Cloudflare's global `turnstile` object exposes
  // .render(container, opts) and .remove(widgetId).
  useEffect(() => {
    if (!checkoutOpen) return;
    if (!data?.turnstile?.enabled) return;
    if (!data.turnstile.siteKey) return;
    let cancelled = false;
    const mount = () => {
      const container = turnstileContainerRef.current;
      const tsGlobal = (window as unknown as { turnstile?: {
        render: (el: HTMLElement, opts: Record<string, unknown>) => string;
        remove: (id: string) => void;
        reset: (id: string) => void;
      } }).turnstile;
      if (!container || !tsGlobal || cancelled) return false;
      const id = tsGlobal.render(container, {
        sitekey: data.turnstile!.siteKey,
        theme: 'auto',
        appearance: 'always',
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
      turnstileWidgetIdRef.current = id;
      return true;
    };
    if (!mount()) {
      // Script not ready yet — poll a few times until the global
      // appears (fires after the async script completes).
      const iv = window.setInterval(() => { if (mount()) window.clearInterval(iv); }, 250);
      const to = window.setTimeout(() => window.clearInterval(iv), 8000);
      return () => { cancelled = true; window.clearInterval(iv); window.clearTimeout(to); };
    }
    return () => {
      cancelled = true;
      const id = turnstileWidgetIdRef.current;
      const tsGlobal = (window as unknown as { turnstile?: { remove: (id: string) => void } }).turnstile;
      if (id && tsGlobal) tsGlobal.remove(id);
      turnstileWidgetIdRef.current = null;
      setTurnstileToken('');
    };
  }, [checkoutOpen, data?.turnstile?.enabled, data?.turnstile?.siteKey]);

  // Track vertical scroll to toggle the "back to top" floating button.
  // Threshold: 1 viewport height so it stays hidden on short menus
  // where the customer can already see everything without scrolling.
  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > window.innerHeight);
    onScroll(); // seed on mount
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Reset the visible window whenever the filter shrinks / changes so
  // "load more" starts fresh from the top on every search or category
  // change (no orphan "no items" gap because the pagination was still
  // pointing past the new result set).
  useEffect(() => { setVisibleCount(SHOP_PAGE_SIZE); }, [search, category, warehouse]);

  // IntersectionObserver on the sentinel div at the bottom of the
  // grid. When it enters the viewport (rootMargin=200px so it fires
  // a bit before the user hits the bottom), bump the visible window
  // by SHOP_PAGE_SIZE. Rebound every time `filtered` changes so the
  // observer is always pointing at the CURRENT bottom.
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    if (visibleCount >= filtered.length) return;  // already rendered all
    const io = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setVisibleCount(c => Math.min(c + SHOP_PAGE_SIZE, filtered.length));
        }
      },
      { rootMargin: '200px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [filtered.length, visibleCount]);

  // Rendered slice — used by the grid below. Kept as its own memo so
  // the paginated child list is memoized properly.
  const visibleItems = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );

  // v-shared-category-chips — chip strip + counts derived by the
  // shared helper so POS and this page can never drift on order,
  // normalisation, or empty-hiding rules. Same input shape (item
  // slice with .category); both surfaces feed their in-stock list.
  // v-shop-chip-counts-search — chip counts respect the current
  // search + warehouse filters so "Craft (9)" drops to "Craft (0)"
  // when the query matches nothing. Category filter is excluded
  // (else selecting a chip would zero every OTHER chip's count).
  const inStockSearched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inStockItems.filter(it => {
      if (warehouse && (it.warehouseName ?? '') !== warehouse) return false;
      if (!q) return true;
      return it.name.toLowerCase().includes(q)
          || (it.description ?? '').toLowerCase().includes(q);
    });
  }, [inStockItems, search, warehouse]);
  const { chipKeys, counts } = useMemo(
    // v-category-order — chips in the shop's saved category order.
    () => deriveCategoryChips(inStockSearched, data?.categoryOrder),
    [inStockSearched, data?.categoryOrder],
  );

  // v-shop-chip-scroll-arrows — recompute canScrollLeft / canScrollRight
  // whenever the strip scrolls, the viewport resizes, or the chip
  // v-shop-chip-parity — the previous scroll-arrow strip needed a
  // scrollLeft/scrollWidth observer to toggle the chevron
  // visibility. The +N-more popover pattern renders a fixed number
  // of chips, so the observer + smooth-scroll helper are gone.
  /** v-pos-cart-currency — the shop's currency (USD, KHR or KRW). Prices
   *  and option deltas arrive already in it; an older API sends none and
   *  means dollars. */
  const shopCurrency: shopApi.ShopCurrency = data?.currency || 'USD';
  /** v-single-currency-tenants — KHQR and PayWay carry dollars or riel
   *  only: a won shop offers cash alone (never a dollar charge for won). */
  const shopKhqrCurrency = shopCurrency === 'USD' || shopCurrency === 'KHR';
  const money = (n: number) => formatCurrencyAmount(n, shopCurrency);
  const cartLines = useMemo(() => Array.from(cart.values()), [cart]);
  const cartCount = useMemo(() => cartLines.reduce((s, l) => s + l.qty, 0), [cartLines]);
  const cartTotal = useMemo(() => {
    const sum = cartLines.reduce((s, l) => s + l.qty * lineUnitPrice(l), 0);
    // Riel and won have no coins below ៛ 1 / ₩ 1: their totals are whole.
    return isWholeUnitCurrency(shopCurrency) ? Math.round(sum) : sum;
  }, [cartLines, shopCurrency]);

  /** Mint a PayWay KHQR session whenever the customer has Delivery
   *  + KHQR active AND there's a positive cart total. One attempt
   *  per (cart-total, mode, method) tuple — a 4xx surfaces an error
   *  and stops; toggling the picker resets the guard so a retry is
   *  one tap away. Declared after {@code cartTotal} so the deps array
   *  doesn't trip JS's temporal-dead-zone check. */
  useEffect(() => {
    if (!checkoutOpen) return;
    if (orderMode !== 'delivery' || paymentMethod !== 'khrqr') return;
    // v-shop-khqr-proof — only PayWay mints; the shop's uploaded KHQR is
    // a fixed image the page already has.
    if (data?.khqrEnabled !== true) return;
    if (!shopKhqrCurrency) return;
    if (cartTotal <= 0) return;
    const key = `${cartTotal.toFixed(2)}|${shopCurrency}|${orderMode}|${paymentMethod}`;
    if (paywayAttemptKeyRef.current === key) return;
    paywayAttemptKeyRef.current = key;
    setPaywayError(null);
    setPaywayBusy(true);
    (async () => {
      try {
        // data.code, not the URL `code` — the URL code is '' in
        // table mode (/shop/table/{tableCode}), which minted against
        // /public/shop//payway-purchase and always failed.
        // v-pos-cart-currency — in the shop's currency, which every
        // price on this page (and so cartTotal) is in (USD or KHR here:
        // a won shop never mints, see shopKhqrCurrency).
        const s = await shopApi.mintShopPayWayPurchase(data?.code ?? code, cartTotal, shopCurrency === 'KHR' ? 'KHR' : 'USD');
        setPaywaySession(s);
      } catch (e) {
        setPaywayError(e instanceof Error ? e.message : t('shop.payway_failed'));
      } finally {
        setPaywayBusy(false);
      }
    })();
  }, [checkoutOpen, orderMode, paymentMethod, cartTotal, shopCurrency, shopKhqrCurrency, code, data?.code]);

  /** Poll the gateway every 2s while a pending session is on screen.
   *  When the customer's bank push lands, the session flips to 'paid'
   *  and the Submit button picks up the {@code tranId} to bake into
   *  the order's notes. */
  useEffect(() => {
    if (!paywaySession || paywaySession.status !== 'pending') return;
    let stopped = false;
    const t = setInterval(async () => {
      try {
        const next = await shopApi.getShopPayWayStatus(data?.code ?? code, paywaySession.tranId);
        if (stopped) return;
        if (next.status !== paywaySession.status) setPaywaySession(next);
        if (next.status === 'paid') clearInterval(t);
      } catch { /* swallow — try again next tick */ }
    }, 2000);
    return () => { stopped = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paywaySession?.tranId, paywaySession?.status, code, data?.code]);

  /** Reset PayWay state whenever the dialog closes or the customer
   *  switches away from Delivery+KHQR. Clears the attempt-key ref
   *  so reopening with the same picks retries cleanly. */
  useEffect(() => {
    if (checkoutOpen && orderMode === 'delivery' && paymentMethod === 'khrqr') return;
    setPaywaySession(null);
    setPaywayError(null);
    paywayAttemptKeyRef.current = null;
  }, [checkoutOpen, orderMode, paymentMethod]);

  /** Modifier picker target — set when the customer taps an item that
   *  carries a modifierGroups JSON. Null while no picker is open. */
  const [modifierTarget, setModifierTarget] = useState<shopApi.PublicShopItem | null>(null);
  /** v-shop-item-detail — item card tap opens this dialog so the
   *  customer can flip through multi-image carousels + read the full
   *  description before adding. Add-to-cart from inside the dialog
   *  routes back through {@link addOne} so modifiers still open the
   *  existing picker. */
  const [detailTarget, setDetailTarget] = useState<shopApi.PublicShopItem | null>(null);

  // Cart mutators — keep them out of the JSX so the buttons stay
  // terse. `addOne` is the tap-to-add path on the card itself;
  // items with modifiers go through the picker first.
  const addOne = (item: shopApi.PublicShopItem) => {
    const mods = parseModifiers(item.modifiers);
    if (mods && mods.groups.length > 0) {
      setModifierTarget(item);
      return;
    }
    addLine(item, [], '');
  };

  /** v-shop-cart-stock-cap — max qty a single line can carry. When
   *  the item tracks inventory (`deductionEnabled=true`) the cart
   *  can't hold more than the current on-hand stock — matches the
   *  POS per-line cap so a customer can't queue an order the
   *  checkout endpoint would refuse anyway. Service items
   *  (`deductionEnabled=false`) keep the 99-per-line cap. */
  const cartCapFor = (item: shopApi.PublicShopItem): number => {
    if (!item.deductionEnabled) return 99;
    const q = item.stockQty;
    if (typeof q !== 'number' || !Number.isFinite(q)) return 99;
    return Math.max(0, Math.floor(q));
  };

  /** Land a finalised line on the cart with the picked modifiers +
   *  empty note. If a matching (item, modifier-set) row already
   *  exists we increment its qty; otherwise we open a new row. */
  const addLine = (item: shopApi.PublicShopItem, modifiers: SelectedModifier[], notes: string) => {
    const key = `${item.id}|${modifierKey(modifiers)}`;
    const cap = cartCapFor(item);
    setCart(prev => {
      const next = new Map(prev);
      const cur = next.get(key);
      const target = cur ? cur.qty + 1 : 1;
      if (target > cap) {
        toast.error(fill(t('shop.only_on_hand'), { n: cap, item: item.name }));
        if (!cur) return prev;
        return next;
      }
      if (cur) next.set(key, { ...cur, qty: target });
      else     next.set(key, { key, item, qty: 1, modifiers, notes });
      return next;
    });
  };

  const setQty = (key: string, qty: number) => {
    setCart(prev => {
      const next = new Map(prev);
      const cur = next.get(key);
      if (!cur) return prev;
      if (qty <= 0) { next.delete(key); return next; }
      const cap = cartCapFor(cur.item);
      const capped = Math.min(99, cap, qty);
      if (capped < qty) {
        toast.error(fill(t('shop.only_on_hand'), { n: cap, item: cur.item.name }));
      }
      next.set(key, { ...cur, qty: capped });
      return next;
    });
  };
  const setLineNote = (key: string, notes: string) => {
    setCart(prev => {
      const next = new Map(prev);
      const cur = next.get(key);
      if (!cur) return prev;
      next.set(key, { ...cur, notes });
      return next;
    });
  };
  const removeLine = (key: string) => setQty(key, 0);
  const clearCart = () => setCart(new Map());

  const submit = async () => {
    if (cart.size === 0) return;
    // Delivery requires Name / Phone / Location. Bounce the submit
    // with a toast pointing at the first missing field instead of
    // letting an under-populated order land on the cashier's queue.
    if (orderMode === 'delivery') {
      if (!custName.trim()) { toast.error(t('shop.need_name')); return; }
      if (!custPhone.trim()) { toast.error(t('shop.need_phone')); return; }
      if (!pickupLocation.trim().startsWith('http')) {
        toast.error(t('shop.need_location')); return;
      }
    }
    setSubmitting(true);
    try {
      // Compose the order-level notes from fulfilment mode + (when
      // delivery) payment method + kitchen note + pickup-location URL.
      // The cashier sees all of this on the ticket — payment tells
      // them whether to send a KHQR or expect cash; the URL opens
      // the customer's pinned spot in Google Maps.
      const noteParts: string[] = [];
      noteParts.push(`Mode: ${orderMode === 'delivery' ? 'Delivery' : 'Pickup'}`);
      if (orderMode === 'delivery') {
        // Bake the PayWay tranId + status into the payment line so
        // the cashier can verify the scan from their PayWay sessions
        // list. "(paid · ...)" means the push already landed; "(pending · ...)"
        // means the QR was minted but the customer's bank push hasn't
        // arrived yet — the cashier should confirm before fulfilling.
        if (paymentMethod === 'khrqr' && paywaySession) {
          const tag = paywaySession.status === 'paid' ? 'paid' : 'pending';
          noteParts.push(`Payment: KHQR (${tag} · ${paywaySession.tranId})`);
        } else if (paymentMethod === 'khrqr' && data?.khqrEnabled !== true) {
          // The shop's uploaded KHQR: nothing confirms it but the cashier.
          // The note never claims a proof: the upload runs after this note
          // is saved and can fail. A proof that did land shows as the
          // paperclip on the ticket.
          noteParts.push('Payment: KHQR (shop QR · check the bank app)');
        } else {
          noteParts.push(`Payment: ${paymentMethod === 'khrqr' ? 'KHQR' : 'Cash on hand'}`);
        }
      }
      if (custNote.trim()) noteParts.push(custNote.trim());
      if (pickupLocation.trim().startsWith('http')) {
        noteParts.push(`Location: ${pickupLocation.trim()}`);
      }
      const composedOrderNote = noteParts.length ? noteParts.join('\n') : undefined;

      // Bot-protection: require a fresh Turnstile token when the widget
      // is enabled. The widget refreshes on submit success (see the
      // ref-based reset in the checkout sheet) so the same token is
      // never reused. Honeypot ("website") always ships as empty.
      if (data?.turnstile?.enabled && !turnstileToken) {
        toast.error(t('shop.need_botcheck'));
        setSubmitting(false);
        return;
      }
      const orderBody: shopApi.PublicOrderRequest = {
        customerName: custName.trim() || undefined,
        contactPhone: custPhone.trim() || undefined,
        notes: composedOrderNote,
        items: cartLines.map(l => ({
          stockItemId: l.item.id,
          quantity: l.qty,
          // Modifier picks + per-line note both land in `notes` so
          // the cashier sees "Size: Large, Sugar: 50% | extra ice"
          // when fulfilling the ticket — same convention POS uses
          // internally for per-line modifier notes.
          notes: composeLineNotes(l.modifiers, l.notes),
        })),
        turnstileToken: turnstileToken || undefined,
        website: '',  // honeypot — humans never fill this
      };
      // V315 — route through the table-scoped endpoint when the
      // customer arrived via /shop/table/{tableCode}, so the created
      // PosOrder gets tagged with table_id and the kitchen ticket
      // reads "Table 3" instead of a raw walk-in.
      const result = isTableMode
        ? await shopApi.submitPublicOrderByTable(tableCode, orderBody)
        : await shopApi.submitPublicOrder(code, orderBody);
      // v-shop-khqr-proof — the payment screenshot, onto the order just
      // made. The order stands either way; only the proof can fail here.
      if (proofFile && paymentMethod === 'khrqr' && data?.khqrEnabled !== true && result.proofToken) {
        try {
          await shopApi.uploadPaymentProof(data?.code ?? code, result.id, result.proofToken, proofFile);
          toast.success(t('shop.proof_sent'));
        } catch (e) {
          const why = e instanceof Error && e.message ? ': ' + e.message : '';
          toast.error(fill(t('shop.proof_failed'), { why }));
        }
      }
      setProofFile(null);
      setReceipt({
        lines: cartLines.map(l => ({
          key: l.key, name: l.item.name, qty: l.qty, unit: lineUnitPrice(l),
          detail: composeLineNotes(l.modifiers, l.notes),
        })),
        mode: orderMode,
        payment: orderMode === 'delivery'
          ? (paymentMethod === 'khrqr'
              ? (paywaySession?.status === 'paid' ? 'khqr_paid' : 'khqr')
              : 'cash')
          : undefined,
        name: custName.trim() || undefined,
        phone: custPhone.trim() || undefined,
        note: custNote.trim() || undefined,
        placedAt: new Date(),
      });
      setConfirmed(result);
      setCheckoutOpen(false);
      clearCart();
      setCustName('');
      setCustPhone('');
      setCustNote('');
      setMoreOpen(false);
      setPickupLocation('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('shop.order_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    // v-skeleton-loading — customers land on this page cold (no
    // service worker cache), so a menu-shaped skeleton makes the
    // wait feel faster than a centered spinner. Header + chip strip
    // stay as simple placeholders above the grid to avoid layout
    // jump when the real ones render in. v-shop-skeleton-parity-pos —
    // tile shape (2 rows below the image: name + price/badge row)
    // + count match the POS grid so both surfaces read identically
    // during load.
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-4">
          <div className="rounded-lg bg-white border p-4 space-y-2">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
          </div>
          <div className="flex gap-2 overflow-hidden">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-20 rounded-full shrink-0" />
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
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
        </div>
      </div>
    );
  }
  if (error || !data) {
    return (
      <FullPageState>
        <AlertCircle className="h-8 w-8 text-amber-500 mb-2" />
        <p className="text-base font-medium">{t('shop.unavailable')}</p>
        <p className="text-sm text-gray-500 mt-1">
          {error ?? t('shop.link_inactive')}
        </p>
        <p className="text-xs text-gray-400 mt-3 tabular-nums">
          {isTableMode ? `/shop/table/${tableCode}` : `/shop/${code}`}
        </p>
        {(code || tableCode) && (
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => { setError(null); setLoading(true); setReloadKey(k => k + 1); }}
          >
            {t('shop.try_again')}
          </Button>
        )}
      </FullPageState>
    );
  }

  // (Post-submit success is now a popup rendered inline further
  //  down — see the "Order received" Dialog block near the end of
  //  the return. The old full-page return has been removed so the
  //  menu remains visible behind the popup.)

  // V277 — frozen tenants keep the menu visible but stop taking
  // orders. Every "add to cart" affordance is disabled, the sticky
  // cart bar is hidden, and a banner explains the state to the
  // customer. Undefined on legacy responses → treated as false.
  const frozen = data.frozen === true;
  // V303 — tenant-flipped "Order Available" toggle on the Share
  // Menu dialog. Undefined on legacy payloads → treated as true so
  // pre-V303 shops keep accepting orders. Same effect as `frozen`
  // on the customer view (no cart, no checkout), but without the
  // "temporarily paused" banner — this is a deliberate tenant
  // choice, not a compliance state.
  const orderingEnabled = data.orderingEnabled !== false;
  // Combined gate — anything that hides cart / add-to-cart /
  // checkout reads off this so the two states behave the same.
  const orderingBlocked = frozen || !orderingEnabled;
  // V433 — the owner's "Photo wall" (Share dialog). Undefined on an older
  // API → on, as it was.
  const photoWall = data.photoWall !== false;
  // v-promotion-on-the-shelf — the campaigns running right now, one row
  // each. An empty list is the normal state (no Promotion module, or
  // nothing live), so every badge below simply does not render.
  const promoShelf = data.promotions ?? [];
  // V303 — KHQR payment button is hidden when the tenant hasn't
  // configured PayWay credentials. Undefined on legacy payloads →
  // treated as false to be safe (better to hide than to show a
  // button whose mint would 500).
  // v-single-currency-tenants — neither KHQR is offered in a won shop.
  const khqrEnabled = data.khqrEnabled === true && shopKhqrCurrency;
  /** v-shop-khqr-proof — PayWay off but the shop uploaded its own KHQR:
   *  that one is offered instead (never both), with an optional proof. */
  const manualKhqr = khqrEnabled || !shopKhqrCurrency ? [] : (data.manualKhqr ?? []);
  const khqrOffered = khqrEnabled || manualKhqr.length > 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Header banner */}
      <div className="bg-gradient-to-r from-blue-600 to-violet-600 text-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex items-start gap-4">
          <div className="h-14 w-14 rounded-xl bg-white/15 flex items-center justify-center shrink-0 overflow-hidden">
            {data.logoUrl
              ? <img src={data.logoUrl} alt="" className="h-full w-full object-cover" />
              : <Store className="h-7 w-7" />}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-3xl font-bold truncate flex items-center gap-2 flex-wrap">
              <span className="truncate">{data.shopName || t('shop.shop')}</span>
              {/* V315 — Table badge, only when the customer scanned a
                  per-table QR. Prominent enough that the operator
                  handing them the phone knows which table it's tied
                  to. Includes seat count when set. */}
              {data.tableLabel && (
                <span className="inline-flex items-center gap-1.5 bg-white text-blue-700 rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide">
                  {data.tableLabel}
                  {data.tableSeats ? (
                    <span className="text-blue-500 font-normal">· {fill(t('shop.seats'), { n: data.tableSeats })}</span>
                  ) : null}
                </span>
              )}
            </h1>
            <div className="mt-1 flex items-center gap-3 text-xs sm:text-sm text-white/85 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Store className="h-3.5 w-3.5" />
                {fill(t(counts.get('all') === 1 ? 'shop.product' : 'shop.products'), { n: counts.get('all') ?? 0 })}
              </span>
              {data.country && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {data.country}
                </span>
              )}
              <span className="inline-flex items-center gap-1 tabular-nums text-[11px] bg-white/15 px-1.5 py-0.5 rounded">
                {data.code}
              </span>
            </div>
            {/* V266 — company profile row (address / phone / email)
                + trailing "Powered by hr-share.com" brand link on the
                right. Always renders (even when no contact info is
                set) so the powered-by attribution is visible on
                every shop. Each contact chip is a link when the
                value is actionable (tel: / mailto:) so a phone tap
                opens the dialer on mobile. */}
            <div className="mt-2 flex items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-white/85 flex-wrap">
              {data.address && (
                <span className="inline-flex items-center gap-1 max-w-full">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate" title={data.address}>{data.address}</span>
                </span>
              )}
              {data.phone && (
                <a
                  href={`tel:${data.phone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  <Phone className="h-3.5 w-3.5" />
                  {data.phone}
                </a>
              )}
              {data.email && (
                <a
                  href={`mailto:${data.email}`}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {data.email}
                </a>
              )}
            </div>
            {/* Powered-by attribution on its own line, left-aligned
                under the contact row so it never elbows the shop's
                own metadata. */}
            <div className="mt-2 flex items-center justify-between gap-3 text-xs sm:text-sm text-white/85">
              <a
                href="https://hr-share.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-white"
              >
                {t('shop.powered_by')} <b className="text-white">hr-share.com</b>
              </a>
              {/* v-shop-i18n — English / ខ្មែរ / 中文, on the row with room
                  to spare so the shop's name keeps the full width. */}
              <LanguageSwitcher className="shrink-0 -my-1 -mr-2 text-white hover:bg-white/15 hover:text-white" />
            </div>
          </div>
        </div>
      </div>

      {/* V277 — orders-paused banner. Only when data.frozen === true.
          Sits BELOW the header/hero but ABOVE the sticky search bar so
          the customer sees it the moment they land, and it doesn't
          disappear when they scroll past the header. Amber (not red)
          because the shop is still browseable — a red alert would
          overstate the severity. */}
      {frozen && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden />
            <div className="text-sm text-amber-900">
              <p className="font-medium">{t('shop.paused_title')}</p>
              <p className="text-xs text-amber-800/80 mt-0.5">
                {t('shop.paused_body')}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Search + category chips — sticky at the top of the viewport
          once the customer scrolls past the banner. bg + backdrop-blur
          so items scrolling under it stay legible. Border-bottom draws
          a subtle separator when in sticky state (blends into the
          slate-50 page bg when at the top). */}
      <div className="sticky top-0 z-30 bg-slate-50/95 backdrop-blur-sm border-b border-slate-200/60">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 sm:py-4">
        {/* v-shop-single-row-filter — chips on the left (flex-grow,
            horizontal-scroll on narrow screens), search + warehouse
            pinned to the right. Mirrors POS's one-row strip so both
            surfaces read as one system. shrink-0 keeps the right-
            side inputs from squeezing; the chip-row scrolls
            independently when it overflows. */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
          {/* Phone, search open: the box takes the whole first line, as on
              the mobile app's Items screen, and the chips wrap to the line
              under it. Hidden from sm up, where the inline box below is. */}
          {phoneSearchShown && (
            <div className="sm:hidden basis-full flex items-center gap-2 h-10 px-3 rounded-xl bg-white shadow-sm border-2 border-transparent focus-within:border-blue-500 transition-colors">
              <Search className="h-4 w-4 shrink-0 text-gray-400" />
              <input
                ref={phoneSearchRef}
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') closePhoneSearch(); }}
                placeholder={t('shop.search')}
                aria-label={t('shop.search_label')}
                enterKeyHint="search"
                // 16px: iOS zooms the page into any smaller field.
                className="flex-1 min-w-0 bg-transparent text-base outline-none placeholder:text-gray-400"
              />
              <button
                type="button"
                onClick={closePhoneSearch}
                title={t('shop.close_search')}
                aria-label={t('shop.close_search')}
                className="shrink-0 -mr-1 p-1 rounded-full text-gray-400 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {/* v-shop-chip-parity — mirror POS's chip strategy: cap the
              visible chips at CHIP_LIMIT and roll the rest into a
              "+N more" popover. Beats the scroll-arrow strip for a
              tenant with 30+ colour-based categories (the shop-side
              category taxonomy trends deeper than POS's) — every
              category stays one click away instead of buried behind
              multiple scroll actions.

              Active-chip promotion: if the current filter lands in
              the overflow bucket, we shuffle it into the last
              visible slot so the operator always sees which
              category is selected. */}
          <div className="chip-row flex-1 min-w-0">
            {(() => {
              const CHIP_LIMIT = 4;
              const filtered = chipKeys
                .filter(key => key === 'all' || category === key || (counts.get(key) ?? 0) > 0);
              const activeIndex = filtered.indexOf(category);
              const overflowStart = CHIP_LIMIT - 1;
              let visibleKeys = filtered.slice(0, CHIP_LIMIT);
              let overflowKeys = filtered.slice(CHIP_LIMIT);
              if (activeIndex >= CHIP_LIMIT) {
                visibleKeys = [
                  ...filtered.slice(0, overflowStart),
                  filtered[activeIndex],
                ];
                overflowKeys = filtered
                  .slice(overflowStart)
                  .filter((_, i) => (i + overflowStart) !== activeIndex);
              }
              const chipButton = (key: string) => {
                const active = category === key;
                const count = counts.get(key) ?? 0;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCategory(key)}
                    className={`px-3 h-8 rounded-full border text-sm font-medium transition ${
                      active
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {shopCatLabel(key, t)}
                    <span className="ml-1 text-[11px] opacity-70">({count})</span>
                  </button>
                );
              };
              return (
                <>
                  {visibleKeys.map(chipButton)}
                  {overflowKeys.length > 0 && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="px-3 h-8 rounded-full border text-sm font-medium border-gray-200 bg-white text-gray-600 hover:bg-gray-50 transition"
                          title={fill(t('shop.more_categories'), { n: overflowKeys.length })}
                        >
                          {fill(t('shop.more'), { n: overflowKeys.length })}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-56 p-1 max-h-[60vh] overflow-y-auto hover-scroll-y">
                        {overflowKeys.map(key => {
                          const label = shopCatLabel(key, t);
                          const count = counts.get(key) ?? 0;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setCategory(key)}
                              className="w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-left hover:bg-gray-100"
                            >
                              <span>{label}</span>
                              <span className="text-[10px] text-gray-500">({count})</span>
                            </button>
                          );
                        })}
                      </PopoverContent>
                    </Popover>
                  )}
                </>
              );
            })()}
          </div>
          {/* Phone: just a search icon until it is tapped, so the chips
              get the width a 160px box used to take from them. */}
          {!phoneSearchShown && (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title={t('shop.search_label')}
              aria-label={t('shop.search_label')}
              className="sm:hidden h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl bg-white shadow-sm border border-gray-200 text-gray-600 hover:text-blue-600 active:scale-95 transition"
            >
              <Search className="h-5 w-5" />
            </button>
          )}
          {/* sm and up: the box is always there, pinned right. shrink-0
              so the chip row (flex-1) absorbs the remaining width. */}
          <div className="relative w-56 shrink-0 hidden sm:block">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('shop.search')}
              className="pl-8 bg-white h-9"
            />
          </div>
          {showWarehouseFilter && (
            <DropdownSelect
              value={warehouse}
              onChange={e => setWarehouse(e.target.value)}
              className="h-9 rounded-md border border-input bg-white px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-400 shrink-0 max-w-[160px] truncate"
              aria-label={t('shop.filter_warehouse')}
            >
              <option value="">{t('shop.all_warehouses')}</option>
              {warehouseOptions.map(w => (
                <option key={w} value={w}>{w}</option>
              ))}
            </DropdownSelect>
          )}
        </div>
        </div>
      </div>

      {/* Grid */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        {filtered.length === 0 ? (
          <div className="text-center text-sm text-gray-500 py-16">
            {inStockItems.length === 0
              ? t('shop.no_items')
              : t('shop.no_match')}
          </div>
        ) : (
          <>
            {photoWall ? (<>
            {/* v-shop-photo-wall — Pinterest-style (owner, 2026-12-01):
                only the pictures, each at its natural size — photos of
                different shapes give the columns their uneven, natural
                look — rounded, with a small gap. No text and no buttons on
                the page: a tap opens the item dialog (name, price, Add to
                cart). Items go into the columns in turn (1st left, 2nd
                next…), so nothing moves when "load more" adds at the
                bottom. */}
            <div className="flex items-start gap-1.5">
              {Array.from({ length: photoCols }, (_, ci) => (
                <div key={ci} className="flex-1 min-w-0 flex flex-col gap-1.5">
                  {visibleItems
                    .filter((_, i) => i % photoCols === ci)
                    .map(it => (
                      <PublicShopPin
                        key={it.id}
                        item={it}
                        promo={shelfOfferFor(promoShelf, it)}
                        onOpen={() => setDetailTarget(it)}
                      />
                    ))}
                </div>
              ))}
            </div>
            </>) : (<>
            {/* V433 — photo wall switched off: item cards like the POS grid
                (photo, name, price, + to order from the list). */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {visibleItems.map(it => (
                <PublicShopCard
                  key={it.id}
                  item={it}
                  currency={shopCurrency}
                  promo={shelfOfferFor(promoShelf, it)}
                  qtyInCart={cartLines
                    .filter(l => l.item.id === it.id)
                    .reduce((s, l) => s + l.qty, 0)}
                  onOpen={() => setDetailTarget(it)}
                  onAdd={() => addOne(it)}
                  onRemove={(() => {
                    // Unambiguous only when this item is on a single
                    // line. setQty deletes the row at zero, so the
                    // last - clears the item from the cart.
                    const lines = cartLines.filter(l => l.item.id === it.id);
                    if (lines.length !== 1) return undefined;
                    const only = lines[0];
                    return () => setQty(only.key, only.qty - 1);
                  })()}
                  orderingDisabled={orderingBlocked}
                />
              ))}
            </div>
            </>)}
            {/* Sentinel + "loading more…" indicator. The
                IntersectionObserver above watches this element — when
                it enters the viewport the visible window grows by
                SHOP_PAGE_SIZE. Hides once every filtered item is
                rendered. v-shop-loadmore-parity-pos — text + spinner
                match the POS sentinel so the two surfaces read
                identically during scroll-load. */}
            {visibleCount < filtered.length && (
              <div
                ref={loadMoreRef}
                className="mt-6 flex items-center justify-center text-xs text-gray-400 py-4"
              >
                {t('shop.loading_more')}
              </div>
            )}
            {visibleCount >= filtered.length && filtered.length > SHOP_PAGE_SIZE && (
              <div className="mt-6 text-center text-xs text-gray-400 py-3">
                {fill(t('shop.all_shown'), { n: filtered.length })}
              </div>
            )}
          </>
        )}
      </div>

      {/* "Back to top" floating action button — appears once the
          customer has scrolled past one viewport. Sits above the
          sticky cart bar on the right so neither obscures the other
          on mobile (bottom-24 when cart is showing, bottom-6 when it
          isn't). Smooth-scrolls to the top of the page. */}
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className={`fixed right-4 sm:right-6 z-30 h-11 w-11 rounded-full bg-blue-600 hover:bg-blue-700 text-white shadow-lg flex items-center justify-center transition-all
            ${cartCount > 0 ? 'bottom-24' : 'bottom-6'}`}
          aria-label={t('shop.back_to_top')}
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      )}

      {/* Sticky cart bar — visible whenever the customer has any
          items selected. Tapping it opens the checkout sheet where
          they can review / adjust quantities before submitting.
          V277 — hidden entirely when the shop is frozen; the BE
          would reject the order anyway and hiding the bar is a
          clearer signal than a disabled button. */}
      {/* V358 — Spin & Win. Renders nothing unless the owner switched it
          on. data.code is the shop code in both /shop/{code} and table mode. */}
      {data?.code && <PublicShopSpin shopCode={data.code} lifted={cartCount > 0 && !orderingBlocked} />}

      {cartCount > 0 && !orderingBlocked && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-white shadow-[0_-4px_12px_rgba(0,0,0,0.05)]">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative">
                <ShoppingCart className="h-6 w-6 text-blue-600" />
                <span className="absolute -top-1.5 -right-2 bg-blue-600 text-white text-[10px] font-bold rounded-full h-4 min-w-[1rem] px-1 flex items-center justify-center">
                  {cartCount}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {fill(t(cartCount === 1 ? 'shop.item_count' : 'shop.items_count'), { n: cartCount })} · {money(cartTotal)}
                </p>
                <p className="text-[11px] text-gray-500">{t('shop.review_submit')}</p>
              </div>
            </div>
            <Button
              onClick={() => setCheckoutOpen(true)}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {t('shop.view_order')}
            </Button>
          </div>
        </div>
      )}

      {/* Checkout sheet. The Radix Dialog primitive is already used
          elsewhere in the app, so I'm reusing it for visual
          consistency — sm:max-w-md keeps the sheet narrow on
          desktop, the dialog goes full-width on mobile by default. */}
      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <DialogContent className="sm:max-w-md p-0 gap-0 max-h-[90vh] flex flex-col">
          <DialogHeader className="px-5 py-4 border-b shrink-0">
            <DialogTitle className="flex items-center gap-1.5">
              {t('shop.your_order')}
              {/* Tooltip-only blurb — keeps the dialog header compact
                  while still surfacing the "what happens next" copy
                  on hover / long-press. */}
              <span
                className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                title={t('shop.order_hint')}
              >
                <Info className="h-4 w-4" />
              </span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t('shop.order_hint')}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
            {/* Cart lines */}
            {cartLines.length === 0 ? (
              <p className="text-center text-sm text-gray-500 py-6">
                {t('shop.cart_empty')}
              </p>
            ) : (
              <ul className="divide-y border rounded-md bg-white">
                {cartLines.map(line => {
                  const unit = lineUnitPrice(line);
                  return (
                  <li key={line.key} className="p-2.5 space-y-1.5">
                    <div className="flex items-center gap-3">
                      <div className="h-12 w-12 rounded bg-gray-100 overflow-hidden flex items-center justify-center shrink-0">
                        {line.item.imageUrl ? (
                          <img src={line.item.imageUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <Package className="h-5 w-5 text-gray-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{line.item.name}</p>
                        <p className="text-xs text-gray-500">
                          {money(unit)} {line.item.weightChi
                            ? `· ${shopApi.unitText(line.item)}`
                            : line.item.unit && `/ ${line.item.unit}`}
                        </p>
                        {/* Modifier summary, shown as small grey chips
                            so the customer can sanity-check their
                            picks before submitting. */}
                        {line.modifiers.length > 0 && (
                          <p className="text-[11px] text-gray-500 italic mt-0.5">
                            {line.modifiers.map(m => `${m.group}: ${m.label}`).join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setQty(line.key, line.qty - 1)}
                          className="h-7 w-7 rounded border flex items-center justify-center hover:bg-gray-50"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center text-sm font-medium">{line.qty}</span>
                        <button
                          type="button"
                          onClick={() => setQty(line.key, line.qty + 1)}
                          className="h-7 w-7 rounded border flex items-center justify-center hover:bg-gray-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeLine(line.key)}
                          className="h-7 w-7 rounded text-gray-400 hover:text-red-600 flex items-center justify-center"
                          title={t('shop.remove')}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {/* Per-line note — distinct from the whole-order
                        note at the bottom. Keeps "no straw" tied to
                        the Ice Latte instead of bleeding onto every
                        line. Optional, capped at 200 chars. */}
                    {(moreOpen || !!line.notes) && (
                    <div className="flex items-start gap-1.5 pl-15">
                      <StickyNote className="h-3 w-3 text-gray-400 mt-1.5 shrink-0" />
                      <Input
                        value={line.notes}
                        onChange={e => setLineNote(line.key, e.target.value)}
                        placeholder={t('shop.item_note')}
                        maxLength={200}
                        className="h-7 text-xs"
                      />
                    </div>
                    )}
                  </li>
                  );
                })}
              </ul>
            )}

            {/* Fulfilment-mode toggle. Pickup keeps the contact block
                optional (legacy); Delivery requires Name + Phone +
                Location and surfaces a payment-method picker. */}
            <div className="pt-2 space-y-2">
              <div className="grid grid-cols-2 gap-1.5 rounded-md border bg-gray-50 p-1">
                <button
                  type="button"
                  onClick={() => setOrderMode('pickup')}
                  className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-sm font-medium transition ${
                    orderMode === 'pickup'
                      ? 'bg-white shadow-sm text-blue-700'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Hand className="h-4 w-4" />
                  {t('shop.pickup')}
                </button>
                <button
                  type="button"
                  onClick={() => setOrderMode('delivery')}
                  className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-sm font-medium transition ${
                    orderMode === 'delivery'
                      ? 'bg-white shadow-sm text-blue-700'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Truck className="h-4 w-4" />
                  {t('shop.delivery')}
                </button>
              </div>
            </div>

            {/* Contact block. Labels + required asterisks toggle with
                the fulfilment mode — Pickup keeps everything optional;
                Delivery marks Name / Phone / Location required so the
                operator has what they need to fulfil the order. */}
            {/* v-shop-checkout-fold — what is required shows; what is not
                waits behind "More details". Delivery: name, phone and
                location show, the note folds. Pickup: everything folds.
                Flex order keeps one copy of each field. */}
            <div className="flex flex-col gap-2 pt-2">
              {orderMode === 'delivery' && (
              <p className="order-0 text-xs font-medium text-gray-500">
                {t('shop.delivery_details')}
              </p>
              )}
              <button
                type="button"
                onClick={() => setMoreOpen(v => !v)}
                aria-expanded={moreOpen}
                className="order-2 flex items-center justify-between rounded-md px-1 py-1 text-xs font-medium text-gray-500 hover:text-gray-700"
              >
                <span>{orderMode === 'pickup' ? t('shop.contact_optional') : t('shop.more_details')}</span>
                <ChevronDown className={moreOpen ? 'h-4 w-4 rotate-180 transition' : 'h-4 w-4 transition'} />
              </button>
              {(orderMode === 'delivery' || moreOpen) && (
              <div className={orderMode === 'delivery' ? 'order-1 space-y-2' : 'order-3 space-y-2'}>
              <Input
                value={custName}
                onChange={e => setCustName(e.target.value)}
                placeholder={t('shop.your_name') + (orderMode === 'delivery' ? ' *' : '')}
                maxLength={120}
                aria-required={orderMode === 'delivery'}
                className={orderMode === 'delivery' && !custName.trim() ? 'border-red-300' : ''}
              />
              <Input
                value={custPhone}
                onChange={e => setCustPhone(e.target.value)}
                placeholder={t('shop.phone') + (orderMode === 'delivery' ? ' *' : '')}
                inputMode="tel"
                maxLength={32}
                aria-required={orderMode === 'delivery'}
                className={orderMode === 'delivery' && !custPhone.trim() ? 'border-red-300' : ''}
              />

              {/* Pickup / delivery location. One tap "Use my location"
                  fills via GPS; the input below is also live so the
                  customer can paste any maps.google.com / maps.app.goo.gl
                  share link. The link is appended to the order's notes
                  on submit so the cashier can click it from the ticket.
                  Required when orderMode === 'delivery'. */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={useMyLocation}
                    disabled={geoBusy}
                    className="h-9 shrink-0"
                  >
                    {geoBusy
                      ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      : <Navigation className="h-3.5 w-3.5 mr-1.5" />}
                    {t('shop.use_my_location')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      // Seed the map with the existing pin (if any) or the last
                      // "Use my location" hit parsed out of pickupLocation.
                      const m = pickupLocation.match(/q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
                      if (m) setPinLatLng({ lat: Number(m[1]), lng: Number(m[2]) });
                      setPinOpen(true);
                    }}
                    className="h-9 shrink-0"
                  >
                    <MapPin className="h-3.5 w-3.5 mr-1.5" />
                    {t('shop.pin_on_map')}
                  </Button>
                  <Input
                    value={pickupLocation}
                    onChange={e => setPickupLocation(e.target.value)}
                    placeholder={t('shop.paste_map_link') + (orderMode === 'delivery' ? ' *' : '')}
                    inputMode="url"
                    maxLength={400}
                    aria-required={orderMode === 'delivery'}
                    className={`flex-1 min-w-[180px] ${
                      orderMode === 'delivery' && !pickupLocation.trim().startsWith('http')
                        ? 'border-red-300' : ''
                    }`}
                  />
                </div>
                {pickupLocation.trim().startsWith('http') && (
                  <div className="flex items-center gap-2 px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="flex-1 truncate" title={pickupLocation}>{pickupLocation}</span>
                    <a
                      href={pickupLocation}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 underline hover:text-emerald-900"
                    >
                      {t('shop.open')} <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setPickupLocation('')}
                      className="text-gray-400 hover:text-red-600"
                      title={t('shop.remove_location')}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
              </div>
              )}

              {moreOpen && (
              <Input
                value={custNote}
                onChange={e => setCustNote(e.target.value)}
                placeholder={t('shop.note')}
                maxLength={240}
                className="order-4"
              />
              )}
            </div>

            {/* Payment method — surfaces only for Delivery. Pickup
                orders are paid at the counter, so the picker would
                just add noise. The choice is recorded on the order's
                notes so the cashier knows whether to send a KHQR or
                expect cash on delivery. */}
            {orderMode === 'delivery' && (
              <div className="space-y-2 pt-2">
                <p className="text-xs font-medium text-gray-500">
                  {t('shop.payment_method')}
                </p>
                <div className={khqrOffered ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
                  {/* V303 — KHQR hidden entirely when the tenant
                      hasn't uploaded PayWay credentials. Only the
                      Cash option shows in that case (single-col
                      layout). */}
                  {khqrOffered && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('khrqr')}
                      className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2.5 text-sm font-medium transition ${
                        paymentMethod === 'khrqr'
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                      }`}
                    >
                      <QrCode className="h-4 w-4" />
                      KHQR
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2.5 text-sm font-medium transition ${
                      paymentMethod === 'cash'
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                    }`}
                  >
                    <Banknote className="h-4 w-4" />
                    {t('shop.cash_on_hand')}
                  </button>
                </div>

                {/* KHQR — render the dynamic PayWay QR. Mirrors the
                    POS scan-to-pay flow: busy spinner while minting,
                    error banner on credential / gateway failure,
                    QR image when the session is live, green "Paid"
                    pill once PayWay's push confirms the customer's
                    payment. */}
                {/* v-shop-khqr-proof — the shop's own KHQR (PayWay off).
                    A fixed image: the customer pays the amount shown
                    and can attach the confirmation screen, which the
                    cashier opens from the order. */}
                {paymentMethod === 'khrqr' && !khqrEnabled && manualKhqr.length > 0 && (
                  <div className="rounded-md border bg-white p-3 space-y-3">
                    <div className="text-xs text-gray-500 text-center">
                      {t('shop.scan_to_pay')} <span className="font-semibold tabular-nums">{money(cartTotal)}</span>
                    </div>
                    <div className="flex gap-3 overflow-x-auto hover-scroll-x justify-center">
                      {manualKhqr.map((b, i) => (
                        <div key={i} className="shrink-0 flex flex-col items-center gap-1">
                          <img src={b.qrDataUrl} alt={b.bankName || 'KHQR'}
                            className="w-44 h-44 object-contain bg-gray-50 rounded-md border" />
                          {b.bankName && <div className="text-xs font-semibold text-gray-800">{b.bankName}</div>}
                          {b.accountName && <div className="text-[11px] text-gray-500">{b.accountName}</div>}
                          {b.accountNumber && <div className="text-[11px] text-gray-500 tabular-nums">{b.accountNumber}</div>}
                        </div>
                      ))}
                    </div>
                    {proofFile ? (
                      <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span className="flex-1 min-w-0 truncate">{proofFile.name}</span>
                        <button type="button" onClick={() => setProofFile(null)} aria-label={t('shop.remove_attachment')}
                          className="text-emerald-700 hover:text-emerald-900">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 rounded-md border border-dashed border-gray-300 px-3 py-2.5 text-sm font-medium text-gray-700 hover:border-blue-400 hover:text-blue-700 cursor-pointer">
                        <Paperclip className="h-4 w-4" />
                        {t('shop.attach_proof')}
                        {/* The kinds the server keeps (it checks the bytes);
                            5 MB is its limit for a proof. */}
                        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" className="sr-only"
                          onChange={e => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            if (file.size > 5 * 1024 * 1024) {
                              toast.error(t('shop.file_too_large'));
                              return;
                            }
                            setProofFile(file);
                          }} />
                      </label>
                    )}
                  </div>
                )}

                {paymentMethod === 'khrqr' && khqrEnabled && (
                  <div className="rounded-md border bg-white p-3">
                    {paywayBusy && !paywaySession && (
                      <div className="flex items-center justify-center gap-2 text-sm text-gray-500 py-6">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t('shop.making_khqr')}
                      </div>
                    )}

                    {paywayError && !paywaySession && (
                      <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 leading-relaxed">
                        {paywayError}
                        <div className="mt-1 text-red-700/80">
                          {t('shop.payway_fallback')}
                        </div>
                      </div>
                    )}

                    {paywaySession?.qrDataUrl && (
                      <div className="flex flex-col items-center">
                        <div className="text-xs text-gray-500 mb-2">
                          {t('shop.scan_to_pay')} <span className="font-semibold tabular-nums">{money(cartTotal)}</span>
                        </div>
                        <div className="relative">
                          <img
                            src={paywaySession.qrDataUrl}
                            alt="PayWay KHQR"
                            className="w-44 h-44 object-contain bg-gray-50 rounded-md border"
                          />
                          {paywaySession.status === 'paid' && (
                            <div className="absolute inset-0 flex items-center justify-center bg-emerald-50/95 rounded-md border-2 border-emerald-500">
                              <div className="flex flex-col items-center text-emerald-700">
                                <CheckCircle2 className="h-10 w-10" />
                                <span className="text-sm font-semibold mt-1">{t('shop.paid')}</span>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="mt-2 text-[10px] text-gray-400 tabular-nums">
                          {t('shop.ref')}: {paywaySession.tranId}
                        </div>
                        {paywaySession.status === 'pending' && (
                          <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] bg-amber-100 text-amber-800 ring-1 ring-amber-200">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {t('shop.waiting_payment')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bot-protection row — Turnstile widget mounted here by
              the effect above when the tenant has captcha enabled.
              Honeypot input is a hidden autocomplete-off text field
              named "website" that legitimate humans never see or
              type into; the submit handler ships it as empty. Bots
              that fill every input based on name will populate it
              and the server 400s. */}
          {data?.turnstile?.enabled && (
            <div className="px-5 pt-3">
              <div ref={turnstileContainerRef} className="flex justify-center" />
            </div>
          )}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            style={{ position: 'absolute', left: '-10000px', width: '1px', height: '1px', opacity: 0 }}
          />

          <DialogFooter className="px-5 py-3 border-t shrink-0 gap-2 sm:gap-2">
            <div className="flex-1 text-left">
              <p className="text-[11px] text-gray-500">{t('shop.total')}</p>
              <p className="text-lg font-bold text-emerald-700">{money(cartTotal)}</p>
            </div>
            <Button
              variant="outline"
              onClick={() => setCheckoutOpen(false)}
              disabled={submitting}
            >
              {t('shop.keep_shopping')}
            </Button>
            <Button
              onClick={submit}
              disabled={submitting || cart.size === 0
                || (!!data?.turnstile?.enabled && !turnstileToken)}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {t('shop.submit_order')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modifier picker — opens when the customer taps an item that
          carries a modifierGroups JSON. Required groups force a pick
          before "Add to order" is enabled. Cancel returns to browse
          without mutating the cart. */}
      <ModifierPickerDialog
        item={modifierTarget}
        currency={shopCurrency}
        onCancel={() => setModifierTarget(null)}
        onConfirm={(mods) => {
          if (modifierTarget) addLine(modifierTarget, mods, '');
          setModifierTarget(null);
        }}
      />

      {/* v-shop-item-detail — image carousel + description + Add. */}
      <ItemDetailDialog
        item={detailTarget}
        currency={shopCurrency}
        promo={detailTarget ? shelfOfferFor(promoShelf, detailTarget) : null}
        qtyInCart={detailTarget
          ? cartLines.filter(l => l.item.id === detailTarget.id).reduce((s, l) => s + l.qty, 0)
          : 0}
        orderingDisabled={orderingBlocked}
        onClose={() => setDetailTarget(null)}
        onAdd={() => { if (detailTarget) addOne(detailTarget); }}
        onRemove={(() => {
          if (!detailTarget) return undefined;
          const lines = cartLines.filter(l => l.item.id === detailTarget.id);
          if (lines.length !== 1) return undefined;
          const only = lines[0];
          return () => setQty(only.key, only.qty - 1);
        })()}
      />

      {/* v-shop-pin-map — Leaflet-based location picker. Customer drops
          a pin (or searches by place name); we save it as a google.com/maps
          URL so the cashier ticket has a click-through the driver can use. */}
      <Dialog open={pinOpen} onOpenChange={setPinOpen}>
        <DialogContent className="sm:max-w-lg p-0 gap-0">
          <DialogHeader className="px-5 py-3 border-b">
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-blue-600" />
              {t('shop.pin_title')}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t('shop.pin_hint')}
            </DialogDescription>
          </DialogHeader>
          <div className="p-4">
            {/* v-perf-lazy-map — Suspense loads leaflet only when
                the customer opens this Pin Location dialog. */}
            <Suspense fallback={<div className="h-64 rounded-md border border-dashed border-gray-200 bg-gray-50 flex items-center justify-center text-xs text-gray-400">{t('shop.loading_map')}</div>}>
              <MapPicker
                lat={pinLatLng?.lat ?? null}
                lng={pinLatLng?.lng ?? null}
                onChange={(lat, lng) => setPinLatLng({ lat, lng })}
              />
            </Suspense>
          </div>
          <DialogFooter className="px-5 py-3 border-t">
            <Button variant="outline" onClick={() => setPinOpen(false)}>{t('shop.cancel')}</Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700"
              disabled={!pinLatLng}
              onClick={() => {
                if (!pinLatLng) return;
                const { lat, lng } = pinLatLng;
                setPickupLocation(`https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`);
                setPinOpen(false);
              }}
            >
              {t('shop.use_this_location')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt — shown after a successful submit: the shop, the queue
          number, what was ordered and the total, for the customer to
          show at the counter. Stays up until they close it (it used to
          auto-close after 8 s, too soon to be shown to anyone). The
          menu stays mounted behind it, so "another order" is instant. */}
      <Dialog open={!!confirmed} onOpenChange={(open) => { if (!open) { setConfirmed(null); setReceipt(null); } }}>
        <DialogContent className="sm:max-w-sm max-h-[92vh] overflow-y-auto p-0 gap-0">
          {/* Shop */}
          <div className="flex items-center gap-3 border-b border-dashed border-slate-200 px-5 pt-5 pb-4">
            {data?.logoUrl ? (
              <img src={data.logoUrl} alt="" className="h-10 w-10 rounded-lg object-cover" />
            ) : (
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-slate-100 text-slate-500">
                <Store className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{data?.shopName || t('shop.shop')}</p>
              {!!data?.phone && <p className="text-xs text-slate-500">{data.phone}</p>}
            </div>
          </div>

          {/* Order received + queue number */}
          <DialogHeader className="items-center px-5 pt-4 text-center">
            <CheckCircle2 className="h-9 w-9 text-emerald-500" />
            <DialogTitle className="text-center">{t('shop.order_received')}</DialogTitle>
            <DialogDescription className="text-center">
              {t('shop.show_receipt')}
            </DialogDescription>
          </DialogHeader>
          <div className="px-5 pt-3 text-center">
            <p className="text-[11px] font-medium text-slate-500">{t('shop.queue_no')}</p>
            <p className="text-4xl font-bold tabular-nums tracking-widest text-slate-900">{confirmed?.queueNo}</p>
            {receipt && (
              <p className="mt-1 text-xs text-slate-500">
                {receipt.placedAt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                {' · '}
                {receipt.placedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
          </div>

          {/* What was ordered. Line amounts as priced in the cart; the
              total is the server's, so it always matches the order. */}
          {receipt && receipt.lines.length > 0 && (
            <ul className="mx-5 mt-4 divide-y divide-slate-100 border-y border-dashed border-slate-200">
              {receipt.lines.map(l => (
                <li key={l.key} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900">
                      <span className="tabular-nums text-slate-500">{l.qty} ×</span> {l.name}
                    </p>
                    {!!l.detail && <p className="mt-0.5 text-xs text-slate-500">{l.detail}</p>}
                  </div>
                  <p className="shrink-0 text-right text-sm tabular-nums text-slate-900">
                    {l.unit > 0 ? money(l.unit * l.qty) : '—'}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-baseline justify-between px-5 pt-3">
            <span className="text-sm font-semibold text-slate-900">{t('shop.total')}</span>
            <span className="text-xl font-bold tabular-nums text-emerald-700">
              {money(Number(confirmed?.total ?? 0))}
            </span>
          </div>

          {/* How it will be fulfilled, and who ordered it. */}
          {receipt && (
            <dl className="mx-5 mt-3 space-y-1 rounded-lg bg-slate-50 px-3 py-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">{t('shop.order')}</dt>
                <dd className="font-medium text-slate-800">{receipt.mode === 'delivery' ? t('shop.delivery') : t('shop.pickup')}</dd>
              </div>
              {!!receipt.payment && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">{t('shop.payment')}</dt>
                  <dd className="font-medium text-slate-800">{receipt.payment === 'khqr_paid' ? t('shop.khqr_paid') : receipt.payment === 'khqr' ? 'KHQR' : t('shop.cash_on_hand')}</dd>
                </div>
              )}
              {!!receipt.name && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">{t('shop.name')}</dt>
                  <dd className="text-right font-medium text-slate-800">{receipt.name}</dd>
                </div>
              )}
              {!!receipt.phone && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">{t('shop.phone')}</dt>
                  <dd className="font-medium tabular-nums text-slate-800">{receipt.phone}</dd>
                </div>
              )}
              {!!receipt.note && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">{t('shop.note')}</dt>
                  <dd className="text-right text-slate-800">{receipt.note}</dd>
                </div>
              )}
            </dl>
          )}

          {/* No footer button: the dialog's own X closes it
              (v-dialog-close-consistency). */}
          <div className="pb-5" />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FullPageState({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6">
      <div className="text-center flex flex-col items-center">{children}</div>
    </div>
  );
}

/** v-shop-photo-wall — how many columns the photo grid has: 2 on a phone
 *  (as Pinterest), 3 from 640px, 4 from 1024px, 5 from 1280px. */
function useShopColumns(): number {
  const count = () => {
    if (typeof window === 'undefined') return 2;
    const w = window.innerWidth;
    return w >= 1280 ? 5 : w >= 1024 ? 4 : w >= 640 ? 3 : 2;
  };
  const [n, setN] = useState(count);
  useEffect(() => {
    const onResize = () => setN(count());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return n;
}

/** Enter / Space open the item, as a click does — the photo is a div with
 *  role="button", so the keyboard has to be wired by hand. */
function openOnKey(onOpen: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
  };
}

/**
 * v-shop-photo-wall — one item on the photo wall: only its picture, at its
 * natural size, rounded — no name, price or buttons on the page (owner,
 * 2026-12-01). A tap opens the item dialog, which has the name, price and
 * Add to cart. A sold-out item's picture is dimmed. Until the picture
 * loads it holds a 3:4 box (most shop photos), then takes the picture's
 * own height. An item without a picture keeps a plain square tile, so it
 * can still be opened and ordered.
 */
function PublicShopPin({ item, promo, onOpen }: {
  item: shopApi.PublicShopItem;
  /** v-promotion-on-the-shelf — the offer this photo is carrying, or
   *  null. The wall has no text at all, so the badge is the only thing
   *  that says "this one is on offer" before the dialog opens. */
  promo?: PromotionShelfOffer | null;
  onOpen: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // V280 — the small thumbnail (~15 KB) over the full cover (~200 KB).
  const cover = item.imageThumbUrl || shopApi.itemImages(item)[0] || '';
  const showImage = !!cover && !broken;
  const soldOut = !item.inStock || (item.deductionEnabled && typeof item.stockQty === 'number' && item.stockQty <= 0);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={openOnKey(onOpen)}
      aria-label={item.name}
      title={item.name}
      className={`group relative overflow-hidden rounded-2xl bg-gray-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        showImage && loaded ? '' : showImage ? 'aspect-[3/4]' : 'aspect-square'}`}
    >
      {showImage ? (
        <img
          src={cover}
          alt={item.name}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={loaded
            ? `block w-full h-auto transition group-hover:brightness-95 ${soldOut ? 'opacity-50' : ''}`
            : 'absolute inset-0 w-full h-full object-cover opacity-0'}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <Package className="h-10 w-10 text-gray-300" strokeWidth={1.25} />
        </div>
      )}
      {/* v-promotion-on-the-shelf — the wall carries no text, so without
          this the only way to know an item is on offer is to open it. */}
      {promo && (
        <span
          className="absolute top-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-full bg-pink-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow"
          title={promo.name}
        >
          {shelfOfferText(promo)}
        </span>
      )}
    </div>
  );
}

/** V433 — the item card for the photo wall switched off (POS-style), two tap targets:
 *   • whole card → opens the detail dialog (image carousel + full copy)
 *   • floating "+" pill on the bottom-right of the image → adds one
 *     directly, so a customer who's already decided doesn't have to
 *     open the dialog just to add.
 *  The image-count badge (+N extra images) sits top-left so it's the
 *  first thing the eye lands on above the product name. */
function PublicShopCard({
  item, currency, promo, qtyInCart, onOpen, onAdd, onRemove, orderingDisabled = false,
}: {
  item: shopApi.PublicShopItem;
  /** The shop's currency — the item's price is already in it. */
  currency: string;
  /** v-promotion-on-the-shelf — the offer this tile wears, or null. */
  promo?: PromotionShelfOffer | null;
  qtyInCart: number;
  onOpen: () => void;
  onAdd: () => void;
  /** Drop one from the cart. Passed ONLY when this item sits on
   *  exactly one cart line — with two lines (same item, different
   *  modifiers) the card cannot say which the customer meant, so it
   *  keeps the plain + and the corner badge, and the cart drawer
   *  stays the place to edit them. */
  onRemove?: () => void;
  /** V277 — shop is in frozen / orders-paused state. The card still
   *  renders (menu stays browsable), but every add-to-cart affordance
   *  is disabled so the customer can't queue up an order the BE would
   *  refuse. */
  orderingDisabled?: boolean;
}) {
  const { t } = useI18n();
  const [broken, setBroken] = useState(false);
  // V280 — prefer the small thumbnail (~15 KB) over the full cover
  // (~200 KB). Legacy items with no thumb fall back to imageUrls[0].
  const cover = item.imageThumbUrl || shopApi.itemImages(item)[0] || '';
  const showImage = !!cover && !broken;
  const totalImages = shopApi.itemImages(item).length;
  return (
    // Card is a div (not a button) so the nested Add button is valid
    // HTML — button-in-button breaks Firefox click routing. Keyboard
    // affordance kept via role/tabIndex/onKeyDown for accessibility.
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group relative flex flex-col text-left rounded-lg border bg-white overflow-hidden hover:border-blue-400 hover:shadow-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
    >
      <div className="aspect-square w-full bg-gray-50 flex items-center justify-center overflow-hidden shrink-0 relative">
        {showImage ? (
          <img
            src={cover}
            alt={item.name}
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
            loading="lazy"
            onError={() => setBroken(true)}
          />
        ) : (
          <Package className="h-12 w-12 text-gray-300" strokeWidth={1.25} />
        )}
        {/* v-promotion-on-the-shelf — the offer takes the top-left
            corner it shares with the image count, so the count steps
            across rather than sitting under it. Nothing to withdraw by
            hand: the badge leaves when the campaign does. */}
        {promo && (
          <span
            className="absolute top-1.5 left-1.5 z-10 max-w-[calc(100%-0.75rem)] truncate rounded-full bg-pink-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow-sm"
            title={promo.name}
          >
            {shelfOfferText(promo)}
          </span>
        )}
        {totalImages > 1 && (
          <span className={`absolute top-1.5 ${promo ? 'right-1.5' : 'left-1.5'} inline-flex items-center gap-0.5 text-[10px] font-medium text-white bg-black/60 rounded px-1.5 py-0.5`}>
            +{totalImages - 1}
          </span>
        )}
      </div>
      <div className="p-2 flex-1">
        {/* Name row — unit sits inline to the right so the price row
            below can be dedicated to price + the quick-add button. */}
        <div className="flex items-start justify-between gap-2">
          <div className="font-medium text-sm text-gray-900 line-clamp-2 leading-snug min-w-0" title={item.name}>
            {item.name}
          </div>
          {item.unit && (
            <span className="text-[11px] text-gray-500 shrink-0 mt-0.5">{shopApi.unitText(item)}</span>
          )}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-emerald-700">
            {shopPriceLabel(item, t, currency)}
          </span>
          {/* Quick-add button — stopPropagation so tapping the "+" only
              adds one and doesn't also open the detail dialog. Items with
              modifiers still open the picker via addOne()'s existing
              fork, so the customer picks Size/Sugar before committing.
              v-shop-ordering-toggle — hidden entirely when ordering
              is off; a disabled + button reads as "temporarily
              broken", whereas hiding matches the operator's "Order
              Available off" intent (menu-preview only). */}
          {!orderingDisabled && (
            onRemove ? (
              /* v-shop-card-stepper — once the item is in the cart the
                 card becomes a stepper, the way a POS cart line is one.
                 Before this the only "−" on the whole page lived in the
                 cart drawer, so correcting a double-tap meant opening
                 the cart, finding the line and coming back. The quantity
                 sits between the buttons instead of in the corner badge,
                 so the card never shows the same number twice. */
              <div className="inline-flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onRemove(); }}
                  aria-label={qtyInCart <= 1
                    ? fill(t('shop.remove_item_aria'), { item: item.name })
                    : fill(t('shop.remove_one_aria'), { item: item.name })}
                  title={qtyInCart <= 1 ? t('shop.remove_from_cart') : t('shop.remove_one')}
                  className="inline-flex items-center justify-center h-6 w-6 rounded-full border border-blue-600 text-blue-600 hover:bg-blue-50 shadow-sm transition"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="text-sm font-semibold tabular-nums text-center min-w-[1.25rem]">
                  {qtyInCart}
                </span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onAdd(); }}
                  disabled={!item.inStock}
                  aria-label={fill(t('shop.add_another_aria'), { item: item.name })}
                  title={t('shop.add_one')}
                  className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onAdd(); }}
                disabled={!item.inStock}
                aria-label={fill(t('shop.add_item_aria'), { item: item.name })}
                title={t('shop.add_to_cart')}
                className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )
          )}
        </div>
        {/* v-shop-card-stock-line + v-shop-warehouse-badge — stock
            remaining + which warehouse this SKU ships from. Both
            surface only when meaningful — the stock line hides on
            service items (deductionEnabled=false); the warehouse
            chip hides when the item has no warehouseId or the
            tenant hasn't enabled warehouses. */}
        {(item.deductionEnabled && typeof item.stockQty === 'number') || item.warehouseName ? (
          <div className="mt-0.5 flex items-center justify-between gap-1.5 min-w-0">
            {item.deductionEnabled && typeof item.stockQty === 'number' ? (
              <span className={`text-[11px] tabular-nums shrink-0 ${
                item.stockQty <= 0 ? 'text-red-600' : 'text-gray-500'
              }`}>
                {fill(t('shop.stock'), { n: item.stockQty })}
              </span>
            ) : <span />}
            {item.warehouseName && (
              <span
                className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-medium px-1.5 py-0.5 truncate max-w-[60%]"
                title={item.warehouseName}
              >
                {item.warehouseName}
              </span>
            )}
          </div>
        ) : null}
      </div>
      {/* Only when the stepper above is not showing the count already
          — that is, ordering is off, or this item sits on more than one
          cart line and the card cannot say which to decrement. */}
      {qtyInCart > 0 && (orderingDisabled || !onRemove) && (
        <div className="absolute top-1.5 right-1.5 bg-blue-600 text-white text-[11px] font-bold rounded-full h-6 min-w-[1.5rem] px-1.5 flex items-center justify-center shadow-md">
          {qtyInCart}
        </div>
      )}
    </div>
  );
}

/* ====================================================================
 *  v-shop-item-detail — item detail dialog with image carousel.
 *
 *  Opens on card tap. Shows every image the tenant uploaded (V265),
 *  the full description, and an Add-to-cart button that routes back
 *  through the parent's addOne() so items with modifiers keep going
 *  through the existing picker.
 * =================================================================== */
function ItemDetailDialog({
  item, currency, promo, qtyInCart, orderingDisabled = false, onClose, onAdd, onRemove,
}: {
  item: shopApi.PublicShopItem | null;
  /** v-promotion-on-the-shelf — the offer on this item, beside the
   *  price where the customer is already reading the number. */
  promo?: PromotionShelfOffer | null;
  /** The shop's currency — the item's price is already in it. */
  currency: string;
  qtyInCart: number;
  /** v-shop-ordering-toggle — when true the Add-to-cart button
   *  hides entirely; the dialog stays useful as a menu preview
   *  (image + description + price) without any checkout affordance. */
  orderingDisabled?: boolean;
  onClose: () => void;
  onAdd: () => void;
  /** Same rule as the card: only when this item is on exactly one
   *  cart line, so "remove one" has a single meaning. */
  onRemove?: () => void;
}) {
  const { t } = useI18n();
  const images = item ? shopApi.itemImages(item) : [];
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [item?.id]);
  /** Touch swipe: capture the finger's start-X on touchstart, compare
   *  against the release-X in touchend, and treat >40px as a next/prev
   *  swipe. Kept as a ref (not state) so a drag doesn't trigger a
   *  re-render on every frame. */
  const touchStartX = useRef<number | null>(null);

  if (!item) return null;
  const hasMulti = images.length > 1;
  const prev = () => setIdx(i => (i - 1 + images.length) % images.length);
  const next = () => setIdx(i => (i + 1) % images.length);

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      {/* Full-height flex column: header + footer are pinned, the
          middle carousel + description scroll internally. Prevents
          a portrait image from pushing the Close / Add-to-cart
          buttons off the screen on phones. */}
      {/* group + [&>button]: the Radix auto-close X is a direct
          <button> child. Styled as a white pill and hidden until the
          dialog is hovered — group-hover flips opacity from 0 → 100.
          DialogTitle stays as sr-only so screen readers still
          announce which item is open. */}
      <DialogContent className="group sm:max-w-lg p-0 gap-0 overflow-hidden max-h-[90vh] flex flex-col [&>button]:top-3 [&>button]:right-3 [&>button]:h-8 [&>button]:w-8 [&>button]:rounded-full [&>button]:bg-white/85 [&>button]:shadow [&>button]:z-10 [&>button]:opacity-0 [&>button]:transition-opacity group-hover:[&>button]:opacity-100 [&>button:focus-visible]:opacity-100">
        <DialogTitle className="sr-only">{item.name}</DialogTitle>
        <DialogDescription className="sr-only">{t('shop.item_details')}</DialogDescription>

        <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Carousel — capped at 55vh so a tall portrait image never
            eats the whole viewport; the container still fills the
            width and object-contain keeps the aspect. */}
        <div
          className="group relative bg-gray-100 w-full overflow-hidden max-h-[55vh] aspect-square select-none"
          onTouchStart={hasMulti ? (e => { touchStartX.current = e.touches[0]?.clientX ?? null; }) : undefined}
          onTouchEnd={hasMulti ? (e => {
            const start = touchStartX.current;
            const end = e.changedTouches[0]?.clientX ?? null;
            touchStartX.current = null;
            if (start == null || end == null) return;
            const dx = end - start;
            if (Math.abs(dx) < 40) return;   // ignore taps / micro-drags
            if (dx > 0) prev(); else next();
          }) : undefined}
        >
          {images.length === 0 ? (
            <div className="w-full h-full flex items-center justify-center">
              <Package className="h-14 w-14 text-gray-300" strokeWidth={1.25} />
            </div>
          ) : (
            /* Full-width horizontal strip. Each slide is w-full, the
               strip translates by -idx * 100% so the active image sits
               fully in view and the neighbours are staged just off
               the left / right edge for the swipe animation. */
            <div
              className="flex h-full w-full transition-transform duration-300 ease-out"
              style={{ transform: `translateX(-${idx * 100}%)` }}
            >
              {images.map((url, i) => (
                <img
                  key={i}
                  src={url}
                  alt=""
                  className="w-full h-full flex-shrink-0 object-cover"
                  draggable={false}
                />
              ))}
            </div>
          )}
          {hasMulti && (
            <>
              {/* Arrows sit flush against the left / right edges so
                  the image reads as edge-to-edge. Hidden by default,
                  fade in while the carousel is hovered. Touch devices
                  don't match hover — they swipe instead. */}
              <button
                type="button"
                onClick={prev}
                aria-label={t('shop.prev_image')}
                className="absolute left-0 top-1/2 -translate-y-1/2 h-full w-12 flex items-center justify-center text-white bg-gradient-to-r from-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <ChevronLeft className="h-6 w-6 drop-shadow" />
              </button>
              <button
                type="button"
                onClick={next}
                aria-label={t('shop.next_image')}
                className="absolute right-0 top-1/2 -translate-y-1/2 h-full w-12 flex items-center justify-center text-white bg-gradient-to-l from-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <ChevronRight className="h-6 w-6 drop-shadow" />
              </button>
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/40 px-2 py-1 rounded-full">
                {images.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setIdx(i)}
                    aria-label={fill(t('shop.image_n'), { n: i + 1 })}
                    className={`h-1.5 rounded-full transition-all ${
                      i === idx ? 'bg-white w-4' : 'bg-white/50 w-1.5 hover:bg-white/80'
                    }`}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-4 space-y-2">
          {/* Item name (left) + category chip (right). Category shown
              only when set — 'other' is treated as an unlabeled bucket
              so we skip the chip in that case to keep the header
              clean. */}
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-xl font-semibold text-gray-900 leading-tight">
              {item.name}
            </h2>
            {item.category && item.category !== 'other' && (
              <span className="shrink-0 text-[11px] text-gray-600 bg-gray-100 rounded-full px-2 py-1">
                {item.category}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-3 flex-wrap">
            <span className="text-2xl font-semibold text-emerald-700">
              {shopPriceLabel(item, t, currency)}
            </span>
            {promo && (
              <span
                className="rounded-full bg-pink-600 px-2.5 py-1 text-xs font-semibold text-white"
                title={promo.name}
              >
                {shelfOfferText(promo)}
              </span>
            )}
            {/* "per pcs" means nothing without a price beside it. */}
            {item.unit && !!shopPriceLabel(item, t, currency) && (
              <span className="text-xs text-gray-500">
                {item.weightChi ? shopApi.unitText(item) : fill(t('shop.per_unit'), { unit: item.unit })}
              </span>
            )}
          </div>
          {item.description && (
            <p className="text-sm text-gray-700 whitespace-pre-line pt-1">{item.description}</p>
          )}
          {/* v-shop-card-stepper — the chip reported what was in the
              cart but gave no way to change it, so a customer who
              tapped + once too often had to close the dialog and open
              the cart. With ordering on and a single line for this
              item it is a stepper; otherwise it stays the plain chip
              it was. */}
          {qtyInCart > 0 && (
            <div className="text-xs text-blue-700 bg-blue-50 rounded px-2.5 py-1.5 inline-flex items-center gap-2">
              <ShoppingCart className="h-3.5 w-3.5" />
              {!orderingDisabled && onRemove ? (
                <>
                  <span>{t('shop.in_cart')}</span>
                  <button
                    type="button"
                    onClick={onRemove}
                    aria-label={qtyInCart <= 1
                      ? fill(t('shop.remove_item_aria'), { item: item.name })
                      : fill(t('shop.remove_one_aria'), { item: item.name })}
                    title={qtyInCart <= 1 ? t('shop.remove_from_cart') : t('shop.remove_one')}
                    className="inline-flex items-center justify-center h-5 w-5 rounded-full border border-blue-600 text-blue-600 hover:bg-blue-100 transition"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="font-semibold tabular-nums min-w-[1rem] text-center">{qtyInCart}</span>
                  <button
                    type="button"
                    onClick={onAdd}
                    disabled={!item.inStock}
                    aria-label={fill(t('shop.add_another_aria'), { item: item.name })}
                    title={t('shop.add_one')}
                    className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <span>{fill(t('shop.already_in_cart'), { n: qtyInCart })}</span>
              )}
            </div>
          )}
        </div>
        </div>

        <DialogFooter className="px-5 py-3 border-t shrink-0">
          <Button variant="outline" onClick={onClose}>{t('shop.close')}</Button>
          {/* v-shop-ordering-toggle — Add-to-cart hidden entirely
              when ordering is off. The dialog remains useful as a
              menu preview (image + description + price). */}
          {!orderingDisabled && (
            <Button
              className="bg-blue-600 hover:bg-blue-700"
              disabled={!item.inStock}
              onClick={() => { onAdd(); onClose(); }}
            >
              <Plus className="h-4 w-4 mr-1" />
              {item.inStock ? t('shop.add_to_cart') : t('shop.out_of_stock')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ====================================================================
 *  Modifier picker dialog (customer-facing mirror of the POS picker)
 *
 *  Opens when the customer taps an item with a non-empty modifierGroups
 *  JSON. Each group is single-select; groups marked {@code required:true}
 *  block the Add button until a pick lands. The live total updates as
 *  picks change so the customer sees the impact of "Size: Large +$1.00"
 *  before committing.
 * =================================================================== */
function ModifierPickerDialog({
  item, currency, onCancel, onConfirm,
}: {
  item: shopApi.PublicShopItem | null;
  /** The shop's currency — prices and option deltas are already in it. */
  currency: string;
  onCancel: () => void;
  onConfirm: (modifiers: SelectedModifier[]) => void;
}) {
  const { t } = useI18n();
  // Track picks as group-name → option-label. Resets every time the
  // dialog reopens for a fresh item (keyed by item?.id below).
  const [picks, setPicks] = useState<Record<string, string>>({});
  useEffect(() => { setPicks({}); }, [item?.id]);

  const parsed: ItemModifiers | null = useMemo(
    () => (item ? parseModifiers(item.modifiers) : null),
    [item],
  );

  if (!item || !parsed || parsed.groups.length === 0) return null;

  // Resolve current picks into the SelectedModifier[] shape we hand
  // back to the parent. Skips groups with no pick so undecided
  // optional groups don't pollute the line label.
  const resolved: SelectedModifier[] = parsed.groups
    .map(g => {
      const label = picks[g.name];
      if (!label) return null;
      const opt = g.options.find(o => o.label === label);
      return opt ? { group: g.name, label: opt.label, priceAdj: opt.priceAdj } : null;
    })
    .filter((m): m is SelectedModifier => m !== null);

  const missingRequired = parsed.groups.some(g => g.required && !picks[g.name]);
  const previewPrice =
    Number(item.unitPrice) + resolved.reduce((s, m) => s + Number(m.priceAdj || 0), 0);

  return (
    <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription className="text-xs">
            {t('shop.pick_options')} <span className="text-red-600">*</span> {t('shop.pick_options_required')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 max-h-[60vh] overflow-y-auto">
          {parsed.groups.map(g => (
            <div key={g.name} className="space-y-1.5">
              <div className="text-sm font-medium">
                {g.name}
                {g.required && <span className="text-red-600 ml-1">*</span>}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {g.options.map(o => {
                  const active = picks[g.name] === o.label;
                  return (
                    <button
                      key={o.label}
                      type="button"
                      onClick={() => setPicks(prev => ({ ...prev, [g.name]: o.label }))}
                      className={`text-left px-3 py-2 rounded-md border text-sm transition ${
                        active
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                    >
                      <div className="font-medium">{o.label}</div>
                      {Number(o.priceAdj) !== 0 && (
                        <div className="text-[11px] text-gray-500 tabular-nums">
                          {o.priceAdj > 0 ? '+' : '−'}{formatCurrencyAmount(Math.abs(Number(o.priceAdj)), currency)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="border-t pt-3 gap-2">
          <div className="flex-1 text-left">
            <p className="text-[11px] text-gray-500">{t('shop.line_total')}</p>
            <p className="text-base font-bold text-emerald-700">{formatCurrencyAmount(previewPrice, currency)}</p>
          </div>
          <Button variant="outline" onClick={onCancel}>{t('shop.cancel')}</Button>
          <Button
            onClick={() => onConfirm(resolved)}
            disabled={missingRequired}
            className="bg-blue-600 hover:bg-blue-700"
          >
            {t('shop.add_to_order')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
