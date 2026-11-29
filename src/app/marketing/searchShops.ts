/**
 * Public shops written as static, search-readable pages at build time
 * (v-shop-search-pages). scripts/prerender.mjs fetches each one from the
 * public API and writes dist/shop/<code>/index.html, so search engines and
 * AI tools that don't run JavaScript read the shop instead of the HR-Share
 * homepage. The app still draws the real, live shop page over it.
 *
 * Only shops whose owner agreed to be found (owner, 2026-11-29). When the
 * "Show in search" shop setting exists, it replaces this list.
 *
 * No prices and no stock counts: the copy is only as fresh as the last
 * deploy, and gold prices change daily. Names, categories and in stock /
 * out of stock only; visitors see live prices on the real page.
 */

export const SEARCH_SHOPS = ['WRR4Q', '5H9NJ'];

/** The shop's own profiles elsewhere (Store.sameAs), so search engines know
 *  this page and those profiles are one business. Same links as the
 *  homepage testimonials (owner OK, 2026-11-29). */
const SHOP_PROFILES: Record<string, string[]> = {
  '5H9NJ': ['https://www.facebook.com/madamchnai/'],
  'WRR4Q': ['https://www.facebook.com/profile.php?id=100094669163306'],
};

export const PUBLIC_API = 'https://api.hr-share.com';
const SITE = 'https://www.hr-share.com';

/** The fields of GET /api/v1/public/shop/{code} this page uses. */
export interface PublicShop {
  code: string;
  shopName: string;
  /** The shop's logo as a data: URL (how shop settings store it). */
  logoUrl?: string | null;
  address?: string | null;
  phone?: string | null;
  categoryOrder?: string[] | null;
  items?: { name: string; category?: string | null; inStock?: boolean }[] | null;
}

/** What the shop's own link preview (…/preview) already says, plus the
 *  logo the build saved as a real file (logo: its absolute URL). */
export interface ShopPreview { description?: string; image?: string; logo?: string }

/** Whitespace collapsed, and the invisible zero-width marks Khmer text often
 *  carries dropped — otherwise two names that look the same list twice. */
const clean = (s?: string | null) => (s ?? '').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();

export function shopPhones(shop: PublicShop): string[] {
  return clean(shop.phone).split(/\s*[/,;]\s*/).map(p => p.trim()).filter(Boolean);
}

/** Items grouped by category, in the shop's own category order; one entry
 *  per name (in stock when any piece with that name is). */
export function shopCatalogue(shop: PublicShop) {
  const groups = new Map<string, Map<string, boolean>>();
  for (const it of shop.items ?? []) {
    const cat = clean(it.category) || 'other';
    const name = clean(it.name);
    if (!name) continue;
    const names = groups.get(cat) ?? new Map<string, boolean>();
    names.set(name, (names.get(name) ?? false) || !!it.inStock);
    groups.set(cat, names);
  }
  const order = (shop.categoryOrder ?? []).map(clean);
  const rank = (c: string) => { const i = order.indexOf(c); return i < 0 ? order.length : i; };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([category, names]) => ({ category, items: [...names.entries()].map(([name, inStock]) => ({ name, inStock })) }));
}

export function shopHead(shop: PublicShop, preview: ShopPreview) {
  const url = `${SITE}/shop/${shop.code}`;
  const phones = shopPhones(shop);
  const address = clean(shop.address);
  const inStock = (shop.items ?? []).filter(i => i.inStock).length;
  const description = preview.description
    || [`${inStock} items`, address, phones.join(' / ')].filter(Boolean).join(' · ');
  return {
    title: clean(shop.shopName),
    description,
    path: `/shop/${shop.code}`,
    url,
    htmlLang: 'km',
    ogLocale: 'km_KH',
    image: preview.image || preview.logo,
    alternates: [] as { hreflang: string; href: string }[],
    /** A customer's shop page describes the shop, not HR-Share: leave out
     *  index.html's Organization / WebSite / SoftwareApplication block. */
    siteJsonLd: false,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Store',
      '@id': url + '#store',
      name: clean(shop.shopName),
      url,
      description,
      ...(phones.length ? { telephone: phones.length === 1 ? phones[0] : phones } : {}),
      ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address, addressCountry: 'KH' } } : {}),
      ...(preview.image ? { image: preview.image } : {}),
      // The shop's own logo — what Google shows for the business, next to
      // its Facebook / Maps entries.
      ...(preview.logo ? { logo: preview.logo } : {}),
      ...(SHOP_PROFILES[shop.code]?.length ? { sameAs: SHOP_PROFILES[shop.code] } : {}),
    },
  };
}
