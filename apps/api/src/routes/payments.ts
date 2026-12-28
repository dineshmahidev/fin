import { Router } from 'express';
import { z } from 'zod';
import { db, nextSequence, tx, type Queryable } from '../db.js';
import { asyncHandler, badRequest, dayString, forbidden, HttpError, newId, notFound, num, parseBody, queryInt, round2, today } from '../lib/util.js';
import { assertBranchAccess, branchScope, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { ACCOUNTS, cashAccount, postJournal } from '../lib/accounting.js';
import { notifyUsers } from '../lib/notify.js';
import { emitBranch, emitUser } from '../lib/realtime.js';
import { streamReceipt } from '../lib/pdf.js';

const router = Router();

function serializePayment(p: any) {
  return {
    id: p.id,
    receipt_no: p.receipt_no,
    loan_id: p.loan_id,
    loan_number: p.loan_number,
    loan_type: p.loan_type,
    customer_id: p.customer_id,
    customer_name: p.customer_name,
    customer_code: p.customer_code,
    branch_id: p.branch_id,
    amount: num(p.amount),
    principal_component: num(p.principal_component),
    interest_component: num(p.interest_component),
    method: p.method,
    reference: p.reference || '',
    paid_at: p.paid_at,
    payment_type: p.payment_type,
    status: p.status,
    collected_by: p.collected_by,
    collected_by_name: p.collected_by_name || '',
    agent_id: p.agent_id,
    agent_name: p.agent_name || '',
    notes: p.notes || '',
    reversal_reason: p.reversal_reason || '',
    reversed_at: p.reversed_at,
    created_at: p.created_at,
    pending_reversal_id: p.pending_reversal_id || null,
  };
}

const PAYMENT_SELECT = `
  SELECT p.*, l.loan_number, l.loan_type, c.full_name AS customer_name, c.customer_code,
         cu.name AS collected_by_name, ag.name AS agent_name,
         (SELECT r.id FROM payment_reversals r WHERE r.payment_id = p.id AND r.status = 'pending' ORDER BY r.created_at DESC LIMIT 1) AS pending_reversal_id
  FROM payments p
  JOIN loans l ON l.id = p.loan_id
  JOIN customers c ON c.id = p.customer_id
  LEFT JOIN users cu ON cu.id = p.collected_by
  LEFT JOIN users ag ON ag.id = p.agent_id
`;

async function getPaymentFull(id: string, q: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } = db) {
  const r = await q.query(`${PAYMENT_SELECT} WHERE p.id = $1`, [id]);
  if (!r.rows[0]) throw notFound('Payment not found');
  return serializePayment(r.rows[0]);
}

router.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const method = String(req.query.method || '').trim();
    const status = String(req.query.status || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const loanId = String(req.query.loanId || '').trim();
    const agentId = String(req.query.agentId || '').trim();
    const branchId = branchScope(req) || String(req.query.branchId || '').trim();
    const page = queryInt(req.query.page, 1, 1, 100000);
    const limit = queryInt(req.query.limit, 20, 1, 100);
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (req.user!.role === 'agent') {
      params.push(req.user!.id);
      where.push(`(p.collected_by = $${params.length} OR p.agent_id = $${params.length})`);
    }
    if (q) {
      params.push(`%${q}%`);
      where.push(`(p.receipt_no ILIKE $${params.length} OR l.loan_number ILIKE $${params.length} OR c.full_name ILIKE $${params.length} OR c.customer_code ILIKE $${params.length})`);
    }
    if (method && ['cash', 'bank', 'upi', 'cheque'].includes(method)) {
      params.push(method);
      where.push(`p.method = $${params.length}`);
    }
    if (status && ['posted', 'reversed'].includes(status)) {
      params.push(status);
      where.push(`p.status = $${params.length}`);
    }
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      params.push(from);
      where.push(`p.paid_at::date >= $${params.length}::date`);
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      params.push(to);
      where.push(`p.paid_at::date <= $${params.length}::date`);
    }
    if (loanId) {
      params.push(loanId);
      where.push(`p.loan_id = $${params.length}`);
    }
    if (agentId && req.user!.role !== 'agent') {
      params.push(agentId);
      where.push(`p.agent_id = $${params.length}`);
    }
    if (branchId) {
      params.push(branchId);
      where.push(`p.branch_id = $${params.length}`);
    }
    const whereSql = where.join(' AND ');
    const countRes = await db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM payments p JOIN loans l ON l.id=p.loan_id JOIN customers c ON c.id=p.customer_id WHERE ${whereSql}`,
      params
    );
    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await db.query<any>(
      `${PAYMENT_SELECT} WHERE ${whereSql} ORDER BY p.paid_at DESC, p.created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );
    res.json({ items: rows.rows.map(serializePayment), total: Number(countRes.rows[0].c), page, limit });
  })
);

