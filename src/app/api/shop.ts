/**
 * Public-shop deep link (V145). Two surfaces:
 *  - Admin-side: get / rotate / enable the tenant's 5-char code.
 *  - Anonymous: resolve a code → tenant + active POS menu.
 *
 * The browse page calls {@link getPublicMenu} with no auth header — the
 * code is the entire secret, so anyone with /shop/{code} can read.
 */
import { apiFetch, apiJson, resolveAssetUrl } from './client';
import { chiInUnit, goldUnitOf } from './marketPrices';

export interface ShopLinkInfo {
  code: string;
  /** Composed public URL (uses PUBLIC_BASE_URL when the API has one, else
   *  a relative /shop/{code}). The dialog still wraps it with the
   *  browser origin when the API returned a relative path. */
  url: string;
  enabled: boolean;
  /** V303 — public-page ordering toggle. When false the public
   *  /shop/{code} page renders items read-only (no cart / no
   *  checkout). Independent of {@link enabled}. */
  orderingEnabled: boolean;
  /** V433 — "Photo wall" on the shared shop page: photos only when true,
   *  POS-style cards (name, price, +) when false. Absent (an older API) is
   *  treated as true. */
  photoWall?: boolean;
  updatedAt: string | null;
  /** V282 — running total of times the customer-facing /shop/{code}
   *  page has loaded the menu. Increments on every successful anonymous
   *  resolve; not de-duplicated per visitor. Zero on newly-minted or
   *  never-scanned codes. */
  viewCount: number;
  /** V282 — ISO timestamp of the most recent /shop/{code} resolve.
   *  Null until the first view lands. */
  lastViewedAt: string | null;
}

import type { PromotionShelfOffer } from './promotions';

export interface PublicShopItem {
  id: string;
  name: string;
  description: string;
  unit: string;
  unitPrice: number;
  imageUrl: string;
  /** V265 — full ordered image list. Null / omitted on legacy items;
   *  the FE falls back to [imageUrl] via {@link itemImages}. */
  imageUrls?: string[] | null;
  /** Thumbnail for the storefront tiles: a link to the public image
   *  endpoint (v-shop-lean-menu; older APIs sent base64). Falls back
   *  to {@link imageUrl}. */
  imageThumbUrl?: string | null;
  category: 'drink' | 'snack' | 'food' | 'craft' | 'souvenir' | 'jewelry' | 'other' | string;
  inStock: boolean;
  /** v-shop-cart-stock-cap — raw on-hand quantity. Only meaningful
   *  when {@link deductionEnabled} is true; ignore on service rows
   *  because those don't cap. Null on legacy items where the BE
   *  didn't populate it. */
  stockQty?: number | null;
  /** v-shop-cart-stock-cap — Stock+/- toggle. When false the FE
   *  should NOT cap the cart qty at stockQty (service item). */
  deductionEnabled?: boolean;
  /** v-shop-warehouse-badge — human-readable warehouse name the item
   *  is assigned to. Null when the item has no warehouse FK or the
   *  tenant hasn't enabled warehouses. FE hides the chip on null. */
  warehouseName?: string | null;
  /** Modifier groups JSON string (Size / Sugar Level / etc.). Same
   *  shape as the cashier-side Items.modifiers — parsed via
   *  itemsApi.parseModifiers. Null when the item has no modifiers
   *  and the customer can add it directly. */
  modifiers?: string | null;
  /** Market Based: the weight of one piece, in chi (null on a fixed
   *  price). Its `unit` is the weight unit (ជី, ហ៊ុន, …). */
  weightChi?: number | null;
}

/** What to show where the unit goes: "7.5 ជី" for a Market Based item —
 *  its price is for the piece, so the weight comes before the unit — and
 *  the plain unit otherwise. */
export function unitText(it: Pick<PublicShopItem, 'unit' | 'weightChi'>): string {
  const w = Number(it.weightChi);
  if (it.weightChi == null || !Number.isFinite(w) || w <= 0) return it.unit ?? '';
  const unit = (it.unit ?? '').trim() || 'ជី';
  return `${chiInUnit(w, goldUnitOf(unit))} ${unit}`;
}

/** V265 — resolve the full ordered image list for a public-shop item,
 *  falling back to the single {@link PublicShopItem.imageUrl} for
 *  legacy rows that pre-date multi-image. */
