import { db, initDb } from '../db.js';
import { createLogicalBackup } from '../jobs.js';

async function main() {
  await initDb();
  const kind = process.argv.includes('--auto') ? 'auto' : 'manual';
  const result = await createLogicalBackup(kind, null);
  console.log(`[backup] created ${result.file_name} (${result.size_bytes} bytes)`);
  await db.close();
}

main().catch((err) => {
  console.error('[backup] failed:', err);
  process.exit(1);
});