const paymentSchema = z.object({
  loan_id: z.string().uuid(),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(1_000_000_000),
  method: z.enum(['cash', 'bank', 'upi', 'cheque']),
  reference: z.string().trim().max(100).optional().nullable(),
  paid_at: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().nullable(),
  payment_type: z.enum(['regular', 'settlement']).default('regular'),
  agent_id: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

router.post(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(paymentSchema, req.body);
    const actor = req.user!;
    const paidDate = body.paid_at || today();
    if (Number.isNaN(Date.parse(`${paidDate}T00:00:00Z`))) throw badRequest('Payment date is not valid');
    if (paidDate > today()) throw badRequest('Payment date cannot be in the future');
    const paidAt = paidDate === today() ? new Date() : new Date(`${paidDate}T12:00:00+05:30`);
    const amount = round2(body.amount);

    const result = await tx(async (t) => {
      const loanRes = await t.query<any>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [body.loan_id]);
      const loan = loanRes.rows[0];
      if (!loan) throw notFound('Loan not found');
      assertBranchAccess(req, loan.branch_id);
      if (loan.status !== 'active') throw new HttpError(409, `This loan is ${loan.status} and cannot accept payments`);

      let agentId = actor.id;
      if (actor.role !== 'agent' && body.agent_id) {
        const ag = await t.query<any>("SELECT id FROM users WHERE id = $1 AND is_active = true", [body.agent_id]);
        if (!ag.rows.length) throw badRequest('Selected collection agent is not active');
        agentId = body.agent_id;
      }

      const outstandingBefore = round2(num(loan.outstanding_principal) + num(loan.outstanding_interest));
      if (amount > outstandingBefore + 0.005) throw badRequest(`Amount exceeds the total outstanding of ₹${outstandingBefore.toFixed(2)}`);
      if (body.payment_type === 'settlement' && Math.abs(amount - outstandingBefore) > 0.01) {
        throw badRequest(`A final settlement must equal the full outstanding amount of ₹${outstandingBefore.toFixed(2)}`);
      }

      const scheduleRes = await t.query<any>(
        `SELECT * FROM loan_schedule WHERE loan_id = $1 AND status <> 'paid' ORDER BY installment_no FOR UPDATE`,
        [loan.id]
      );
      let remaining = amount;
      let principalComponent = 0;
      let interestComponent = 0;
      const allocations: { scheduleId: string; principal: number; interest: number }[] = [];

      for (const s of scheduleRes.rows) {
        if (remaining <= 0.004) break;
        const remInterest = Math.max(0, round2(num(s.interest_due) - num(s.interest_paid)));
        const remPrincipal = Math.max(0, round2(num(s.principal_due) - num(s.principal_paid)));
        const payInterest = Math.min(remaining, remInterest);
        remaining = round2(remaining - payInterest);
        const payPrincipal = Math.min(remaining, remPrincipal);
        remaining = round2(remaining - payPrincipal);
        if (payInterest <= 0 && payPrincipal <= 0) continue;

        const newInterestPaid = round2(num(s.interest_paid) + payInterest);
        const newPrincipalPaid = round2(num(s.principal_paid) + payPrincipal);
        const balance = round2(num(s.total_due) - newInterestPaid - newPrincipalPaid);
        const status = balance <= 0.005 ? 'paid' : 'partial';
        await t.query(
          'UPDATE loan_schedule SET interest_paid = $1, principal_paid = $2, status = $3 WHERE id = $4',
          [newInterestPaid.toFixed(2), newPrincipalPaid.toFixed(2), status, s.id]
        );
        principalComponent = round2(principalComponent + payPrincipal);
        interestComponent = round2(interestComponent + payInterest);
        allocations.push({ scheduleId: s.id, principal: round2(payPrincipal), interest: round2(payInterest) });
      }
      if (remaining > 0.01) throw badRequest('Payment could not be allocated fully. Check the outstanding balance and try again.');

      const totalsRes = await t.query<any>(
        `SELECT COALESCE(SUM(principal_paid),0) AS pp, COALESCE(SUM(interest_paid),0) AS ip FROM loan_schedule WHERE loan_id = $1`,
        [loan.id]
      );
      const totalPrincipalPaid = round2(num(totalsRes.rows[0].pp));
      const totalInterestPaid = round2(num(totalsRes.rows[0].ip));
      const newOutstandingPrincipal = Math.max(0, round2(num(loan.principal) - totalPrincipalPaid));
      const newOutstandingInterest = Math.max(0, round2(num(loan.total_interest) - totalInterestPaid));
      const newTotalPaid = round2(totalPrincipalPaid + totalInterestPaid);
      const cleared = newOutstandingPrincipal + newOutstandingInterest <= 0.005;
      const newStatus = cleared ? (body.payment_type === 'settlement' ? 'settled' : 'closed') : 'active';
      await t.query(
        `UPDATE loans SET total_paid=$1, outstanding_principal=$2, outstanding_interest=$3, status=$4,
           closed_at = CASE WHEN $5 = true THEN now() ELSE NULL END, updated_at=now() WHERE id=$6`,
        [newTotalPaid.toFixed(2), newOutstandingPrincipal.toFixed(2), newOutstandingInterest.toFixed(2), newStatus, cleared, loan.id]
      );

      const seq = await nextSequence(t, `receipt:${today().replace(/-/g, '')}`);
      const receiptNo = `RCPT-${today().replace(/-/g, '')}-${String(seq).padStart(5, '0')}`;
      const paymentId = newId();
      await t.query(
        `INSERT INTO payments (id, receipt_no, loan_id, customer_id, branch_id, amount, principal_component, interest_component,
           method, reference, paid_at, payment_type, status, collected_by, agent_id, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'posted',$13,$14,$15)`,
        [
          paymentId, receiptNo, loan.id, loan.customer_id, loan.branch_id, amount.toFixed(2), principalComponent.toFixed(2),
          interestComponent.toFixed(2), body.method, body.reference || null, paidAt, body.payment_type, actor.id, agentId, body.notes || null,
        ]
      );
      for (const a of allocations) {
        await t.query(
          'INSERT INTO payment_allocations (id, payment_id, schedule_id, principal_paid, interest_paid) VALUES ($1,$2,$3,$4,$5)',
          [newId(), paymentId, a.scheduleId, a.principal.toFixed(2), a.interest.toFixed(2)]
        );
      }
      await postJournal(t, {
        branchId: loan.branch_id,
        entryDate: paidDate,
        description: `Payment received ${receiptNo} for ${loan.loan_number}`,
        referenceType: 'payment',
        referenceId: paymentId,
        createdBy: actor.id,
        lines: [
          { accountName: cashAccount(body.method), accountType: 'asset', debit: amount },
          { accountName: ACCOUNTS.LOANS, accountType: 'asset', credit: principalComponent, customerId: loan.customer_id, loanId: loan.id },
          { accountName: ACCOUNTS.INTEREST_INCOME, accountType: 'income', credit: interestComponent, customerId: loan.customer_id, loanId: loan.id },
        ],
      });
      await writeAudit(t, actor, 'payment.recorded', 'payment', paymentId, {
        receipt_no: receiptNo, loan_number: loan.loan_number, amount, method: body.method,
        principal_component: principalComponent, interest_component: interestComponent, payment_type: body.payment_type, agent_id: agentId,
      }, clientIp(req));
      await notifyUsers(t, {
        roles: ['admin', 'manager'], userIds: [agentId], customerId: loan.customer_id, type: 'payment',
        title: 'Payment received',
        message: `Receipt ${receiptNo}: ₹${amount.toLocaleString('en-IN')} received for ${loan.loan_number}. Principal ₹${principalComponent.toLocaleString('en-IN')}, interest ₹${interestComponent.toLocaleString('en-IN')}.`,
        dedupeBase: `payment:${paymentId}`,
      });
      return { paymentId, branchId: loan.branch_id, status: newStatus, receiptNo };
    });

    const payment = await getPaymentFull(result.paymentId);
    emitBranch('payment:changed', result.branchId, { id: result.paymentId, action: 'created', loan_id: body.loan_id, status: result.status });
    emitBranch('notification:changed', result.branchId, {});
    res.status(201).json({
      payment,
      loan: { id: body.loan_id, status: result.status },
      receipt_url: `/api/payments/${result.paymentId}/receipt`,
      message: `Payment recorded. Receipt ${result.receiptNo} is ready.`,
    });
  })
);

