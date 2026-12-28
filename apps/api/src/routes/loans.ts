import { Router } from 'express';
import { z } from 'zod';
import { db, nextSequence, tx } from '../db.js';
import { asyncHandler, badRequest, dayString, forbidden, HttpError, newId, notFound, num, parseBody, queryInt, round2, today } from '../lib/util.js';
import { assertBranchAccess, branchScope, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { ACCOUNTS, cashAccount, postJournal } from '../lib/accounting.js';
import { calculateLoan, type Frequency, type InterestMethod } from '../lib/loan.js';
import { notifyUsers } from '../lib/notify.js';
import { emitBranch } from '../lib/realtime.js';
import { streamSettlementStatement } from '../lib/pdf.js';

const router = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Invalid date');
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

const vehicleSchema = z.object({
  registration_number: z.string().trim().min(4).max(24),
  vehicle_type: z.string().trim().min(2).max(40),
  make_model: optionalText(120),
  owner_name: z.string().trim().min(2).max(120),
  rc_number: optionalText(60),
  valuation: z.coerce.number().min(0).max(1_000_000_000),
  valuation_date: z.union([z.literal(''), dateSchema]).optional().nullable(),
  valuation_source: optionalText(120),
  insurance_expiry: z.union([z.literal(''), dateSchema]).optional().nullable(),
  notes: optionalText(500),
});

const loanSchema = z.object({
  customer_id: z.string().uuid(),
  loan_type: z.enum(['vehicle', 'personal']),
  principal: z.coerce.number().positive('Principal must be greater than zero').max(1_000_000_000),
  interest_rate: z.coerce.number().min(0, 'Interest rate cannot be negative').max(100, 'Interest rate cannot exceed 100% per year'),
  interest_method: z.enum(['reducing', 'flat']).default('reducing'),
  tenure_count: z.coerce.number().int().min(1).max(3600),
  payment_frequency: z.enum(['daily', 'weekly', 'monthly']),
  start_date: dateSchema,
  first_due_date: dateSchema,
  purpose: optionalText(300),
  disbursement_method: z.enum(['cash', 'bank']).default('cash'),
  vehicle: vehicleSchema.optional().nullable(),
});

function validateLoanDates(start: string, firstDue: string) {
  if (firstDue < start) throw badRequest('First due date cannot be before the loan start date');
}

function normalizeReg(v: string) {
  return v.toUpperCase().replace(/\s+/g, '');
}

function serializeLoan(row: any) {
  const out: any = {
    id: row.id,
    loan_number: row.loan_number,
    branch_id: row.branch_id,
    customer_id: row.customer_id,
    loan_type: row.loan_type,
    status: row.status,
    principal: num(row.principal),
    interest_rate: num(row.interest_rate),
    interest_method: row.interest_method,
    tenure_count: Number(row.tenure_count),
    payment_frequency: row.payment_frequency,
    start_date: dayString(row.start_date),
    first_due_date: dayString(row.first_due_date),
    total_interest: num(row.total_interest),
    total_payable: num(row.total_payable),
    total_paid: num(row.total_paid),
    outstanding_principal: num(row.outstanding_principal),
    outstanding_interest: num(row.outstanding_interest),
    outstanding_total: round2(num(row.outstanding_principal) + num(row.outstanding_interest)),
    purpose: row.purpose || '',
    disbursement_method: row.disbursement_method,
    approved_by: row.approved_by,
    approved_at: row.approved_at,
    approval_note: row.approval_note || '',
    closed_at: row.closed_at,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (row.customer_name !== undefined) out.customer_name = row.customer_name;
  if (row.customer_code !== undefined) out.customer_code = row.customer_code;
  if (row.customer_mobile !== undefined) out.customer_mobile = row.customer_mobile;
  if (row.branch_name !== undefined) out.branch_name = row.branch_name;
  if (row.creator_name !== undefined) out.creator_name = row.creator_name;
  if (row.registration_number !== undefined) out.registration_number = row.registration_number;
  if (row.vehicle_type !== undefined) out.vehicle_type = row.vehicle_type;
  if (row.rc_verified !== undefined) out.rc_verified = row.rc_verified;
  if (row.overdue_count !== undefined) out.overdue_count = Number(row.overdue_count);
  if (row.overdue_amount !== undefined) out.overdue_amount = num(row.overdue_amount);
  if (row.next_due_date !== undefined) out.next_due_date = row.next_due_date ? dayString(row.next_due_date) : null;
  return out;
}

function serializeVehicle(row: any) {
  if (!row) return null;
  return {
    ...row,
    valuation: num(row.valuation),
    valuation_date: row.valuation_date ? dayString(row.valuation_date) : null,
    insurance_expiry: row.insurance_expiry ? dayString(row.insurance_expiry) : null,
  };
}

async function getLoanRow(id: string) {
  const r = await db.query<any>('SELECT * FROM loans WHERE id = $1', [id]);
  if (!r.rows[0]) throw notFound('Loan not found');
  return r.rows[0];
}

async function getLoanDetail(id: string) {
  const row = await getLoanRow(id);
  const [customerRes, vehicleRes, scheduleRes, paymentsRes, branchRes] = await Promise.all([
    db.query<any>('SELECT id, customer_code, full_name, mobile, address, city, branch_id, kyc_status FROM customers WHERE id = $1', [row.customer_id]),
    db.query<any>('SELECT * FROM vehicle_details WHERE loan_id = $1', [id]),
    db.query<any>('SELECT * FROM loan_schedule WHERE loan_id = $1 ORDER BY installment_no', [id]),
    db.query<any>(
      `SELECT p.*, u.name AS collected_by_name, a.name AS agent_name
       FROM payments p LEFT JOIN users u ON u.id = p.collected_by LEFT JOIN users a ON a.id = p.agent_id
       WHERE p.loan_id = $1 ORDER BY p.paid_at DESC`,
      [id]
    ),
    db.query<any>('SELECT id, name, code FROM branches WHERE id = $1', [row.branch_id]),
  ]);
  const todayStr = today();
  const schedule = scheduleRes.rows.map((s) => {
    const principalPaid = num(s.principal_paid);
    const interestPaid = num(s.interest_paid);
    const totalDue = num(s.total_due);
    const balance = round2(totalDue - principalPaid - interestPaid);
    return {
      id: s.id,
      installment_no: Number(s.installment_no),
      due_date: dayString(s.due_date),
      principal_due: num(s.principal_due),
      interest_due: num(s.interest_due),
      total_due: totalDue,
      principal_paid: principalPaid,
      interest_paid: interestPaid,
      balance,
      status: s.status,
      is_overdue: s.status !== 'paid' && dayString(s.due_date) < todayStr,
    };
  });
  const overdue = schedule.filter((s: any) => s.is_overdue);
  const nextDue = schedule.find((s: any) => s.status !== 'paid');
  return {
    ...serializeLoan(row),
    customer: customerRes.rows[0],
    vehicle: serializeVehicle(vehicleRes.rows[0]),
    branch: branchRes.rows[0],
    schedule,
    payments: paymentsRes.rows.map((p) => ({
      id: p.id, receipt_no: p.receipt_no, amount: num(p.amount), principal_component: num(p.principal_component),
      interest_component: num(p.interest_component), method: p.method, reference: p.reference || '', paid_at: p.paid_at,
      payment_type: p.payment_type, status: p.status, collected_by: p.collected_by, collected_by_name: p.collected_by_name || '',
      agent_id: p.agent_id, agent_name: p.agent_name || '', notes: p.notes || '', reversal_reason: p.reversal_reason || '',
      reversed_at: p.reversed_at,
    })),
    overdue_count: overdue.length,
    overdue_amount: round2(overdue.reduce((s: number, x: any) => s + x.balance, 0)),
    next_due_date: nextDue?.due_date || null,
    next_due_amount: nextDue?.balance || 0,
    settlement_amount: round2(num(row.outstanding_principal) + num(row.outstanding_interest)),
  };
}

function requireLoanAccess(req: AuthedRequest, loan: any) {
  assertBranchAccess(req, loan.branch_id);
}

async function insertSchedule(t: any, loanId: string, schedule: ReturnType<typeof calculateLoan>['schedule']) {
  for (const s of schedule) {
    await t.query(
      `INSERT INTO loan_schedule (id, loan_id, installment_no, due_date, principal_due, interest_due, total_due)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [newId(), loanId, s.installment_no, s.due_date, s.principal_due.toFixed(2), s.interest_due.toFixed(2), s.total_due.toFixed(2)]
    );
  }
}

async function upsertVehicle(t: any, loanId: string, vehicle: z.infer<typeof vehicleSchema>) {
  await t.query(
    `INSERT INTO vehicle_details (loan_id, registration_number, vehicle_type, make_model, owner_name, rc_number, valuation, valuation_date, valuation_source, insurance_expiry, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (loan_id) DO UPDATE SET registration_number=EXCLUDED.registration_number, vehicle_type=EXCLUDED.vehicle_type,
       make_model=EXCLUDED.make_model, owner_name=EXCLUDED.owner_name, rc_number=EXCLUDED.rc_number, valuation=EXCLUDED.valuation,
       valuation_date=EXCLUDED.valuation_date, valuation_source=EXCLUDED.valuation_source, insurance_expiry=EXCLUDED.insurance_expiry, notes=EXCLUDED.notes`,
    [
      loanId, normalizeReg(vehicle.registration_number), vehicle.vehicle_type, vehicle.make_model || null, vehicle.owner_name,
      vehicle.rc_number || null, vehicle.valuation.toFixed(2), vehicle.valuation_date || null, vehicle.valuation_source || null,
      vehicle.insurance_expiry || null, vehicle.notes || null,
    ]
  );
}

router.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const type = String(req.query.loan_type || req.query.type || '').trim();
    const status = String(req.query.status || '').trim();
    const branchId = branchScope(req) || String(req.query.branchId || '').trim();
    const overdueOnly = String(req.query.overdue || '') === 'true';
    const page = queryInt(req.query.page, 1, 1, 100000);
    const limit = queryInt(req.query.limit, 20, 1, 100);
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (q) {
      params.push(`%${q}%`);
      where.push(`(l.loan_number ILIKE $${params.length} OR c.full_name ILIKE $${params.length} OR c.customer_code ILIKE $${params.length} OR c.mobile ILIKE $${params.length} OR vd.registration_number ILIKE $${params.length})`);
    }
    if (type && ['vehicle', 'personal'].includes(type)) {
      params.push(type);
      where.push(`l.loan_type = $${params.length}`);
    }
    if (status && ['pending', 'active', 'closed', 'settled', 'rejected'].includes(status)) {
      params.push(status);
      where.push(`l.status = $${params.length}`);
    }
    if (branchId) {
      params.push(branchId);
      where.push(`l.branch_id = $${params.length}`);
    }
    if (overdueOnly) where.push(`EXISTS (SELECT 1 FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE)`);
    const whereSql = where.join(' AND ');
    const baseFrom = `FROM loans l JOIN customers c ON c.id = l.customer_id JOIN branches b ON b.id = l.branch_id
      LEFT JOIN vehicle_details vd ON vd.loan_id = l.id LEFT JOIN users cu ON cu.id = l.created_by`;
    const countRes = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c ${baseFrom} WHERE ${whereSql}`, params);
    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await db.query<any>(
      `SELECT l.*, c.full_name AS customer_name, c.customer_code, c.mobile AS customer_mobile, b.name AS branch_name,
              cu.name AS creator_name, vd.registration_number, vd.vehicle_type, vd.rc_verified,
              (SELECT COUNT(*)::int FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE) AS overdue_count,
              (SELECT COALESCE(SUM(s.total_due - s.principal_paid - s.interest_paid),0) FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE) AS overdue_amount,
              (SELECT MIN(s.due_date) FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid') AS next_due_date
       ${baseFrom} WHERE ${whereSql}
       ORDER BY CASE l.status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, l.created_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );
    res.json({ items: rows.rows.map(serializeLoan), total: Number(countRes.rows[0].c), page, limit });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const loan = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, loan);
    res.json(await getLoanDetail(loan.id));
  })
);

router.get(
  '/:id/settlement',
  asyncHandler(async (req: AuthedRequest, res) => {
    const loan = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, loan);
    const detail = await getLoanDetail(loan.id);
    streamSettlementStatement(res, detail);
  })
);

router.post(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(loanSchema, req.body);
    validateLoanDates(body.start_date, body.first_due_date);
    if (body.loan_type === 'vehicle' && !body.vehicle) throw badRequest('Vehicle details are required for a vehicle RC loan');
    const custRes = await db.query<any>('SELECT * FROM customers WHERE id = $1', [body.customer_id]);
    const customer = custRes.rows[0];
    if (!customer) throw badRequest('Selected customer does not exist');
    if (req.user!.role === 'agent' && customer.branch_id !== req.user!.branchId) throw forbidden('This customer belongs to another branch');
    let calc;
    try {
      calc = calculateLoan(body.principal, body.interest_rate, body.tenure_count, body.payment_frequency as Frequency, body.first_due_date, body.interest_method as InterestMethod);
    } catch (err) {
      throw badRequest((err as Error).message);
    }
    const actor = req.user!;
    const id = newId();
    const branchId = customer.branch_id;
    const loanNumber = await tx(async (t) => {
      const seq = await nextSequence(t, body.loan_type === 'vehicle' ? 'loan_vehicle' : 'loan_personal');
      const number = `${body.loan_type === 'vehicle' ? 'VH' : 'PL'}-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
      await t.query(
        `INSERT INTO loans (id, loan_number, branch_id, customer_id, loan_type, status, principal, interest_rate, interest_method,
           tenure_count, payment_frequency, start_date, first_due_date, total_interest, total_payable, outstanding_principal,
           outstanding_interest, purpose, disbursement_method, created_by)
         VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8,$9,$10,$11,$12,$13,$14,$6,$13,$15,$16,$17)`,
        [
          id, number, branchId, customer.id, body.loan_type, round2(body.principal).toFixed(2), body.interest_rate, body.interest_method,
          body.tenure_count, body.payment_frequency, body.start_date, body.first_due_date, calc.totalInterest.toFixed(2),
          calc.totalPayable.toFixed(2), body.purpose || null, body.disbursement_method, actor.id,
        ]
      );
      await insertSchedule(t, id, calc.schedule);
      if (body.loan_type === 'vehicle' && body.vehicle) await upsertVehicle(t, id, body.vehicle);
      await writeAudit(t, actor, 'loan.created', 'loan', id, { loan_number: number, loan_type: body.loan_type, principal: round2(body.principal), customer_id: customer.id }, clientIp(req));
      return number;
    });
    emitBranch('loan:changed', branchId, { id, action: 'created' });
    res.status(201).json(await getLoanDetail(id));
  })
);

router.put(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existing = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, existing);
    if (existing.status !== 'pending') throw new HttpError(409, 'Only pending loan applications can be edited');
    const body = parseBody(loanSchema, req.body);
    if (body.customer_id !== existing.customer_id) throw badRequest('Customer cannot be changed on an existing application');
    validateLoanDates(body.start_date, body.first_due_date);
    if (body.loan_type === 'vehicle' && !body.vehicle) throw badRequest('Vehicle details are required for a vehicle RC loan');
    let calc;
    try {
      calc = calculateLoan(body.principal, body.interest_rate, body.tenure_count, body.payment_frequency as Frequency, body.first_due_date, body.interest_method as InterestMethod);
    } catch (err) {
      throw badRequest((err as Error).message);
    }
    await tx(async (t) => {
      await t.query(
        `UPDATE loans SET loan_type=$1, principal=$2, interest_rate=$3, interest_method=$4, tenure_count=$5, payment_frequency=$6,
           start_date=$7, first_due_date=$8, total_interest=$9, total_payable=$10, outstanding_principal=$2, outstanding_interest=$9,
           purpose=$11, disbursement_method=$12, updated_at=now() WHERE id=$13`,
        [body.loan_type, round2(body.principal).toFixed(2), body.interest_rate, body.interest_method, body.tenure_count, body.payment_frequency,
          body.start_date, body.first_due_date, calc.totalInterest.toFixed(2), calc.totalPayable.toFixed(2), body.purpose || null, body.disbursement_method, existing.id]
      );
      await t.query('DELETE FROM loan_schedule WHERE loan_id = $1', [existing.id]);
      await insertSchedule(t, existing.id, calc.schedule);
      if (body.loan_type === 'vehicle' && body.vehicle) await upsertVehicle(t, existing.id, body.vehicle);
      else await t.query('DELETE FROM vehicle_details WHERE loan_id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'loan.updated', 'loan', existing.id, { loan_number: existing.loan_number, principal: round2(body.principal) }, clientIp(req));
    });
    emitBranch('loan:changed', existing.branch_id, { id: existing.id, action: 'updated' });
    res.json(await getLoanDetail(existing.id));
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can delete a loan application');
    const existing = await getLoanRow(String(req.params.id));
    if (!['pending', 'rejected'].includes(existing.status)) throw new HttpError(409, 'Only pending or rejected loans can be deleted');
    await tx(async (t) => {
      await t.query('DELETE FROM customer_documents WHERE loan_id = $1', [existing.id]);
      await t.query('DELETE FROM loans WHERE id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'loan.deleted', 'loan', existing.id, { loan_number: existing.loan_number }, clientIp(req));
    });
    emitBranch('loan:changed', existing.branch_id, { id: existing.id, action: 'deleted' });
    res.json({ ok: true });
  })
);

