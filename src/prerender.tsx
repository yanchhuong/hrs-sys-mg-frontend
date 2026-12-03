/**
 * Build-time render entry (v-industry-pages, v-shop-search-pages,
 * v-cambodia-prerender). scripts/prerender.mjs builds this file for Node
 * after `vite build` and writes static HTML for the public pages that must
 * be readable without JavaScript. Never imported by the app itself.
 */
import { renderToString } from 'react-dom/server';
import { IndustryPage } from './app/components/IndustryPage';
import { CambodiaGuide, cambodiaHead, type GuideUrlLang } from './app/components/CambodiaLearnPage';
import { ShopSnapshot } from './app/components/ShopSnapshot';
import { INDUSTRY_PAGES, industryHead, type MLang } from './app/marketing/industryPages';
import { SEARCH_SHOPS, PUBLIC_API, shopHead, type PublicShop, type ShopPreview } from './app/marketing/searchShops';

export { SEARCH_SHOPS, PUBLIC_API };

export function renderRoutes() {
  const langs: MLang[] = ['en', 'km'];
  const industry = INDUSTRY_PAGES.flatMap(page => langs.map(lang => ({
    head: industryHead(page, lang),
    html: renderToString(<IndustryPage page={page} lang={lang} />),
  })));
  const guideLangs: GuideUrlLang[] = ['en', 'km'];
  const guide = guideLangs.map(lang => ({
    head: cambodiaHead(lang),
    html: renderToString(<CambodiaGuide lang={lang} />),
  }));
  return [...industry, ...guide];
}

export function renderShop(shop: PublicShop, preview: ShopPreview) {
  return { head: shopHead(shop, preview), html: renderToString(<ShopSnapshot shop={shop} logo={preview.logo} />) };
}