router.get(
  '/reversals',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['admin', 'manager'].includes(req.user!.role)) throw forbidden('Only managers and admins can view reversal requests');
    const status = String(req.query.status || '').trim();
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      params.push(status);
      where.push(`r.status = $${params.length}`);
    }
    const branchId = String(req.query.branchId || '').trim();
    if (branchId) {
      params.push(branchId);
      where.push(`p.branch_id = $${params.length}`);
    }
    const rows = await db.query<any>(
      `SELECT r.*, p.receipt_no, p.amount, p.loan_id, p.method, p.paid_at, l.loan_number, c.full_name AS customer_name,
              ru.name AS requested_by_name, vu.name AS reviewed_by_name
       FROM payment_reversals r
       JOIN payments p ON p.id = r.payment_id
       JOIN loans l ON l.id = p.loan_id
       JOIN customers c ON c.id = p.customer_id
       LEFT JOIN users ru ON ru.id = r.requested_by
       LEFT JOIN users vu ON vu.id = r.reviewed_by
       WHERE ${where.join(' AND ')} ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 200`,
      params
    );
    res.json({
      items: rows.rows.map((r) => ({
        ...r, amount: num(r.amount),
      })),
    });
  })
);

async function reversePaymentInTx(
  t: Queryable,
  payment: any,
  actor: { id: string; name: string; role: string; branchId: string },
  reason: string,
  req: AuthedRequest
) {
  const allocs = await t.query<any>('SELECT * FROM payment_allocations WHERE payment_id = $1', [payment.id]);
  for (const a of allocs.rows) {
    const sres = await t.query<any>('SELECT * FROM loan_schedule WHERE id = $1 FOR UPDATE', [a.schedule_id]);
    const s = sres.rows[0];
    if (!s) continue;
    const newInterestPaid = Math.max(0, round2(num(s.interest_paid) - num(a.interest_paid)));
    const newPrincipalPaid = Math.max(0, round2(num(s.principal_paid) - num(a.principal_paid)));
    const balance = round2(num(s.total_due) - newInterestPaid - newPrincipalPaid);
    const status = balance <= 0.005 ? 'paid' : newInterestPaid + newPrincipalPaid > 0.005 ? 'partial' : 'pending';
    await t.query('UPDATE loan_schedule SET interest_paid=$1, principal_paid=$2, status=$3 WHERE id=$4', [
      newInterestPaid.toFixed(2), newPrincipalPaid.toFixed(2), status, s.id,
    ]);
  }
  const loanRes = await t.query<any>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [payment.loan_id]);
  const loan = loanRes.rows[0];
  const totals = await t.query<any>(
    'SELECT COALESCE(SUM(principal_paid),0) AS pp, COALESCE(SUM(interest_paid),0) AS ip FROM loan_schedule WHERE loan_id = $1',
    [loan.id]
  );
  const pp = round2(num(totals.rows[0].pp));
  const ip = round2(num(totals.rows[0].ip));
  const newOp = Math.max(0, round2(num(loan.principal) - pp));
  const newOi = Math.max(0, round2(num(loan.total_interest) - ip));
  await t.query(
    `UPDATE loans SET total_paid=$1, outstanding_principal=$2, outstanding_interest=$3, status='active', closed_at=NULL, updated_at=now() WHERE id=$4`,
    [round2(pp + ip).toFixed(2), newOp.toFixed(2), newOi.toFixed(2), loan.id]
  );
  const principalComponent = num(payment.principal_component);
  const interestComponent = num(payment.interest_component);
  const amount = num(payment.amount);
  await postJournal(t, {
    branchId: payment.branch_id,
    description: `Payment reversed ${payment.receipt_no} for ${loan.loan_number}`,
    referenceType: 'payment_reversal',
    referenceId: payment.id,
    createdBy: actor.id,
    lines: [
      { accountName: ACCOUNTS.LOANS, accountType: 'asset', debit: principalComponent, customerId: payment.customer_id, loanId: loan.id },
      { accountName: ACCOUNTS.INTEREST_INCOME, accountType: 'income', debit: interestComponent, customerId: payment.customer_id, loanId: loan.id },
      { accountName: cashAccount(payment.method), accountType: 'asset', credit: amount },
    ],
  });
  await t.query(
    `UPDATE payments SET status='reversed', reversed_by=$1, reversed_at=now(), reversal_reason=$2 WHERE id=$3`,
    [actor.id, reason, payment.id]
  );
  await writeAudit(t, actor, 'payment.reversed', 'payment', payment.id, {
    receipt_no: payment.receipt_no, loan_number: loan.loan_number, amount, reason, agent_id: payment.agent_id,
  }, clientIp(req));
  await notifyUsers(t, {
    roles: ['admin', 'manager'], userIds: [payment.agent_id, payment.collected_by].filter(Boolean), customerId: payment.customer_id, type: 'alert',
    title: 'Payment reversed',
    message: `Receipt ${payment.receipt_no} for ₹${amount.toLocaleString('en-IN')} was reversed. Reason: ${reason}`,
    dedupeBase: `payment-reversed:${payment.id}`,
  });
}

