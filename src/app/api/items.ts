import { apiJson, apiVoid } from './client';

/**
 * Tenant-scoped catalog item (V80 + V118). Backs the Stock page and
 * the invoice / bill / quotation line pickers. Same row that
 * {@code invoice_items.stock_item_id} references — Phase 2 wires the
 * decrement into {@link InvoiceService}.
 */
export interface Item {
  id: string;
  sku?: string | null;
  name: string;
  description?: string | null;
  /** Free-form unit string — 'pcs', 'kg', 'hour', … */
  unit?: string | null;
  unitPrice: number;
  /** Cost basis per unit (V118). */
  unitCost: number;
  /** On-hand quantity. Negatives allowed so back-orders show red. */
  stockQty: number;
  active: boolean;
  /** When true, issuing a Commercial / Tax invoice with a line
   *  referencing this item decrements stockQty AND refuses to save
   *  when the requested quantity exceeds the on-hand balance. When
   *  false (default), the picker is used purely for autofill — the
   *  line records the FK but the on-hand balance never changes. V121. */
  deductionEnabled: boolean;
  /** Optional cover image URL (V132). Surfaced on the POS items
   *  grid as a product card; null / empty falls back to a placeholder.
   *  Kept in sync with {@link imageUrls}[0] server-side (V265) so
   *  legacy card readers keep working. */
  imageUrl?: string | null;
  /** Full ordered image list (V265) — up to 5 entries. First entry
   *  matches {@link imageUrl}. Null on legacy items that only have
   *  the single-image column populated; treat as `[imageUrl]` in that
   *  case (see {@link resolveImages}). */
  imageUrls?: string[] | null;
  /** V280 — small (~15 KB, ~200 px) base64 thumbnail. Rendered on
   *  every list surface (POS grid, Items table, Public Shop card)
   *  so the list response can ship a tiny cover per row instead
   *  of the full 200 KB image. Null on legacy items; readers fall
   *  back to {@link imageUrl}. */
  imageThumbUrl?: string | null;
  /** Cover image URL on the public image endpoint, relative to the API —
   *  pass through resolveAssetUrl(). Absent when the item has no image. */
  imagePath?: string | null;
  /** Same for a small (~240 px) server thumbnail: what a tile should load. */
  thumbPath?: string | null;
  /** Optional barcode (V302). Unique per tenant when set. */
  barcode?: string | null;
  /** POS category — drives the filter tabs on the items grid. (V142) */
  category?: ItemCategory;
  /** Per-item modifier groups as a JSON string (V142). Parse with
   *  {@link parseModifiers}. Null when the item has no modifiers. */
  modifiers?: string | null;
  /** Optional warehouse FK (V149). Surfaces only when the tenant has
   *  the warehouse feature on; otherwise stays null. */
  warehouseId?: string | null;
  /** Free-text Stock category (V151), separate from the POS taxonomy. */
  itemCategory?: string | null;
  /** Reorder threshold (V151). Drives the derived Status badge. */
  minStock?: number;
  /** V182 — discriminator: product | service | medical_service.
   *  V213 dropped 'class' and 'course' from this table (see the
   *  Courses / Classrooms / Course Schedules tables in the school
   *  vertical). Defaults to 'product' on legacy rows. */
  type?: ItemType;
  createdAt?: string;
  updatedAt?: string;
  /** Display names of the creator / last editor (server-resolved). */
  createdByName?: string | null;
  updatedByName?: string | null;
  /** v-gold-items — Gold Market Price title the price follows. When set,
   *  unitPrice is the live Sell Out × weightChi (kept in step server-side
   *  each time the gold price changes) and goldBuyPrice the Buy In ×
   *  weightChi. Null for a fixed-price item. */
  goldTitle?: string | null;
  /** v-quick-items (V428) — a Quick Item: the third pricing type, sold
   *  from the mobile Quick Order screen only (never POS or the online
   *  shop). This app does not send it on save, so the server keeps it. */
  quick?: boolean;
  /** v-quick-types (V429) — the Quick Item's system type (GOLD, SILVER,
   *  DIESEL, LPG); null on other items and on older untyped Quick Items. */
  quickType?: string | null;
  /** v-quick-tanks (V430) — a fuel Quick Item's tank size, in its unit; the
   *  mobile Quick Order draws the tank from it. */
  tankCapacity?: number | null;
  /** v-item-currency (V431) — the currency of unitPrice and unitCost: USD,
   *  or KHR / KRW (V439) on any item but a Market Based one (V437).
   *  Absent (an older server) = USD. */
  currency?: ItemCurrency | null;
  /** Weight in chi (ជី). */
  weightChi?: number | null;
  /** Optional making fee (ថ្លៃឈ្នួល), sold on its own line. */
  makingFee?: number | null;
  goldBuyPrice?: number | null;
  /** Effective date (YYYY-MM-DD) of the gold price in use. */
  goldPriceDate?: string | null;
}