export function itemImages(it: PublicShopItem): string[] {
  if (Array.isArray(it.imageUrls) && it.imageUrls.length > 0) {
    return it.imageUrls.filter((s): s is string => typeof s === 'string' && s.length > 0);
  }
  return it.imageUrl ? [it.imageUrl] : [];
}

/** v-single-currency-tenants — what a public shop sells in. */
export type ShopCurrency = 'USD' | 'KHR' | 'KRW';

export interface PublicShopPayload {
  code: string;
  shopName: string;
  country: string;
  /** V266 — company profile surfaced on the banner. Any of these may
   *  be null when the tenant hasn't filled Settings → Company. */
  logoUrl?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  /** v-pos-cart-currency — the shop's currency: KHR or KRW when that is
   *  the company's primary, else USD (v-single-currency-tenants). Every
   *  item's unitPrice and every modifier option's priceAdj arrive already
   *  converted into it (whole units for KHR / KRW), and the order the
   *  server creates is in it. Absent (an older API) means USD. */
  currency?: ShopCurrency;
  items: PublicShopItem[];
  /** Cloudflare Turnstile config the checkout sheet needs to render
   *  the invisible captcha widget. When {@code enabled=false} the
   *  FE skips the widget entirely — server-side rate-limit + honeypot
   *  are still enforced. */
  turnstile?: { enabled: boolean; siteKey: string } | null;
  /** V277 — tenant is currently frozen. Menu still renders; the FE
   *  shows a "not accepting orders" banner and disables the add-to-cart
   *  / checkout controls. Absent (undefined) is treated as false on
   *  legacy responses. */
  frozen?: boolean;
  /** V303 — tenant-controlled "Order Available" toggle. When false
   *  the FE hides add-to-cart / cart / checkout so the page reads as
   *  a menu preview only. Absent (undefined) treated as true. */
  orderingEnabled?: boolean;
  /** V433 — the owner's "Photo wall": photos only when true (or absent, on
   *  an older API), POS-style cards with price and + when false. */
  photoWall?: boolean;
  /** V303 — true when the tenant's PayWay is configured AND switched
   *  on (v-shop-khqr-proof; it used to be "credentials on file"). When
   *  false the PayWay KHQR is hidden. */
  khqrEnabled?: boolean;
  /** v-shop-khqr-proof — the shop's uploaded KHQRs, offered when PayWay
   *  is off (one KHQR, never both). The customer scans one and may
   *  attach a screenshot of the payment. Empty / absent otherwise. */
  manualKhqr?: PublicManualKhqr[];
  /** V315 — populated only when the customer arrived via a per-table
   *  QR ({@code /shop/table/{tableCode}}). Null / absent on the
   *  tenant-wide shop code path so the FE header can conditionally
   *  render a "Table 3" badge. */
  tableId?: string | null;
  tableLabel?: string | null;
  tableSeats?: number | null;
  /** v-category-order — the company's saved category order (lowercase,
   *  first first; [] when never set). The items already come in it; the
   *  chips rank by it. Absent from an older server. */
  categoryOrder?: string[];
  /** v-promotion-on-the-shelf - the campaigns running online right now,
   *  one row each, so every tile can wear its own offer. Empty when the
   *  tenant has no Promotion module, nothing is running, or the module
   *  errored (the menu never fails over a promotion). Absent from an
   *  older server.
   *
   *  Carries the same staleness as the prices beside it: the menu is
   *  cached 60s on the server and 60s in the browser, so a badge can
   *  outlive its campaign by up to two minutes. */
  promotions?: PromotionShelfOffer[];
}

export interface PublicManualKhqr {
  bankName: string;
  accountName: string;
  accountNumber: string;
  /** data:image/…;base64,… — render straight into an <img>. */
  qrDataUrl: string;
}

export async function getMyShopLink(): Promise<ShopLinkInfo> {
  return apiJson('/api/v1/pos/shop-link');
}

export async function rotateShopLink(): Promise<ShopLinkInfo> {
  return apiJson('/api/v1/pos/shop-link/rotate', { method: 'POST' });
}

export async function setShopLinkEnabled(enabled: boolean): Promise<ShopLinkInfo> {
  return apiJson(`/api/v1/pos/shop-link/enabled?value=${enabled}`, { method: 'POST' });
}

/** V303 — toggle the per-shop Order Available flag. Off = the
 *  public menu renders read-only (no cart, no checkout). */
