import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, tx } from '../db.js';
import { asyncHandler, badRequest, forbidden, HttpError, newId, notFound, num, parseBody, queryInt, round2, today } from '../lib/util.js';
import { allowRoles, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { emitBranch, emitUser } from '../lib/realtime.js';

const router = Router();
const emailSchema = z.string().trim().email().max(160);
const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must include letters and numbers');

function serializeUser(u: any) {
  return {
    id: u.id, name: u.name, email: u.email, mobile: u.mobile || '', role: u.role, branch_id: u.branch_id,
    branch_name: u.branch_name || '', is_active: Boolean(u.is_active), must_change_password: Boolean(u.must_change_password),
    last_login_at: u.last_login_at, created_at: u.created_at,
    collection_month: u.collection_month !== undefined ? num(u.collection_month) : undefined,
    collection_today: u.collection_today !== undefined ? num(u.collection_today) : undefined,
    payments_month: u.payments_month !== undefined ? Number(u.payments_month) : undefined,
  };
}

router.get(
  '/branches',
  asyncHandler(async (_req, res) => {
    const rows = await db.query<any>(
      `SELECT b.*, (SELECT COUNT(*)::int FROM customers c WHERE c.branch_id = b.id) AS customer_count,
              (SELECT COUNT(*)::int FROM loans l WHERE l.branch_id = b.id AND l.status = 'active') AS active_loans
       FROM branches b ORDER BY b.created_at`
    );
    res.json({ items: rows.rows.map((b) => ({ ...b, customer_count: Number(b.customer_count), active_loans: Number(b.active_loans) })) });
  })
);

router.post(
  '/branches',
  allowRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(z.object({
      name: z.string().trim().min(2).max(100), code: z.string().trim().min(2).max(12).transform((v) => v.toUpperCase()),
      address: z.string().trim().max(300).optional().nullable(), city: z.string().trim().max(80).optional().nullable(),
      phone: z.string().trim().max(20).optional().nullable(),
    }), req.body);
    const exists = await db.query('SELECT id FROM branches WHERE code = $1', [body.code]);
    if (exists.rows.length) throw new HttpError(409, 'A branch with this code already exists');
    const id = newId();
    await tx(async (t) => {
      await t.query('INSERT INTO branches (id, name, code, address, city, phone) VALUES ($1,$2,$3,$4,$5,$6)', [id, body.name, body.code, body.address || null, body.city || null, body.phone || null]);
      await writeAudit(t, req.user!, 'branch.created', 'branch', id, { name: body.name, code: body.code }, clientIp(req));
    });
    res.status(201).json({ id, ...body });
  })
);

router.get(
  '/staff',
  allowRoles('admin', 'manager'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<any>(
      `SELECT u.id, u.name, u.email, u.mobile, u.role, u.branch_id, u.is_active, u.must_change_password, u.last_login_at, u.created_at,
              b.name AS branch_name,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.agent_id = u.id AND p.status='posted' AND p.paid_at >= date_trunc('month', CURRENT_DATE)),0) AS collection_month,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.agent_id = u.id AND p.status='posted' AND p.paid_at::date = CURRENT_DATE),0) AS collection_today,
              (SELECT COUNT(*)::int FROM payments p WHERE p.agent_id = u.id AND p.status='posted' AND p.paid_at >= date_trunc('month', CURRENT_DATE)) AS payments_month
       FROM users u JOIN branches b ON b.id = u.branch_id ORDER BY u.role, u.name`
    );
    res.json({ items: rows.rows.map(serializeUser) });
  })
);

router.post(
  '/staff',
  allowRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(z.object({
      name: z.string().trim().min(2).max(120), email: emailSchema, mobile: z.string().trim().max(20).optional().nullable(),
      role: z.enum(['admin', 'manager', 'agent']), branchId: z.string().uuid(), password: passwordSchema,
    }), req.body);
    const email = body.email.toLowerCase();
    const exists = await db.query('SELECT id FROM users WHERE lower(email) = $1', [email]);
    if (exists.rows.length) throw new HttpError(409, 'A staff account with this email already exists');
    const branch = await db.query('SELECT id FROM branches WHERE id = $1', [body.branchId]);
    if (!branch.rows.length) throw badRequest('Selected branch does not exist');
    const id = newId();
    const hash = await bcrypt.hash(body.password, 12);
    await tx(async (t) => {
      await t.query(
        `INSERT INTO users (id, branch_id, name, email, mobile, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)`,
        [id, body.branchId, body.name, email, body.mobile || null, hash, body.role]
      );
      await writeAudit(t, req.user!, 'staff.created', 'user', id, { email, role: body.role, branch_id: body.branchId }, clientIp(req));
    });
    res.status(201).json({ id, name: body.name, email, role: body.role, branch_id: body.branchId, is_active: true, must_change_password: true });
  })
);