/** v-single-currency-tenants — what an item can be priced in. A Market
 *  Based (gold) item is always USD. */
export type ItemCurrency = 'USD' | 'KHR' | 'KRW';

/** An item's currency, read loosely: KHR and KRW as they are, anything
 *  else (absent, an older server) USD. */
export function itemCurrencyOf(c: string | null | undefined): ItemCurrency {
  return c === 'KHR' || c === 'KRW' ? c : 'USD';
}

/** V182 — item discriminator. */
export type ItemType = 'product' | 'service' | 'medical_service';

/** POS category. As of V269 this is free-text on the DB — the union
 *  members are the common categories that get first-class filter
 *  chips on POS + public shop; anything else is bucketed under
 *  "Other" for chip purposes but stored as-is. `& {}` on the string
 *  branch preserves the literal-completion behaviour on IDE
 *  autocomplete while still accepting arbitrary strings. */
export type ItemCategory =
  | 'drink' | 'snack' | 'food' | 'craft' | 'souvenir' | 'jewelry' | 'other'
  | (string & {});

/** The chip set POS + shop render as filter buttons. Any category
 *  value NOT in this set falls into the "other" chip's bucket. */
export const KNOWN_ITEM_CATEGORIES = [
  'drink', 'snack', 'food', 'craft', 'souvenir', 'jewelry', 'other',
] as const;

/** One option inside a modifier group — e.g. "Size: L (+$1.00)". */
export interface ModifierOption {
  label: string;
  /** Price delta added to the item's base unit price when the
   *  customer picks this option. Negative values are fine (e.g.
   *  "Half portion -$0.50"). */
  priceAdj: number;
}

/** A set of options the customer picks from. Single-select on the
 *  cart-side picker; {@code required} forces a pick before the line
 *  can be added. */
export interface ModifierGroup {
  name: string;
  required: boolean;
  options: ModifierOption[];
}

export interface ItemModifiers {
  groups: ModifierGroup[];
}

/** Parse the JSON-string modifiers column into the typed shape.
 *  Returns null on missing / malformed input so the cart-side picker
 *  can skip its dialog and fall back to a direct add. */
export function parseModifiers(raw: string | null | undefined): ItemModifiers | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.groups)) return null;
    return parsed as ItemModifiers;
  } catch {
    return null;
  }
}

/** Serialise the typed shape back to a JSON string for the API.
 *  Returns null when the modifier set is empty so the BE column
 *  stores NULL rather than `{"groups":[]}`. */
export function serializeModifiers(m: ItemModifiers | null): string | null {
  if (!m || m.groups.length === 0) return null;
  return JSON.stringify(m);
}

