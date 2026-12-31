import { apiJson } from './client';

/* ================================================================
 * v-marketing-promotion — campaign CRUD plus the till's evaluate /
 * redeem pair. Stage 2 of Customer Marketing, after Loyalty.
 *
 * A promotion always resolves to a money amount off the cart. The POS
 * order carries ONE discount slot that the manual counter discount, a
 * loyalty redemption and a promotion all feed, so everything here comes
 * out as an amount — which is what keeps the receipt, the invoice and
 * the GDT sales journal agreeing on a single number.
 * ================================================================ */

export type PromotionReward = 'PERCENT' | 'AMOUNT' | 'BUY_X_GET_Y';
export type PromotionScope = 'CART' | 'ITEMS';
export type PromotionChannel = 'ALL' | 'POS' | 'ONLINE';

export interface Promotion {
  id: string;
  name: string;
  description: string | null;
  /** Null = automatic: it applies without the customer knowing it exists. */
  code: string | null;
  rewardType: PromotionReward;
  percentOff: number | null;
  amountOff: number | null;
  /** Ceiling on a percent campaign. Null = no ceiling. */
  maxDiscountAmount: number | null;
  buyQuantity: number | null;
  getQuantity: number | null;
  scope: PromotionScope;
  eligibleItemIds: string[];
  eligibleCategories: string[];
  minimumAmount: number | null;
  startDate: string | null;
  endDate: string | null;
  channel: PromotionChannel;
  usageLimit: number | null;
  perCustomerLimit: number | null;
  usedCount: number;
  /** May be combined with other promotions and with a loyalty redemption. */
  stackable: boolean;
  priority: number;
  active: boolean;
  /** Uses recorded against this campaign, and what they cost. */
  redemptionCount: number;
  totalDiscount: number;
  createdAt: string;
  updatedAt: string;
  createdById: string | null;
  updatedById: string | null;
  createdByName: string | null;
  updatedByName: string | null;
}

export interface UpsertPromotion {
  name: string;
  description?: string | null;
  code?: string | null;
  rewardType: PromotionReward;
  percentOff?: number | null;
  amountOff?: number | null;
  maxDiscountAmount?: number | null;
  buyQuantity?: number | null;
  getQuantity?: number | null;
  scope?: PromotionScope;
  eligibleItemIds?: string[];
  eligibleCategories?: string[];
  minimumAmount?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  channel?: PromotionChannel;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  stackable?: boolean;
  priority?: number;
  active?: boolean;
}

export interface PromotionRedemption {
  id: string;
  promotionId: string;
  customerId: string | null;
  invoiceId: string | null;
  posOrderId: string | null;
  discountAmount: number;
  codeUsed: string | null;
  createdAt: string;
  createdByName: string | null;
}

export const promotions = {
  list: () => apiJson<Promotion[]>('/api/v1/promotions'),
  get: (id: string) => apiJson<Promotion>(`/api/v1/promotions/${id}`),
  create: (req: UpsertPromotion) =>
    apiJson<Promotion>('/api/v1/promotions', { method: 'POST', json: req }),
  /** PATCH replaces the campaign — send every field, every time. */
  update: (id: string, req: UpsertPromotion) =>
    apiJson<Promotion>(`/api/v1/promotions/${id}`, { method: 'PATCH', json: req }),
  remove: (id: string) =>
    apiJson<void>(`/api/v1/promotions/${id}`, { method: 'DELETE' }),
  /** How many uses a delete would take with it, so the confirm can say a number. */
  deleteImpact: (id: string) =>
    apiJson<{ redemptions: number }>(`/api/v1/promotions/${id}/delete-impact`),
  redemptions: () =>
    apiJson<PromotionRedemption[]>('/api/v1/promotions/redemptions'),
};

/* -------------------- the till -------------------- */

export interface PromotionCartLine {
  itemId: string | null;
  category: string | null;
  quantity: number;
  unitPrice: number;
}

/** A campaign this cart qualifies for. */
export interface PromotionOffer {
  promotionId: string;
  name: string;
  code: string | null;
  rewardType: PromotionReward;
  discountAmount: number;
  stackable: boolean;
  priority: number;
  /** The stacking rule picked it. The cart applies these by default. */
  recommended: boolean;
  explain: string;
  /** Why it is not applied — a few words, null when it is. */
  note?: string | null;
}

