import type { Reply } from './harness';

export const SHOP = 'https://shop.example.com';
export const WOO = 'https://woo.example.org';
export const NOW = '2026-07-01T12:00:00Z';

export const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o })}</script>`;
export const urlset = (urls: string[]) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
export const sitemapIndex = (urls: string[]) => `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join('')}</sitemapindex>`;

export const usShipping = { '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' }, shippingRate: { '@type': 'MonetaryAmount', value: '0', currency: 'USD' } };
export const usReturns = { '@type': 'MerchantReturnPolicy', applicableCountry: 'US', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 30 };

export interface ShopVariant { id: number; price: number; available: boolean; sku?: string; options: string[] }
export interface ShopPage { handle: string; title: string; options: string[]; variants: ShopVariant[]; head?: string; body?: string; currency?: string }

export function shopifyPage(p: ShopPage): string {
  const product = { id: 9000, title: p.title, handle: p.handle, options: p.options, variants: p.variants.map((v) => ({ id: v.id, title: v.options.join(' / '), sku: v.sku ?? null, price: v.price, available: v.available, option1: v.options[0], option2: v.options[1] ?? null, option3: null })) };
  return `<!doctype html><html lang="en-US"><head><title>${p.title} – Demo Shop</title>
<link rel="canonical" href="${SHOP}/products/${p.handle}"><script src="/cdn/shop/t/1/assets/theme.js" defer></script>
<script>var Shopify = Shopify || {};Shopify.shop="demo.myshopify.com";Shopify.currency = {"active":"${p.currency ?? 'USD'}","rate":"1.0"};Shopify.country = "US";</script>
${p.head ?? ''}</head><body><h1>${p.title}</h1>
<form method="post" action="/cart/add"><select name="id">${p.variants.map((v, i) => `<option value="${v.id}"${i === 0 ? ' selected' : ''}>${v.options.join(' / ')}</option>`).join('')}</select><button name="add">Add to cart</button></form>
<script type="application/json" data-product-json>${JSON.stringify(product)}</script>${p.body ?? ''}</body></html>`;
}

export const offer = (id: number, handle: string, price: string, extra: object = {}) => ({ '@type': 'Offer', url: `${SHOP}/products/${handle}?variant=${id}`, price, priceCurrency: 'USD', availability: 'https://schema.org/InStock', shippingDetails: usShipping, hasMerchantReturnPolicy: usReturns, ...extra });

export const teeVariants: ShopVariant[] = [
  { id: 111, price: 2500, available: true, sku: 'TEE-S', options: ['Small'] },
  { id: 222, price: 2700, available: false, sku: 'TEE-L', options: ['Large'] },
];
export const teeGroup = {
  '@type': 'ProductGroup', '@id': '#tee', name: 'Linen Tee', url: `${SHOP}/products/tee`, productGroupID: 'G-TEE', variesBy: ['https://schema.org/size'], brand: { '@type': 'Brand', name: 'Demo' },
  hasVariant: [
    { '@type': 'Product', name: 'Linen Tee S', sku: 'TEE-S', gtin13: '0012345678905', size: 'Small', offers: offer(111, 'tee', '25.00') },
    { '@type': 'Product', name: 'Linen Tee L', sku: 'TEE-L', mpn: 'L-77', size: 'Large', offers: offer(222, 'tee', '27.00', { availability: 'https://schema.org/OutOfStock' }) },
  ],
};
export const teePage = shopifyPage({ handle: 'tee', title: 'Linen Tee', options: ['Size'], variants: teeVariants, head: ld(teeGroup) });

const mugVariants: ShopVariant[] = [{ id: 333, price: 1200, available: true, sku: 'MUG', options: ['Default Title'] }];
export const mugMarkup = { '@type': 'Product', name: 'Mug', url: `${SHOP}/products/mug`, sku: 'MUG', gtin13: '4006381333931', offers: offer(333, 'mug', '12.00') };
export const mugRaw = shopifyPage({ handle: 'mug', title: 'Mug', options: ['Title'], variants: mugVariants, head: '<script src="/cdn/shop/t/1/assets/schema.js"></script>' });
export const mugRendered = shopifyPage({ handle: 'mug', title: 'Mug', options: ['Title'], variants: mugVariants, head: ld(mugMarkup) });

const lampVariants: ShopVariant[] = [{ id: 444, price: 5500, available: false, sku: 'LAMP', options: ['Default Title'] }];
export const lampPage = shopifyPage({ handle: 'lamp', title: 'Lamp', options: ['Title'], variants: lampVariants, head: ld({ '@type': 'Product', name: 'Lamp', url: `${SHOP}/products/lamp`, sku: 'LAMP', gtin13: '4006381333932', offers: offer(444, 'lamp', '49.00') }) });

export function shopRoutes(products: Record<string, Reply>, extra: Record<string, Reply> = {}): Record<string, Reply> {
  return {
    [`${SHOP}/robots.txt`]: `User-agent: *\nDisallow: /cart\nSitemap: ${SHOP}/sitemap.xml`,
    [`${SHOP}/`]: `<!doctype html><html lang="en-US"><head><title>Demo Shop</title><script src="/cdn/shop/t/1/assets/theme.js"></script></head><body><a href="/cart">Cart</a><a href="/policies/refund-policy">Refund policy</a></body></html>`,
    [`${SHOP}/policies/refund-policy`]: '<html><head><title>Refund policy</title></head><body><h1>Refund policy</h1><p>You can return items within 30 days.</p></body></html>',
    [`${SHOP}/sitemap.xml`]: sitemapIndex([`${SHOP}/sitemap_products_1.xml`]),
    [`${SHOP}/sitemap_products_1.xml`]: urlset(Object.keys(products).map((h) => `${SHOP}/products/${h}`)),
    ...Object.fromEntries(Object.entries(products).map(([h, r]) => [`${SHOP}/products/${h}`, r])),
    ...extra,
  };
}
export const shopifyStore = () => shopRoutes({ tee: teePage, mug: mugRaw, lamp: lampPage });

// ---------- WooCommerce ----------
const wooShell = (title: string, slug: string, body: string, cls = '', head = '') => `<!doctype html><html lang="en-US"><head><title>${title} - Woo Demo</title><link rel="canonical" href="${WOO}/product/${slug}/">
<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css">${head}</head><body class="woocommerce single-product"><div class="product ${cls}">${body}</div></body></html>`;