export interface ItemRequest {
  sku?: string;
  name: string;
  description?: string;
  unit?: string;
  unitPrice?: number;
  unitCost?: number;
  stockQty?: number;
  active?: boolean;
  /** Null on update = keep existing value. V121. */
  deductionEnabled?: boolean;
  /** Cover image URL (V132). Empty string clears; undefined leaves
   *  the existing value untouched on update. Legacy field — the FE
   *  now sends {@link imageUrls} instead, and the BE derives this
   *  from imageUrls[0]. */
  imageUrl?: string;
  /** Full ordered image list (V265) — up to 5 entries. Undefined on
   *  update leaves existing images untouched (patch); an empty array
   *  clears every image. */
  imageUrls?: string[];
  /** V280 — small base64 thumbnail. FE generates from imageUrls[0]
   *  at save time and sends it here so list responses can ship a
   *  tiny cover. Undefined leaves existing; empty string clears. */
  imageThumbUrl?: string;
  /** V302 — optional barcode. Undefined on update leaves the field
   *  unchanged; empty string clears it. */
  barcode?: string;
  /** POS category (V142). Undefined on update = leave as-is. */
  category?: ItemCategory;
  /** Modifiers JSON (V142). Empty string clears; undefined on update
   *  leaves the existing value untouched. */
  modifiers?: string;
  /** Warehouse FK (V149). Null clears the assignment; undefined on
   *  update is treated as null (the form always re-sends the picked
   *  value so a no-op patch keeps it intact). */
  warehouseId?: string | null;
  /** Free-text Stock category (V151). Null on update keeps existing. */
  itemCategory?: string;
  /** Reorder threshold (V151). */
  minStock?: number;
  /** V182 — discriminator. Undefined on update leaves the existing
   *  value; on create the backend defaults to 'product'. School
   *  vertical no longer piggybacks on this table (V213). */
  type?: ItemType;
  /** v-gold-items — Gold Market Price title to price from. Undefined on
   *  update = unchanged; empty string = a fixed price again. */
  goldTitle?: string;
  /** v-quick-items — a Quick Item (sold from the mobile Quick Order only).
   *  Undefined = unchanged; a gold title turns it off server-side. */
  quick?: boolean;
  /** v-quick-types — which system type; required with quick = true. */
  quickType?: string;
  /** v-quick-tanks — the tank size. Undefined = unchanged; 0 clears it. */
  tankCapacity?: number;
  /** v-item-currency — USD, KHR or KRW; a Market Based (gold) item stays USD (V437).
   *  Undefined = unchanged on an update, the company's primary on a create. */
  currency?: ItemCurrency;
  /** Weight in chi; required with a gold title. Undefined = unchanged. */
  weightChi?: number;
  /** Optional making fee; 0 clears it. Undefined = unchanged. */
  makingFee?: number;
}

/** V265 — normalise the two image fields into a single ordered list.
 *  Legacy rows only have {@link Item.imageUrl}; new rows carry the
 *  full {@link Item.imageUrls}. Callers that only need the cover can
 *  read the first entry (or fall back to {@code null}). */
/** Best image for a tile or table cell: the server thumbnail when the row
 *  has one, else any inline image (a row fetched without images=ref, or
 *  an older API). Resolve with resolveAssetUrl() before rendering. */
export function tileImageOf(
  it: Pick<Item, 'thumbPath' | 'imageThumbUrl' | 'imageUrl' | 'imageUrls'>,
): string | null {
  return it.thumbPath || it.imageThumbUrl || it.imageUrl || (it.imageUrls?.[0] ?? null);
}

/** Whether the item has an image, for rows with or without inline data —
 *  an images=ref row signals it through imagePath instead of imageUrl. */
export function hasItemImage(
  it: Pick<Item, 'imagePath' | 'imageUrl' | 'imageUrls'>,
): boolean {
  return !!it.imagePath
    || !!(it.imageUrl && it.imageUrl.trim())
    || !!(it.imageUrls && it.imageUrls.some(u => u && u.trim()));
}

export function resolveImages(it: Pick<Item, 'imageUrl' | 'imageUrls'>): string[] {
  if (Array.isArray(it.imageUrls) && it.imageUrls.length > 0) {
    return it.imageUrls.filter((s): s is string => typeof s === 'string' && s.length > 0);
  }
  return it.imageUrl ? [it.imageUrl] : [];
}

/**
 * v-item-sellable-unified — is this item sellable right now?
 *
 * <p>Single rule shared by POS + Public Shop + invoice
 * StockItemPicker (when its {@code requireStock} prop is true).
 * Matches the BE {@code ShopLinkService.publicMenu#inStock}
 * verbatim so the two surfaces show identical counts on the same
 * catalogue.</p>
 *
 * <p>Two cases return true:</p>
 * <ol>
 *   <li><b>Tracked item</b> — {@code deductionEnabled} true AND
 *       {@code stockQty != null} AND {@code stockQty > 0}. Real
 *       on-hand inventory.</li>
 *   <li><b>Service / non-tracked</b> — {@code deductionEnabled}
 *       false. Menu items like "Coffee" that the cashier can ring
 *       up without checking inventory. `stockQty` is ignored.</li>
 * </ol>
 *
 * <p>The `active` flag is filtered UPSTREAM (POS reads
 * `.filter(i =&gt; i.active)`; Shop's BE fetches only active rows)
 * so this helper doesn't re-check it.</p>
 */