router.post(
  '/:id/approve',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['admin', 'manager'].includes(req.user!.role)) throw forbidden('Only a manager or admin can approve a loan');
    const body = parseBody(z.object({ note: z.string().trim().max(500).optional().nullable() }), req.body || {});
    const existing = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, existing);
    if (existing.status !== 'pending') throw new HttpError(409, `Loan is already ${existing.status}`);
    const principal = num(existing.principal);
    await tx(async (t) => {
      await t.query(
        `UPDATE loans SET status='active', approved_by=$1, approved_at=now(), approval_note=$2, updated_at=now() WHERE id=$3`,
        [req.user!.id, body.note || null, existing.id]
      );
      await postJournal(t, {
        branchId: existing.branch_id,
        entryDate: dayString(existing.start_date),
        description: `Loan disbursed ${existing.loan_number}`,
        referenceType: 'loan_disbursement',
        referenceId: existing.id,
        createdBy: req.user!.id,
        lines: [
          { accountName: ACCOUNTS.LOANS, accountType: 'asset', debit: principal, customerId: existing.customer_id, loanId: existing.id },
          { accountName: cashAccount(existing.disbursement_method), accountType: 'asset', credit: principal },
        ],
      });
      await writeAudit(t, req.user!, 'loan.approved', 'loan', existing.id, { loan_number: existing.loan_number, principal, disbursement_method: existing.disbursement_method }, clientIp(req));
      if (existing.created_by && existing.created_by !== req.user!.id) {
        await notifyUsers(t, {
          userIds: [existing.created_by], customerId: existing.customer_id, type: 'info',
          title: 'Loan approved and disbursed',
          message: `${existing.loan_number} for ₹${principal.toLocaleString('en-IN')} is now active.`,
          dedupeBase: `loan-approved:${existing.id}`,
        });
      }
    });
    emitBranch('loan:changed', existing.branch_id, { id: existing.id, action: 'approved' });
    res.json(await getLoanDetail(existing.id));
  })
);

