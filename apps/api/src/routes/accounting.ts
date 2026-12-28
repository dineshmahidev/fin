import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db.js';
import { asyncHandler, badRequest, dayString, HttpError, newId, notFound, num, parseBody, queryInt, round2, today } from '../lib/util.js';
import { allowRoles, assertBranchAccess, type AuthedRequest } from '../middleware/auth.js';
import { clientIp, writeAudit } from '../lib/audit.js';
import { ACCOUNTS, cashAccount, postJournal } from '../lib/accounting.js';
import { emitBranch } from '../lib/realtime.js';

const router = Router();

// Accounting and expense data is restricted to managers and admins.
router.use(allowRoles('admin', 'manager'));

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const dateStr = (v: unknown, fallback: string) => (typeof v === 'string' && dateRe.test(v) ? v : fallback);

function monthBounds() {
  const t = today();
  return { from: `${t.slice(0, 8)}01`, to: t };
}

/* ------------------------------- Expenses ------------------------------- */

const expenseSchema = z.object({
  category: z.string().trim().min(2).max(60),
  description: z.string().trim().min(2).max(300),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(1_000_000_000),
  payment_method: z.enum(['cash', 'bank']).default('cash'),
  expense_date: z.string().regex(dateRe, 'Use YYYY-MM-DD'),
  branchId: z.string().uuid().optional(),
});

function serializeExpense(e: any) {
  return {
    ...e,
    amount: num(e.amount),
    expense_date: dayString(e.expense_date),
  };
}

router.get(
  '/expenses',
  asyncHandler(async (req: AuthedRequest, res) => {
    const from = dateStr(req.query.from, '1900-01-01');
    const to = dateStr(req.query.to, '2999-12-31');
    const branchId = String(req.query.branchId || '').trim();
    const category = String(req.query.category || '').trim();
    const q = String(req.query.q || '').trim();
    const page = queryInt(req.query.page, 1, 1, 100000);
    const limit = queryInt(req.query.limit, 50, 1, 200);
    const params: unknown[] = [from, to];
    const where = ['e.expense_date >= $1::date', 'e.expense_date <= $2::date'];
    if (branchId) { params.push(branchId); where.push(`e.branch_id = $${params.length}`); }
    if (category) { params.push(category); where.push(`e.category = $${params.length}`); }
    if (q) { params.push(`%${q}%`); where.push(`(e.description ILIKE $${params.length} OR e.category ILIKE $${params.length})`); }
    const whereSql = where.join(' AND ');
    const totals = await db.query<any>(
      `SELECT COUNT(*)::int AS c, COALESCE(SUM(e.amount),0) AS total,
              COALESCE(SUM(CASE WHEN e.payment_method='cash' THEN e.amount ELSE 0 END),0) AS cash_total,
              COALESCE(SUM(CASE WHEN e.payment_method='bank' THEN e.amount ELSE 0 END),0) AS bank_total
       FROM expenses e WHERE ${whereSql}`,
      params
    );
    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await db.query<any>(
      `SELECT e.*, b.name AS branch_name, u.name AS recorded_by_name
       FROM expenses e JOIN branches b ON b.id = e.branch_id LEFT JOIN users u ON u.id = e.recorded_by
       WHERE ${whereSql} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );
    res.json({
      items: rows.rows.map(serializeExpense), total: Number(totals.rows[0].c), page, limit,
      summary: {
        total: num(totals.rows[0].total), cash_total: num(totals.rows[0].cash_total), bank_total: num(totals.rows[0].bank_total),
      },
    });
  })
);

router.post(
  '/expenses',
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = parseBody(expenseSchema, req.body);
    if (body.expense_date > today()) throw badRequest('Expense date cannot be in the future');
    const branchId = body.branchId || req.user!.branchId;
    const b = await db.query('SELECT id FROM branches WHERE id = $1', [branchId]);
    if (!b.rows.length) throw badRequest('Selected branch does not exist');
    const id = newId();
    const amount = round2(body.amount);
    await tx(async (t) => {
      await t.query(
        `INSERT INTO expenses (id, branch_id, category, description, amount, payment_method, expense_date, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, branchId, body.category, body.description, amount.toFixed(2), body.payment_method, body.expense_date, req.user!.id]
      );
      await postJournal(t, {
        branchId, entryDate: body.expense_date, description: `Expense: ${body.category} - ${body.description}`,
        referenceType: 'expense', referenceId: id, createdBy: req.user!.id,
        lines: [
          { accountName: ACCOUNTS.OPERATING_EXPENSE, accountType: 'expense', debit: amount },
          { accountName: cashAccount(body.payment_method), accountType: 'asset', credit: amount },
        ],
      });
      await writeAudit(t, req.user!, 'expense.created', 'expense', id, { category: body.category, amount, method: body.payment_method, branch_id: branchId }, clientIp(req));
    });
    emitBranch('expense:changed', branchId, { id, action: 'created' });
    const row = await db.query<any>(
      'SELECT e.*, b.name AS branch_name, u.name AS recorded_by_name FROM expenses e JOIN branches b ON b.id=e.branch_id LEFT JOIN users u ON u.id=e.recorded_by WHERE e.id=$1',
      [id]
    );
    res.status(201).json(serializeExpense(row.rows[0]));
  })
);

