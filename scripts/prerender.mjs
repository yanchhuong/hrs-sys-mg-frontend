// Build-time prerender (v-industry-pages, v-shop-search-pages). Runs after
// `vite build`.
//
// The site is a single-page app: dist/index.html is served for every path
// and its body is empty until JavaScript runs, which most AI crawlers never
// do. For each public content page this writes dist/<path>/index.html: the
// same shell (same scripts and styles, so the app still boots), with the
// page's own head tags and its content already inside <div id="root">.
// Vercel serves a real file before the SPA fallback (and before the
// social-preview rewrite), so no vercel.json change is needed.
//
// Pages: the industry pages and the Cambodia guide (static data), and the
// public shops — the ones in the API's shop sitemap plus those listed in
// src/app/marketing/searchShops.ts (fetched from the public API now, so as
// fresh as the last deploy). If a page can't be written — a tag missing, the
// API down — the build carries on and that path keeps the plain SPA shell,
// which the app still renders.
import { build } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const ssrOut = path.join(root, 'node_modules', '.prerender');

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

await build({
  root,
  mode: process.env.PRERENDER_MODE || 'cloud',
  logLevel: 'warn',
  build: { ssr: 'src/prerender.tsx', outDir: ssrOut, emptyOutDir: true, copyPublicDir: false },
});
const entry = (await fs.readdir(ssrOut)).find(f => /^prerender\.m?js$/.test(f));
const { renderRoutes, renderShop, SEARCH_SHOPS, PUBLIC_API } = await import(pathToFileURL(path.join(ssrOut, entry)).href);
const shell = await fs.readFile(path.join(dist, 'index.html'), 'utf8');

/** Replace exactly one match, or report which tag was missing. */
function swap(html, re, to, what, missing) {
  const n = (html.match(new RegExp(re.source, 'g')) || []).length;
  if (n !== 1) { missing.push(`${what} (${n} matches)`); return html; }
  return html.replace(re, () => to);
}

let written = 0;

