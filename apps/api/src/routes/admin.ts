import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, NODE_ENV, UPLOAD_DIR } from '../config.js';
import { db, tx } from '../db.js';
import { asyncHandler, forbidden, notFound, parseBody, queryInt } from '../lib/util.js';
import { allowRoles, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { createLogicalBackup } from '../jobs.js';

const router = Router();
router.use(allowRoles('admin', 'manager'));

router.get(
  '/audit',
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const action = String(req.query.action || '').trim();
    const entityType = String(req.query.entityType || '').trim();
    const userId = String(req.query.userId || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const page = queryInt(req.query.page, 1, 1, 100000);
    const limit = queryInt(req.query.limit, 50, 1, 200);
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (q) {
      params.push(`%${q}%`);
      where.push(`(a.user_name ILIKE $${params.length} OR a.action ILIKE $${params.length} OR a.entity_type ILIKE $${params.length} OR a.details::text ILIKE $${params.length})`);
    }
    if (action) { params.push(`%${action}%`); where.push(`a.action ILIKE $${params.length}`); }
    if (entityType) { params.push(entityType); where.push(`a.entity_type = $${params.length}`); }
    if (userId) { params.push(userId); where.push(`a.user_id = $${params.length}`); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { params.push(from); where.push(`a.created_at::date >= $${params.length}::date`); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { params.push(to); where.push(`a.created_at::date <= $${params.length}::date`); }
    const whereSql = where.join(' AND ');
    const count = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM audit_logs a WHERE ${whereSql}`, params);
    const list = [...params, limit, (page - 1) * limit];
    const rows = await db.query<any>(
      `SELECT a.* FROM audit_logs a WHERE ${whereSql} ORDER BY a.created_at DESC LIMIT $${list.length - 1} OFFSET $${list.length}`,
      list
    );
    res.json({ items: rows.rows, total: Number(count.rows[0].c), page, limit });
  })
);

router.get(
  '/backups',
  asyncHandler(async (_req, res) => {
    const rows = await db.query<any>(
      `SELECT b.*, u.name AS created_by_name FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC LIMIT 100`
    );
    res.json({
      items: rows.rows.map((b) => ({ ...b, size_bytes: Number(b.size_bytes), available: fs.existsSync(path.join(BACKUP_DIR, b.file_name)) })),
    });
  })
);

router.post(
  '/backups',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can create and download backups');
    const result = await createLogicalBackup('manual', req.user!.id);
    await writeAudit(db, req.user!, 'backup.created', 'backup', result.id, { file_name: result.file_name, size_bytes: result.size_bytes }, clientIp(req));
    res.status(201).json({ ...result, message: 'Backup created successfully.' });
  })
);

router.get(
  '/backups/:id/download',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can download backups');
    const r = await db.query<any>('SELECT * FROM backups WHERE id = $1', [req.params.id]);
    const backup = r.rows[0];
    if (!backup) throw notFound('Backup not found');
    const filePath = path.join(BACKUP_DIR, backup.file_name);
    if (!fs.existsSync(filePath)) throw notFound('Backup file is not available on this server');
    await writeAudit(db, req.user!, 'backup.downloaded', 'backup', backup.id, { file_name: backup.file_name }, clientIp(req));
    res.download(filePath, backup.file_name);
  })
);

router.get(
  '/system',
  allowRoles('admin'),
  asyncHandler(async (_req, res) => {
    const [counts, dbSize] = await Promise.all([
      (async () => {
        const out: Record<string, number> = {};
        for (const table of ['customers', 'loans', 'payments', 'users', 'audit_logs', 'notifications']) {
          const r = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${table}`);
          out[table] = Number(r.rows[0].c);
        }
        return out;
      })(),
      db.query<{ size: string }>('SELECT pg_size_pretty(pg_database_size(current_database())) AS size'),
    ]);
    const uploads = fs.readdirSync(UPLOAD_DIR);
    res.json({
      environment: NODE_ENV,
      database: process.env.DATABASE_URL ? 'PostgreSQL (external)' : 'PostgreSQL (PGlite embedded engine)',
      database_size: dbSize.rows[0].size,
      counts,
      upload_files: uploads.length,
      whatsapp_configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      backup_dir_configured: Boolean(BACKUP_DIR),
    });
  })
);

export default router;
