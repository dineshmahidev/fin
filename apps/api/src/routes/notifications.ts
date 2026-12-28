import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db.js';
import { asyncHandler, badRequest, newId, notFound, parseBody, queryInt } from '../lib/util.js';
import { allowRoles, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { sendWhatsApp } from '../lib/notify.js';
import { emitBranch } from '../lib/realtime.js';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const limit = queryInt(req.query.limit, 30, 1, 100);
    const unreadOnly = String(req.query.unread || '') === '1' || String(req.query.unread || '') === 'true';
    const params: unknown[] = [req.user!.id];
    let unreadSql = '';
    if (unreadOnly) unreadSql = ' AND read_at IS NULL';
    params.push(limit);
    const rows = await db.query<any>(
      `SELECT n.*, c.full_name AS customer_name FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id
       WHERE n.user_id = $1${unreadSql} ORDER BY n.created_at DESC LIMIT $${params.length}`,
      params
    );
    const count = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
    res.json({ items: rows.rows, unread_count: Number(count.rows[0].c) });
  })
);

router.post(
  '/:id/read',
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await db.query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, req.user!.id]);
    if (!r.rows.length) throw notFound('Notification not found');
    res.json({ ok: true });
  })
);

router.post(
  '/read-all',
  asyncHandler(async (req: AuthedRequest, res) => {
    await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
    res.json({ ok: true });
  })
);

const whatsappSchema = z.object({
  customer_id: z.string().uuid(),
  message: z.string().trim().min(5, 'Message is too short').max(900),
  loan_id: z.string().uuid().optional().nullable(),
});

/** Send a customer message through the authorised WhatsApp Cloud API and keep a delivery log. */
router.post(
  '/whatsapp',
  allowRoles('admin', 'manager'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(whatsappSchema, req.body);
    const c = await db.query<any>('SELECT id, full_name, mobile, branch_id FROM customers WHERE id = $1', [body.customer_id]);
    const customer = c.rows[0];
    if (!customer) throw notFound('Customer not found');
    if (!/^[6-9]\d{9}$/.test(customer.mobile)) throw badRequest('Customer mobile number is not valid for WhatsApp');
    const result = await sendWhatsApp(customer.mobile, body.message, customer.full_name);
    const status = result.sent ? 'sent' : result.status;
    await tx(async (t) => {
      await t.query(
        `INSERT INTO notifications (id, user_id, customer_id, title, message, type, channel, whatsapp_status)
         VALUES ($1,NULL,$2,$3,$4,'reminder','whatsapp',$5)`,
        [newId(), customer.id, 'WhatsApp message', body.message, status]
      );
      await writeAudit(t, req.user!, 'notification.whatsapp_attempt', 'customer', customer.id, {
        status, detail: result.detail || '', loan_id: body.loan_id || null, preview: body.message.slice(0, 80),
      }, clientIp(req));
    });
    emitBranch('notification:changed', customer.branch_id, {});
    res.json({
      sent: result.sent, status,
      message: result.configured
        ? result.sent ? 'WhatsApp message sent through the authorised API.' : `WhatsApp API rejected the message: ${result.detail || 'unknown error'}`
        : 'WhatsApp is not configured. Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID on the API server to send messages. The message is saved in the delivery log.',
    });
  })
);

router.get(
  '/log/whatsapp',
  allowRoles('admin', 'manager'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<any>(
      `SELECT n.id, n.title, n.message, n.whatsapp_status, n.created_at, c.full_name AS customer_name, c.customer_code
       FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id
       WHERE n.channel = 'whatsapp' ORDER BY n.created_at DESC LIMIT 50`
    );
    res.json({ items: rows.rows });
  })
);

export default router;
