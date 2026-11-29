/**
 * Build-time render entry (v-industry-pages, v-shop-search-pages).
 * scripts/prerender.mjs builds this file for Node after `vite build` and
 * writes static HTML for the public pages that must be readable without
 * JavaScript. Never imported by the app itself.
 */
import { renderToString } from 'react-dom/server';
import { IndustryPage } from './app/components/IndustryPage';
import { ShopSnapshot } from './app/components/ShopSnapshot';
import { INDUSTRY_PAGES, industryHead, type MLang } from './app/marketing/industryPages';
import { SEARCH_SHOPS, PUBLIC_API, shopHead, type PublicShop, type ShopPreview } from './app/marketing/searchShops';

export { SEARCH_SHOPS, PUBLIC_API };

export function renderRoutes() {
  const langs: MLang[] = ['en', 'km'];
  return INDUSTRY_PAGES.flatMap(page => langs.map(lang => ({
    head: industryHead(page, lang),
    html: renderToString(<IndustryPage page={page} lang={lang} />),
  })));
}

export function renderShop(shop: PublicShop, preview: ShopPreview) {
  return { head: shopHead(shop, preview), html: renderToString(<ShopSnapshot shop={shop} logo={preview.logo} />) };
}