router.put(
  '/expenses/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existingRes = await db.query<any>('SELECT * FROM expenses WHERE id = $1', [req.params.id]);
    const existing = existingRes.rows[0];
    if (!existing) throw notFound('Expense not found');
    const body = parseBody(expenseSchema, req.body);
    if (body.expense_date > today()) throw badRequest('Expense date cannot be in the future');
    const branchId = body.branchId || existing.branch_id;
    const b = await db.query('SELECT id FROM branches WHERE id = $1', [branchId]);
    if (!b.rows.length) throw badRequest('Selected branch does not exist');
    const amount = round2(body.amount);
    await tx(async (t) => {
      await t.query(
        `UPDATE expenses SET branch_id=$1, category=$2, description=$3, amount=$4, payment_method=$5, expense_date=$6 WHERE id=$7`,
        [branchId, body.category, body.description, amount.toFixed(2), body.payment_method, body.expense_date, existing.id]
      );
      await t.query("DELETE FROM journal_entries WHERE reference_type = 'expense' AND reference_id = $1", [existing.id]);
      await postJournal(t, {
        branchId, entryDate: body.expense_date, description: `Expense: ${body.category} - ${body.description}`,
        referenceType: 'expense', referenceId: existing.id, createdBy: req.user!.id,
        lines: [
          { accountName: ACCOUNTS.OPERATING_EXPENSE, accountType: 'expense', debit: amount },
          { accountName: cashAccount(body.payment_method), accountType: 'asset', credit: amount },
        ],
      });
      await writeAudit(t, req.user!, 'expense.updated', 'expense', existing.id, {
        before: { amount: num(existing.amount), category: existing.category, method: existing.payment_method },
        after: { amount, category: body.category, method: body.payment_method },
      }, clientIp(req));
    });
    emitBranch('expense:changed', branchId, { id: existing.id, action: 'updated' });
    const row = await db.query<any>(
      'SELECT e.*, b.name AS branch_name, u.name AS recorded_by_name FROM expenses e JOIN branches b ON b.id=e.branch_id LEFT JOIN users u ON u.id=e.recorded_by WHERE e.id=$1',
      [existing.id]
    );
    res.json(serializeExpense(row.rows[0]));
  })
);

router.delete(
  '/expenses/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const existingRes = await db.query<any>('SELECT * FROM expenses WHERE id = $1', [req.params.id]);
    const existing = existingRes.rows[0];
    if (!existing) throw notFound('Expense not found');
    await tx(async (t) => {
      await t.query("DELETE FROM journal_entries WHERE reference_type = 'expense' AND reference_id = $1", [existing.id]);
      await t.query('DELETE FROM expenses WHERE id = $1', [existing.id]);
      await writeAudit(t, req.user!, 'expense.deleted', 'expense', existing.id, { category: existing.category, amount: num(existing.amount) }, clientIp(req));
    });
    emitBranch('expense:changed', existing.branch_id, { id: existing.id, action: 'deleted' });
    res.json({ ok: true });
  })
);

