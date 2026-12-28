import { db, initDb } from '../db.js';

await initDb();
try {
  await db.query("UPDATE audit_logs SET action = 'tampered' WHERE id = (SELECT id FROM audit_logs LIMIT 1)");
  console.error('FAIL: audit log update was allowed');
  process.exit(1);
} catch (err: any) {
  console.log('OK: audit log update blocked ->', err.message);
}
try {
  await db.query('DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1)');
  console.error('FAIL: audit log delete was allowed');
  process.exit(1);
} catch (err: any) {
  console.log('OK: audit log delete blocked ->', err.message);
}
await db.close();
console.log('Audit immutability check passed.');