export async function setShopLinkOrderingEnabled(enabled: boolean): Promise<ShopLinkInfo> {
  return apiJson(`/api/v1/pos/shop-link/ordering-enabled?value=${enabled}`, { method: 'POST' });
}

/** V433 — "Photo wall" on the shared shop page. Off = POS-style item cards
 *  with name, price and + to order. */
export async function setShopLinkPhotoWall(on: boolean): Promise<ShopLinkInfo> {
  return apiJson(`/api/v1/pos/shop-link/photo-wall?value=${on}`, { method: 'POST' });
}

/** Anonymous. Sends no Authorization header so a guest browser
 *  resolves the menu. Uses the same apiJson client because it sits on
 *  the same base URL — it just doesn't get a JWT attached. */
export async function getPublicMenu(code: string): Promise<PublicShopPayload> {
  return withImageLinks(await apiJson<PublicShopPayload>(`/api/v1/public/shop/${encodeURIComponent(code)}`));
}

/** v-shop-lean-menu — the menu sends photo links relative to the API
 *  (`/api/v1/public/stock-item-images/…`); make them loadable in an
 *  <img> here (production proxies the API under /api-02). A base64
 *  image from an older API passes through unchanged. */
export function withImageLinks(p: PublicShopPayload): PublicShopPayload {
  if (!p || !Array.isArray(p.items)) return p;
  return {
    ...p,
    items: p.items.map(it => ({
      ...it,
      imageUrl: resolveAssetUrl(it.imageUrl) ?? '',
      imageThumbUrl: resolveAssetUrl(it.imageThumbUrl),
      imageUrls: Array.isArray(it.imageUrls)
        ? it.imageUrls.map(u => resolveAssetUrl(u) ?? '').filter(Boolean)
        : it.imageUrls,
    })),
  };
}

/** Anonymous order submit. Lands as an open PosOrder on the cashier's
 *  queue — they fulfill it from the regular POS dashboard. No
 *  payment, no stock deduction here; both happen later at the
 *  counter when the cashier checks out the ticket. */
export interface PublicOrderLine {
  stockItemId: string;
  quantity: number;
  notes?: string;
}

export interface PublicOrderRequest {
  customerName?: string;
  contactPhone?: string;
  notes?: string;
  items: PublicOrderLine[];
  /** One-shot token from the Cloudflare Turnstile widget's
   *  onSuccess callback. Server verifies against Cloudflare's
   *  siteverify endpoint. Ignored when the tenant hasn't enabled
   *  the widget. */
  turnstileToken?: string;
  /** Honeypot — hidden form field bots typically fill in. Always
   *  sent as empty from the FE. Server 400s on any non-empty
   *  value. Name chosen to look like a legit field so scanners
   *  target it. */
  website?: string;
}

export interface PublicOrderResult {
  id: string;
  queueNo: string;
  /** In the shop's currency (PublicShopPayload.currency). */
  total: number;
  /** v-shop-khqr-proof — lets this customer attach a payment proof to
   *  this order for a couple of hours. */
  proofToken?: string;
}

/** v-shop-khqr-proof — attach a screenshot (or PDF) of the payment to
 *  the order just placed. Anonymous; `proofToken` from the submit is
 *  what says it is the customer's own order. */
export async function uploadPaymentProof(
  code: string,
  orderId: string,
  proofToken: string,
  file: File,
): Promise<{ id: string; filename: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await apiFetch(
    `/api/v1/public/shop/${encodeURIComponent(code)}/order/${encodeURIComponent(orderId)}/payment-proof`,
    { method: 'POST', body: fd, auth: false, query: { token: proofToken } },
  );
  if (!res.ok) {
    let message = `Upload failed (${res.status})`;
    try { const body = await res.json(); message = body?.message ?? message; } catch { /* no body */ }
    throw new Error(message);
  }
  return res.json();
}

export async function submitPublicOrder(
  code: string,
  body: PublicOrderRequest,
): Promise<PublicOrderResult> {
  return apiJson(`/api/v1/public/shop/${encodeURIComponent(code)}/order`, {
    method: 'POST',
    json: body,
  });
}

/** V315 — table-scoped variant. Resolves via the per-table code
 *  ({@code /shop/table/{tableCode}}) and populates the tableId /
 *  tableLabel / tableSeats fields on the response so the FE can
 *  render a "Table 3" header. */
