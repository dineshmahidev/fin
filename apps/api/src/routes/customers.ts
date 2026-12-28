import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { MAX_UPLOAD_BYTES, UPLOAD_DIR } from '../config.js';
import { db, nextSequence, tx } from '../db.js';
import { asyncHandler, badRequest, dayString, forbidden, HttpError, newId, notFound, num, parseBody, queryInt } from '../lib/util.js';
import { assertBranchAccess, branchScope, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { encryptSensitive, maskAadhaar, maskPan, normalizeAadhaar, normalizePan } from '../lib/crypto.js';
import { emitBranch } from '../lib/realtime.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

const optional = (max: number) => z.string().trim().max(max).optional().nullable();
const mobileSchema = z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number');

const customerFields = {
  full_name: z.string().trim().min(2, 'Full name is required').max(120),
  mobile: mobileSchema,
  email: z.union([z.literal(''), z.string().trim().email()]).optional().nullable(),
  address: z.string().trim().min(3, 'Address is required').max(500),
  city: optional(80),
  pincode: z.union([z.literal(''), z.string().trim().regex(/^\d{6}$/, 'PIN code must be 6 digits')]).optional().nullable(),
  aadhaar: optional(20),
  pan: optional(20),
  kyc_status: z.enum(['pending', 'verified', 'rejected']).optional(),
  nominee_name: optional(120),
  nominee_mobile: optional(20),
  nominee_relation: optional(60),
  guarantor_name: optional(120),
  guarantor_mobile: optional(20),
  guarantor_address: optional(300),
  guarantor_relation: optional(60),
  notes: optional(1000),
  branchId: z.string().uuid().optional(),
};

const createSchema = z.object(customerFields);
const updateSchema = z.object(customerFields).partial();

function validateIdentity(aadhaar?: string | null, pan?: string | null) {
  const a = aadhaar ? normalizeAadhaar(aadhaar) : '';
  const p = pan ? normalizePan(pan) : '';
  if (a && !/^\d{12}$/.test(a)) throw badRequest('Aadhaar number must be 12 digits');
  if (p && !/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) throw badRequest('PAN must be in the format ABCDE1234F');
  return { aadhaar: a, pan: p };
}

function serializeCustomer(row: any) {
  return {
    id: row.id,
    customer_code: row.customer_code,
    branch_id: row.branch_id,
    branch_name: row.branch_name,
    full_name: row.full_name,
    mobile: row.mobile,
    email: row.email || '',
    address: row.address,
    city: row.city || '',
    pincode: row.pincode || '',
    has_photo: Boolean(row.photo_file),
    photo_url: row.photo_file ? `/api/customers/${row.id}/photo` : null,
    aadhaar_last4: row.aadhaar_last4 || '',
    aadhaar_masked: maskAadhaar(row.aadhaar_last4),
    pan_last4: row.pan_last4 || '',
    pan_masked: maskPan(row.pan_last4),
    kyc_status: row.kyc_status,
    nominee_name: row.nominee_name || '',
    nominee_mobile: row.nominee_mobile || '',
    nominee_relation: row.nominee_relation || '',
    guarantor_name: row.guarantor_name || '',
    guarantor_mobile: row.guarantor_mobile || '',
    guarantor_address: row.guarantor_address || '',
    guarantor_relation: row.guarantor_relation || '',
    notes: row.notes || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    loan_count: row.loan_count !== undefined ? Number(row.loan_count) : undefined,
    active_loan_count: row.active_loan_count !== undefined ? Number(row.active_loan_count) : undefined,
    total_outstanding: row.total_outstanding !== undefined ? num(row.total_outstanding) : undefined,
    document_count: row.document_count !== undefined ? Number(row.document_count) : undefined,
  };
}

async function getCustomerRow(id: string) {
  const r = await db.query<any>('SELECT * FROM customers WHERE id = $1', [id]);
  const row = r.rows[0];
  if (!row) throw notFound('Customer not found');
  return row;
}

function requireCustomerAccess(req: AuthedRequest, row: any) {
  assertBranchAccess(req, row.branch_id);
}

router.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const kyc = String(req.query.kyc || '').trim();
    const branchId = branchScope(req) || String(req.query.branchId || '').trim();
    const page = queryInt(req.query.page, 1, 1, 100000);
    const limit = queryInt(req.query.limit, 20, 1, 100);
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (q) {
      params.push(`%${q}%`);
      where.push(`(c.full_name ILIKE $${params.length} OR c.customer_code ILIKE $${params.length} OR c.mobile ILIKE $${params.length})`);
    }
    if (kyc && ['pending', 'verified', 'rejected'].includes(kyc)) {
      params.push(kyc);
      where.push(`c.kyc_status = $${params.length}`);
    }
    if (branchId) {
      params.push(branchId);
      where.push(`c.branch_id = $${params.length}`);
    }
    const whereSql = where.join(' AND ');
    const totalRes = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM customers c WHERE ${whereSql}`, params);
    const total = Number(totalRes.rows[0].c);
    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await db.query<any>(
      `SELECT c.*, b.name AS branch_name,
        (SELECT COUNT(*)::int FROM loans l WHERE l.customer_id = c.id) AS loan_count,
        (SELECT COUNT(*)::int FROM loans l WHERE l.customer_id = c.id AND l.status = 'active') AS active_loan_count,
        (SELECT COALESCE(SUM(l.outstanding_principal + l.outstanding_interest), 0) FROM loans l WHERE l.customer_id = c.id AND l.status = 'active') AS total_outstanding,
        (SELECT COUNT(*)::int FROM customer_documents d WHERE d.customer_id = c.id) AS document_count
       FROM customers c JOIN branches b ON b.id = c.branch_id
       WHERE ${whereSql}
       ORDER BY c.created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );
    res.json({ items: rows.rows.map(serializeCustomer), total, page, limit });
  })
);

