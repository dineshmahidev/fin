import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config.js';
import { db } from '../db.js';
import { forbidden, HttpError } from '../lib/util.js';
import type { Actor } from '../lib/audit.js';

export interface AuthedRequest extends Request {
  user?: Actor;
}

interface TokenPayload {
  sub: string;
  role: string;
}

export async function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new HttpError(401, 'Please sign in to continue');
    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, JWT_SECRET) as TokenPayload;
    } catch {
      throw new HttpError(401, 'Your session expired. Please sign in again.');
    }
    const result = await db.query<{
      id: string; name: string; role: string; branch_id: string; email: string; is_active: boolean; must_change_password: boolean;
    }>(
      'SELECT id, name, role, branch_id, email, is_active, must_change_password FROM users WHERE id = $1',
      [payload.sub]
    );
    const u = result.rows[0];
    if (!u || !u.is_active) throw new HttpError(401, 'This account is not active');
    req.user = { id: u.id, name: u.name, role: u.role, branchId: u.branch_id, email: u.email };
    next();
  } catch (err) {
    next(err);
  }
}

export function allowRoles(...roles: string[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, 'Please sign in to continue'));
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

/** Agents see only their own branch. Admin and manager can access all branches. */
export function branchScope(req: AuthedRequest): string | null {
  if (req.user?.role === 'agent') return req.user.branchId;
  return null;
}

export function assertBranchAccess(req: AuthedRequest, branchId: string) {
  const scope = branchScope(req);
  if (scope && scope !== branchId) throw forbidden('This record belongs to another branch');
}
