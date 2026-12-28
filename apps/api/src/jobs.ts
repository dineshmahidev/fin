import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR } from './config.js';
import { db, tx } from './db.js';
import { newId, today } from './lib/util.js';
import { notifyUsers } from './lib/notify.js';

/**
 * Generate in-app reminders for upcoming instalments (next 3 days) and overdue instalments.
 * Dedupe keys prevent duplicates when this runs repeatedly during the same day.
 */
export async function runReminderJob(): Promise<{ upcoming: number; overdue: number }> {
  const upcomingRes = await db.query<any>(
    `SELECT s.id AS schedule_id, s.installment_no, s.due_date, s.total_due - s.principal_paid - s.interest_paid AS balance,
            l.id AS loan_id, l.loan_number, l.branch_id, l.created_by, l.payment_frequency, c.id AS customer_id, c.full_name, c.mobile
     FROM loan_schedule s JOIN loans l ON l.id = s.loan_id JOIN customers c ON c.id = l.customer_id
     WHERE l.status = 'active' AND s.status <> 'paid' AND s.due_date >= CURRENT_DATE AND s.due_date <= CURRENT_DATE + 3
     ORDER BY s.due_date LIMIT 200`
  );
  const overdueRes = await db.query<any>(
    `SELECT s.id AS schedule_id, s.installment_no, s.due_date, s.total_due - s.principal_paid - s.interest_paid AS balance,
            l.id AS loan_id, l.loan_number, l.branch_id, l.created_by, c.id AS customer_id, c.full_name, c.mobile
     FROM loan_schedule s JOIN loans l ON l.id = s.loan_id JOIN customers c ON c.id = l.customer_id
     WHERE l.status = 'active' AND s.status <> 'paid' AND s.due_date < CURRENT_DATE
     ORDER BY s.due_date LIMIT 200`
  );
  let upcoming = 0;
  let overdue = 0;
  const day = today();
  for (const r of upcomingRes.rows) {
    const due = new Date(r.due_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const created = await tx((t) => notifyUsers(t, {
      roles: ['admin', 'manager'], branchId: r.branch_id, userIds: r.created_by ? [r.created_by] : [], customerId: r.customer_id, type: 'reminder',
      title: 'Upcoming instalment',
      message: `${r.full_name}: instalment #${r.installment_no} of ${r.loan_number} is due on ${due}. Balance ₹${Number(r.balance).toLocaleString('en-IN')}.`,
      dedupeBase: `emi-upcoming:${r.schedule_id}:${day}`,
    }));
    upcoming += created;
  }
  for (const r of overdueRes.rows) {
    const due = new Date(r.due_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const created = await tx((t) => notifyUsers(t, {
      roles: ['admin', 'manager'], branchId: r.branch_id, userIds: r.created_by ? [r.created_by] : [], customerId: r.customer_id, type: 'overdue',
      title: 'Overdue instalment',
      message: `${r.full_name}: instalment #${r.installment_no} of ${r.loan_number} was due on ${due}. Overdue amount ₹${Number(r.balance).toLocaleString('en-IN')}.`,
      dedupeBase: `emi-overdue:${r.schedule_id}:${day}`,
    }));
    overdue += created;
  }
  return { upcoming, overdue };
}

/** Logical JSON backup of all business tables. Safe while the database is open. */
export async function createLogicalBackup(kind: 'auto' | 'manual' = 'manual', userId: string | null = null): Promise<{ id: string; file_name: string; size_bytes: number }> {
  const tables = [
    'branches', 'users', 'sequences', 'customers', 'customer_documents', 'loans', 'vehicle_details', 'loan_schedule',
    'payments', 'payment_allocations', 'payment_reversals', 'expenses', 'journal_entries', 'journal_lines',
    'notifications', 'audit_logs', 'backups',
  ];
  const data: Record<string, unknown[]> = {};
  for (const table of tables) {
    // Table names come from this fixed list, never from user input.
    const res = await db.query<any>(`SELECT * FROM ${table}`);
    data[table] = res.rows;
  }
  const payload = JSON.stringify({ format: 'financepro-backup-v1', created_at: new Date().toISOString(), tables: data });
  const gz = await import('node:zlib').then((z) => z.gzipSync(Buffer.from(payload, 'utf8')));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `financepro-${stamp}.json.gz`;
  const filePath = path.join(BACKUP_DIR, fileName);
  fs.writeFileSync(filePath, gz);
  const id = newId();
  await db.query('INSERT INTO backups (id, file_name, size_bytes, kind, created_by) VALUES ($1,$2,$3,$4,$5)', [id, fileName, gz.length, kind, userId]);
  // Keep the newest 30 backups.
  const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('financepro-') && f.endsWith('.json.gz')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 30))) {
    const oldPath = path.join(BACKUP_DIR, old);
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }
  return { id, file_name: fileName, size_bytes: gz.length };
}