router.post(
  '/:id/reverse',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['admin', 'manager'].includes(req.user!.role)) throw forbidden('Only a manager or admin can reverse a payment');
    const body = parseBody(z.object({ reason: z.string().trim().min(5, 'Give a clear reason (at least 5 characters)').max(500) }), req.body);
    const actor = req.user!;
    const result = await tx(async (t) => {
      const paymentRes = await t.query<any>('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [req.params.id]);
      const payment = paymentRes.rows[0];
      if (!payment) throw notFound('Payment not found');
      assertBranchAccess(req, payment.branch_id);
      if (payment.status === 'reversed') throw new HttpError(409, 'This payment is already reversed');
      const pending = await t.query<any>("SELECT id FROM payment_reversals WHERE payment_id = $1 AND status = 'pending'", [payment.id]);
      if (pending.rows.length) throw new HttpError(409, 'A reversal request is already waiting for admin approval');

      if (actor.role === 'admin') {
        await reversePaymentInTx(t, payment, actor, body.reason, req);
        return { status: 'reversed' as const, paymentId: payment.id, branchId: payment.branch_id };
      }
      const requestId = newId();
      await t.query(
        'INSERT INTO payment_reversals (id, payment_id, requested_by, reason) VALUES ($1,$2,$3,$4)',
        [requestId, payment.id, actor.id, body.reason]
      );
      await writeAudit(t, actor, 'payment.reversal_requested', 'payment', payment.id, { receipt_no: payment.receipt_no, amount: num(payment.amount), reason: body.reason, request_id: requestId }, clientIp(req));
      await notifyUsers(t, {
        roles: ['admin'], customerId: payment.customer_id, type: 'alert',
        title: 'Payment reversal needs approval',
        message: `${actor.name} requested reversal of receipt ${payment.receipt_no} (₹${num(payment.amount).toLocaleString('en-IN')}). Reason: ${body.reason}`,
        dedupeBase: `reversal-requested:${requestId}`,
      });
      return { status: 'pending' as const, paymentId: payment.id, branchId: payment.branch_id, requestId };
    });
    emitBranch('payment:changed', result.branchId, { id: result.paymentId, action: result.status === 'reversed' ? 'reversed' : 'reversal_requested' });
    emitBranch('notification:changed', result.branchId, {});
    if (result.status === 'reversed') {
      res.json({ status: 'reversed', payment: await getPaymentFull(result.paymentId), message: 'Payment reversed and ledger restored.' });
    } else {
      res.status(202).json({ status: 'pending', request_id: result.requestId, message: 'Reversal request sent to an admin for approval.' });
    }
  })
);

