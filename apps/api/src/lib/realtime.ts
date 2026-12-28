import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, WEB_ORIGINS } from '../config.js';
import { db } from '../db.js';

let io: Server | null = null;

export function initRealtime(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: { origin: WEB_ORIGINS, credentials: true },
  });

  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth?.token as string) || '';
      const payload = jwt.verify(token, JWT_SECRET) as { sub: string };
      const res = await db.query<{ id: string; role: string; branch_id: string; is_active: boolean }>(
        'SELECT id, role, branch_id, is_active FROM users WHERE id = $1',
        [payload.sub]
      );
      const user = res.rows[0];
      if (!user || !user.is_active) return next(new Error('unauthorised'));
      socket.data.user = user;
      next();
    } catch {
      next(new Error('unauthorised'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as { id: string; role: string; branch_id: string };
    socket.join(`user:${user.id}`);
    socket.join(`branch:${user.branch_id}`);
    if (user.role === 'admin' || user.role === 'manager') socket.join('managers');
  });

  return io;
}

/** Broadcast a data change to managers and to the branch where the change happened. */
export function emitBranch(event: string, branchId: string | null | undefined, payload: unknown = {}) {
  if (!io) return;
  const targets = ['managers'];
  if (branchId) targets.push(`branch:${branchId}`);
  io.to(targets).emit(event, payload);
}

export function emitUser(event: string, userId: string, payload: unknown = {}) {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, payload);
}
