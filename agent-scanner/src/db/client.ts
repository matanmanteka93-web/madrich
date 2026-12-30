import pg from 'pg';

export interface Queryable { query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> }
export interface Db extends Queryable { tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>; close(): Promise<void> }

export function openPg(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // Idle client errors must not crash the process, and may contain connection details.
  pool.on('error', () => console.error('db: idle client error'));
  return {
    query: async (s, p) => (p ? pool.query(s, p) : pool.query(s)) as any,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn({ query: (s, p) => c.query(s, p) as any });
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    },
    close: () => pool.end(),
  };
}

/** In-process Postgres for the demo and offline tests. */
export async function openPglite(): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = await PGlite.create();
  const run = (x: any) => async (s: string, p?: unknown[]) => {
    if (!p) { const r = await x.exec(s); return r.at(-1) ?? { rows: [] }; }
    return x.query(s, p);
  };
  return { query: run(db) as any, tx: (fn) => db.transaction((t) => fn({ query: run(t) as any })) as any, close: () => db.close() };
}

const slot = globalThis as unknown as { __scannerDb?: Db };
/** The demo shares one in-process database between the web server and worker through this slot. */
export const setDb = (db: Db) => { slot.__scannerDb = db; };
export function getDb(): Db {
  if (slot.__scannerDb) return slot.__scannerDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  return (slot.__scannerDb = openPg(url));
}