/** The shell with this page's head tags and content, written to dist/<path>/index.html. */
async function writePage(h, html) {
  const missing = [];
  // The homepage summary in index.html is for the homepage; these pages
  // carry their own content.
  let out = shell.replace(/[ \t]*<!-- seo-summary:start -->[\s\S]*?<!-- seo-summary:end -->\n?/, '');
  // HR-Share's own JSON-LD (Organization, WebSite, SoftwareApplication) stays
  // on HR-Share pages; a shop page carries only its Store.
  if (h.siteJsonLd === false) out = swap(out, /[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/, '', 'site JSON-LD', missing);
  out = swap(out, /<html lang="[^"]*"/, `<html lang="${h.htmlLang}"`, 'html lang', missing);
  out = swap(out, /<title>[\s\S]*?<\/title>/, `<title>${esc(h.title)}</title>`, 'title', missing);
  out = swap(out, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(h.description)}" />`, 'description', missing);
  out = swap(out, /<link rel="canonical" href="[^"]*"\s*\/?>/,
    [`<link rel="canonical" href="${h.url}" />`,
     ...h.alternates.map(a => `      <link rel="alternate" hreflang="${a.hreflang}" href="${a.href}" />`)].join('\n'),
    'canonical', missing);
  out = swap(out, /<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${h.url}" />`, 'og:url', missing);
  out = swap(out, /<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(h.title)}" />`, 'og:title', missing);
  out = swap(out, /<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(h.description)}" />`, 'og:description', missing);
  out = swap(out, /<meta property="og:locale" content="[^"]*"\s*\/?>/, `<meta property="og:locale" content="${h.ogLocale}" />`, 'og:locale', missing);
  out = swap(out, /<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${esc(h.title)}" />`, 'twitter:title', missing);
  out = swap(out, /<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${esc(h.description)}" />`, 'twitter:description', missing);
  // v-og-cover — index.html carries HR-Share's share picture (og-cover.png),
  // which HR-Share's own pages keep. A shop is not HR-Share: it shows its
  // own picture, or none — never HR-Share's advert on a shop's link. The
  // cover's size and alt text go with it.
  if (h.siteJsonLd === false) {
    for (const k of ['width', 'height', 'alt']) {
      out = swap(out, new RegExp(`[ \\t]*<meta property="og:image:${k}" content="[^"]*"\\s*\\/?>\\n?`), '', `og:image:${k}`, missing);
    }
    if (h.image) {
      out = swap(out, /<meta property="og:image" content="[^"]*"\s*\/?>/, `<meta property="og:image" content="${esc(h.image)}" />`, 'og:image', missing);
      out = swap(out, /<meta name="twitter:image" content="[^"]*"\s*\/?>/, `<meta name="twitter:image" content="${esc(h.image)}" />`, 'twitter:image', missing);
    } else {
      out = swap(out, /[ \t]*<meta property="og:image" content="[^"]*"\s*\/?>\n?/, '', 'og:image', missing);
      out = swap(out, /[ \t]*<meta name="twitter:image" content="[^"]*"\s*\/?>\n?/, '', 'twitter:image', missing);
      out = swap(out, /<meta name="twitter:card" content="[^"]*"\s*\/?>/, '<meta name="twitter:card" content="summary" />', 'twitter:card', missing);
    }
  }
  // JSON-LD is safe inside <script> only with "<" escaped.
  const ld = JSON.stringify(h.jsonLd).replace(/</g, '\\u003c');
  out = swap(out, /<\/head>/, `  <script type="application/ld+json" data-page>${ld}</script>\n  </head>`, '</head>', missing);
  out = swap(out, /<div id="root"><\/div>/, `<div id="root">${html}</div>`, 'root div', missing);

  if (missing.length) {
    console.warn(`[prerender] skipped ${h.path}: could not find ${missing.join(', ')} in dist/index.html`);
    return;
  }
  const file = path.join(dist, h.path.replace(/^\//, ''), 'index.html');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, out);
  written++;
}

for (const { head, html } of renderRoutes()) await writePage(head, html);

// v-shop-prerender-all — every shop the API's shop sitemap lists, not only
// SEARCH_SHOPS. A listed shop without its own file got the homepage's HTML,
// canonical "/", so search engines took it for a copy of the homepage. The
// codes become folder names, so only plain codes are used. If the sitemap
// can't be read, SEARCH_SHOPS still get their pages.
let listed = [];
try {
  const res = await fetch(`${PUBLIC_API}/api/v1/public/shop/sitemap.xml`, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  listed = [...xml.matchAll(/<loc>https:\/\/www\.hr-share\.com\/shop\/([^<\/]+)\/?<\/loc>/g)].map(m => m[1]);
} catch (e) {
  console.warn(`[prerender] shop sitemap not read (${e.message}); only the listed search shops get pages`);
}
const shopCodes = [...new Set([...SEARCH_SHOPS, ...listed])].filter(c => /^[A-Za-z0-9]{1,32}$/.test(c));

// Shops: the public shop data, plus the image and description the shop's own
// link preview uses — Telegram/Facebook now get this file instead of that
// preview, so it must say the same.
for (const code of shopCodes) {
  try {
    const res = await fetch(`${PUBLIC_API}/api/v1/public/shop/${code}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const shop = body?.data ?? body;
    const preview = {};
    try {
      const p = await (await fetch(`${PUBLIC_API}/api/v1/public/shop/${code}/preview`, { signal: AbortSignal.timeout(15000) })).text();
      preview.image = (p.match(/<meta property="og:image" content="([^"]+)"/) || [])[1];
      const d = (p.match(/<meta name="description" content="([^"]+)"/) || [])[1];
      if (d) preview.description = d.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    } catch { /* no preview: the description is worked out from the shop */ }
    // The logo lives in shop settings as a data: URL, which search engines
    // can't use as an image. Save it as dist/shop/<code>/logo.<ext> so the
    // page can name a real file (Store.logo, and the copy's <img>).
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/s.exec(shop.logoUrl || '');
    if (m) {
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      const file = path.join(dist, 'shop', code, `logo.${ext}`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, Buffer.from(m[2], 'base64'));
      preview.logo = `https://www.hr-share.com/shop/${code}/logo.${ext}`;
    }
    const { head, html } = renderShop(shop, preview);
    await writePage(head, html);
  } catch (e) {
    console.warn(`[prerender] skipped /shop/${code}: ${e.message}`);
  }
}

await fs.rm(ssrOut, { recursive: true, force: true });
console.log(`[prerender] wrote ${written} page(s)`);