export function isItemSellable(
  it: Pick<Item, 'deductionEnabled' | 'stockQty'>,
): boolean {
  if (!it.deductionEnabled) return true;
  const q = it.stockQty;
  return q != null && q > 0;
}

export interface StockInRequest {
  /** Positive quantity to add to {@code stockQty}. Backend rejects ≤ 0. */
  qty: number;
  /** Optional new cost basis — when set, overwrites {@code unitCost}. */
  unitCost?: number;
}

export interface ListParams {
  q?: string;
  /** Optional warehouse filter (V149). Passed only when the tenant
   *  has the warehouse feature on AND the user picked a value from
   *  the dropdown. */
  warehouseId?: string;
  /** V206 / v-school-classes — filter to a single item type.
   *  The Classes page passes 'class' so school rows don't mix into
   *  the POS/Stock catalog. */
  type?: ItemType;
  page?: number;
  size?: number;
  /** Opt-in slim projection — server drops the description text
   *  field for a 30-70% smaller payload. POS uses it; the Items
   *  page keeps false so the row's description line still renders. */
  slim?: boolean;
  /** v-pos-active-only-server-filter — when true, BE pushes an
   *  {@code active = true} predicate into the SQL so the paginated
   *  slice is spent entirely on rows the caller will actually
   *  render. POS uses this; the Items page keeps it off because
   *  admins need to see inactive rows there. */
  active?: boolean;
  /** 'ref' drops the inline base64 images; rows carry imagePath /
   *  thumbPath and each image loads by URL — lazily, and cacheably.
   *
   *  ONLY for read-only surfaces, or ones that re-fetch the item before
   *  writing. A row fetched this way has no imageUrls, and an update that
   *  sends `imageUrls: resolveImages(row)` would send [] — which the
   *  server treats as "clear every image". */
  images?: 'ref';
  /** v-category-order — 'category' lists in the company's category order
   *  (every item of the first category, then the next; each by name).
   *  Omitted = by name. An older server ignores it. */
  sort?: 'category';
}

export interface PagedResponse<T> {
  content: T[];
  number: number;
  size: number;
  totalPages: number;
  totalElements: number;
}

export async function list(params: ListParams = {}): Promise<PagedResponse<Item>> {
  const q: Record<string, string | number | boolean> = {};
  if (params.q) q.q = params.q;
  if (params.warehouseId) q.warehouseId = params.warehouseId;
  if (params.type) q.type = params.type;
  if (params.page !== undefined) q.page = params.page;
  if (params.size !== undefined) q.size = params.size;
  if (params.slim) q.slim = true;
  if (params.active) q.active = true;
  if (params.images) q.images = params.images;
  if (params.sort) q.sort = params.sort;
  return apiJson('/api/v1/stock-items', { query: q });
}

/**
 * V302 phase 3 — paged Items response with summary totals baked in.
 * Same filters as {@link list}, one round-trip, so the Items page
 * can paint its stat tiles from the same call that renders the
 * first-page slice.
 *
 * The totals are computed across the FULL filtered set, not just
 * the current page — switching pages doesn't shift the tiles.
 */
