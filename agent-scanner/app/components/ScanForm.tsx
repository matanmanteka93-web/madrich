'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

const ERRORS: Record<string, string> = {
  INVALID_STORE_URL: 'Enter your store’s public web address, like yourstore.com.',
  INVALID_FEED_URL: 'Enter a public feed address that starts with https://.',
  PRIVATE_FEED_URL: 'That feed address looks private (it contains a key or token). Leave it out; only public feeds can be checked.',
  INVALID_COUNTRY: 'Choose a country from the list.',
  TOO_MANY_SCANS: 'You’ve started several scans in the last hour. Try again in an hour.',
  TOO_MANY_SCANS_FOR_STORE: 'This store has been scanned several times today. Try again tomorrow.',
  DOMAIN_COOLDOWN: 'This store recently asked for fewer requests. Try again later.',
};

export function ScanForm({ countries }: { countries: { code: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), val = (k: string) => String(f.get(k) ?? '').trim() || undefined;
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ storeUrl: val('storeUrl') ?? '', publicFeedUrl: val('publicFeedUrl'), destinationCountry: val('destinationCountry') }) });
      const data = await res.json();
      if (res.ok) { router.push(`/report/${data.reportToken}`); return; }
      setError({ field: data.field, text: ERRORS[data.error] ?? 'The scan could not start. Try again in a minute.' });
    } catch { setError({ text: 'The scan could not start. Check your connection and try again.' }); }
    setBusy(false);
  }
  const described = (field: string) => (error?.field === field ? { 'aria-invalid': true, 'aria-describedby': 'scan-error' } as const : {});

  return (
    <form className="scan" onSubmit={submit} noValidate>
      <label htmlFor="storeUrl">Store address</label>
      <div className="scan-row">
        <input id="storeUrl" name="storeUrl" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="yourstore.com" required {...described('storeUrl')} />
        <button type="submit" disabled={busy}>{busy ? 'Starting…' : 'Scan my store'}</button>
      </div>
      {error && <p className="error" id="scan-error" role="alert">{error.text}</p>}
      <details>
        <summary>Add a country or product feed</summary>
        <label htmlFor="destinationCountry">Check shipping and returns for</label>
        <select id="destinationCountry" name="destinationCountry" defaultValue=""><option value="">No specific country</option>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
        <label htmlFor="publicFeedUrl">Public product feed address</label>
        <input id="publicFeedUrl" name="publicFeedUrl" type="text" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://" {...described('publicFeedUrl')} />
      </details>
    </form>
  );
}
