// Build-time prerender (v-industry-pages). Runs after `vite build`.
//
// The site is a single-page app: dist/index.html is served for every path
// and its body is empty until JavaScript runs, which most AI crawlers never
// do. For each public content page this writes dist/<path>/index.html: the
// same shell (same scripts and styles, so the app still boots), with the
// page's own head tags and its content already inside <div id="root">.
// Vercel serves a real file before the SPA fallback, so no vercel.json
// change is needed. If a page can't be written, the build carries on and
// that path keeps the plain SPA shell (the app still renders it).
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
const { renderRoutes } = await import(pathToFileURL(path.join(ssrOut, entry)).href);
const shell = await fs.readFile(path.join(dist, 'index.html'), 'utf8');

/** Replace exactly one match, or report which tag was missing. */
function swap(html, re, to, what, missing) {
  const n = (html.match(new RegExp(re.source, 'g')) || []).length;
  if (n !== 1) { missing.push(`${what} (${n} matches)`); return html; }
  return html.replace(re, () => to);
}

let written = 0;
for (const { head: h, html } of renderRoutes()) {
  const missing = [];
  // The homepage summary in index.html is for the homepage; these pages
  // carry their own content.
  let out = shell.replace(/[ \t]*<!-- seo-summary:start -->[\s\S]*?<!-- seo-summary:end -->\n?/, '');
  out = swap(out, /<html lang="[^"]*"/, `<html lang="${h.htmlLang}"`, 'html lang', missing);
  out = swap(out, /<title>[\s\S]*?<\/title>/, `<title>${esc(h.title)}</title>`, 'title', missing);
  out = swap(out, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(h.description)}" />`, 'description', missing);
  out = swap(out, /<link rel="canonical" href="[^"]*"\s*\/?>/,
    `<link rel="canonical" href="${h.url}" />\n` +
    h.alternates.map(a => `      <link rel="alternate" hreflang="${a.hreflang}" href="${a.href}" />`).join('\n'),
    'canonical', missing);
  out = swap(out, /<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${h.url}" />`, 'og:url', missing);
  out = swap(out, /<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(h.title)}" />`, 'og:title', missing);
  out = swap(out, /<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(h.description)}" />`, 'og:description', missing);
  out = swap(out, /<meta property="og:locale" content="[^"]*"\s*\/?>/, `<meta property="og:locale" content="${h.ogLocale}" />`, 'og:locale', missing);
  out = swap(out, /<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${esc(h.title)}" />`, 'twitter:title', missing);
  out = swap(out, /<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${esc(h.description)}" />`, 'twitter:description', missing);
  // JSON-LD is safe inside <script> only with "<" escaped.
  const ld = JSON.stringify(h.jsonLd).replace(/</g, '\\u003c');
  out = swap(out, /<\/head>/, `  <script type="application/ld+json" data-page>${ld}</script>\n  </head>`, '</head>', missing);
  out = swap(out, /<div id="root"><\/div>/, `<div id="root">${html}</div>`, 'root div', missing);

  if (missing.length) {
    console.warn(`[prerender] skipped ${h.path}: could not find ${missing.join(', ')} in dist/index.html`);
    continue;
  }
  const file = path.join(dist, h.path.replace(/^\//, ''), 'index.html');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, out);
  written++;
}
await fs.rm(ssrOut, { recursive: true, force: true });
console.log(`[prerender] wrote ${written} page(s)`);
