import { ld, merchantFeed, mugMarkup, mugRaw, offer, SHOP, shopifyPage, shopRoutes, teePage, lampPage, WOO, wooStore } from './stores';

const inject = `const s=document.createElement('script');s.type='application/ld+json';s.textContent=${JSON.stringify(JSON.stringify({ '@context': 'https://schema.org', ...mugMarkup }))};document.head.append(s);`;
const plain = (i: number, handle: string, title: string, price: number, withTerms: boolean) =>
  shopifyPage({ handle, title, options: ['Title'], variants: [{ id: 2000 + i, price, available: true, sku: `SKU-${i}`, options: ['Default Title'] }], head: ld({ '@type': 'Product', name: title, url: `${SHOP}/products/${handle}`, sku: `SKU-${i}`, brand: 'Demo', offers: offer(2000 + i, handle, (price / 100).toFixed(2), withTerms ? {} : { shippingDetails: undefined, hasMerchantReturnPolicy: undefined }) }) });

/** Two fictional stores with a realistic mix of passes, problems and gaps. */
export function demoRoutes(): Record<string, string> {
  const shop = shopRoutes(
    { tee: teePage, mug: mugRaw, lamp: lampPage, apron: plain(1, 'apron', 'Canvas Apron', 3400, false), tray: plain(2, 'tray', 'Oak Tray', 4800, false), towel: plain(3, 'towel', 'Waffle Towel', 1900, false), vase: plain(4, 'vase', 'Ribbed Vase', 6200, true) },
    { [`${SHOP}/cdn/shop/t/1/assets/schema.js`]: inject, [`${SHOP}/cdn/shop/t/1/assets/theme.js`]: '' },
  );
  const feed = merchantFeed([{ id: '111', link: `${SHOP}/products/tee?variant=111`, price: '25.00 USD', availability: 'in_stock' }], new Date().toUTCString());
  return { ...shop, [`${SHOP}/feeds/google.xml`]: feed, ...wooStore(), [`${WOO}/favicon.ico`]: '' } as Record<string, string>;
}