router.post(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(createSchema, req.body);
    const { aadhaar, pan } = validateIdentity(body.aadhaar, body.pan);
    const actor = req.user!;
    const branchId = actor.role === 'agent' ? actor.branchId : body.branchId || actor.branchId;
    if (actor.role === 'agent' && body.branchId && body.branchId !== actor.branchId) throw forbidden('Agents can add customers only to their own branch');
    const branchExists = await db.query('SELECT id FROM branches WHERE id = $1', [branchId]);
    if (!branchExists.rows.length) throw badRequest('Selected branch does not exist');

    const result = await tx(async (t) => {
      const seq = await nextSequence(t, 'customer');
      const code = `CUS-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
      const id = newId();
      await t.query(
        `INSERT INTO customers (id, customer_code, branch_id, full_name, mobile, email, address, city, pincode,
           aadhaar_enc, aadhaar_last4, pan_enc, pan_last4, kyc_status, nominee_name, nominee_mobile, nominee_relation,
           guarantor_name, guarantor_mobile, guarantor_address, guarantor_relation, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
        [
          id, code, branchId, body.full_name, body.mobile, body.email || null, body.address, body.city || null, body.pincode || null,
          aadhaar ? encryptSensitive(aadhaar) : null, aadhaar ? aadhaar.slice(-4) : null,
          pan ? encryptSensitive(pan) : null, pan ? pan.slice(-4) : null,
          body.kyc_status || 'pending', body.nominee_name || null, body.nominee_mobile || null, body.nominee_relation || null,
          body.guarantor_name || null, body.guarantor_mobile || null, body.guarantor_address || null, body.guarantor_relation || null,
          body.notes || null, actor.id,
        ]
      );
      await writeAudit(t, actor, 'customer.created', 'customer', id, { customer_code: code, full_name: body.full_name }, clientIp(req));
      return id;
    });
    emitBranch('customer:changed', branchId, { id: result, action: 'created' });
    const row = await getCustomerRow(result);
    const branch = await db.query<{ name: string }>('SELECT name FROM branches WHERE id = $1', [row.branch_id]);
    res.status(201).json(serializeCustomer({ ...row, branch_name: branch.rows[0]?.name }));
  })
);

