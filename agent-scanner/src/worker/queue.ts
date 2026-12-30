import type { Db, Queryable } from '../db/client';
import { DEDUPE_HOURS, LIMITS, RETENTION_DAYS } from '../config';
import { systemClock, type Clock } from '../net/session';
import type { Transport } from '../net/transport';
import type { Renderer } from '../render/types';
import { buildReport } from '../report/build';
import { evaluateScan } from '../rules/evaluate';
import { runScan, type ScanInput, type ScanOutput } from '../scan';
import { scoreFindings } from '../score';

/** Longer than the wall budget, so a healthy worker never loses its lease. */
const LEASE_MS = LIMITS.wallMs + 30_000;
const MAX_ATTEMPTS = 2;
export interface Job { scanId: string; payload: ScanInput; attempts: number }
export interface WorkerDeps { workerId: string; transport: Transport; renderer?: Renderer; clock?: Clock; onStage?: (stage: string) => void | Promise<void> }

export async function claimJob(db: Db, workerId: string, now: number): Promise<Job | undefined> {
  const { rows } = await db.query(
    `UPDATE scan_jobs SET state='running', lease_owner=$1, lease_expires_at=$2, attempts=attempts+1
     WHERE scan_id = (SELECT scan_id FROM scan_jobs WHERE state='queued' OR (state='running' AND lease_expires_at < $3)
                      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING scan_id, payload, attempts`,
    [workerId, new Date(now + LEASE_MS), new Date(now)],
  );
  const r = rows[0];
  if (!r) return undefined;
  await db.query(`UPDATE scans SET status='running', started_at=COALESCE(started_at,$2) WHERE id=$1 AND finished_at IS NULL`, [r.scan_id, new Date(now)]);
  return { scanId: r.scan_id, payload: r.payload, attempts: r.attempts };
}

/** Runs one job. Returns false when nothing was waiting. */
export async function processNext(db: Db, deps: WorkerDeps): Promise<boolean> {
  const clock = deps.clock ?? systemClock;
  const job = await claimJob(db, deps.workerId, clock.now());
  if (!job) return false;
  let out: ScanOutput;
  if (job.attempts > MAX_ATTEMPTS) out = emptyOutput(job.payload, 'WORKER_LOST', clock.now());
  else {
    try {
      out = await runScan(job.payload, {
        transport: deps.transport, renderer: deps.renderer, clock,
        onStage: async (stage) => { await db.query('UPDATE scans SET stage=$2 WHERE id=$1 AND finished_at IS NULL', [job.scanId, stage]); await deps.onStage?.(stage); },
      });
    } catch (e) {
      // Name only: messages can quote URLs or page content.
      console.error(`scan ${job.scanId} failed: ${e instanceof Error ? e.name : 'unknown error'}`);
      out = emptyOutput(job.payload, 'INTERNAL_ERROR', clock.now());
    }
  }
  await finish(db, job, deps.workerId, out, clock.now());
  return true;
}

