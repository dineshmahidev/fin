import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import bcrypt from 'bcryptjs';
import { API_ROOT, DB_DIR, NODE_ENV, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } from './config.js';
import { newId } from './lib/util.js';

export type Db = PGlite;
export type Tx = Parameters<Parameters<PGlite['transaction']>[0]>[0];
export type Queryable = Pick<PGlite, 'query'>;

export const db = new PGlite(DB_DIR);

let readyPromise: Promise<void> | null = null;

export function initDb(): Promise<void> {
  if (!readyPromise) {
    readyPromise = (async () => {
      await db.waitReady;
      await db.exec("SET TIME ZONE 'Asia/Kolkata'");
      const schemaPath = path.join(API_ROOT, 'src', 'schema.sql');
      const schema = fs.readFileSync(schemaPath, 'utf8');
      await db.exec(schema);
      await seedDefaults();
    })();
  }
  return readyPromise;
}

async function seedDefaults() {
  const branchCount = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM branches');
  let branchId: string;
  if (Number(branchCount.rows[0]?.c || 0) === 0) {
    branchId = newId();
    await db.query(
      `INSERT INTO branches (id, name, code, address, city, phone) VALUES ($1,$2,$3,$4,$5,$6)`,
      [branchId, 'Head Office', 'HO', 'Main Road', 'Chennai', '']
    );
  } else {
    const b = await db.query<{ id: string }>('SELECT id FROM branches ORDER BY created_at LIMIT 1');
    branchId = b.rows[0].id;
  }

  const adminCount = await db.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin'");
  if (Number(adminCount.rows[0]?.c || 0) === 0) {
    const hash = await bcrypt.hash(SEED_ADMIN_PASSWORD, 12);
    await db.query(
      `INSERT INTO users (id, branch_id, name, email, mobile, password_hash, role, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,'admin',$7)`,
      [newId(), branchId, 'System Administrator', SEED_ADMIN_EMAIL.toLowerCase(), '', hash, NODE_ENV === 'production']
    );
  }

  const staffCount = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM users');
  const seedDemoStaff = process.env.SEED_DEMO_STAFF === 'true' || (NODE_ENV !== 'production' && process.env.SEED_DEMO_STAFF !== 'false');
  if (Number(staffCount.rows[0]?.c || 0) === 1 && seedDemoStaff) {
    const managerHash = await bcrypt.hash(process.env.SEED_MANAGER_PASSWORD || 'Manager@12345', 12);
    const agentHash = await bcrypt.hash(process.env.SEED_AGENT_PASSWORD || 'Agent@12345', 12);
    await db.query(
      `INSERT INTO users (id, branch_id, name, email, mobile, password_hash, role)
       VALUES ($1,$2,$3,$4,$5,$6,'manager'), ($7,$8,$9,$10,$11,$12,'agent')`,
      [
        newId(), branchId, 'Branch Manager', 'manager@financepro.local', '', managerHash,
        newId(), branchId, 'Collection Agent', 'agent@financepro.local', '', agentHash,
      ]
    );
  }
}

/** Run a write transaction. The callback must use the provided tx for all queries. */
export async function tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (t) => fn(t));
}

/** Next value of a named sequence, inside an open transaction. */
export async function nextSequence(t: Queryable, name: string): Promise<number> {
  const res = await t.query<{ value: number }>(
    `INSERT INTO sequences (name, value) VALUES ($1, 1)
     ON CONFLICT (name) DO UPDATE SET value = sequences.value + 1
     RETURNING value::int AS value`,
    [name]
  );
  return Number(res.rows[0].value);
}
