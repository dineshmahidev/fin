import type { Queryable } from '../db.js';
import { newId } from './util.js';

export interface NotifyInput {
  roles?: string[];
  userIds?: string[];
  branchId?: string;
  customerId?: string | null;
  title: string;
  message: string;
  type?: 'info' | 'payment' | 'reminder' | 'overdue' | 'alert';
  dedupeBase?: string;
}

/**
 * Create one in-app notification per recipient. When dedupeBase is set, duplicates are ignored,
 * so reminder jobs can run repeatedly without spamming staff.
 */
export async function notifyUsers(t: Queryable, input: NotifyInput): Promise<number> {
  let recipients: { id: string }[] = [];
  if (input.roles?.length) {
    const res = input.branchId
      ? await t.query<{ id: string }>(
          `SELECT id FROM users WHERE is_active = true AND role = ANY($1::text[]) AND branch_id = $2`,
          [input.roles, input.branchId]
        )
      : await t.query<{ id: string }>(
          `SELECT id FROM users WHERE is_active = true AND role = ANY($1::text[])`,
          [input.roles]
        );
    recipients.push(...res.rows);
  }
  if (input.userIds?.length) {
    const res = await t.query<{ id: string }>(
      `SELECT id FROM users WHERE is_active = true AND id = ANY($1::uuid[])`,
      [input.userIds]
    );
    recipients.push(...res.rows);
  }
  const unique = [...new Map(recipients.map((r) => [r.id, r])).values()];
  let created = 0;
  for (const user of unique) {
    const res = await t.query(
      `INSERT INTO notifications (id, user_id, customer_id, title, message, type, channel, dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,'in_app',$7)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        newId(),
        user.id,
        input.customerId || null,
        input.title,
        input.message,
        input.type || 'info',
        input.dedupeBase ? `${input.dedupeBase}:${user.id}` : null,
      ]
    );
    created += res.affectedRows ?? 0;
  }
  return created;
}

export interface WhatsAppResult {
  configured: boolean;
  sent: boolean;
  status: string;
  detail?: string;
}

/**
 * Send a WhatsApp message through the authorised Meta WhatsApp Cloud API.
 * Requires WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID. If a template is configured it is used;
 * otherwise a plain text message is attempted (valid only inside an open customer service window).
 */
export async function sendWhatsApp(toMobile: string, text: string, customerName = 'Customer'): Promise<WhatsAppResult> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    return { configured: false, sent: false, status: 'not_configured' };
  }
  const to = toMobile.replace(/\D/g, '');
  const mobile = to.length === 10 ? `91${to}` : to;
  const template = process.env.WHATSAPP_TEMPLATE_NAME;
  const payload = template
    ? {
        messaging_product: 'whatsapp',
        to: mobile,
        type: 'template',
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: customerName }, { type: 'text', text }] }],
        },
      }
    : {
        messaging_product: 'whatsapp',
        to: mobile,
        type: 'text',
        text: { preview_url: false, body: text },
      };
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      return { configured: true, sent: false, status: 'failed', detail: data?.error?.message || `HTTP ${res.status}` };
    }
    return { configured: true, sent: true, status: 'sent', detail: data?.messages?.[0]?.id };
  } catch (err) {
    return { configured: true, sent: false, status: 'failed', detail: (err as Error).message };
  }
}
