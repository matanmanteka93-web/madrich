import { countryOptions } from '@/countries';
import { ScanForm } from './components/ScanForm';

const EXAMPLE = [
  ['Name', 'Linen Tee, Large', 'read'],
  ['Price', '27.00 USD', 'read'],
  ['In stock', 'Yes', 'read'],
  ['Shipping', '“Ships in 2–4 days”', 'text only'],
  ['Returns', '“30 days, no questions”', 'text only'],
  ['Barcode', '', 'not found'],
] as const;

export default function Home() {
  return (
    <main className="page">
      <section className="hero">
        <div>
          <h1>Can software read your shop?</h1>
          <p className="lede">People see your storefront. Shopping software sees the data behind it. Enter your Shopify or WooCommerce address to find out what it can read, and what to fix first.</p>
          <ScanForm countries={countryOptions()} />
        </div>
        <figure className="reading">
          <table>
            <caption>One item, as software might read it (example)</caption>
            <thead><tr><th scope="col">Detail</th><th scope="col">On the page</th><th scope="col">For software</th></tr></thead>
            <tbody>{EXAMPLE.map(([k, value, state]) => (
              <tr key={k} data-state={state}><th scope="row">{k}</th><td>{value || <span className="quiet">not shown</span>}</td><td><span className="state">{state}</span></td></tr>
            ))}</tbody>
          </table>
        </figure>
      </section>
      <section className="notes">
        <h2>What the scan does</h2>
        <p>It reads up to 10 product pages, your policy pages and, if you give one, a public product feed. It takes up to 90 seconds. You get a score out of 100, the evidence behind it, and three fixes to start with. No email needed.</p>
        <h2>What it doesn’t do</h2>
        <p>It never adds to a cart, opens a checkout or logs in, and it stops if your store asks it to. The score follows our own rubric. It is not a search ranking factor and does not predict sales.</p>
      </section>
    </main>
  );
}