router.post(
  '/reversals/:id/approve',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can approve a payment reversal');
    const body = parseBody(z.object({ note: z.string().trim().max(500).optional().nullable() }), req.body || {});
    const actor = req.user!;
    const result = await tx(async (t) => {
      const rres = await t.query<any>('SELECT * FROM payment_reversals WHERE id = $1 FOR UPDATE', [req.params.id]);
      const request = rres.rows[0];
      if (!request) throw notFound('Reversal request not found');
      if (request.status !== 'pending') throw new HttpError(409, `This request is already ${request.status}`);
      const paymentRes = await t.query<any>('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [request.payment_id]);
      const payment = paymentRes.rows[0];
      if (!payment) throw notFound('Payment not found');
      if (payment.status === 'reversed') throw new HttpError(409, 'This payment is already reversed');
      await reversePaymentInTx(t, payment, actor, request.reason, req);
      await t.query(
        "UPDATE payment_reversals SET status='approved', reviewed_by=$1, reviewed_at=now(), review_note=$2 WHERE id=$3",
        [actor.id, body.note || null, request.id]
      );
      await writeAudit(t, actor, 'payment.reversal_approved', 'payment_reversal', request.id, { payment_id: payment.id, receipt_no: payment.receipt_no, requested_by: request.requested_by, note: body.note || '' }, clientIp(req));
      await notifyUsers(t, {
        userIds: [request.requested_by], customerId: payment.customer_id, type: 'info',
        title: 'Payment reversal approved',
        message: `Your reversal request for receipt ${payment.receipt_no} was approved by ${actor.name}.`,
        dedupeBase: `reversal-approved:${request.id}`,
      });
      return { paymentId: payment.id, branchId: payment.branch_id, requestedBy: request.requested_by as string };
    });
    emitBranch('payment:changed', result.branchId, { id: result.paymentId, action: 'reversed' });
    emitUser('notification:changed', result.requestedBy, {});
    res.json({ status: 'approved', payment: await getPaymentFull(result.paymentId), message: 'Reversal approved. Payment is reversed and the ledger is restored.' });
  })
);