export async function getPublicMenuByTable(tableCode: string): Promise<PublicShopPayload> {
  return withImageLinks(await apiJson<PublicShopPayload>(`/api/v1/public/shop/table/${encodeURIComponent(tableCode)}`));
}

/** V315 — table-scoped order submit. Server tags the created
 *  PosOrder with the resolved table_id so kitchen tickets / reports
 *  can slice by table. */
export async function submitPublicOrderByTable(
  tableCode: string,
  body: PublicOrderRequest,
): Promise<PublicOrderResult> {
  return apiJson(`/api/v1/public/shop/table/${encodeURIComponent(tableCode)}/order`, {
    method: 'POST',
    json: body,
  });
}

/* ============================================================== */
/*                 Public KHQR (PayWay) flow                     */
/* ============================================================== */

export type PublicPayWaySessionStatus = 'pending' | 'paid' | 'cancelled' | 'failed';

export interface PublicPayWaySession {
  tranId: string;
  checkoutEndpoint: string | null;
  /** Base64 PNG data URL — render directly in an <img> tag. */
  qrDataUrl: string | null;
  checkoutUrl: string | null;
  status: PublicPayWaySessionStatus;
}

/** Mint a PayWay session for an anonymous shop customer. Amount is
 *  the cart total in {@code currency} ('USD' or 'KHR'). The customer
 *  scans {@code qrDataUrl} in their bank app to pay. */
export async function mintShopPayWayPurchase(
  code: string,
  amount: number,
  currency: 'USD' | 'KHR' = 'USD',
): Promise<PublicPayWaySession> {
  return apiJson(`/api/v1/public/shop/${encodeURIComponent(code)}/payway-purchase`, {
    method: 'POST',
    json: { amount, currency },
  });
}

/** Status poll. Returns the latest session state — flips to 'paid'
 *  once PayWay's push handler reconciles the customer's bank push
 *  against the merchant's tranId. */
export async function getShopPayWayStatus(
  code: string,
  tranId: string,
): Promise<PublicPayWaySession> {
  return apiJson(
    `/api/v1/public/shop/${encodeURIComponent(code)}/payway-status/${encodeURIComponent(tranId)}`,
  );
}

// ---------------------------------------------------------------------------
// V358 — "Spin & Win" wheel on the public shop page.
// The owner switches it on and sets the slices in the Share Shop dialog; a
// customer gets one spin per device per day; a winning slice issues a
// coupon code that staff look up and redeem at the counter.
// ---------------------------------------------------------------------------

/** V362 — what a slice gives: percent off, an amount off (USD), a gift
 *  (free item — described by the label), or none ("try again"). */
export type PrizeKind = 'percent' | 'amount' | 'gift' | 'none';

/** One wheel slice. weight = relative odds; prize mirrors kind !== 'none'.
 *  value = 10 for "10% off" or "$10 off"; null for gift / none. */
export interface SpinSlice { label: string; weight: number; prize: boolean; kind?: PrizeKind | null; value?: number | null }
/** V387 — normal = the official wheel (coupons, one spin a day); demo = a
 *  practice wheel with the same odds that issues and records nothing. */
export type SpinMode = 'normal' | 'demo';
/** couponDays = how long a won coupon stays valid (null = no expiry). */
export interface SpinSettings { enabled: boolean; slices: SpinSlice[]; couponDays?: number | null; mode?: SpinMode }

export interface SpinCoupon {
  code: string;
  label: string;
  spunAt: string;
  redeemedAt: string | null;
  redeemedByName: string | null;
  /** V359 — contact the winner left on the shop page, if any. */
  winnerName?: string | null;
  winnerPhone?: string | null;
  claimedAt?: string | null;
  /** V360 — the POS queue number when it was used at checkout. */
  redeemedRef?: string | null;
  /** V361 — readable device that won ("iPhone · Safari") and the first
   *  8 characters of its id, to tell devices apart. */
  deviceLabel?: string | null;
  deviceShort?: string | null;
  /** V362 — the prize as won, and when the coupon stops being valid. */
  prizeKind?: PrizeKind | null;
  prizeValue?: number | null;
  expiresAt?: string | null;
  expired?: boolean;
}

