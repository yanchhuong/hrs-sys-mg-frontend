// Tell IndexNow search engines (Bing, Yandex, Seznam, Naver, Yep…) that
// www.hr-share.com pages changed, so they recrawl in minutes instead of days.
//
//   node scripts/indexnow.mjs                  every sitemap page + the listed shops
//   node scripts/indexnow.mjs <url> [<url>…]   just these
//
// Run it after a deploy that changed page content — not on every deploy:
// resubmitting unchanged pages gets submissions ignored. Google does not
// use IndexNow; it reads sitemap.xml (keep <lastmod> true there).
//
// The key is public by design: IndexNow checks that
// https://www.hr-share.com/<KEY>.txt (public/<KEY>.txt) returns it, which
// proves we own the site. Shops are only the ones whose owner agreed to be
// found (src/app/marketing/searchShops.ts).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY = '4ed4d727b0b48eac0521d83144e792f4';
const HOST = 'www.hr-share.com';
const SITE = `https://${HOST}`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let urls = process.argv.slice(2);
if (urls.length === 0) {
  const sitemap = await fs.readFile(path.join(root, 'public', 'sitemap.xml'), 'utf8');
  const shopsTs = await fs.readFile(path.join(root, 'src', 'app', 'marketing', 'searchShops.ts'), 'utf8');
  const shops = ((shopsTs.match(/SEARCH_SHOPS\s*=\s*\[([^\]]*)\]/) || [])[1] || '').match(/[A-Z0-9]+/g) || [];
  urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).concat(shops.map(c => `${SITE}/shop/${c}`));
}
const foreign = urls.filter(u => !u.startsWith(SITE + '/'));
if (foreign.length) { console.error(`Only ${SITE} URLs can be submitted:`, foreign); process.exit(1); }

// The key file must be live first, or every engine rejects the submission.
const live = await fetch(`${SITE}/${KEY}.txt`).then(r => (r.ok ? r.text() : '')).catch(() => '');
if (live.trim() !== KEY) { console.error(`${SITE}/${KEY}.txt does not return the key yet — deploy first.`); process.exit(1); }

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: urls }),
});
const meaning = {
  200: 'OK — submitted', 202: 'Accepted — the key is being checked; URLs are queued',
  400: 'Bad request', 403: 'Key not valid (key file missing or different)',
  422: 'URLs do not belong to the host, or the key does not match', 429: 'Too many requests — try later',
}[res.status] || await res.text();
console.log(`IndexNow ${res.status}: ${meaning}`);
for (const u of urls) console.log('  ' + u);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