router.post(
  '/:id/reject',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['admin', 'manager'].includes(req.user!.role)) throw forbidden('Only a manager or admin can reject a loan');
    const body = parseBody(z.object({ note: z.string().trim().min(2, 'Give a reason for rejection').max(500) }), req.body);
    const existing = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, existing);
    if (existing.status !== 'pending') throw new HttpError(409, `Loan is already ${existing.status}`);
    await tx(async (t) => {
      await t.query(`UPDATE loans SET status='rejected', approved_by=$1, approved_at=now(), approval_note=$2, updated_at=now() WHERE id=$3`, [req.user!.id, body.note, existing.id]);
      await writeAudit(t, req.user!, 'loan.rejected', 'loan', existing.id, { loan_number: existing.loan_number, note: body.note }, clientIp(req));
    });
    emitBranch('loan:changed', existing.branch_id, { id: existing.id, action: 'rejected' });
    res.json(await getLoanDetail(existing.id));
  })
);

router.post(
  '/:id/verify-rc',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['admin', 'manager'].includes(req.user!.role)) throw forbidden('Only a manager or admin can verify RC details');
    const body = parseBody(z.object({ verified: z.boolean(), note: z.string().trim().max(500).optional().nullable() }), req.body);
    const existing = await getLoanRow(String(req.params.id));
    requireLoanAccess(req, existing);
    if (existing.loan_type !== 'vehicle') throw badRequest('RC verification applies only to vehicle loans');
    const v = await db.query<any>('SELECT loan_id FROM vehicle_details WHERE loan_id = $1', [existing.id]);
    if (!v.rows.length) throw notFound('Vehicle details not found');
    await tx(async (t) => {
      await t.query(
        `UPDATE vehicle_details SET rc_verified=$1, rc_verified_at=now(), rc_verified_by=$2, notes=COALESCE($3, notes) WHERE loan_id=$4`,
        [body.verified, req.user!.id, body.note || null, existing.id]
      );
      await writeAudit(t, req.user!, body.verified ? 'vehicle.rc_verified' : 'vehicle.rc_unverified', 'loan', existing.id, { loan_number: existing.loan_number, note: body.note || '' }, clientIp(req));
    });
    emitBranch('loan:changed', existing.branch_id, { id: existing.id, action: 'rc_verified' });
    res.json(await getLoanDetail(existing.id));
  })
);

export default router;