/** V359 — the Manage winners list: one page plus tallies over ALL winners. */
export type WinnerStatus = 'all' | 'open' | 'redeemed' | 'expired';
/** spins = every spin, win or not; the rest count winners only.
 *  open excludes expired (V362). */
export interface WinnerSummary { spins: number; issued: number; redeemed: number; open: number; expired?: number; withContact: number }
export interface WinnersPage { items: SpinCoupon[]; total: number; page: number; size: number; summary: WinnerSummary }

export async function listSpinWinners(p: { status?: WinnerStatus; q?: string; page?: number; size?: number } = {}): Promise<WinnersPage> {
  return apiJson('/api/v1/pos/shop-link/spin/winners', {
    query: { status: p.status ?? 'all', q: p.q?.trim() || undefined, page: p.page ?? 0, size: p.size ?? 10 },
  });
}

export async function getSpinSettings(): Promise<SpinSettings> {
  return apiJson('/api/v1/pos/shop-link/spin');
}

/** Any field may be omitted: { enabled } only flips the switch.
 *  couponDays 0 = no expiry. */
export async function updateSpinSettings(req: { enabled?: boolean; slices?: SpinSlice[]; couponDays?: number; mode?: SpinMode }): Promise<SpinSettings> {
  return apiJson('/api/v1/pos/shop-link/spin', { method: 'PUT', json: req });
}

export async function recentSpinCoupons(size = 20): Promise<SpinCoupon[]> {
  return apiJson('/api/v1/pos/shop-link/spin/coupons', { query: { size } });
}

export async function lookupSpinCoupon(code: string): Promise<SpinCoupon> {
  return apiJson(`/api/v1/pos/shop-link/spin/coupons/${encodeURIComponent(code.trim())}`);
}

/** 409 when the coupon was already redeemed (message says by whom). */
export async function redeemSpinCoupon(code: string): Promise<SpinCoupon> {
  return apiJson(`/api/v1/pos/shop-link/spin/coupons/${encodeURIComponent(code.trim())}/redeem`, { method: 'POST' });
}

/** Public: whether the wheel is on, and what to draw (no odds). */
/** couponDays (V362): how long a prize stays valid — said before the spin.
 *  demo (V387): a practice wheel — no coupon, spin as often as you like. */
export interface PublicSpinConfig { enabled: boolean; slices: { label: string; prize: boolean }[]; couponDays?: number | null; demo?: boolean }

export async function getPublicSpin(code: string): Promise<PublicSpinConfig> {
  return apiJson(`/api/v1/public/shop/${encodeURIComponent(code)}/spin`);
}

/** The outcome — the server picks it; the page only animates to it.
 *  alreadySpun=true: this device's earlier spin today, returned again. */
export interface SpinResult {
  sliceIndex: number;
  label: string;
  prize: boolean;
  couponCode: string | null;
  spunAt: string;
  alreadySpun: boolean;
  nextSpinDay: string;
  /** V359 — the contact this device left for the prize, if any. */
  winnerName?: string | null;
  winnerPhone?: string | null;
  /** V361 — set once the coupon was used at the counter. */
  redeemedAt?: string | null;
  /** V362 — the prize as won, and the coupon's expiry. */
  prizeKind?: PrizeKind | null;
  prizeValue?: number | null;
  expiresAt?: string | null;
  expired?: boolean;
  /** V387 — a practice spin: never saved, no coupon. */
  demo?: boolean;
}

/** V361 — this device's spin today without spinning (null = not yet),
 *  so the wheel can open straight on the earlier result. */
export async function getMySpinToday(code: string, deviceId: string): Promise<SpinResult | null> {
  const r: { result?: SpinResult | null } = await apiJson(
    `/api/v1/public/shop/${encodeURIComponent(code)}/spin/mine`, { query: { deviceId } });
  return r.result ?? null;
}

export async function spinPublic(code: string, deviceId: string): Promise<SpinResult> {
  return apiJson(`/api/v1/public/shop/${encodeURIComponent(code)}/spin`, { method: 'POST', json: { deviceId } });
}

/** V359 — the winner leaves their name + phone for the coupon this device
 *  won. Can be sent again to correct it, until the coupon is redeemed. */
export async function claimSpinPublic(code: string, req: { deviceId: string; couponCode: string; name: string; phone: string }): Promise<SpinResult> {
  return apiJson(`/api/v1/public/shop/${encodeURIComponent(code)}/spin/claim`, { method: 'POST', json: req });
}