/** A campaign that did not apply, and the rule that stopped it. */
export interface PromotionBlocked {
  promotionId: string | null;
  name: string | null;
  code: string | null;
  reason: string;
}

export interface PromotionEvaluation {
  offers: PromotionOffer[];
  blocked: PromotionBlocked[];
  /** The sum of the recommended offers. */
  totalDiscount: number;
}

export const promotionsPos = {
  /** Read-only — safe to call on every cart edit. */
  evaluate: (body: {
    lines: PromotionCartLine[];
    customerId?: string | null;
    channel?: PromotionChannel;
    code?: string | null;
  }) =>
    apiJson<PromotionEvaluation>('/api/v1/promotions/pos/evaluate', {
      method: 'POST', json: body,
    }),
  /** Called after the sale is saved; a failure here must not undo it. */
  redeem: (body: {
    uses: { promotionId: string; discountAmount: number }[];
    customerId?: string | null;
    invoiceId?: string | null;
    posOrderId?: string | null;
    code?: string | null;
  }) =>
    apiJson<PromotionRedemption[]>('/api/v1/promotions/pos/redeem', {
      method: 'POST', json: body,
    }),
  /** v-promotion-on-the-shelf — the campaigns worth badging on a tile.
   *  Cheap and cart-free: fetched once when the screen opens.
   *
   *  `channel` defaults to POS. 'ALL' asks for every live campaign
   *  whatever its channel — what a catalogue page (Stock → Items) wants,
   *  since it is not a till. */
  shelf: (channel?: PromotionChannel) =>
    apiJson<PromotionShelfOffer[]>(
      channel && channel !== 'POS' ? `/api/v1/promotions/pos/shelf?channel=${channel}` : '/api/v1/promotions/pos/shelf',
    ),
};

/** v-promotion-on-the-shelf — a live campaign, as a shelf tile shows it.
 *
 *  The server sends the campaigns, not an answer per item: a shop with
 *  400 items and 3 running campaigns ships 3 rows, and the tiles match
 *  themselves. Only rules that can be judged without a cart have been
 *  applied (active, inside its dates, not used up, right channel) —
 *  `minimumAmount` rides along as a condition to print, because
 *  "10% off on $20+" is still worth showing on the tile.
 *
 *  Campaigns that need a code are never on this list: printing
 *  "STAFF8" on a tile would hand the staff discount to everyone. */
export interface PromotionShelfOffer {
  promotionId: string;
  name: string;
  rewardType: PromotionReward;
  /** Ready to print: "10% off", "$5 off", "Buy 2 get 1 free". */
  label: string;
  /** True when the campaign takes money off any cart, whatever is in it. */
  everyItem: boolean;
  itemIds: string[];
  /** Lower-case category keys. */
  categories: string[];
  /** Absent when the campaign has no minimum (the API omits nulls). */
  minimumAmount?: number | null;
  priority: number;
}

/** The badge an item tile should wear, or null. Highest priority wins,
 *  and an item-specific campaign beats a whole-cart one at the same
 *  priority — the shopper cares about the offer attached to the thing
 *  they are looking at. */
export function shelfOfferFor(
  offers: PromotionShelfOffer[] | null | undefined,
  item: { id: string; category?: string | null },
): PromotionShelfOffer | null {
  if (!offers || offers.length === 0) return null;
  const cat = (item.category ?? '').trim().toLowerCase();
  let best: PromotionShelfOffer | null = null;
  for (const o of offers) {
    const named = o.itemIds.includes(item.id) || (!!cat && o.categories.includes(cat));
    if (!named && !o.everyItem) continue;
    if (!best) { best = o; continue; }
    const bestNamed = best.itemIds.includes(item.id) || (!!cat && best.categories.includes(cat));
    if (o.priority !== best.priority) { if (o.priority > best.priority) best = o; continue; }
    if (named && !bestNamed) best = o;
  }
  return best;
}

/** "10% off" or "10% off on $20+" — what the tile prints. */
export function shelfOfferText(o: PromotionShelfOffer): string {
  return o.minimumAmount && o.minimumAmount > 0
    ? `${o.label} on $${o.minimumAmount}+`
    : o.label;
}
