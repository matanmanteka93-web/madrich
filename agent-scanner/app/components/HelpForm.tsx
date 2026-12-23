'use client';
import { useState, type FormEvent } from 'react';
import { CONSENT_TEXT } from '@/config';

export function HelpForm({ token }: { token: string }) {
  const [state, set] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), consent = f.get('consent') === 'on', email = String(f.get('email') ?? '').trim();
    if (!email) return setError('Enter your email address.');
    if (!consent) return setError('Tick the box so we’re allowed to contact you.');
    set('busy'); setError('');
    const r = await fetch(`/api/report/${token}/lead`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, consent }) }).catch(() => null);
    if (r?.ok) return set('saved');
    set('idle');
    setError(r?.status === 422 ? 'Check the email address and try again.' : 'Your request wasn’t saved. Try again in a minute.');
  }
  if (state === 'saved') return <p role="status">Request saved. A person will read your report and write to you.</p>;
  return (
    <form onSubmit={submit} noValidate>
      <p>Optional. The report stays available without it.</p>
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="email" aria-describedby={error ? 'help-error' : undefined} />
      <label className="consent"><input type="checkbox" name="consent" /> <span>{CONSENT_TEXT}</span></label>
      {error && <p className="error" id="help-error" role="alert">{error}</p>}
      <button type="submit" disabled={state === 'busy'}>{state === 'busy' ? 'Saving…' : 'Request help'}</button>
    </form>
  );
}
