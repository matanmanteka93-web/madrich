import { describe, expect, test } from 'vitest';
import { load } from 'cheerio';
import { extractGraph, propNodes, propStr } from '@/extract/graph';

const g = (html: string) => extractGraph(load(html), 'https://shop.example/products/x');
const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

describe('JSON-LD', () => {
  test('resolves @graph and local @id links, and strips the schema.org prefix', () => {
    const { graph } = g(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'schema:Product', '@id': '#p', name: 'Mug', offers: { '@id': '#o' } },
        { '@type': 'https://schema.org/Offer', '@id': 'https://shop.example/products/x#o', price: '10.00' },
      ],
    }));
    const p = graph.nodes.find((n) => n.types.includes('Product'))!;
    expect(propStr(propNodes(graph, p, 'offers')[0]!, 'price')).toBe('10.00');
  });

  test('keeps identifier strings untouched', () => {
    const { graph } = g(ld({ '@context': 'https://schema.org/', '@type': 'Product', gtin13: '0012345678905' }));
    expect(propStr(graph.nodes[0]!, 'gtin13')).toBe('0012345678905');
  });

  test('records invalid JSON instead of evaluating it, and ignores other vocabularies', () => {
    const r = g(`<script type="application/ld+json">{"@type":"Product", name: foo()}</script>` + ld({ '@context': 'https://evil.example/ctx', '@type': 'Product', name: 'x' }));
    expect(r.errors).toEqual(['JSONLD_PARSE_ERROR']);
    expect(r.graph.nodes.filter((n) => n.types.includes('Product'))).toEqual([]);
    expect(r.unsupported).toContain('jsonld-foreign-context');
  });

  test('survives cyclic references and deep nesting', () => {
    let deep: any = { '@type': 'Thing' };
    for (let i = 0; i < 500; i++) deep = { '@type': 'Thing', about: deep };
    const r = g(ld({ '@context': 'https://schema.org', '@graph': [{ '@id': '#a', '@type': 'Product', isVariantOf: { '@id': '#b' } }, { '@id': '#b', '@type': 'ProductGroup', hasVariant: { '@id': '#a' } }] }) + ld({ '@context': 'https://schema.org', ...deep }));
    expect(r.graph.nodes.some((n) => n.types.includes('ProductGroup'))).toBe(true);
    expect(r.errors).toContain('GRAPH_TOO_LARGE');
  });
});

describe('Microdata', () => {
  test('handles itemref and keeps nested scopes separate', () => {
    const { graph } = g(`
      <div itemscope itemtype="https://schema.org/Product" itemref="extra">
        <h1 itemprop="name">Lamp</h1>
        <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
          <meta itemprop="price" content="19.90"><meta itemprop="priceCurrency" content="EUR">
          <span itemprop="name">offer name</span>
        </div>
      </div>
      <p id="extra"><span itemprop="sku">L-1</span></p>`);
    const p = graph.nodes.find((n) => n.types.includes('Product'))!;
    expect(propStr(p, 'name')).toBe('Lamp');
    expect(propStr(p, 'sku')).toBe('L-1');
    expect(p.props.has('price')).toBe(false);
    expect(propStr(propNodes(graph, p, 'offers')[0]!, 'price')).toBe('19.90');
  });

  test('an itemref cycle terminates', () => {
    const { graph } = g(`<div id="a" itemscope itemtype="https://schema.org/Product" itemref="b"></div><div id="b"><div itemprop="offers" itemscope itemtype="https://schema.org/Offer" itemref="b"></div></div>`);
    expect(graph.nodes.length).toBeGreaterThan(0);
  });
});

test('RDFa is reported as unsupported, not as absent', () => {
  expect(g(`<div vocab="https://schema.org/" typeof="Product"><span property="name">x</span></div>`).unsupported).toContain('rdfa');
});
