/**
 * Shared category-chip derivation for the POS grid and the Public
 * Shop page. Both surfaces render the same "All + known + custom +
 * Other" chip strip, and both hide empty buckets so an operator only
 * sees chips that actually filter something. Keeping the logic in
 * one place stops the two from drifting on future edits — a colour,
 * ordering, or empty-hiding change on one surface now automatically
 * applies to the other.
 *
 * See v-shared-category-chips (2026-07-29). POS: {@link ../components/views/POS.tsx}.
 * Public shop: {@link ../components/views/PublicShopPage.tsx}.
 */

/** Fixed set of "well-known" POS categories the tenant didn't have
 *  to type. Order matters — this drives the on-screen order of
 *  chips after 'all' and before any custom labels. 'other' pinned
 *  LAST inside the caller so the catch-all bucket never renders
 *  mid-strip. */
export const KNOWN_POS_CATEGORIES: readonly string[] =
  ['drink', 'snack', 'food', 'craft', 'souvenir', 'jewelry', 'other'];

/** Display labels for the well-known keys. Custom keys fall through
 *  to a Title Case rendering via {@link catLabel}. */
export const KNOWN_LABELS: Record<string, string> = {
  drink:    'Drinks',
  snack:    'Snacks',
  food:     'Food',
  craft:    'Craft',
  souvenir: 'Souvenir',
  jewelry:  'Jewelry',
  other:    'Other',
};

/** Normalise a raw item.category string into the chip key.
 *  Empty / missing categories bucket as 'other' so nothing falls
 *  off the grid. */
export function normalCat(raw: string | undefined | null): string {
  return (raw ?? '').trim().toLowerCase() || 'other';
}

/** Display label. 'all' → "All"; known keys use {@link KNOWN_LABELS}
 *  (pluralised for the well-known ones — "Drinks", "Snacks"); anything
 *  else is Title-Cased (first char up, rest as-typed). */
export function catLabel(key: string): string {
  if (key === 'all') return 'All';
  if (KNOWN_LABELS[key]) return KNOWN_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** Item slice this helper needs — every property that both POS and
 *  the Public Shop item shape share. Using a structural type keeps
 *  the helper reusable without coupling either surface to the
 *  other's exact Item interface. */
export interface CategoryChipItem {
  category?: string | null;
}

/** Derived shape: the ordered chip-key list + per-key counts +
 *  total (for the "All" bucket). Consumers spread these into their
 *  chip-strip render loop. */
export interface CategoryChips {
  chipKeys: readonly string[];
  counts: Map<string, number>;
}

/** Build the chip strip from a filtered item slice — typically the
 *  in-stock / sellable set the caller already computed. Emits
 *  'all' first, then known-order categories excluding 'other',
 *  then any custom (tenant-typed) categories alphabetically, and
 *  'other' pinned last. Empty buckets are NOT dropped here so the
 *  render layer can still choose to show a chip if it's the active
 *  filter; callers pass `chipKeys.filter(k => k === 'all' ||
 *  active === k || counts.get(k) > 0)` at render time. */
export function deriveCategoryChips<T extends CategoryChipItem>(
  items: readonly T[],
  /** v-category-order — the company's saved category order, ranked first. */
  order?: readonly string[] | null,
): CategoryChips {
  const counts = new Map<string, number>();
  counts.set('all', items.length);
  for (const it of items) {
    const k = normalCat(it.category);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const knownExclOther = KNOWN_POS_CATEGORIES.filter(k => k !== 'other');
  const customs = Array.from(new Set(items.map(i => normalCat(i.category))))
    .filter(k => !KNOWN_POS_CATEGORIES.includes(k))
    .sort();
  const chipKeys = inSavedOrder(['all', ...knownExclOther, ...customs, 'other'], order);
  return { chipKeys, counts };
}

/**
 * v-category-order — the company's saved category order first, in that
 * order; every other chip after it in the default order (known keys,
 * then custom A to Z, 'other' last). No saved order = the default order
 * unchanged. 'all' stays first. Same as the mobile app's categoryChips.
 */
export function inSavedOrder(chipKeys: readonly string[], order?: readonly string[] | null): readonly string[] {
  if (!order || order.length === 0) return chipKeys;
  const rank = new Map<string, number>();
  order.forEach((c, i) => { const k = normalCat(c); if (!rank.has(k)) rank.set(k, i); });
  const rest = chipKeys.filter(k => k !== 'all');
  const ranked = rest.filter(k => rank.has(k)).sort((a, b) => rank.get(a)! - rank.get(b)!);
  return ['all', ...ranked, ...rest.filter(k => !rank.has(k))];
}

/**
 * v-pos-chip-fit — which chips fit on one line of `avail` pixels.
 *
 * When the whole row fits, every chip shows and nothing folds. When it
 * doesn't, chips are taken in order while the "+N more" button
 * (`moreW` wide) still fits after them; the rest fold into it. The
 * selected chip (`active`, an index) is never folded: when it would be,
 * it takes the last shown place, and "+N more" stays in view even then.
 * Returns indexes, both lists in order.
 */
export function fitChips(
  widths: readonly number[], avail: number, moreW: number, gap: number, active = -1,
): { shown: number[]; folded: number[] } {
  const n = widths.length;
  const every = Array.from({ length: n }, (_, i) => i);
  const total = widths.reduce((s, w) => s + w, 0) + gap * Math.max(0, n - 1);
  if (total <= avail) return { shown: every, folded: [] };

  const budget = avail - moreW - gap;
  const shown: number[] = [];
  let used = 0;
  for (let i = 0; i < n; i++) {
    const add = (shown.length ? gap : 0) + widths[i];
    if (used + add > budget) break;
    shown.push(i);
    used += add;
  }
  if (active >= 0 && active < n && !shown.includes(active)) {
    while (shown.length && used + gap + widths[active] > budget) {
      const last = shown.pop()!;
      used -= widths[last] + (shown.length ? gap : 0);
    }
    shown.push(active);
  }
  const on = new Set(shown);
  return { shown, folded: every.filter(i => !on.has(i)) };
}
