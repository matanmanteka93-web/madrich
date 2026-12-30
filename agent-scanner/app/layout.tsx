import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/atkinson-hyperlegible-next/index.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Can software read your shop?',
  description: 'A free check of what software can read on your Shopify or WooCommerce store: products, prices, stock, shipping, returns and buy links.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