/* ------------------------------ Books & ledgers ------------------------------ */

export async function buildCashBook(opts: { accountName: string; from: string; to: string; branchId?: string }) {
  const params: unknown[] = [opts.accountName];
  let branchSql = '';
  if (opts.branchId) { params.push(opts.branchId); branchSql = ` AND je.branch_id = $${params.length}`; }
  const openingRes = await db.query<any>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit),0) AS opening
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     WHERE jl.account_name = $1 AND je.entry_date < $2::date${branchSql}`,
    [...params.slice(0, 1), opts.from, ...(opts.branchId ? [opts.branchId] : [])]
  );
  const opening = num(openingRes.rows[0].opening);
  const p2: unknown[] = [opts.accountName, opts.from, opts.to];
  let branchSql2 = '';
  if (opts.branchId) { p2.push(opts.branchId); branchSql2 = ` AND je.branch_id = $${p2.length}`; }
  const rows = await db.query<any>(
    `SELECT jl.id, je.entry_no, je.entry_date, je.description, je.reference_type, je.reference_id,
            jl.debit, jl.credit, jl.account_name, je.branch_id, b.name AS branch_name
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN branches b ON b.id = je.branch_id
     WHERE jl.account_name = $1 AND je.entry_date >= $2::date AND je.entry_date <= $3::date${branchSql2}
     ORDER BY je.entry_date, je.created_at, jl.id`,
    p2
  );
  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const entries = rows.rows.map((r) => {
    const debit = num(r.debit);
    const credit = num(r.credit);
    running = round2(running + debit - credit);
    totalDebit = round2(totalDebit + debit);
    totalCredit = round2(totalCredit + credit);
    return {
      id: r.id, entry_no: r.entry_no, entry_date: dayString(r.entry_date), description: r.description,
      reference_type: r.reference_type, debit, credit, balance: running, branch_name: r.branch_name,
    };
  });
  return {
    account: opts.accountName, from: opts.from, to: opts.to,
    opening_balance: opening, total_debit: totalDebit, total_credit: totalCredit, closing_balance: running, entries,
  };
}

router.get('/cash-book', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  res.json(await buildCashBook({ accountName: ACCOUNTS.CASH, from: dateStr(req.query.from, m.from), to: dateStr(req.query.to, m.to), branchId: String(req.query.branchId || '') || undefined }));
}));

router.get('/bank-book', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  res.json(await buildCashBook({ accountName: ACCOUNTS.BANK, from: dateStr(req.query.from, m.from), to: dateStr(req.query.to, m.to), branchId: String(req.query.branchId || '') || undefined }));
}));

router.get('/journal', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  const from = dateStr(req.query.from, m.from);
  const to = dateStr(req.query.to, m.to);
  const branchId = String(req.query.branchId || '').trim();
  const limit = queryInt(req.query.limit, 100, 1, 500);
  const params: unknown[] = [from, to];
  let branchSql = '';
  if (branchId) { params.push(branchId); branchSql = ` AND je.branch_id = $${params.length}`; }
  params.push(limit);
  const entries = await db.query<any>(
    `SELECT je.*, b.name AS branch_name, u.name AS created_by_name
     FROM journal_entries je JOIN branches b ON b.id = je.branch_id LEFT JOIN users u ON u.id = je.created_by
     WHERE je.entry_date >= $1::date AND je.entry_date <= $2::date${branchSql}
     ORDER BY je.entry_date DESC, je.created_at DESC LIMIT $${params.length}`,
    params
  );
  const ids = entries.rows.map((e) => e.id);
  let lines: any[] = [];
  if (ids.length) {
    const lr = await db.query<any>('SELECT * FROM journal_lines WHERE entry_id = ANY($1::uuid[])', [ids]);
    lines = lr.rows;
  }
  res.json({
    items: entries.rows.map((e) => ({
      id: e.id, entry_no: e.entry_no, entry_date: dayString(e.entry_date), description: e.description,
      reference_type: e.reference_type, reference_id: e.reference_id, branch_name: e.branch_name, created_by_name: e.created_by_name || 'System',
      created_at: e.created_at,
      lines: lines.filter((l) => l.entry_id === e.id).map((l) => ({ id: l.id, account_name: l.account_name, account_type: l.account_type, debit: num(l.debit), credit: num(l.credit), customer_id: l.customer_id, loan_id: l.loan_id })),
    })),
  });
}));

export async function buildLedger(opts: { account?: string; customerId?: string; loanId?: string; from: string; to: string; branchId?: string }) {
  const filters: string[] = ['1=1'];
  const base: unknown[] = [];
  if (opts.account) { base.push(opts.account); filters.push(`jl.account_name = $${base.length}`); }
  if (opts.customerId) { base.push(opts.customerId); filters.push(`jl.customer_id = $${base.length}`); }
  if (opts.loanId) { base.push(opts.loanId); filters.push(`jl.loan_id = $${base.length}`); }
  if (opts.branchId) { base.push(opts.branchId); filters.push(`je.branch_id = $${base.length}`); }
  if (!opts.account && !opts.customerId && !opts.loanId) throw badRequest('Choose an account, customer or loan for the ledger');
  const filterSql = filters.join(' AND ');
  const openingRes = await db.query<any>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit),0) AS opening FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     WHERE ${filterSql} AND je.entry_date < $${base.length + 1}::date`,
    [...base, opts.from]
  );
  const opening = num(openingRes.rows[0].opening);
  const rows = await db.query<any>(
    `SELECT jl.id, je.entry_no, je.entry_date, je.description, je.reference_type, jl.account_name, jl.account_type,
            jl.debit, jl.credit, l.loan_number, c.full_name AS customer_name, b.name AS branch_name
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN branches b ON b.id = je.branch_id
     LEFT JOIN loans l ON l.id = jl.loan_id LEFT JOIN customers c ON c.id = jl.customer_id
     WHERE ${filterSql} AND je.entry_date >= $${base.length + 1}::date AND je.entry_date <= $${base.length + 2}::date
     ORDER BY je.entry_date, je.created_at, jl.id`,
    [...base, opts.from, opts.to]
  );
  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const entries = rows.rows.map((r) => {
    const debit = num(r.debit);
    const credit = num(r.credit);
    totalDebit = round2(totalDebit + debit);
    totalCredit = round2(totalCredit + credit);
    running = round2(running + debit - credit);
    return {
      id: r.id, entry_no: r.entry_no, entry_date: dayString(r.entry_date), description: r.description, reference_type: r.reference_type,
      account_name: r.account_name, account_type: r.account_type, debit, credit, balance: running, loan_number: r.loan_number || '',
      customer_name: r.customer_name || '', branch_name: r.branch_name,
    };
  });
  return {
    from: opts.from, to: opts.to, account: opts.account || '', customer_id: opts.customerId || '', loan_id: opts.loanId || '',
    opening_balance: opening, total_debit: totalDebit, total_credit: totalCredit, closing_balance: running, entries,
  };
}