// Document download must be declared before parameter routes.
router.get(
  '/documents/:docId/download',
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await db.query<any>(
      `SELECT d.*, c.branch_id FROM customer_documents d JOIN customers c ON c.id = d.customer_id WHERE d.id = $1`,
      [req.params.docId]
    );
    const doc = r.rows[0];
    if (!doc) throw notFound('Document not found');
    assertBranchAccess(req, doc.branch_id);
    const filePath = path.join(UPLOAD_DIR, doc.stored_name);
    if (!fs.existsSync(filePath)) throw notFound('Document file is missing from storage');
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.file_name)}"; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const row = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, row);
    const [branch, loans, docs, payments, stats] = await Promise.all([
      db.query<{ name: string }>('SELECT name FROM branches WHERE id = $1', [row.branch_id]),
      db.query<any>(
        `SELECT l.*, vd.registration_number, vd.vehicle_type,
           (SELECT COUNT(*)::int FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE) AS overdue_count
         FROM loans l LEFT JOIN vehicle_details vd ON vd.loan_id = l.id
         WHERE l.customer_id = $1 ORDER BY l.created_at DESC`,
        [row.id]
      ),
      db.query<any>('SELECT id, doc_type, file_name, mime_type, size_bytes, loan_id, created_at FROM customer_documents WHERE customer_id = $1 ORDER BY created_at DESC', [row.id]),
      db.query<any>(
        `SELECT p.id, p.receipt_no, p.loan_id, l.loan_number, p.amount, p.principal_component, p.interest_component,
                p.method, p.paid_at, p.status, p.payment_type, u.name AS collected_by_name
         FROM payments p JOIN loans l ON l.id = p.loan_id LEFT JOIN users u ON u.id = p.collected_by
         WHERE p.customer_id = $1 ORDER BY p.paid_at DESC LIMIT 100`,
        [row.id]
      ),
      db.query<any>(
        `SELECT
           COALESCE(SUM(CASE WHEN loan_type='vehicle' THEN principal ELSE 0 END),0) AS vehicle_disbursed,
           COALESCE(SUM(CASE WHEN loan_type='personal' THEN principal ELSE 0 END),0) AS personal_disbursed,
           COALESCE(SUM(total_paid),0) AS total_repaid,
           COALESCE(SUM(CASE WHEN status='active' THEN outstanding_principal + outstanding_interest ELSE 0 END),0) AS outstanding
         FROM loans WHERE customer_id = $1`,
        [row.id]
      ),
    ]);
    res.json({
      ...serializeCustomer({ ...row, branch_name: branch.rows[0]?.name }),
      loans: loans.rows.map((l) => ({
        ...l,
        principal: num(l.principal), interest_rate: num(l.interest_rate), total_interest: num(l.total_interest),
        total_payable: num(l.total_payable), total_paid: num(l.total_paid), outstanding_principal: num(l.outstanding_principal),
        outstanding_interest: num(l.outstanding_interest), start_date: dayString(l.start_date), first_due_date: dayString(l.first_due_date),
        tenure_count: Number(l.tenure_count),
      })),
      documents: docs.rows.map((d) => ({ ...d, size_bytes: Number(d.size_bytes), download_url: `/api/customers/documents/${d.id}/download` })),
      payments: payments.rows.map((p) => ({
        ...p, amount: num(p.amount), principal_component: num(p.principal_component), interest_component: num(p.interest_component),
      })),
      stats: {
        vehicle_disbursed: num(stats.rows[0].vehicle_disbursed), personal_disbursed: num(stats.rows[0].personal_disbursed),
        total_repaid: num(stats.rows[0].total_repaid), outstanding: num(stats.rows[0].outstanding),
      },
    });
  })
);

