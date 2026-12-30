import { openPglite, openPg, type Db } from '@/db/client';
import { migrate } from '@/db/schema';

/** In-memory Postgres by default. Set TEST_DATABASE_URL (loopback) to run the same tests on a real server. */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? openPg(url) : await openPglite();
  if (url) await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(db);
  return db;
}
