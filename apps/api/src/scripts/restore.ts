import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BACKUP_DIR } from '../config.js';
import { db, initDb } from '../db.js';

/**
 * Restore a logical backup created by FinancePro.
 * Usage: npm run restore -w @financepro/api -- <path-to-backup.json.gz> --yes
 * WARNING: this replaces all current business data.
 */
const TABLES_IN_INSERT_ORDER = [
  'branches', 'users', 'sequences', 'customers', 'loans', 'vehicle_details', 'loan_schedule', 'customer_documents',
  'payments', 'payment_allocations', 'payment_reversals', 'expenses', 'journal_entries', 'journal_lines',
  'notifications', 'backups', 'audit_logs',
];

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!args[0] || !process.argv.includes('--yes')) {
    console.error('Usage: npm run restore -w @financepro/api -- <backup-file.json.gz> --yes');
    console.error('The --yes flag confirms that current data will be replaced.');
    process.exit(1);
  }
  const file = fs.existsSync(args[0]) ? args[0] : path.join(BACKUP_DIR, args[0]);
  if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);
  const raw = fs.readFileSync(file);
  const parsed = JSON.parse((file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8'));
  if (parsed.format !== 'financepro-backup-v1' || !parsed.tables) throw new Error('This file is not a FinancePro backup');
  await initDb();

  await db.transaction(async (t) => {
    const tableList = TABLES_IN_INSERT_ORDER.join(', ');
    await t.exec(`TRUNCATE TABLE ${tableList} CASCADE`);
    for (const table of TABLES_IN_INSERT_ORDER) {
      const rows: Record<string, unknown>[] = parsed.tables[table] || [];
      if (!rows.length) continue;
      const columns = Object.keys(rows[0]);
      const colSql = columns.map((c) => `"${c.replace(/"/g, '')}"`).join(', ');
      for (const row of rows) {
        const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
        const values = columns.map((c) => {
          const v = row[c];
          if (v !== null && typeof v === 'object') return JSON.stringify(v);
          return v;
        });
        await t.query(`INSERT INTO ${table} (${colSql}) VALUES (${placeholders})`, values);
      }
      console.log(`[restore] ${table}: ${rows.length} rows`);
    }
  });

  console.log('[restore] completed successfully. Restart the API server.');
  await db.close();
}

main().catch((err) => {
  console.error('[restore] failed:', err);
  process.exit(1);
});
