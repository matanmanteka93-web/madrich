'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { CategoryReport, CheckLabel, CheckReport, Report } from '@/report/build';
import { HelpForm } from './HelpForm';

type State = { state: 'loading' | 'gone' | 'error' } | { state: 'queued' | 'running'; stage: string | null; domain: string } | { state: 'ready'; report: Report; expiresAt: string };
const STAGES = ['homepage', 'discovery', 'product pages', 'policy pages', 'feed', 'rendering', 'scoring'];
const STAGE_TEXT: Record<string, string> = { homepage: 'Opening the homepage', discovery: 'Finding product pages', 'product pages': 'Reading product pages', 'policy pages': 'Reading shipping and return pages', feed: 'Checking the product feed', rendering: 'Loading pages that need JavaScript', scoring: 'Scoring the evidence' };
const LABEL: Record<CheckLabel, string> = { PASSED: 'Passed', 'NEEDS FIX': 'Needs fix', 'NOT VERIFIED': 'Not verified', 'NOT APPLICABLE': 'Not applicable' };
const TONE: Record<CheckLabel, string> = { PASSED: 'pass', 'NEEDS FIX': 'fail', 'NOT VERIFIED': 'unknown', 'NOT APPLICABLE': 'na' };
const pts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function ReportView({ token }: { token: string }) {
  const [s, set] = useState<State>({ state: 'loading' });
  const viewed = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, stop = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/report/${token}`, { cache: 'no-store' });
        if (stop) return;
        if (res.status === 404) return set({ state: 'gone' });
        if (!res.ok) throw new Error();
        const data = await res.json();
        set(data);
        if (data.state !== 'ready') timer = setTimeout(poll, 1500);
        else if (!viewed.current) { viewed.current = true; void fetch(`/api/report/${token}/viewed`, { method: 'POST' }).catch(() => {}); }
      } catch { if (!stop) { set((p) => (p.state === 'loading' ? { state: 'error' } : p)); timer = setTimeout(poll, 5000); } }
    };
    void poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [token]);

  if (s.state === 'gone') return <section className="message"><h1>This report isn’t available</h1><p>The link may be mistyped, or the report was deleted or passed its 30-day limit.</p><Link className="button" href="/">Scan a store</Link></section>;
  if (s.state === 'error') return <section className="message"><h1>Can’t load the report</h1><p>Check your connection. This page keeps trying.</p></section>;
  if (s.state === 'loading') return <section className="message"><p role="status">Loading report…</p></section>;
  if (s.state === 'queued' || s.state === 'running') {
    const at = s.stage ? STAGES.indexOf(s.stage) : -1;
    return (
      <section className="message">
        <h1>Reading {s.domain}</h1>
        <p role="status">{at < 0 ? 'Waiting to start' : STAGE_TEXT[s.stage!]}. A scan takes up to 90 seconds. You can keep this page open or come back to the same link.</p>
        <ol className="stages">{STAGES.map((x, i) => <li key={x} data-done={i < at || undefined} aria-current={i === at ? 'step' : undefined}>{STAGE_TEXT[x]}</li>)}</ol>
      </section>
    );
  }
  if (s.state !== 'ready') return null;
  return <ReportBody report={s.report} expiresAt={s.expiresAt} token={token} onDeleted={() => set({ state: 'gone' })} />;
}

function ReportBody({ report: r, expiresAt, token, onDeleted }: { report: Report; expiresAt: string; token: string; onDeleted: () => void }) {
  const date = (d: string) => `${new Date(d).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const c = r.counts;
  return (
    <article className="report">
      <header>
        <h1>{r.domain}</h1>
        <div className="verdict">
          {r.score !== null
            ? <p className="score"><strong>{r.score}<span>/100</span></strong> <span>{r.band}</span></p>
            : <p className="score none"><strong>Insufficient evidence</strong> <span>{r.insufficientReason}</span></p>}
          <p className="counts">{r.evidenceCoverage === null ? 'No evidence coverage' : `${r.evidenceCoverage}% evidence coverage`}, from {c.pdpInspected} of {c.pdpAttempted} product pages tried and {c.offersSampled} {c.offersSampled === 1 ? 'offer' : 'offers'}.</p>
        </div>
        <Strip categories={r.categories} />
        <p className="summary">{r.summary.join(' ')}</p>
      </header>

      {r.fixes.length > 0 && <section aria-labelledby="fixes">
        <h2 id="fixes">Fix these first</h2>
        <ol className="fixes">{r.fixes.map((f) => (
          <li key={f.ruleId}>
            <h3>{f.title}</h3>
            <p className="impact">{f.affected} of {f.applicable} affected, {pts(f.points)} points available</p>
            <p>{f.message}{f.url && <> For example, <a href={f.url} rel="noreferrer noopener nofollow" target="_blank">{shortUrl(f.url)}</a>.</>}</p>
            <dl><dt>What to do</dt><dd>{f.how}</dd><dt>Where it goes</dt><dd className="path">{f.example}</dd><dt>How to check</dt><dd>{f.retest}</dd></dl>
          </li>
        ))}</ol>
      </section>}

      {r.gaps.length > 0 && <section aria-labelledby="gaps">
        <h2 id="gaps">Needs verification</h2>
        <p>The scan couldn’t confirm these either way. They are not counted as problems, and they lower evidence coverage rather than the score.</p>
        <ul className="gaps">{r.gaps.map((g) => <li key={g.ruleId}><strong>{g.name}</strong> <span className="impact">{g.unverified} of {g.applicable} not verified, {pts(g.points)} points</span><br />{g.message}</li>)}</ul>
      </section>}

      <section aria-labelledby="all">
        <h2 id="all">All checks</h2>
        {r.categories.map((g) => <Category key={g.group} g={g} />)}
      </section>

      <section className="help" aria-labelledby="help"><h2 id="help">Get help fixing these issues</h2><HelpForm token={token} /></section>

      <section className="method" aria-labelledby="method">
        <h2 id="method">How this was measured</h2>
        <dl>
          <dt>Scanned</dt><dd>{date(r.scannedAt)}</dd>
          <dt>Platform</dt><dd>{{ shopify: 'Shopify', woocommerce: 'WooCommerce', unknown: 'Not confirmed' }[r.platform.name]}{r.platform.detection === 'assets only' && ' (partial signals)'}</dd>
          <dt>Market</dt><dd>{r.market === 'unknown' ? 'Not stated by the store' : r.market}</dd>
          <dt>Scan status</dt><dd>{{ complete: 'Complete', partial: 'Partial', insufficient: 'Insufficient evidence', failed: 'Not completed' }[r.status]}</dd>
          <dt>Points</dt><dd>{pts(r.totals.pass)} passed, {pts(r.totals.fail)} need fixing, {pts(r.totals.unknown)} not verified, of {pts(r.totals.applicable)} that apply</dd>
          <dt>Rules</dt><dd>{r.rulesVersion}, score version {r.scoreVersion}</dd>
        </dl>
        <p>Score = points passed ÷ (points passed + points that need fixing). Evidence coverage = share of applicable points that could be checked. A score is shown only at 70% coverage or more.</p>
        {r.capsHit.length > 0 && <><h3>Limits reached</h3><ul>{r.capsHit.map((x) => <li key={x.code}>{x.text}</li>)}</ul></>}
        <h3>Keep in mind</h3><ul>{r.limitations.map((x) => <li key={x}>{x}</li>)}</ul>
      </section>
      <Actions token={token} expiry={date(expiresAt)} onDeleted={onDeleted} />
    </article>
  );
}

const shortUrl = (u: string) => { const x = new URL(u); return x.pathname + x.search; };

/** All 100 points at once: each check takes its share of the width, and unverified points are hatched. */
function Strip({ categories }: { categories: CategoryReport[] }) {
  return (
    <figure className="strip">
      <div className="bars" aria-hidden="true">{categories.map((g) => (
        <div className="bar-group" key={g.group} style={{ flexGrow: g.checks.reduce((n, k) => n + k.weight, 0) }}>
          {g.checks.map((k) => { const n = k.counts.applicable; return (
            <div className="bar" key={k.ruleId} title={`${k.name}: ${LABEL[k.status]}`} style={{ flexGrow: k.weight }}>
              {n === 0 ? <i className="na" style={{ flexGrow: 1 }} /> : <>
                {k.counts.pass > 0 && <i className="pass" style={{ flexGrow: k.counts.pass }} />}
                {k.counts.fail > 0 && <i className="fail" style={{ flexGrow: k.counts.fail }} />}
                {k.counts.unknown > 0 && <i className="unknown" style={{ flexGrow: k.counts.unknown }} />}</>}
            </div>); })}
        </div>))}
      </div>
      <figcaption><span className="key pass">Passed</span><span className="key fail">Needs fix</span><span className="key unknown">Not verified</span><span className="key na">Not applicable</span></figcaption>
    </figure>
  );
}

function Category({ g }: { g: CategoryReport }) {
  return (
    <section className="category">
      <h3>{g.name} <span>{g.applicable === 0 ? 'not applicable' : g.verified === null ? `none of ${pts(g.applicable)} points verified` : `${pts(g.pass)} of ${pts(g.pass + g.fail)} verified points`}</span></h3>
      {g.checks.map((k) => <Check key={k.ruleId} k={k} />)}
    </section>
  );
}

function Check({ k }: { k: CheckReport }) {
  const n = k.counts;
  const tally = n.applicable === 0 ? `${n.na} not applicable` : [`${n.pass} of ${n.applicable} passed`, n.fail ? `${n.fail} need fixing` : '', n.unknown ? `${n.unknown} not verified` : ''].filter(Boolean).join(', ');
  return (
    <details className="check">
      <summary><span className={`tag ${TONE[k.status]}`}>{LABEL[k.status]}</span><span className="check-name">{k.name}</span><span className="tally">{tally}{k.pointImpact > 0 && `, ${pts(k.pointImpact)} of ${k.weight} points`}</span></summary>
      <ul className="evidence">{k.evidence.map((e) => (
        <li key={e.unit}>
          <p><span className={`tag ${TONE[e.status]}`}>{LABEL[e.status]}</span> {e.message}</p>
          <p className="where">{e.url ? <a href={e.url} rel="noreferrer noopener nofollow" target="_blank">{shortUrl(e.url)}</a> : e.unit === 'store' ? 'Whole store' : 'No page read'}</p>
          <dl>{Object.entries(e.observed).filter(([, v]) => v !== null && v !== '').map(([key, v]) => <div key={key}><dt>{key.replace(/_/g, ' ')}</dt><dd>{String(v)}</dd></div>)}
            {e.parserPath !== 'none' && <div><dt>found at</dt><dd>{e.parserPath}{e.stage && `, ${{ raw: 'page source', rendered: 'after JavaScript', both: 'page source and after JavaScript' }[e.stage as 'raw']}`}</dd></div>}</dl>
          {e.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
        </li>))}
        {k.omittedEvidence > 0 && <li>{k.omittedEvidence} more checked and not listed here.</li>}
      </ul>
      {k.fix && <p className="fix-line"><strong>{k.fix.title}.</strong> {k.fix.how} {k.fix.retest}</p>}
    </details>
  );
}

function Actions({ token, expiry, onDeleted }: { token: string; expiry: string; onDeleted: () => void }) {
  const [copied, setCopied] = useState(false), [confirm, setConfirm] = useState(false), [error, setError] = useState('');
  const copy = async () => { try { await navigator.clipboard.writeText(location.href); setCopied(true); } catch { setError('Copying was blocked by your browser. Copy the address from the address bar.'); } };
  const remove = async () => { const r = await fetch(`/api/report/${token}`, { method: 'DELETE' }).catch(() => null); if (r?.ok || r?.status === 404) onDeleted(); else setError('The report could not be deleted. Try again.'); };
  return (
    <footer className="actions">
      <p>Anyone with this link can see the report. It stops working on {expiry}.</p>
      <div><button type="button" onClick={copy}>{copied ? 'Link copied' : 'Copy link'}</button>
        {confirm ? <><button type="button" className="danger" onClick={remove}>Delete permanently</button><button type="button" className="plain" onClick={() => setConfirm(false)}>Keep it</button></> : <button type="button" className="plain" onClick={() => setConfirm(true)}>Delete report</button>}</div>
      {error && <p className="error" role="alert">{error}</p>}
    </footer>
  );
}
