import type { Request } from 'express';
import type { Queryable } from '../db.js';
import { newId } from './util.js';

export interface Actor {
  id: string;
  name: string;
  role: string;
  branchId: string;
  email?: string;
}

export function clientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.ip || req.socket.remoteAddress || '';
}

export async function writeAudit(
  t: Queryable,
  actor: Actor | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown> = {},
  ip = ''
): Promise<void> {
  await t.query(
    `INSERT INTO audit_logs (id, user_id, user_name, action, entity_type, entity_id, details, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [newId(), actor?.id || null, actor?.name || 'System', action, entityType, entityId, JSON.stringify(details), ip]
  );
}