router.post(
  '/reversals/:id/reject',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role !== 'admin') throw forbidden('Only an admin can reject a payment reversal');
    const body = parseBody(z.object({ note: z.string().trim().min(2, 'Give a reason for rejection').max(500) }), req.body);
    const actor = req.user!;
    const result = await tx(async (t) => {
      const rres = await t.query<any>('SELECT * FROM payment_reversals WHERE id = $1 FOR UPDATE', [req.params.id]);
      const request = rres.rows[0];
      if (!request) throw notFound('Reversal request not found');
      if (request.status !== 'pending') throw new HttpError(409, `This request is already ${request.status}`);
      await t.query("UPDATE payment_reversals SET status='rejected', reviewed_by=$1, reviewed_at=now(), review_note=$2 WHERE id=$3", [actor.id, body.note, request.id]);
      const payment = await t.query<any>('SELECT * FROM payments WHERE id = $1', [request.payment_id]);
      await writeAudit(t, actor, 'payment.reversal_rejected', 'payment_reversal', request.id, { payment_id: request.payment_id, note: body.note }, clientIp(req));
      await notifyUsers(t, {
        userIds: [request.requested_by], customerId: payment.rows[0]?.customer_id || null, type: 'info',
        title: 'Payment reversal rejected',
        message: `Your reversal request was rejected by ${actor.name}. Reason: ${body.note}`,
        dedupeBase: `reversal-rejected:${request.id}`,
      });
      return { paymentId: request.payment_id as string, requestedBy: request.requested_by as string };
    });
    emitUser('notification:changed', result.requestedBy, {});
    res.json({ status: 'rejected', message: 'Reversal request rejected.' });
  })
);