router.put(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, existing);
    const body = parseBody(updateSchema, req.body);
    if (body.branchId && req.user!.role === 'agent' && body.branchId !== existing.branch_id) throw forbidden();
    if (body.branchId && req.user!.role !== 'agent') {
      const b = await db.query('SELECT id FROM branches WHERE id = $1', [body.branchId]);
      if (!b.rows.length) throw badRequest('Selected branch does not exist');
    }
    if (body.kyc_status && body.kyc_status !== existing.kyc_status && req.user!.role === 'agent') {
      throw forbidden('Only a manager or admin can change KYC verification status');
    }
    const identity = validateIdentity(body.aadhaar, body.pan);
    const newBranch = body.branchId && req.user!.role !== 'agent' ? body.branchId : existing.branch_id;

    const sets: string[] = [];
    const vals: unknown[] = [];
    const add = (col: string, value: unknown) => {
      vals.push(value);
      sets.push(`${col} = $${vals.length}`);
    };
    if (body.full_name !== undefined) add('full_name', body.full_name);
    if (body.mobile !== undefined) add('mobile', body.mobile);
    if (body.email !== undefined) add('email', body.email || null);
    if (body.address !== undefined) add('address', body.address);
    if (body.city !== undefined) add('city', body.city || null);
    if (body.pincode !== undefined) add('pincode', body.pincode || null);
    if (body.nominee_name !== undefined) add('nominee_name', body.nominee_name || null);
    if (body.nominee_mobile !== undefined) add('nominee_mobile', body.nominee_mobile || null);
    if (body.nominee_relation !== undefined) add('nominee_relation', body.nominee_relation || null);
    if (body.guarantor_name !== undefined) add('guarantor_name', body.guarantor_name || null);
    if (body.guarantor_mobile !== undefined) add('guarantor_mobile', body.guarantor_mobile || null);
    if (body.guarantor_address !== undefined) add('guarantor_address', body.guarantor_address || null);
    if (body.guarantor_relation !== undefined) add('guarantor_relation', body.guarantor_relation || null);
    if (body.notes !== undefined) add('notes', body.notes || null);
    if (body.kyc_status !== undefined) add('kyc_status', body.kyc_status);
    if (body.aadhaar) {
      add('aadhaar_enc', encryptSensitive(identity.aadhaar));
      add('aadhaar_last4', identity.aadhaar.slice(-4));
    }
    if (body.pan) {
      add('pan_enc', encryptSensitive(identity.pan));
      add('pan_last4', identity.pan.slice(-4));
    }
    if (newBranch !== existing.branch_id) add('branch_id', newBranch);
    if (!sets.length) throw badRequest('No fields to update');
    vals.push(existing.id);
    await tx(async (t) => {
      await t.query(`UPDATE customers SET ${sets.join(', ')}, updated_at = now() WHERE id = $${vals.length}`, vals);
      await writeAudit(t, req.user!, 'customer.updated', 'customer', existing.id, { fields: Object.keys(body).filter((k) => k !== 'aadhaar' && k !== 'pan') }, clientIp(req));
    });
    emitBranch('customer:changed', newBranch, { id: existing.id, action: 'updated' });
    const updated = await getCustomerRow(existing.id);
    const branch = await db.query<{ name: string }>('SELECT name FROM branches WHERE id = $1', [updated.branch_id]);
    res.json(serializeCustomer({ ...updated, branch_name: branch.rows[0]?.name }));
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can delete a customer');
    const existing = await getCustomerRow(String(req.params.id));
    const loanCount = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM loans WHERE customer_id = $1', [existing.id]);
    if (Number(loanCount.rows[0].c) > 0) throw new HttpError(409, 'This customer has loan records and cannot be deleted');
    const docs = await db.query<{ stored_name: string }>('SELECT stored_name FROM customer_documents WHERE customer_id = $1', [existing.id]);
    await tx(async (t) => {
      await t.query('DELETE FROM customer_documents WHERE customer_id = $1', [existing.id]);
      await t.query('DELETE FROM customers WHERE id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'customer.deleted', 'customer', existing.id, { customer_code: existing.customer_code, full_name: existing.full_name }, clientIp(req));
    });
    for (const d of docs.rows) {
      const p = path.join(UPLOAD_DIR, d.stored_name);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    if (existing.photo_file) {
      const p = path.join(UPLOAD_DIR, existing.photo_file);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    emitBranch('customer:changed', existing.branch_id, { id: existing.id, action: 'deleted' });
    res.json({ ok: true });
  })
);

const imageTypes: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
};
const docTypes: Record<string, string> = {
  ...imageTypes, 'application/pdf': '.pdf',
};