router.put(
  '/staff/:id',
  allowRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(z.object({
      name: z.string().trim().min(2).max(120), mobile: z.string().trim().max(20).optional().nullable(),
      role: z.enum(['admin', 'manager', 'agent']), branchId: z.string().uuid(), is_active: z.boolean(),
    }), req.body);
    const existingRes = await db.query<any>('SELECT * FROM users WHERE id = $1', [req.params.id]);
    const existing = existingRes.rows[0];
    if (!existing) throw notFound('Staff account not found');
    if (existing.id === req.user!.id && (body.role !== existing.role || body.is_active === false)) {
      throw badRequest('You cannot change your own role or disable your own account');
    }
    if (existing.role === 'admin' && (body.role !== 'admin' || !body.is_active)) {
      const otherAdmins = await db.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin' AND is_active = true AND id <> $1", [existing.id]);
      if (Number(otherAdmins.rows[0].c) === 0) throw badRequest('At least one active admin account is required');
    }
    const branch = await db.query('SELECT id FROM branches WHERE id = $1', [body.branchId]);
    if (!branch.rows.length) throw badRequest('Selected branch does not exist');
    await tx(async (t) => {
      await t.query(
        'UPDATE users SET name=$1, mobile=$2, role=$3, branch_id=$4, is_active=$5, updated_at=now() WHERE id=$6',
        [body.name, body.mobile || null, body.role, body.branchId, body.is_active, existing.id]
      );
      await writeAudit(t, req.user!, 'staff.updated', 'user', existing.id, {
        before: { role: existing.role, branch_id: existing.branch_id, is_active: existing.is_active },
        after: { role: body.role, branch_id: body.branchId, is_active: body.is_active },
      }, clientIp(req));
    });
    const row = await db.query<any>(
      'SELECT u.*, b.name AS branch_name FROM users u JOIN branches b ON b.id = u.branch_id WHERE u.id = $1', [existing.id]
    );
    res.json(serializeUser(row.rows[0]));
  })
);

router.post(
  '/staff/:id/reset-password',
  allowRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(z.object({ newPassword: passwordSchema.optional() }), req.body || {});
    const existing = await db.query<any>('SELECT id, name, email FROM users WHERE id = $1', [req.params.id]);
    if (!existing.rows[0]) throw notFound('Staff account not found');
    const tempPassword = body.newPassword || `Fp@${crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}${Math.floor(10 + Math.random() * 89)}`;
    const hash = await bcrypt.hash(tempPassword, 12);
    await tx(async (t) => {
      await t.query('UPDATE users SET password_hash=$1, must_change_password=true, updated_at=now() WHERE id=$2', [hash, req.params.id]);
      await writeAudit(t, req.user!, 'staff.password_reset', 'user', String(req.params.id), { email: existing.rows[0].email }, clientIp(req));
    });
    emitUser('force:logout', String(req.params.id), {});
    res.json({ ok: true, temporaryPassword: tempPassword, message: 'Password reset. Share the temporary password securely. The user must change it at next sign in.' });
  })
);

router.delete(
  '/staff/:id',
  allowRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.params.id === req.user!.id) throw badRequest('You cannot disable your own account');
    const existingRes = await db.query<any>('SELECT * FROM users WHERE id = $1', [req.params.id]);
    const existing = existingRes.rows[0];
    if (!existing) throw notFound('Staff account not found');
    if (existing.role === 'admin') {
      const otherAdmins = await db.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin' AND is_active = true AND id <> $1", [existing.id]);
      if (Number(otherAdmins.rows[0].c) === 0) throw badRequest('At least one active admin account is required');
    }
    await tx(async (t) => {
      await t.query('UPDATE users SET is_active = false, updated_at = now() WHERE id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'staff.disabled', 'user', existing.id, { email: existing.email }, clientIp(req));
    });
    emitUser('force:logout', existing.id, {});
    res.json({ ok: true });
  })
);

