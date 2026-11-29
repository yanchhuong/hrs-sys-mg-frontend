/**
 * Static copy of a public shop for search engines and AI tools
 * (v-shop-search-pages). Rendered only at build time by
 * scripts/prerender.mjs; never by the app, which draws the real shop page
 * (PublicShopPage) over it. Uses index.html's .seo-summary class: off
 * screen while the app loads, readable when JavaScript is off.
 */
import { shopCatalogue, shopPhones, type PublicShop } from '../marketing/searchShops';

const MAX_PER_CATEGORY = 40;

export function ShopSnapshot({ shop, logo }: { shop: PublicShop; logo?: string }) {
  const phones = shopPhones(shop);
  const address = (shop.address ?? '').replace(/\s+/g, ' ').trim();
  const catalogue = shopCatalogue(shop);
  return (
    <div className="seo-summary" lang="km">
      {/* Width only: shop logos are rarely square, so the height follows. */}
      {logo && <img src={logo} alt={`${shop.shopName} logo`} width={96} />}
      <h1>{shop.shopName}</h1>
      {address && <p>អាសយដ្ឋាន / Address: {address}</p>}
      {phones.length > 0 && (
        <p>
          ទូរស័ព្ទ / Phone:{' '}
          {phones.map((p, i) => (
            <span key={p}>{i > 0 && ' · '}<a href={`tel:${p.replace(/[^\d+]/g, '')}`}>{p}</a></span>
          ))}
        </p>
      )}
      {catalogue.map(group => (
        <section key={group.category}>
          <h2>{group.category}</h2>
          <ul>
            {group.items.slice(0, MAX_PER_CATEGORY).map(it => (
              <li key={it.name}>{it.name}{it.inStock ? '' : ' — អស់ពីស្តុក / out of stock'}</li>
            ))}
            {group.items.length > MAX_PER_CATEGORY && (
              <li>+{group.items.length - MAX_PER_CATEGORY} ទៀត / more</li>
            )}
          </ul>
        </section>
      ))}
      <p>
        ហាងអនឡាញ ដំណើរការដោយ / Online shop by{' '}
        <a href="https://www.hr-share.com/">Smart HRMS — HR-Share 360°</a>
      </p>
    </div>
  );
}