function saveUpload(file: Express.Multer.File, ext: string): string {
  const stored = `${crypto.randomUUID()}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), file.buffer);
  return stored;
}

router.post(
  '/:id/photo',
  upload.single('photo'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, existing);
    const file = req.file;
    if (!file) throw badRequest('Choose a photograph to upload');
    const ext = imageTypes[file.mimetype];
    if (!ext) throw badRequest('Photograph must be JPG, PNG or WebP');
    const stored = saveUpload(file, ext);
    await tx(async (t) => {
      await t.query('UPDATE customers SET photo_file = $1, updated_at = now() WHERE id = $2', [stored, existing.id]);
      await writeAudit(t, req.user!, 'customer.photo_uploaded', 'customer', existing.id, { size: file.size }, clientIp(req));
    });
    if (existing.photo_file && existing.photo_file !== stored) {
      const old = path.join(UPLOAD_DIR, existing.photo_file);
      if (fs.existsSync(old)) fs.unlinkSync(old);
    }
    emitBranch('customer:changed', existing.branch_id, { id: existing.id, action: 'photo' });
    res.status(201).json({ ok: true, photo_url: `/api/customers/${existing.id}/photo?v=${Date.now()}` });
  })
);

router.delete(
  '/:id/photo',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, existing);
    await tx(async (t) => {
      await t.query('UPDATE customers SET photo_file = NULL, updated_at = now() WHERE id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'customer.photo_removed', 'customer', existing.id, {}, clientIp(req));
    });
    if (existing.photo_file) {
      const p = path.join(UPLOAD_DIR, existing.photo_file);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    emitBranch('customer:changed', existing.branch_id, { id: existing.id, action: 'photo' });
    res.json({ ok: true });
  })
);

router.get(
  '/:id/photo',
  asyncHandler(async (req: AuthedRequest, res) => {
    const row = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, row);
    if (!row.photo_file) throw notFound('No photograph on file');
    const filePath = path.join(UPLOAD_DIR, row.photo_file);
    if (!fs.existsSync(filePath)) throw notFound('Photograph file is missing');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  })
);

const docMetaSchema = z.object({
  doc_type: z.string().trim().min(1).max(60),
  loanId: z.string().uuid().optional().nullable(),
});

router.post(
  '/:id/documents',
  upload.single('document'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, existing);
    const file = req.file;
    if (!file) throw badRequest('Choose a document to upload');
    const ext = docTypes[file.mimetype];
    if (!ext) throw badRequest('Document must be PDF, JPG, PNG or WebP');
    const meta = parseBody(docMetaSchema, { doc_type: req.body.doc_type, loanId: req.body.loanId || null });
    if (meta.loanId) {
      const loan = await db.query<any>('SELECT id, customer_id FROM loans WHERE id = $1', [meta.loanId]);
      if (!loan.rows.length || loan.rows[0].customer_id !== existing.id) throw badRequest('Selected loan does not belong to this customer');
    }
    const stored = saveUpload(file, ext);
    const id = newId();
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200) || `document${ext}`;
    await tx(async (t) => {
      await t.query(
        `INSERT INTO customer_documents (id, customer_id, loan_id, doc_type, file_name, stored_name, mime_type, size_bytes, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, existing.id, meta.loanId || null, meta.doc_type, originalName, stored, file.mimetype, file.size, req.user!.id]
      );
      await writeAudit(t, req.user!, 'document.uploaded', 'customer_document', id, { customer_id: existing.id, doc_type: meta.doc_type, file_name: originalName }, clientIp(req));
    });
    emitBranch('customer:changed', existing.branch_id, { id: existing.id, action: 'document' });
    res.status(201).json({ id, doc_type: meta.doc_type, file_name: originalName, mime_type: file.mimetype, size_bytes: file.size, loan_id: meta.loanId || null, download_url: `/api/customers/documents/${id}/download` });
  })
);

router.delete(
  '/:id/documents/:docId',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getCustomerRow(String(req.params.id));
    requireCustomerAccess(req, existing);
    const docRes = await db.query<any>('SELECT * FROM customer_documents WHERE id = $1 AND customer_id = $2', [req.params.docId, existing.id]);
    const doc = docRes.rows[0];
    if (!doc) throw notFound('Document not found');
    await tx(async (t) => {
      await t.query('DELETE FROM customer_documents WHERE id = $1', [doc.id]);
      await writeAudit(t, req.user!, 'document.deleted', 'customer_document', doc.id, { customer_id: existing.id, doc_type: doc.doc_type, file_name: doc.file_name }, clientIp(req));
    });
    const p = path.join(UPLOAD_DIR, doc.stored_name);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    emitBranch('customer:changed', existing.branch_id, { id: existing.id, action: 'document' });
    res.json({ ok: true });
  })
);

export default router;