export interface ItemsListWithTotals {
  content: Item[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  totalOutOfStock: number;
  totalActive: number;
  totalStock: number;
  /** Sum of unit_price — NOT price x quantity. */
  totalPrice: number;
  /** Sum of unit_price x stock_qty — the stock's worth at its price. */
  totalRetailValue: number;
  /** v-item-currency — the same sum over KHR items; the USD one above
   *  counts USD items only. Absent on older servers. */
  totalRetailValueKhr?: number;
  /** v-single-currency-tenants — the money sums over KHR / KRW items,
   *  kept apart from the USD ones (V439). Absent on older servers. */
  totalPriceKhr?: number;
  totalCostValueKhr?: number;
  totalPriceKrw?: number;
  totalCostValueKrw?: number;
  totalRetailValueKrw?: number;
}

/** V305 — tenant's own item-quota snapshot. Used by the bulk-upload
 *  dialog to pre-flight a proposed import: if the file's "new" count
 *  exceeds {@code roomForNew}, the Import button switches to warn +
 *  disable up-front instead of letting rows fail one-by-one against
 *  {@link create}. {@code cap = 0} + {@code roomForNew = null} means
 *  unlimited. */
export interface StockQuota {
  cap: number;
  current: number;
  roomForNew: number | null;
}

export async function getQuota(): Promise<StockQuota> {
  return apiJson('/api/v1/stock-items/quota');
}

export async function listWithTotals(params: ListParams = {}): Promise<ItemsListWithTotals> {
  const q: Record<string, string | number | boolean> = {};
  if (params.q) q.q = params.q;
  if (params.warehouseId) q.warehouseId = params.warehouseId;
  if (params.type) q.type = params.type;
  if (params.page !== undefined) q.page = params.page;
  if (params.size !== undefined) q.size = params.size;
  if (params.slim) q.slim = true;
  if (params.images) q.images = params.images;
  return apiJson('/api/v1/stock-items/with-totals', { query: q });
}

export async function get(id: string): Promise<Item> {
  return apiJson(`/api/v1/stock-items/${id}`);
}

/** The categories in use, in the company's own order (v-category-order).
 *  `market` = the types used on Market Based items, `fixed` = the rest. */
export async function categories(active = false, pricing?: 'market' | 'fixed'): Promise<string[]> {
  const q = new URLSearchParams({ active: String(active) });
  if (pricing) q.set('pricing', pricing);
  return apiJson(`/api/v1/stock-items/categories?${q}`);
}

/** v-quick-types — one system Quick Item type, and the company's item of
 *  that type (itemId null = not added yet). */
export interface QuickType {
  code: string;
  nameEn: string;
  nameKm: string;
  /** The unit the item form fills in when the type is picked. */
  unit: string | null;
  itemId: string | null;
  itemName: string | null;
}

/** Gold, Silver, Diesel, LPG — a company adds each once (V429). */
export async function quickTypes(): Promise<QuickType[]> {
  return apiJson('/api/v1/stock-items/quick-types');
}

/** The type's name in the language the app is showing. */
/** v-quick-tanks — fuel (Diesel, LPG, or sold by the litre) has a tank. */
export const isFuelQuick = (quickType: string | null | undefined, unit: string | null | undefined) =>
  quickType === 'DIESEL' || quickType === 'LPG' || /^(l|lt|ltr|liters?|litres?|លីត្រ)$/i.test((unit ?? '').trim());

export const quickTypeName = (q: Pick<QuickType, 'nameEn' | 'nameKm'>, lang: string) =>
  (lang === 'km' ? q.nameKm : q.nameEn) || q.nameEn;

/** v-category-order — the saved order alone (lowercase names, first first;
 *  [] when never set). POS ranks its category chips by it. */
export async function categoryOrder(): Promise<string[]> {
  return apiJson('/api/v1/stock-items/categories/order');
}

/** v-category-order — these categories in this order, in the places they
 *  held (a narrowed list reorders just its own). Returns the whole order. */
export async function saveCategoryOrder(names: string[]): Promise<string[]> {
  return apiJson('/api/v1/stock-items/categories/order', { method: 'PUT', json: { names } });
}

export interface CategoryRenameResult {
  /** The new name as stored (trimmed, lowercase). */
  name: string;
  /** Items moved to it. */
  items: number;
  /** The new name was already in use: the two are one category now. */
  merged: boolean;
}

/** v-category-order — every item in `from` moves to `to`. */
export async function renameCategory(from: string, to: string): Promise<CategoryRenameResult> {
  return apiJson('/api/v1/stock-items/categories/rename', { method: 'POST', json: { from, to } });
}

/** Several items by id in one call — e.g. the codes (SKU) behind a
 *  document's lines, which carry only the stock item's id. Comma-joined:
 *  the server binds `ids` as a list either way. */
export async function lookup(ids: string[]): Promise<Item[]> {
  if (ids.length === 0) return [];
  return apiJson('/api/v1/stock-items/lookup', { query: { ids: ids.join(',') } });
}

/** V302 — scanner lookup. Returns 404 when nothing matches; callers
 *  wrap in try/catch to surface a "not found" toast. Route uses the
 *  raw barcode verbatim — encodeURIComponent to survive '/' or ' '. */
export async function getByBarcode(code: string): Promise<Item> {
  return apiJson(`/api/v1/stock-items/by-barcode/${encodeURIComponent(code)}`);
}

/**
 * v-item-save-no-echo — `images=ref` stops the server echoing the (up to
 * 5) inline base64 photos we just uploaded. Items.tsx splices the
 * returned row into a list fetched with `images: 'ref'`, so the stripped
 * shape — imagePath / thumbPath, no inline data URI — is the one that
 * matches the rows around it; before this the new row was the only
 * inline-image row in the table.
 */
export async function create(req: ItemRequest): Promise<Item> {
  return apiJson('/api/v1/stock-items', { method: 'POST', json: req, query: { images: 'ref' } });
}

export async function update(id: string, req: ItemRequest): Promise<Item> {
  return apiJson(`/api/v1/stock-items/${id}`, { method: 'PUT', json: req, query: { images: 'ref' } });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/stock-items/${id}`, { method: 'DELETE' });
}

/**
 * Receive stock — adds {@code qty} to the on-hand balance. When
 * {@code unitCost} is supplied it overwrites the cost basis (matches
 * the "we got 50 more at the new price" paper-receipt workflow).
 */
export async function stockIn(id: string, req: StockInRequest): Promise<Item> {
  return apiJson(`/api/v1/stock-items/${id}/stock-in`, { method: 'POST', json: req });
}

/** Per-tenant feature gate for the StockItemPicker on sale/purchase
 *  document forms (V120). All four flags default to false — items
 *  module ships hidden behind explicit opt-in per doc type. */
export interface UsageSettings {
  enabledForInvoice: boolean;
  enabledForQuotation: boolean;
  enabledForVoucher: boolean;
  enabledForBill: boolean;
  /** POS items grid gate (V131). When on, the POS page surfaces
   *  stock items for ringing-up. */
  enabledForPos: boolean;
  /** Warehouse feature gate (V149). When on, items can be assigned
   *  to a warehouse and the Items page surfaces a Warehouse column +
   *  filter. */
  enabledForWarehouse: boolean;
  /** Barcode feature gate (V302). When on, the Items form surfaces a
   *  Barcode input + Generate button and the table shows a Barcode
   *  column. */
  enabledForBarcode: boolean;
  /** null when no row exists yet (returning baked-in defaults). */
  updatedAt: string | null;
}

/** Read the tenant's usage settings. Returns all-off defaults when
 *  no row exists, so the FE never has to branch on 204. */
export async function getUsageSettings(): Promise<UsageSettings> {
  return apiJson('/api/v1/stock-items/usage-settings');
}

export async function putUsageSettings(req: UsageSettings): Promise<UsageSettings> {
  return apiJson('/api/v1/stock-items/usage-settings', { method: 'PUT', json: req });
}

/**
 * v-stock-value-rule — does this item count toward Stock Value? Only when
 * it is active, Stock +/- is on and it has stock on hand, and then a
 * fixed-price item needs a price above 0 and a Market Price item a weight
 * above 0. With Stock +/- off it is worth 0, even when active. Same rule
 * as the server (StockItemRepository summary, StockValueService).
 */
export function countsForStockValue(i: {
  active?: boolean | null; deductionEnabled?: boolean | null; stockQty?: number | string | null;
  unitPrice?: number | string | null; goldTitle?: string | null; weightChi?: number | string | null;
}): boolean {
  if (!i.active || !i.deductionEnabled || !(Number(i.stockQty ?? 0) > 0)) return false;
  return i.goldTitle ? Number(i.weightChi ?? 0) > 0 : Number(i.unitPrice ?? 0) > 0;
}
