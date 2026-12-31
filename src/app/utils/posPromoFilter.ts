/**
 * v-promotion-items-in-pos — the handoff behind "View items in POS" on
 * the Promotions list.
 *
 * <p>Views are switched by state, not by URL, so there is no query
 * string to carry a filter. The Promotions row writes this, navigates
 * to POS, and POS reads it once on mount and clears it — a later visit
 * opens on the whole catalogue, as it always did.</p>
 *
 * <p>The item ids travel inside the payload rather than being looked up
 * from the live shelf, so a paused, expired or coded campaign can be
 * inspected the same way as a running one.</p>
 *
 * <p>It lives in its own module so POS does not pull the Promotions
 * page into its chunk for the sake of one string.</p>
 */
export const POS_PROMO_FILTER_KEY = 'pos.promotionFilter';

export interface PosPromoFilter {
  id: string;
  name: string;
  itemIds: string[];
  /** Lower-case category keys. */
  categories: string[];
}