router.get(
  '/:id/receipt',
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await db.query<any>(
      `SELECT p.*, l.loan_number, l.loan_type, l.outstanding_principal, l.outstanding_interest, l.principal, l.interest_rate,
              l.interest_method, c.full_name, c.customer_code, c.mobile, c.address, b.name AS branch_name, b.address AS branch_address,
              b.phone AS branch_phone, u.name AS collected_by_name
       FROM payments p JOIN loans l ON l.id = p.loan_id JOIN customers c ON c.id = p.customer_id
       JOIN branches b ON b.id = p.branch_id LEFT JOIN users u ON u.id = p.collected_by WHERE p.id = $1`,
      [req.params.id]
    );
    const row = r.rows[0];
    if (!row) throw notFound('Payment not found');
    assertBranchAccess(req, row.branch_id);
    if (req.user!.role === 'agent' && row.collected_by !== req.user!.id && row.agent_id !== req.user!.id) {
      throw forbidden('Agents can download receipts only for their own collections');
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    const schedRes = await db.query<any>(
      `SELECT due_date, total_due, principal_paid, interest_paid, status FROM loan_schedule WHERE loan_id = $1`,
      [row.loan_id]
    );
    let dueAmount = 0;
    let overdueAmount = 0;
    for (const s of schedRes.rows) {
      const paid = num(s.principal_paid) + num(s.interest_paid);
      const bal = Math.max(0, num(s.total_due) - paid);
      if (s.status !== 'paid' && String(s.due_date) < todayStr) overdueAmount = round2(overdueAmount + bal);
    }
    const nextUnpaid = schedRes.rows
      .filter((s: any) => s.status !== 'paid')
      .sort((a: any, b: any) => String(a.due_date).localeCompare(String(b.due_date)))[0];
    if (nextUnpaid) {
      const paid = num(nextUnpaid.principal_paid) + num(nextUnpaid.interest_paid);
      dueAmount = Math.max(0, num(nextUnpaid.total_due) - paid);
    } else {
      dueAmount = num(row.outstanding_principal) + num(row.outstanding_interest);
    }
    const isPartial = num(row.amount) + 0.005 < dueAmount && dueAmount > 0;
    const payment = { ...row, amount: num(row.amount), principal_component: num(row.principal_component), interest_component: num(row.interest_component), outstanding_after: undefined, due_amount: dueAmount, overdue_amount: overdueAmount, is_partial: isPartial };
    if (row.status === 'reversed') {
      payment.outstanding_after = { principal: num(row.outstanding_principal), interest: num(row.outstanding_interest) };
    }
    streamReceipt(res, payment, row, row, { name: row.branch_name });
  })
);

export default router;