router.get(
  '/staff/collection-report',
  asyncHandler(async (req: AuthedRequest, res) => {
    const t = today();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? String(req.query.from) : `${t.slice(0, 8)}01`;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? String(req.query.to) : t;
    const actor = req.user!;
    const agentId = actor.role === 'agent' ? actor.id : String(req.query.agentId || '').trim() || null;
    const hasAgent = Boolean(agentId);
    if (agentId && actor.role === 'agent' && agentId !== actor.id) throw forbidden();
    const params: unknown[] = hasAgent ? [agentId as string, from, to] : [from, to];
    const date1 = hasAgent ? '$2' : '$1';
    const date2 = hasAgent ? '$3' : '$2';
    const agentSql = hasAgent ? 'p.agent_id = $1' : 'TRUE';
    const [summaryRes, dailyRes, loansRes, pendingRes, byAgentRes] = await Promise.all([
      db.query<any>(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(p.amount),0) AS total,
                COALESCE(SUM(p.principal_component),0) AS principal, COALESCE(SUM(p.interest_component),0) AS interest
         FROM payments p WHERE p.status='posted' AND p.paid_at::date >= ${date1}::date AND p.paid_at::date <= ${date2}::date AND ${agentSql}`, params
      ),
      db.query<any>(
        `SELECT p.paid_at::date::text AS date, COUNT(*)::int AS count, COALESCE(SUM(p.amount),0) AS total
         FROM payments p WHERE p.status='posted' AND p.paid_at::date >= ${date1}::date AND p.paid_at::date <= ${date2}::date AND ${agentSql}
         GROUP BY p.paid_at::date ORDER BY p.paid_at::date`, params
      ),
      db.query<any>(
        `SELECT COUNT(*)::int AS c FROM payments p JOIN loans l ON l.id=p.loan_id
         WHERE p.status='posted' AND p.paid_at::date >= ${date1}::date AND p.paid_at::date <= ${date2}::date AND ${agentSql}`, params
      ),
      db.query<any>(
        `SELECT COUNT(*)::int AS c FROM payments p JOIN payment_reversals r ON r.payment_id = p.id
         WHERE r.status='pending' AND p.paid_at::date >= ${date1}::date AND p.paid_at::date <= ${date2}::date AND ${agentSql}`, params
      ),
      actor.role === 'agent' ? Promise.resolve({ rows: [] }) : db.query<any>(
        `SELECT ag.id AS agent_id, ag.name AS agent_name, COUNT(*)::int AS count, COALESCE(SUM(p.amount),0) AS total
         FROM payments p JOIN users ag ON ag.id = p.agent_id
         WHERE p.status='posted' AND p.paid_at::date >= $1::date AND p.paid_at::date <= $2::date
         GROUP BY ag.id, ag.name ORDER BY total DESC`, [from, to]
      ),
    ]);
    const s = summaryRes.rows[0];
    res.json({
      from, to,
      summary: { count: Number(s.count), total: num(s.total), principal: num(s.principal), interest: num(s.interest), pending_reversals: Number(pendingRes.rows[0].c) },
      daily: dailyRes.rows.map((d) => ({ ...d, count: Number(d.count), total: num(d.total) })),
      by_agent: byAgentRes.rows.map((a) => ({ ...a, count: Number(a.count), total: num(a.total) })),
    });
  })
);

router.get(
  '/staff/activity',
  allowRoles('admin', 'manager'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const limit = queryInt(req.query.limit, 100, 1, 300);
    const userId = String(req.query.userId || '').trim();
    const params: unknown[] = [];
    let cond = '';
    if (userId) { params.push(userId); cond = ` WHERE user_id = $${params.length}`; }
    params.push(limit);
    const rows = await db.query<any>(
      `SELECT id, user_id, user_name, action, entity_type, entity_id, details, ip_address, created_at FROM audit_logs${cond}
       ORDER BY created_at DESC LIMIT $${params.length}`, params
    );
    res.json({ items: rows.rows });
  })
);

export default router;
