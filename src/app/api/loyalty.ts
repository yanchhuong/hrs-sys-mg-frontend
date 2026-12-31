import { apiJson } from './client';

/* ================================================================
 * v-loyalty-mvp — settings CRUD + POS earn/redeem client.
 * ================================================================ */

export type LoyaltyType = 'POINT' | 'STAMP' | 'BIRTHDAY';
export type RewardType = 'FREE_ITEM' | 'DISCOUNT' | 'POINT' | 'COUPON';
export type LoyaltyScope = 'ALL' | 'ITEMS';

export interface LoyaltyProgram {
  id: string;
  name: string;
  type: LoyaltyType;
  active: boolean;
  startDate: string | null;
  endDate: string | null;
  rewardType: RewardType | null;
  buyQuantity: number | null;
  rewardQuantity: number | null;
  /** v-loyalty-multi-reward-items — list of qualifying stock_items
   *  UUIDs. Any one earns a stamp (STAMP) or fulfils the free item
   *  (BIRTHDAY). Empty = rule off. */
  rewardItemIds: string[];
  /** v-loyalty-item-scope — 'ALL' (every line in the sale earns) or
   *  'ITEMS' (only rewardItemIds earn). Before this existed the choice
   *  was implied by the list being empty, which gave a POINT programme
   *  no way to say "coffee only" and a STAMP one no way to say "any
   *  item counts". BIRTHDAY never earns per line, so it is not read
   *  for that type. */
  itemScope: LoyaltyScope;
  earnPointPerAmount: number | null;
  earnPointPerItem: number | null;
  redeemPointCost: number | null;
  redeemDiscountAmount: number | null;
  minimumAmount: number | null;
  /** v-loyalty-expiry — days a point stays spendable. Null = never.
   *  Point programmes only: a stamp card is a different promise and
   *  does not lapse here. */
  expireDays: number | null;
  /** When expiry was switched on. Points earned before this are
   *  grandfathered and never swept — read-only, set by the server. */
  expiryStartedAt: string | null;
  /** Last completed sweep, so the screen can show the job is alive. */
  lastExpirySweepAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertLoyaltyProgram {
  name: string;
  type: LoyaltyType;
  active?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  rewardType?: RewardType | null;
  buyQuantity?: number | null;
  rewardQuantity?: number | null;
  rewardItemIds?: string[] | null;
  itemScope?: LoyaltyScope;
  earnPointPerAmount?: number | null;
  earnPointPerItem?: number | null;
  redeemPointCost?: number | null;
  redeemDiscountAmount?: number | null;
  minimumAmount?: number | null;
  expireDays?: number | null;
}

export const loyalty = {
  list: () => apiJson<LoyaltyProgram[]>('/api/v1/loyalty/programs'),
  get:  (id: string) => apiJson<LoyaltyProgram>(`/api/v1/loyalty/programs/${id}`),
  create: (req: UpsertLoyaltyProgram) =>
    apiJson<LoyaltyProgram>('/api/v1/loyalty/programs', { method: 'POST', json: req }),
  update: (id: string, req: UpsertLoyaltyProgram) =>
    apiJson<LoyaltyProgram>(`/api/v1/loyalty/programs/${id}`, { method: 'PATCH', json: req }),
  remove: (id: string) =>
    apiJson<void>(`/api/v1/loyalty/programs/${id}`, { method: 'DELETE' }),
  /** Run the expiry sweep now rather than waiting for the nightly
   *  job. Writes EXPIRE rows and lowers balances, so it needs
   *  loyalty:update, not view. */
  sweepExpiry: () =>
    apiJson<ExpirySweepResult>('/api/v1/loyalty/expiry/sweep', { method: 'POST' }),
};

export interface ExpirySweepResult {
  lotsExpired: number;
  pointsExpired: number;
  customersAffected: number;
}

/* -------------------- POS earn / redeem -------------------- */

export interface EarnLine {
  programId: string;
  programName: string;
  programType: LoyaltyType;
  pointsEarned: number;
  stampsEarned: number;
  note: string | null;
}
export interface EarnSummary { lines: EarnLine[]; }

export interface LoyaltyReward {
  kind: 'discount' | 'free_item';
  pointCost: number | null;
  discountAmount: number | null;
  rewardItemIds: string[];
  label: string;
}

export interface ProgramState {
  programId: string;
  programName: string;
  programType: LoyaltyType;
  currentPoint: number;
  currentStamp: number;
  stampTarget: number | null;
  /** Reward quantity (free items per redeem). Needed FE-side to
   *  compute the burn-per-redeem = buyQuantity + rewardQuantity
   *  (the free items shouldn't have earned, so we deduct extra
   *  stamps on redeem to net them out). */
  stampRewardQuantity: number | null;
  /** Qualifying SKUs — needed FE-side to project earn from the
   *  current cart before checkout. */
  rewardItemIds: string[];
  /** v-loyalty-point-multi-redeem — POINT rule shape surfaced so
   *  the FE can project earn from cart subtotal + compute
   *  redeemableCount. Null for non-POINT programs. */
  pointEarnPerAmount: number | null;
  pointRedeemCost: number | null;
  pointRedeemDiscount: number | null;
  rewards: LoyaltyReward[];
}

export interface CustomerLoyaltyState {
  customerId: string;
  programs: ProgramState[];
}

export interface RedeemResult {
  programId: string;
  discountAmount: number;
  remainingPoint: number;
  remainingStamp: number;
}

/** Compact per-customer loyalty snapshot for the POS picker chip. */
export interface CustomerBalanceSummary {
  customerId: string;
  currentPoint: number;
  currentStamp: number;
}

export const loyaltyPos = {
  /** Fire-and-forget after a POS invoice save. Wrap the caller in
   *  try/catch so a loyalty hiccup never blocks a sale. */
  earn: (invoiceId: string) =>
    apiJson<EarnSummary>(`/api/v1/loyalty/pos/invoices/${invoiceId}/earn`, { method: 'POST' }),
  state: (customerId: string) =>
    apiJson<CustomerLoyaltyState>(`/api/v1/loyalty/pos/customers/${customerId}/state`),
  /** POINT rewards ignore the body (the rule carries the fixed
   *  discount). STAMP rewards must send `discountAmount` — the
   *  FE-computed price of the free item — since BE doesn't join
   *  stock_items pricing. `rewardItemId` is optional; the BE
   *  verifies it's in the rule's qualifying set if provided. */
  applyReward: (customerId: string, programId: string,
                body?: { discountAmount?: number; rewardItemId?: string; count?: number }) =>
    apiJson<RedeemResult>(`/api/v1/loyalty/pos/customers/${customerId}/programs/${programId}/apply-reward`, {
      method: 'POST', json: body ?? {},
    }),
  /** Bulk snapshot — one row per customer with any balance. */
  balances: () =>
    apiJson<CustomerBalanceSummary[]>('/api/v1/loyalty/pos/balances'),
};