async function finish(db: Db, job: Job, workerId: string, out: ScanOutput, now: number) {
  await db.tx(async (q) => {
    const held = await q.query(`SELECT 1 FROM scan_jobs WHERE scan_id=$1 AND state='running' AND lease_owner=$2 FOR UPDATE`, [job.scanId, workerId]);
    if (!held.rows.length) return;
    // The feed URL is needed only while scanning.
    await q.query(`UPDATE scan_jobs SET state='done', lease_owner=NULL, lease_expires_at=NULL, payload = payload - 'publicFeedUrl' WHERE scan_id=$1`, [job.scanId]);
    const report = buildReport(out, job.payload);
    const { rows } = await q.query(
      `UPDATE scans SET status=$2, stage=NULL, finished_at=$3, coverage=$4, score=$5, report=$6, stats=$7, market=$8 WHERE id=$1 AND finished_at IS NULL RETURNING store_id`,
      [job.scanId, out.status, new Date(now), out.score.coverage, out.score.score, JSON.stringify(report), JSON.stringify(out.stats), out.market],
    );
    if (!rows.length) return; // snapshot already written; keep it immutable
    await q.query('UPDATE stores SET platform=COALESCE($2, platform), retry_after_until=$3 WHERE id=$1', [rows[0].store_id, out.platform.name === 'unknown' ? null : out.platform.name, out.stats.retryAfterMs ? new Date(now + Math.min(out.stats.retryAfterMs, 7 * 86_400_000)) : null]);
    const pageIds = new Map<string, string>();
    for (const p of out.pages) {
      const r = await q.query(`INSERT INTO pages (scan_id,page_key,safe_url,stage,state,raw_or_rendered) VALUES ($1,$2,$3,'product',$4,$5) ON CONFLICT (scan_id,page_key) DO UPDATE SET state=EXCLUDED.state RETURNING id`, [job.scanId, p.key, p.url ?? null, p.state, p.render === 'ok' || p.render === 'incomplete' ? 'both' : 'raw']);
      pageIds.set(p.key, r.rows[0].id);
    }
    for (const o of out.offers) await q.query(`INSERT INTO offers (scan_id,page_id,product_key,variant_key,normalized_signals) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [job.scanId, pageIds.get(o.pageKey), o.productKey, o.variantKey, JSON.stringify(o.signals)]);
    for (const f of out.findings) await q.query(`INSERT INTO findings (scan_id,rule_id,unit_key,status,reason_code,safe_evidence,parser_path,checked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (scan_id,rule_id,unit_key) DO NOTHING`, [job.scanId, f.ruleId, f.unitKey, f.status, f.reasonCode, JSON.stringify(f.evidence), f.parserPath, f.checkedAt]);
    await recordEvent(q, 'report_ready', job.scanId, now);
  });
}

/** Counts only: no email, URL or product content. */
export type EventName = 'scan_started' | 'report_ready' | 'report_viewed' | 'help_requested';
export const recordEvent = (q: Queryable, name: EventName, scanId: string, now: number) => q.query('INSERT INTO events (name, scan_id, at) VALUES ($1,$2,$3)', [name, scanId, new Date(now)]);

function emptyOutput(input: ScanInput, stopReason: string, now: number): ScanOutput {
  const { findings } = evaluateScan({ pages: [], sitePages: [], sitePagesInspected: false, feed: { state: 'unavailable', reason: 'FEED_UNREACHABLE' }, now });
  return {
    status: 'failed', origin: new URL(input.storeUrl).origin, scannedAt: new Date(now).toISOString(), platform: { name: 'unknown', detection: 'none' }, market: input.destinationCountry ?? null,
    score: scoreFindings({ findings, pdpInspected: 0, pdpKnown: 0, discoveryExhausted: false }), findings, offers: [], pages: [],
    sample: { pdpAttempted: 0, pdpInspected: 0, offersSampled: 0, offersKnown: 0, candidates: 0, unconfirmed: 0, policyPages: 0, discoveryExhausted: false },
    caps: [], stopReason, stats: { fetches: 0, errors: 0, retryAfterMs: 0, durationMs: 0, renderMs: 0, renders: 0, stageMs: {} },
  };
}

/** Removes expired reports, unconverted leads and old quota records. */
export async function purgeExpired(db: Db, now: number): Promise<void> {
  const at = new Date(now), cutoff = new Date(now - RETENTION_DAYS * 86_400_000);
  await db.tx(async (q) => {
    await q.query('DELETE FROM report_tokens WHERE expiry <= $1', [at]);
    await q.query('DELETE FROM scans s WHERE expires_at <= $1 OR (created_at <= $2 AND NOT EXISTS (SELECT 1 FROM report_tokens t WHERE t.scan_id = s.id))', [at, new Date(now - DEDUPE_HOURS * 3_600_000)]);
    await q.query('DELETE FROM leads WHERE converted_at IS NULL AND consent_at <= $1', [cutoff]);
    await q.query('DELETE FROM quota_hits WHERE at <= $1', [new Date(now - 2 * 86_400_000)]);
  });
}
