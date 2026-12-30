import { getDb } from '../src/db/client';
import { purgeExpired } from '../src/worker/queue';
const db = getDb();
await purgeExpired(db, Date.now());
await db.close();