router.get('/ledger', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  res.json(await buildLedger({
    account: String(req.query.account || '').trim() || undefined,
    customerId: String(req.query.customerId || '').trim() || undefined,
    loanId: String(req.query.loanId || '').trim() || undefined,
    from: dateStr(req.query.from, m.from), to: dateStr(req.query.to, m.to),
    branchId: String(req.query.branchId || '').trim() || undefined,
  }));
}));

router.get('/trial-balance', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  const from = dateStr(req.query.from, m.from);
  const to = dateStr(req.query.to, m.to);
  const branchId = String(req.query.branchId || '').trim();
  const params: unknown[] = [from, to];
  let branchSql = '';
  if (branchId) { params.push(branchId); branchSql = ` AND je.branch_id = $${params.length}`; }
  const rows = await db.query<any>(
    `SELECT jl.account_name, jl.account_type, COALESCE(SUM(jl.debit),0) AS debit, COALESCE(SUM(jl.credit),0) AS credit
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     WHERE je.entry_date >= $1::date AND je.entry_date <= $2::date${branchSql}
     GROUP BY jl.account_name, jl.account_type ORDER BY jl.account_type, jl.account_name`,
    params
  );
  const items = rows.rows.map((r) => ({ account_name: r.account_name, account_type: r.account_type, debit: num(r.debit), credit: num(r.credit), balance: round2(num(r.debit) - num(r.credit)) }));
  res.json({ from, to, items, total_debit: round2(items.reduce((s, i) => s + i.debit, 0)), total_credit: round2(items.reduce((s, i) => s + i.credit, 0)) });
}));