const orgMarkup = {
  '@type': 'OnlineStore', '@id': `${WOO}/#org`, name: 'Woo Demo', url: `${WOO}/`,
  hasShippingService: { '@type': 'ShippingService', handlingTime: { '@type': 'ServicePeriod', duration: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' } }, shippingConditions: [
    { '@type': 'ShippingConditions', shippingDestination: { '@type': 'DefinedRegion', addressCountry: ['US', 'CA'] }, shippingRate: { '@type': 'MonetaryAmount', value: 4.5, currency: 'USD' }, transitTime: { '@type': 'ServicePeriod', duration: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' } } },
    { '@type': 'ShippingConditions', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MX' }, doesNotShip: true },
  ] },
  hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: ['US', 'CA'], returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 14 },
};

export const wooLampPage = wooShell('Desk Lamp', 'desk-lamp', `
<div itemscope itemtype="https://schema.org/Product" itemref="lamp-extra">
  <h1 class="product_title" itemprop="name">Desk Lamp</h1><meta itemprop="sku" content="DL-1"><link itemprop="url" href="${WOO}/product/desk-lamp/">
  <div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="39.00"><meta itemprop="priceCurrency" content="USD"><link itemprop="availability" href="https://schema.org/InStock">
    <div itemprop="hasMerchantReturnPolicy" itemscope itemtype="https://schema.org/MerchantReturnPolicy"><meta itemprop="applicableCountry" content="US"><link itemprop="returnPolicyCategory" href="https://schema.org/MerchantReturnNotPermitted"></div>
  </div></div>
<div id="lamp-extra"><meta itemprop="gtin13" content="4006381333931"><span itemprop="brand" itemscope itemtype="https://schema.org/Brand"><meta itemprop="name" content="Lumo"></span></div>
<p class="stock in-stock">In stock</p><form class="cart" method="post"><button type="submit" name="add-to-cart" value="51">Add to cart</button></form>
<a href="/checkout-link/?products=51:1">Buy now</a>`, 'product-type-simple');

const chairVariations = [
  { variation_id: 71, sku: 'CH-BLK', display_price: 120, is_in_stock: true, is_purchasable: true, attributes: { attribute_pa_color: 'black' } },
  { variation_id: 72, sku: 'CH-OAK', display_price: 140, is_in_stock: true, is_purchasable: true, attributes: { attribute_pa_color: 'oak' } },
];
const chairMember = (c: string, sku: string, price: string, extra = {}) => ({ '@type': 'Product', name: `Chair ${c}`, sku, color: c, offers: { '@type': 'Offer', url: `${WOO}/product/chair/?attribute_pa_color=${c}`, price, priceCurrency: 'USD', availability: 'InStock', seller: { '@id': `${WOO}/#org` } }, ...extra });
export const wooChairPage = wooShell('Chair', 'chair', `<h1 class="product_title">Chair</h1>
<form class="variations_form cart" action="${WOO}/product/chair/" method="post" data-product_id="70" data-product_variations='${JSON.stringify(chairVariations).replace(/'/g, '&#39;')}'><select name="attribute_pa_color"><option value="black">black</option><option value="oak">oak</option></select></form>
<a href="${WOO}/checkout-link/?products=72:1">Buy the oak chair</a>`, 'product-type-variable', ld({ '@type': 'ProductGroup', name: 'Chair', url: `${WOO}/product/chair/`, productGroupID: '70', variesBy: 'https://schema.org/color', hasVariant: [chairMember('black', 'CH-BLK', '120.00'), chairMember('oak', 'CH-OAK', '140.00')] }));

export const wooPlainPage = wooShell('Rug', 'rug', `<h1 class="product_title">Rug</h1><p class="stock in-stock">In stock</p><form class="cart" method="post"><button name="add-to-cart" value="81">Add to cart</button></form>`, 'product-type-simple',
  ld({ '@type': 'Product', name: 'Rug', url: `${WOO}/product/rug/`, sku: 'RUG', offers: { '@type': 'Offer', price: '80.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } }));

export function wooRoutes(pages: Record<string, Reply>, opts: { org?: boolean; extra?: Record<string, Reply> } = {}): Record<string, Reply> {
  return {
    [`${WOO}/robots.txt`]: `User-agent: *\nDisallow: /wp-admin/\nSitemap: ${WOO}/sitemap_index.xml`,
    [`${WOO}/`]: `<!doctype html><html lang="en-US"><head><title>Woo Demo</title>${opts.org === false ? '' : ld(orgMarkup)}<link rel="stylesheet" href="/wp-content/plugins/woocommerce/a.css"></head><body><a href="/shipping-policy/">Shipping policy</a></body></html>`,
    [`${WOO}/shipping-policy/`]: '<html><head><title>Shipping policy</title></head><body><h1>Shipping</h1><p>We ship to the US in 3 days for $4.50.</p></body></html>',
    [`${WOO}/sitemap_index.xml`]: sitemapIndex([`${WOO}/product-sitemap.xml`, `${WOO}/post-sitemap.xml`]),
    [`${WOO}/product-sitemap.xml`]: urlset(Object.keys(pages).map((s) => `${WOO}/product/${s}/`)),
    [`${WOO}/post-sitemap.xml`]: urlset([`${WOO}/hello-world/`]),
    ...Object.fromEntries(Object.entries(pages).map(([s, r]) => [`${WOO}/product/${s}/`, r])),
    ...opts.extra,
  };
}
export const wooStore = () => wooRoutes({ 'desk-lamp': wooLampPage, chair: wooChairPage, rug: wooPlainPage });

// ---------- Feeds ----------
export interface Row { id: string; link: string; price: string; availability: string; gtin?: string; identifierExists?: string; country?: string }
export const merchantFeed = (rows: Row[], built: string | null = 'Wed, 01 Jul 2026 06:00:00 GMT') => `<?xml version="1.0"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>Feed</title>${built ? `<lastBuildDate>${built}</lastBuildDate>` : ''}${rows
  .map((r) => `<item><g:id>${r.id}</g:id><title>t</title><link>${r.link}</link><g:price>${r.price}</g:price><g:availability>${r.availability}</g:availability>${r.gtin ? `<g:gtin>${r.gtin}</g:gtin>` : ''}${r.identifierExists ? `<g:identifier_exists>${r.identifierExists}</g:identifier_exists>` : ''}${r.country ? `<g:target_country>${r.country}</g:target_country>` : ''}</item>`)
  .join('')}</channel></rss>`;
