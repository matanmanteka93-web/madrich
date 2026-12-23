import type { Db } from './client';

const MIGRATIONS: string[] = [`
CREATE TABLE stores (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origin text NOT NULL UNIQUE,
  platform text,
  retry_after_until timestamptz
);
CREATE TABLE scans (
  id uuid PRIMARY KEY,
  store_id bigint NOT NULL REFERENCES stores(id),
  fingerprint text NOT NULL,
  market text,
  status text NOT NULL DEFAULT 'queued',
  stage text,
  rules_version text NOT NULL,
  score_version int NOT NULL,
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz NOT NULL,
  coverage int,
  score int,
  report jsonb,
  stats jsonb
);
CREATE INDEX scans_fingerprint ON scans (fingerprint, created_at DESC);
CREATE INDEX scans_store ON scans (store_id, created_at DESC);
CREATE INDEX scans_expiry ON scans (expires_at);
CREATE TABLE scan_jobs (
  scan_id uuid PRIMARY KEY REFERENCES scans(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'queued',
  attempts int NOT NULL DEFAULT 0,
  lease_owner text,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL
);
CREATE INDEX scan_jobs_open ON scan_jobs (created_at) WHERE state <> 'done';
CREATE TABLE pages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  page_key text NOT NULL,
  safe_url text,
  stage text NOT NULL,
  state text NOT NULL,
  raw_or_rendered text NOT NULL,
  UNIQUE (scan_id, page_key)
);
CREATE TABLE offers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  page_id bigint NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  product_key text NOT NULL,
  variant_key text NOT NULL,
  normalized_signals jsonb NOT NULL,
  UNIQUE (page_id, variant_key)
);
CREATE TABLE findings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  rule_id text NOT NULL,
  unit_key text NOT NULL,
  status text NOT NULL,
  reason_code text NOT NULL,
  safe_evidence jsonb NOT NULL,
  parser_path text NOT NULL,
  checked_at timestamptz NOT NULL,
  UNIQUE (scan_id, rule_id, unit_key)
);
CREATE TABLE report_tokens (
  token_hash text PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  expiry timestamptz NOT NULL,
  viewed_at timestamptz
);
CREATE INDEX report_tokens_scan ON report_tokens (scan_id);
CREATE TABLE leads (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scan_id uuid REFERENCES scans(id) ON DELETE SET NULL,
  token_hash text NOT NULL,
  email text NOT NULL,
  consent_at timestamptz NOT NULL,
  consent_version text NOT NULL,
  converted_at timestamptz,
  UNIQUE (token_hash, email)
);
CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  scan_id uuid REFERENCES scans(id) ON DELETE SET NULL,
  at timestamptz NOT NULL
);
CREATE TABLE quota_hits (bucket text NOT NULL, at timestamptz NOT NULL);
CREATE INDEX quota_hits_bucket ON quota_hits (bucket, at);
`];

export async function migrate(db: Db): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version int PRIMARY KEY)');
  await db.tx(async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(727001)');
    const done = new Set((await q.query<{ version: number }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
    for (const [i, sql] of MIGRATIONS.entries()) {
      if (done.has(i + 1)) continue;
      await q.query(sql);
      await q.query('INSERT INTO schema_migrations (version) VALUES ($1)', [i + 1]);
    }
  });
}