export async function buildDailyClosing(date: string, branchId?: string) {
  const [cash, bank, payments, expenses, loans] = await Promise.all([
    buildCashBook({ accountName: ACCOUNTS.CASH, from: date, to: date, branchId }),
    buildCashBook({ accountName: ACCOUNTS.BANK, from: date, to: date, branchId }),
    (() => {
      const p: unknown[] = [date];
      let bsql = '';
      if (branchId) { p.push(branchId); bsql = ` AND p.branch_id = $${p.length}`; }
      return db.query<any>(
        `SELECT p.method, COUNT(*)::int AS count, COALESCE(SUM(p.amount),0) AS total
         FROM payments p WHERE p.status='posted' AND p.paid_at::date = $1::date${bsql} GROUP BY p.method ORDER BY p.method`, p
      );
    })(),
    (() => {
      const p: unknown[] = [date];
      let bsql = '';
      if (branchId) { p.push(branchId); bsql = ` AND e.branch_id = $${p.length}`; }
      return db.query<any>(
        `SELECT e.*, b.name AS branch_name FROM expenses e JOIN branches b ON b.id=e.branch_id WHERE e.expense_date = $1::date${bsql} ORDER BY e.created_at`, p
      );
    })(),
    (() => {
      const p: unknown[] = [date];
      let bsql = '';
      if (branchId) { p.push(branchId); bsql = ` AND l.branch_id = $${p.length}`; }
      return db.query<any>(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(l.principal),0) AS total FROM loans l WHERE l.approved_at IS NOT NULL AND l.approved_at::date = $1::date AND l.status <> 'rejected'${bsql}`, p
      );
    })(),
  ]);
  const paymentBreakdown = payments.rows.map((r) => ({ method: r.method, count: Number(r.count), total: num(r.total) }));
  const totalCollections = round2(paymentBreakdown.reduce((s, r) => s + r.total, 0));
  return {
    date,
    cash: { opening: cash.opening_balance, receipts: cash.total_debit, payments: cash.total_credit, closing: cash.closing_balance, entries: cash.entries.length },
    bank: { opening: bank.opening_balance, receipts: bank.total_debit, payments: bank.total_credit, closing: bank.closing_balance, entries: bank.entries.length },
    collections: { total: totalCollections, by_method: paymentBreakdown },
    expenses: { total: round2(expenses.rows.reduce((s: number, e: any) => s + num(e.amount), 0)), items: expenses.rows.map((e: any) => ({ ...e, amount: num(e.amount), expense_date: dayString(e.expense_date) })) },
    disbursements: { count: Number(loans.rows[0].count), total: num(loans.rows[0].total) },
    generated_at: new Date().toISOString(),
  };
}

router.get('/daily-closing', asyncHandler(async (req: AuthedRequest, res) => {
  const date = dateStr(req.query.date, today());
  res.json(await buildDailyClosing(date, String(req.query.branchId || '') || undefined));
}));

export async function buildProfitLoss(from: string, to: string, branchId?: string) {
  const params: unknown[] = [from, to];
  let branchSql = '';
  if (branchId) { params.push(branchId); branchSql = ` AND je.branch_id = $${params.length}`; }
  const rows = await db.query<any>(
    `SELECT jl.account_name, jl.account_type, COALESCE(SUM(jl.credit - jl.debit),0) AS net_credit
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     WHERE je.entry_date >= $1::date AND je.entry_date <= $2::date AND jl.account_type IN ('income','expense')${branchSql}
     GROUP BY jl.account_name, jl.account_type ORDER BY jl.account_type DESC, jl.account_name`,
    params
  );
  const income = rows.rows.filter((r) => r.account_type === 'income').map((r) => ({ account: r.account_name, amount: round2(num(r.net_credit)) }));
  const expenses = rows.rows.filter((r) => r.account_type === 'expense').map((r) => ({ account: r.account_name, amount: round2(-num(r.net_credit)) }));
  const totalIncome = round2(income.reduce((s, i) => s + i.amount, 0));
  const totalExpenses = round2(expenses.reduce((s, i) => s + i.amount, 0));
  return { from, to, income, expenses, total_income: totalIncome, total_expenses: totalExpenses, net_profit: round2(totalIncome - totalExpenses) };
}

router.get('/profit-loss', asyncHandler(async (req: AuthedRequest, res) => {
  const m = monthBounds();
  res.json(await buildProfitLoss(dateStr(req.query.from, m.from), dateStr(req.query.to, m.to), String(req.query.branchId || '') || undefined));
}));

export async function buildOutstanding(branchId?: string, loanType?: string) {
  const params: unknown[] = [];
  const where = ["l.status = 'active'"];
  if (branchId) { params.push(branchId); where.push(`l.branch_id = $${params.length}`); }
  if (loanType && ['vehicle', 'personal'].includes(loanType)) { params.push(loanType); where.push(`l.loan_type = $${params.length}`); }
  const rows = await db.query<any>(
    `SELECT l.id, l.loan_number, l.loan_type, l.principal, l.total_interest, l.total_payable, l.total_paid,
            l.outstanding_principal, l.outstanding_interest, l.start_date, l.payment_frequency, l.interest_rate,
            c.full_name AS customer_name, c.customer_code, c.mobile, b.name AS branch_name,
            (SELECT COUNT(*)::int FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE) AS overdue_count,
            (SELECT COALESCE(SUM(s.total_due - s.principal_paid - s.interest_paid),0) FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid' AND s.due_date < CURRENT_DATE) AS overdue_amount,
            (SELECT MIN(s.due_date) FROM loan_schedule s WHERE s.loan_id = l.id AND s.status <> 'paid') AS next_due_date
     FROM loans l JOIN customers c ON c.id = l.customer_id JOIN branches b ON b.id = l.branch_id
     WHERE ${where.join(' AND ')} ORDER BY (l.outstanding_principal + l.outstanding_interest) DESC`,
    params
  );
  const items = rows.rows.map((r) => ({
    ...r, principal: num(r.principal), total_interest: num(r.total_interest), total_payable: num(r.total_payable), total_paid: num(r.total_paid),
    outstanding_principal: num(r.outstanding_principal), outstanding_interest: num(r.outstanding_interest),
    outstanding_total: round2(num(r.outstanding_principal) + num(r.outstanding_interest)), interest_rate: num(r.interest_rate),
    start_date: dayString(r.start_date), next_due_date: r.next_due_date ? dayString(r.next_due_date) : null,
    overdue_count: Number(r.overdue_count), overdue_amount: num(r.overdue_amount),
  }));
  return {
    items,
    summary: {
      accounts: items.length,
      outstanding_principal: round2(items.reduce((s, i) => s + i.outstanding_principal, 0)),
      outstanding_interest: round2(items.reduce((s, i) => s + i.outstanding_interest, 0)),
      outstanding_total: round2(items.reduce((s, i) => s + i.outstanding_total, 0)),
      overdue_accounts: items.filter((i) => i.overdue_count > 0).length,
      overdue_amount: round2(items.reduce((s, i) => s + i.overdue_amount, 0)),
    },
  };
}

router.get('/outstanding', asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await buildOutstanding(String(req.query.branchId || '') || undefined, String(req.query.loan_type || '') || undefined));
}));

export default router;
