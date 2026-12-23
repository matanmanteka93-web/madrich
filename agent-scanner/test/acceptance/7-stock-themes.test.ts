import { expect, test } from 'vitest';
import { FakeRenderer, scan } from '../fixtures/harness';
import { SHOP, shopRoutes, WOO, wooRoutes } from '../fixtures/stores';

const V = [{ id: 40001, price: 2500, name: 'Cap - Red', public_title: 'Red', sku: 'CAP-R' }, { id: 40002, price: 2500, name: 'Cap - Blue', public_title: 'Blue', sku: 'CAP-B' }];
const dawn = (arr: any[] = V.map((v, i) => ({ id: v.id, title: v.public_title, option1: v.public_title, option2: null, option3: null, sku: v.sku, available: i === 0, price: v.price, options: [v.public_title] }))) => `<!doctype html><html lang="en"><head><title>Cap – Demo</title><link rel="canonical" href="${SHOP}/products/cap">
<script src="//shop.example.com/cdn/shop/t/2/assets/global.js" defer></script>
<script>window.ShopifyAnalytics = window.ShopifyAnalytics || {};
var meta = {"product":{"id":7001,"gid":"gid:\\/\\/shopify\\/Product\\/7001","vendor":"Demo","variants":${JSON.stringify(V)},"remote":false},"page":{"pageType":"product"}};
for (var attr in meta) { window.ShopifyAnalytics.meta[attr] = meta[attr]; }</script>
<script>Shopify.currency = {"active":"USD","rate":"1.0"};
Shopify.country = "US";</script>
<script type="application/ld+json">{"@context":"http:\\/\\/schema.org\\/","@id":"\\/products\\/cap#product","@type":"ProductGroup","brand":{"@type":"Brand","name":"Demo"},"hasVariant":[
{"@id":"\\/products\\/cap?variant=40001#variant","@type":"Product","name":"Cap - Red","offers":{"@id":"\\/products\\/cap?variant=40001#offer","@type":"Offer","availability":"http:\\/\\/schema.org\\/InStock","price":"25.00","priceCurrency":"USD","url":"https:\\/\\/shop.example.com\\/products\\/cap?variant=40001"},"sku":"CAP-R"},
{"@id":"\\/products\\/cap?variant=40002#variant","@type":"Product","name":"Cap - Blue","offers":{"@id":"\\/products\\/cap?variant=40002#offer","@type":"Offer","availability":"http:\\/\\/schema.org\\/InStock","price":"25.00","priceCurrency":"USD","url":"https:\\/\\/shop.example.com\\/products\\/cap?variant=40002"},"sku":"CAP-B"}],
"name":"Cap","productGroupID":"7001","url":"https:\\/\\/shop.example.com\\/products\\/cap"}</script></head>
<body><h1>Cap</h1><fieldset><input type="radio" name="Color-1" value="Red" checked><input type="radio" name="Color-1" value="Blue"></fieldset>
<script type="application/json">${JSON.stringify(arr)}</script>
<form method="post" action="/cart/add"><input type="hidden" name="id" value="40001"></form>
<form method="post" action="/cart/add"><input type="hidden" name="id" value="99999"></form>
<script type="application/json">{"product":{"id":8,"handle":"other","variants":[{"id":99999,"price":100,"available":true}]}}</script></body></html>`;

test('a stock Shopify theme maps variants from the inline variant list, not from recommendations', async () => {
  const r = await scan(shopRoutes({ cap: dawn() }), { storeUrl: SHOP });
  expect(r.out.findings.filter((f) => f.ruleId === 'C1').map((f) => f.unitKey.split('#')[1])).toEqual(['40001', '40002']);
  expect(r.find('C1', '#40001')).toMatchObject({ status: 'PASS', evidence: { observed: { parity: 'matches storefront data' } } });
  expect(r.brief('C2', '#40001')).toBe('PASS AVAILABILITY_READABLE');
  expect(r.brief('C2', '#40002')).toBe('FAIL STOCK_CONTRADICTS_STORE');
  expect(r.brief('D1', '#40002')).toBe('PASS VARIANT_LINKED');
});

