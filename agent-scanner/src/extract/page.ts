import { load } from 'cheerio';
import { shopifyMarket, shopifyProduct, shopifySignals } from '../adapters/shopify';
import type { PlatformProduct, PlatformSignals } from '../adapters/types';
import { wooProduct, wooSignals } from '../adapters/woocommerce';
import type { Platform } from '../types';
import { extractGraph, type Graph } from './graph';

export interface PageFacts {
  url: string; canonical?: string; titles: string[]; heading?: string;
  market?: string; currency?: string;
  graph: Graph; errors: string[]; unsupported: string[];
  signals: { shopify: PlatformSignals; woocommerce: PlatformSignals };
  platform: Platform;
  product?: PlatformProduct;
  links: { href: string; text: string }[];
  checkoutLinks: string[];
  feedLinks: string[];
  manualPath: boolean;
  /** Held in memory for rendering only; never persisted. */
  source: string;
}

/** Pure: HTML in, observations out. Page text is data and is never followed as an instruction. */
export function extractPage(html: string, url: string): PageFacts {
  const $ = load(html);
  const { graph, errors, unsupported } = extractGraph($, url);
  const abs = (h?: string) => { try { return h ? new URL(h.trim(), url).href : undefined; } catch { return undefined; } };
  const scripts = $('script:not([src])').toArray().filter((s) => { const t = $(s).attr('type'); return !t || /javascript|module/.test(t); }).map((s) => $(s).text()).join('\n;');
  const shopify = shopifySignals($), woocommerce = wooSignals($);
  const isShopify = shopify.asset && shopify.form, isWoo = woocommerce.asset && woocommerce.form;
  const mixed = (shopify.asset || shopify.form) && (woocommerce.asset || woocommerce.form);
  const platform: Platform = mixed ? 'unknown' : isShopify ? 'shopify' : isWoo ? 'woocommerce' : 'unknown';
  const heading = $('h1').first().text().replace(/\s+/g, ' ').trim() || undefined;
  const lang = $('html').attr('lang') ?? '', locale = $('meta[property="og:locale"]').attr('content') ?? '';
  const region = (s: string) => s.match(/^[a-z]{2,3}[-_]([A-Za-z]{2})$/)?.[1]?.toUpperCase();
  const sm = shopify.asset ? shopifyMarket(scripts) : {};

  const canonical = abs($('link[rel="canonical"]').attr('href'));
  const links: PageFacts['links'] = [], checkoutLinks: string[] = [];
  $('a[href]').each((_, a) => {
    const href = abs($(a).attr('href'));
    if (!href?.startsWith('https:')) return;
    const u = new URL(href);
    if (/(^|\/)checkout-link\/?$/.test(u.pathname) && u.origin === new URL(url).origin) { checkoutLinks.push(href); return; }
    if (links.length < 3_000) links.push({ href, text: $(a).text().replace(/\s+/g, ' ').trim().slice(0, 100) });
  });
  const FEED = /(google|merchant|shopping|product)[^/]{0,40}feed|feed[^/]{0,40}(google|merchant|shopping|products?)/i;
  const feedLinks = $('link[rel~="alternate"][href], a[href]').toArray().flatMap((e) => {
    const href = abs($(e).attr('href')), label = `${$(e).attr('title') ?? ''} ${$(e).is('a') ? $(e).text() : ''}`;
    if (!href || !/\.(xml|csv|tsv|txt|rss|atom)$|\/feed\/?/i.test(new URL(href).pathname)) return [];
    return (FEED.test(new URL(href).pathname) || FEED.test(label)) && !/comment|blog/i.test(href) ? [href] : [];
  });

  return {
    source: html, url, canonical: canonical && new URL(canonical).origin === new URL(url).origin ? canonical : undefined,
    titles: [heading, $('meta[property="og:title"]').attr('content'), $('title').first().text()].map((t) => t?.trim()).filter((t): t is string => !!t),
    heading, market: sm.country ?? region(lang) ?? region(locale), currency: sm.currency,
    graph, errors, unsupported, signals: { shopify, woocommerce }, platform,
    product: platform === 'shopify' ? shopifyProduct($, url, scripts) : platform === 'woocommerce' ? wooProduct($) : undefined,
    links, checkoutLinks, feedLinks: [...new Set(feedLinks)], manualPath: shopify.form || woocommerce.form,
  };
}
