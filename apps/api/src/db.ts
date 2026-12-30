import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { API_ROOT, DB_DIR, NODE_ENV, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } from './config.js';
import { newId } from './lib/util.js';

export interface QueryResult<T = any> {
  rows: T[];
  affectedRows?: number;
  rowCount?: number | null;
}

export interface Queryable {
  query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>>;
}

export interface Tx extends Queryable {
  exec(sql: string): Promise<void>;
}

export interface Db extends Tx {
  transaction<T>(fn: (t: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const DATABASE_URL = process.env.DATABASE_URL?.trim() || '';

function mapPgResult<T>(r: pg.QueryResult<any>): QueryResult<T> {
  return {
    rows: r.rows as T[],
    affectedRows: r.rowCount ?? 0,
    rowCount: r.rowCount,
  };
}

function createPgDb(connectionString: string): Db {
  // Keep SQL DATE values as YYYY-MM-DD strings so local timezone offsets never shift dates.
  pg.types.setTypeParser(1082, (val: string) => val);
  const useSsl = !/localhost|127\.0\.0\.1|sslmode=disable/i.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  pool.on('connect', (client) => {
    void client.query("SET TIME ZONE 'Asia/Kolkata'").catch(() => {});
  });

  const wrapClient = (client: pg.PoolClient): Tx => ({
    query: async <T = any>(sql: string, params?: any[]) => mapPgResult<T>(await client.query(sql, params)),
    exec: async (sql: string) => {
      await client.query(sql);
    },
  });

  return {
    query: async <T = any>(sql: string, params?: any[]) => mapPgResult<T>(await pool.query(sql, params)),
    exec: async (sql: string) => {
      await pool.query(sql);
    },
    transaction: async <T>(fn: (t: Tx) => Promise<T>): Promise<T> => {
      const client = await pool.connect();
      try {
        await client.query("SET TIME ZONE 'Asia/Kolkata'");
        await client.query('BEGIN');
        const res = await fn(wrapClient(client));
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function createPgliteDb(): { db: Db; waitReady: () => Promise<void> } {
  let instance: PGlite | null = null;
  const getInstance = async (): Promise<PGlite> => {
    if (!instance) {
      const { PGlite: PGliteCtor } = await import('@electric-sql/pglite');
      instance = new PGliteCtor(DB_DIR);
      await instance.waitReady;
    }
    return instance;
  };
  return {
    waitReady: async () => {
      await getInstance();
    },
    db: {
      query: async <T = any>(sql: string, params?: any[]) => {
        const p = await getInstance();
        return p.query<T>(sql, params);
      },
      exec: async (sql: string) => {
        const p = await getInstance();
        await p.exec(sql);
      },
      transaction: async <T>(fn: (t: Tx) => Promise<T>): Promise<T> => {
        const p = await getInstance();
        return p.transaction(async (t) => fn({
          query: <R = any>(sql: string, params?: any[]) => t.query<R>(sql, params),
          exec: async (sql: string) => { await t.exec(sql); },
        }));
      },
      close: async () => {
        if (instance) await instance.close();
      },
    },
  };
}

const pgliteHolder = DATABASE_URL ? null : createPgliteDb();
export const db: Db = DATABASE_URL ? createPgDb(DATABASE_URL) : pgliteHolder!.db;

let readyPromise: Promise<void> | null = null;

export function initDb(): Promise<void> {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (pgliteHolder) await pgliteHolder.waitReady();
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
       VALUES ($1,$2,$3,$4,$5,$6,'admin',false)`,
      [newId(), branchId, 'System Administrator', SEED_ADMIN_EMAIL.toLowerCase(), '', hash]
    );
  }
  await db.query('UPDATE users SET must_change_password = false WHERE must_change_password = true');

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
