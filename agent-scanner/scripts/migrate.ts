import { getDb } from '../src/db/client';
import { migrate } from '../src/db/schema';
const db = getDb();
await migrate(db);
await db.close();
console.log('database is up to date');
