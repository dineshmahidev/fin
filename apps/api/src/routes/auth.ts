import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { JWT_EXPIRES_IN, JWT_SECRET } from '../config.js';
import { db, tx } from '../db.js';
import { asyncHandler, HttpError, newId, parseBody } from '../lib/util.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = parseBody(loginSchema, req.body);
    const result = await db.query<any>(
      `SELECT u.id, u.name, u.email, u.mobile, u.password_hash, u.role, u.branch_id, u.is_active,
              u.must_change_password, b.name AS branch_name
       FROM users u JOIN branches b ON b.id = u.branch_id WHERE lower(u.email) = lower($1)`,
      [email]
    );
    const user = result.rows[0];
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !ok) {
      if (user) {
        await writeAudit(db, null, 'auth.login_failed', 'user', user.id, { email }, clientIp(req));
      }
      throw new HttpError(401, 'Email or password is incorrect');
    }
    if (!user.is_active) throw new HttpError(403, 'This account is disabled. Contact an administrator.');
    await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await writeAudit(db, { id: user.id, name: user.name, role: user.role, branchId: user.branch_id }, 'auth.login', 'user', user.id, {}, clientIp(req));
    const token = jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        mobile: user.mobile || '',
        role: user.role,
        branchId: user.branch_id,
        branchName: user.branch_name,
        mustChangePassword: Boolean(user.must_change_password),
      },
    });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await db.query<any>(
      `SELECT u.id, u.name, u.email, u.mobile, u.role, u.branch_id, u.must_change_password, u.last_login_at, b.name AS branch_name
       FROM users u JOIN branches b ON b.id = u.branch_id WHERE u.id = $1`,
      [req.user!.id]
    );
    const u = r.rows[0];
    res.json({
      id: u.id, name: u.name, email: u.email, mobile: u.mobile || '', role: u.role,
      branchId: u.branch_id, branchName: u.branch_name, mustChangePassword: Boolean(u.must_change_password),
      lastLoginAt: u.last_login_at,
    });
  })
);

const changeSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

router.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(changeSchema, req.body);
    if (!/[A-Za-z]/.test(body.newPassword) || !/\d/.test(body.newPassword)) {
      throw new HttpError(400, 'New password must include letters and numbers');
    }
    const r = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
    const ok = await bcrypt.compare(body.currentPassword, r.rows[0].password_hash);
    if (!ok) throw new HttpError(400, 'Current password is incorrect');
    const hash = await bcrypt.hash(body.newPassword, 12);
    await tx(async (t) => {
      await t.query('UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2', [hash, req.user!.id]);
      await writeAudit(t, req.user!, 'auth.change_password', 'user', req.user!.id, {}, clientIp(req));
    });
    res.json({ ok: true });
  })
);

export default router;
