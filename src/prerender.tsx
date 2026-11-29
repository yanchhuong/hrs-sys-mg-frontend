/**
 * Build-time render entry (v-industry-pages). scripts/prerender.mjs builds
 * this file for Node and calls renderRoutes() once, after `vite build`,
 * to write static HTML for the public pages that must be readable without
 * JavaScript. Never imported by the app itself.
 */
import { renderToString } from 'react-dom/server';
import { IndustryPage } from './app/components/IndustryPage';
import { INDUSTRY_PAGES, industryHead, type MLang } from './app/marketing/industryPages';

export function renderRoutes() {
  const langs: MLang[] = ['en', 'km'];
  return INDUSTRY_PAGES.flatMap(page => langs.map(lang => ({
    head: industryHead(page, lang),
    html: renderToString(<IndustryPage page={page} lang={lang} />),
  })));
}
