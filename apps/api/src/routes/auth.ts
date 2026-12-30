import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { JWT_EXPIRES_IN, JWT_SECRET } from '../config.js';
import { db } from '../db.js';
import { asyncHandler, HttpError, parseBody } from '../lib/util.js';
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
        mustChangePassword: false,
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
      branchId: u.branch_id, branchName: u.branch_name, mustChangePassword: false,
      lastLoginAt: u.last_login_at,
    });
  })
);

router.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, _res) => {
    throw new HttpError(403, 'Password changes are disabled in demo mode.');
  })
);

export default router;