test('a partial variant list does not shrink the family', async () => {
  const r = await scan(shopRoutes({ cap: dawn([{ id: 40001, available: true, price: 2500 }]) }), { storeUrl: SHOP });
  expect(r.brief('D1', '#40001')).toBe('PASS VARIANT_LINKED');
  expect(r.find('C1', '#40002').status).toBe('PASS');
});

const wooPage = (offers: object, form: string, cls: string) => `<!doctype html><html lang="en-US"><head><title>Soap – Woo Demo</title><link rel="canonical" href="${WOO}/product/soap/"><link rel="stylesheet" href="${WOO}/wp-content/plugins/woocommerce/assets/css/woocommerce.css?ver=10"></head>
<body class="wp-singular single single-product woocommerce woocommerce-page"><div id="product-90" class="product type-product post-90 instock ${cls}"><h1 class="product_title entry-title">Soap</h1>${form}
<section class="related products"><ul><li class="product type-product post-91 outofstock product-type-simple"><a href="/product/other/">Other</a><a href="?add-to-cart=91" data-product_id="91">Add</a></li></ul></section></div>
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org/', '@graph': [{ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, item: { name: 'Home', '@id': WOO } }] }, { '@context': 'https://schema.org/', '@type': 'Product', '@id': `${WOO}/product/soap/#product`, name: 'Soap', url: `${WOO}/product/soap/`, description: 'x', image: 'x', sku: 90, offers: [offers] }] })}</script></body></html>`;
const seller = { '@type': 'Organization', name: 'Woo Demo', url: WOO };

test('default WooCommerce simple product: price comes from the active specification', async () => {
  const offer = { '@type': 'Offer', priceSpecification: [{ '@type': 'UnitPriceSpecification', price: '6.50', priceCurrency: 'EUR', valueAddedTaxIncluded: false, validThrough: '2027-12-31' }, { '@type': 'UnitPriceSpecification', price: '8.00', priceCurrency: 'EUR', validThrough: '2027-12-31', priceType: 'https://schema.org/ListPrice' }], priceValidUntil: '2027-12-31', availability: 'https://schema.org/InStock', url: `${WOO}/product/soap/`, seller };
  const renderer = new FakeRenderer();
  const r = await scan(wooRoutes({ soap: wooPage(offer, '<p class="stock in-stock">In stock</p><form class="cart"><button name="add-to-cart" value="90">Add</button></form>', 'product-type-simple') }), { storeUrl: WOO }, {}, renderer);
  expect(r.find('C1')).toMatchObject({ status: 'PASS', unitKey: '/product/soap#90', evidence: { observed: { price: '6.50', currency: 'EUR' } } });
  expect([r.brief('D1'), r.brief('G1'), r.brief('E1')]).toEqual(['N/A SINGLE_CONFIGURATION', 'PASS BUY_ROUTE_KEY_FOUND', 'PASS SHIPPING_STRUCTURED']);
  expect(renderer.calls).toEqual([]);
});

test('default WooCommerce variable product: a price range is not a price for any variation', async () => {
  const agg = { '@type': 'AggregateOffer', lowPrice: '5.00', highPrice: '9.00', offerCount: 2, priceCurrency: 'EUR', availability: 'https://schema.org/InStock', url: `${WOO}/product/soap/`, seller };
  const vars = JSON.stringify([{ variation_id: 92, display_price: 5, is_in_stock: true, sku: '', attributes: { attribute_scent: 'Fig' } }, { variation_id: 93, display_price: 9, is_in_stock: true, sku: '', attributes: { attribute_scent: 'Sea' } }]).replace(/"/g, '&quot;');
  const r = await scan(wooRoutes({ soap: wooPage(agg, `<form class="variations_form cart" data-product_id="90" data-product_variations="${vars}"><select name="attribute_scent"></select></form>`, 'product-type-variable') }), { storeUrl: WOO });
  expect(r.brief('C1', '#92')).toBe('FAIL PRICE_RANGE_ONLY');
  expect(r.brief('D1', '#92')).toBe('FAIL NO_VARIANT_GROUP');
  expect(r.brief('D2', '#92')).toBe('N/A OTHER_DIMENSIONS_ONLY');
  expect(r.brief('G1', '#93')).toBe('PASS BUY_ROUTE_KEY_FOUND');
});
