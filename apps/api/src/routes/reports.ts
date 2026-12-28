import { Router } from 'express';
import { db } from '../db.js';
import { asyncHandler, dayString, forbidden, num, round2, today } from '../lib/util.js';
import { branchScope, type AuthedRequest } from '../middleware/auth.js';
import { buildCashBook, buildOutstanding, buildProfitLoss, buildDailyClosing } from './accounting.js';
import { streamTablePdf, type PdfColumn } from '../lib/pdf.js';
import { sendExcel } from '../lib/excel.js';
import { sendCsv } from '../lib/util.js';

const router = Router();
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const dateStr = (v: unknown, fallback: string) => (typeof v === 'string' && dateRe.test(v) ? v : fallback);
function monthBounds() {
  const t = today();
  return { from: `${t.slice(0, 8)}01`, to: t };
}

/* ------------------------------- Dashboard ------------------------------- */

router.get(
  '/dashboard',
  asyncHandler(async (req: AuthedRequest, res) => {
    const actor = req.user!;
    const branchId = branchScope(req) || String(req.query.branchId || '').trim() || null;
    const bp: unknown[] = [];
    const bf = (col: string) => {
      if (!branchId) return '';
      bp.push(branchId);
      return ` AND ${col} = $${bp.length}`;
    };
    const branchEmpty = '';

    const [customersRes, loansRes, overdueRes, pendingRes, collectionsRes, expenseRes, myRes, mixRes, dueRes, recentRes, agentsRes, branchRes] = await Promise.all([
      db.query<any>(`SELECT COUNT(*)::int AS c FROM customers WHERE 1=1${bf('branch_id')}`, [...bp]),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND branch_id = $1' : '';
        return db.query<any>(
          `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_loans,
                  COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_applications,
                  COALESCE(SUM(CASE WHEN status IN ('active','closed','settled') THEN principal ELSE 0 END),0) AS disbursed,
                  COALESCE(SUM(CASE WHEN status = 'active' THEN outstanding_principal ELSE 0 END),0) AS outstanding_principal,
                  COALESCE(SUM(CASE WHEN status = 'active' THEN outstanding_interest ELSE 0 END),0) AS outstanding_interest
           FROM loans WHERE 1=1${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND l.branch_id = $1' : '';
        return db.query<any>(
          `SELECT COUNT(DISTINCT l.id)::int AS accounts,
                  COALESCE(SUM(s.total_due - s.principal_paid - s.interest_paid),0) AS amount
           FROM loan_schedule s JOIN loans l ON l.id = s.loan_id
           WHERE l.status = 'active' AND s.status <> 'paid' AND s.due_date < CURRENT_DATE${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND l.branch_id = $1' : '';
        return db.query<any>(
          `SELECT COUNT(*)::int AS c, COALESCE(SUM(s.total_due - s.principal_paid - s.interest_paid),0) AS amount
           FROM loan_schedule s JOIN loans l ON l.id = s.loan_id
           WHERE l.status = 'active' AND s.status <> 'paid'${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND branch_id = $1' : '';
        return db.query<any>(
          `SELECT COALESCE(SUM(CASE WHEN paid_at::date = CURRENT_DATE THEN amount ELSE 0 END),0) AS today,
                  COUNT(*) FILTER (WHERE paid_at::date = CURRENT_DATE)::int AS today_count,
                  COALESCE(SUM(CASE WHEN paid_at >= date_trunc('month', CURRENT_DATE) THEN amount ELSE 0 END),0) AS month,
                  COUNT(*) FILTER (WHERE paid_at >= date_trunc('month', CURRENT_DATE))::int AS month_count,
                  COALESCE(SUM(CASE WHEN paid_at >= date_trunc('month', CURRENT_DATE) THEN interest_component ELSE 0 END),0) AS interest_income
           FROM payments WHERE status = 'posted'${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND branch_id = $1' : '';
        return db.query<any>(
          `SELECT COALESCE(SUM(amount),0) AS month FROM expenses
           WHERE expense_date >= date_trunc('month', CURRENT_DATE)::date AND expense_date <= CURRENT_DATE${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [actor.id];
        const cond = branchId ? ' AND branch_id = $2' : '';
        if (branchId) p.push(branchId);
        return db.query<any>(
          `SELECT COALESCE(SUM(CASE WHEN paid_at::date = CURRENT_DATE THEN amount ELSE 0 END),0) AS today,
                  COALESCE(SUM(CASE WHEN paid_at >= date_trunc('month', CURRENT_DATE) THEN amount ELSE 0 END),0) AS month,
                  COUNT(*) FILTER (WHERE paid_at >= date_trunc('month', CURRENT_DATE))::int AS month_count
           FROM payments WHERE status = 'posted' AND agent_id = $1${cond}`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND branch_id = $1' : '';
        return db.query<any>(
          `SELECT loan_type, COUNT(*)::int AS count, COALESCE(SUM(outstanding_principal + outstanding_interest),0) AS outstanding
           FROM loans WHERE status = 'active'${cond} GROUP BY loan_type`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND l.branch_id = $1' : '';
        return db.query<any>(
          `SELECT s.id, s.loan_id, s.installment_no, s.due_date, s.total_due - s.principal_paid - s.interest_paid AS balance,
                  l.loan_number, l.loan_type, c.full_name AS customer_name, c.mobile
           FROM loan_schedule s JOIN loans l ON l.id = s.loan_id JOIN customers c ON c.id = l.customer_id
           WHERE l.status = 'active' AND s.status <> 'paid' AND s.due_date >= CURRENT_DATE AND s.due_date <= CURRENT_DATE + 7${cond}
           ORDER BY s.due_date, s.installment_no LIMIT 8`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND p.branch_id = $1' : '';
        return db.query<any>(
          `SELECT p.id, p.receipt_no, p.amount, p.method, p.paid_at, p.status, c.full_name AS customer_name, l.loan_number
           FROM payments p JOIN customers c ON c.id = p.customer_id JOIN loans l ON l.id = p.loan_id
           WHERE 1=1${cond} ORDER BY p.paid_at DESC LIMIT 6`, p
        );
      })(),
      (() => {
        const p: unknown[] = [];
        if (branchId) p.push(branchId);
        const cond = branchId ? ' AND p.branch_id = $1' : '';
        return db.query<any>(
          `SELECT u.id, u.name, COUNT(*)::int AS count, COALESCE(SUM(p.amount),0) AS total
           FROM payments p JOIN users u ON u.id = p.agent_id
           WHERE p.status = 'posted' AND p.paid_at >= date_trunc('month', CURRENT_DATE)${cond}
           GROUP BY u.id, u.name ORDER BY total DESC LIMIT 6`, p
        );
      })(),
      branchId ? db.query<any>('SELECT name FROM branches WHERE id = $1', [branchId]) : Promise.resolve({ rows: [{ name: 'All branches' }] }),
    ]);

    // Six-month collection and expense trend (oldest first).
    const now = today().split('-').map(Number);
    const months: { key: string; label: string }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now[0], now[1] - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      months.push({ key, label: d.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' }) });
    }
    const startKey = `${months[0].key}-01`;
    const endDate = new Date(Date.UTC(now[0], now[1], 1)).toISOString().slice(0, 10);
    const cp: unknown[] = [startKey, endDate];
    let cb = '';
    if (branchId) { cp.push(branchId); cb = ' AND branch_id = $3'; }
    const [collTrend, expTrend] = await Promise.all([
      db.query<any>(
        `SELECT to_char(paid_at, 'YYYY-MM') AS ym, COALESCE(SUM(amount),0) AS total FROM payments
         WHERE status = 'posted' AND paid_at >= $1::date AND paid_at < $2::date${cb} GROUP BY 1`,
        cp
      ),
      db.query<any>(
        `SELECT to_char(expense_date, 'YYYY-MM') AS ym, COALESCE(SUM(amount),0) AS total FROM expenses
         WHERE expense_date >= $1::date AND expense_date < $2::date${cb} GROUP BY 1`,
        cp
      ),
    ]);
    const collMap = new Map(collTrend.rows.map((r) => [r.ym, num(r.total)]));
    const expMap = new Map(expTrend.rows.map((r) => [r.ym, num(r.total)]));

    const loans = loansRes.rows[0];
    const all = Number(customersRes.rows[0].c);
    const collections = collectionsRes.rows[0];
    const expensesMonth = num(expenseRes.rows[0]?.month);
    const incomeMonth = num(collections.interest_income);
    const payload: any = {
      scope: { branch_id: branchId, branch_name: branchRes.rows[0]?.name || 'All branches', role: actor.role },
      metrics: {
        total_customers: all,
        active_loans: Number(loans.active_loans),
        pending_applications: Number(loans.pending_applications),
        total_disbursed: num(loans.disbursed),
        total_outstanding_principal: num(loans.outstanding_principal),
        total_outstanding_interest: num(loans.outstanding_interest),
        today_collection: num(collections.today),
        today_collection_count: Number(collections.today_count),
        month_collection: num(collections.month),
        month_collection_count: Number(collections.month_count),
        overdue_accounts: Number(overdueRes.rows[0].accounts),
        overdue_amount: num(overdueRes.rows[0].amount),
        pending_instalments: Number(pendingRes.rows[0].c),
        pending_instalment_amount: num(pendingRes.rows[0].amount),
        my_collection_today: num(myRes.rows[0]?.today),
        my_collection_month: num(myRes.rows[0]?.month),
        my_collection_month_count: Number(myRes.rows[0]?.month_count || 0),
      },
      trends: months.map((m) => ({ month: m.label, key: m.key, collections: round2(collMap.get(m.key) || 0), expenses: round2(expMap.get(m.key) || 0) })),
      loan_mix: ['vehicle', 'personal'].map((t) => {
        const row = mixRes.rows.find((r) => r.loan_type === t);
        return { loan_type: t, count: Number(row?.count || 0), outstanding: num(row?.outstanding) };
      }),
      upcoming_dues: dueRes.rows.map((d) => ({ ...d, balance: num(d.balance), due_date: dayString(d.due_date), installment_no: Number(d.installment_no) })),
      recent_payments: recentRes.rows.map((p) => ({ ...p, amount: num(p.amount) })),
      agent_performance: agentsRes.rows.map((a) => ({ ...a, count: Number(a.count), total: num(a.total) })),
    };
    // Collection agents do not see company expenses, income or profit.
    if (actor.role !== 'agent') {
      payload.metrics.expenses_month = expensesMonth;
      payload.metrics.income_month = incomeMonth;
      payload.metrics.net_profit_month = round2(incomeMonth - expensesMonth);
    } else {
      payload.trends = payload.trends.map((t: any) => ({ month: t.month, key: t.key, collections: t.collections, my_collections: 0 }));
      payload.agent_performance = [];
    }
    res.json(payload);
  })
);

/* --------------------------- Collection report --------------------------- */

async function buildCollectionsReport(opts: { from: string; to: string; branchId?: string }) {
  const params: unknown[] = [opts.from, opts.to];
  let branchSql = '';
  if (opts.branchId) { params.push(opts.branchId); branchSql = ` AND p.branch_id = $${params.length}`; }
  const rows = await db.query<any>(
    `SELECT p.id, p.receipt_no, p.paid_at, p.method, p.amount, p.principal_component, p.interest_component, p.payment_type, p.status,
            c.full_name AS customer_name, c.customer_code, l.loan_number, l.loan_type,
            ag.name AS agent_name, cu.name AS collected_by_name, p.agent_id
     FROM payments p JOIN customers c ON c.id = p.customer_id JOIN loans l ON l.id = p.loan_id
     LEFT JOIN users ag ON ag.id = p.agent_id LEFT JOIN users cu ON cu.id = p.collected_by
     WHERE p.paid_at::date >= $1::date AND p.paid_at::date <= $2::date${branchSql}
     ORDER BY p.paid_at DESC`,
    params
  );
  const items = rows.rows.map((r) => ({
    ...r, amount: num(r.amount), principal_component: num(r.principal_component), interest_component: num(r.interest_component),
  }));
  const posted = items.filter((i) => i.status === 'posted');
  const byMethodMap = new Map<string, { method: string; count: number; total: number }>();
  const byAgentMap = new Map<string, { agent_id: string; agent_name: string; count: number; total: number }>();
  const dailyMap = new Map<string, { date: string; total: number; count: number; cash: number; bank: number }>();
  for (const p of posted) {
    const m = byMethodMap.get(p.method) || { method: p.method, count: 0, total: 0 };
    m.count += 1; m.total = round2(m.total + p.amount); byMethodMap.set(p.method, m);
    const aid = p.agent_id || 'unassigned';
    const a = byAgentMap.get(aid) || { agent_id: aid, agent_name: p.agent_name || 'Unassigned', count: 0, total: 0 };
    a.count += 1; a.total = round2(a.total + p.amount); byAgentMap.set(aid, a);
    const day = dayString(p.paid_at);
    const d = dailyMap.get(day) || { date: day, total: 0, count: 0, cash: 0, bank: 0 };
    d.total = round2(d.total + p.amount); d.count += 1;
    if (p.method === 'cash') d.cash = round2(d.cash + p.amount); else d.bank = round2(d.bank + p.amount);
    dailyMap.set(day, d);
  }
  const total = round2(posted.reduce((s, p) => s + p.amount, 0));
  return {
    from: opts.from, to: opts.to,
    summary: {
      total_collection: total, count: posted.length, reversed_count: items.length - posted.length,
      average: posted.length ? round2(total / posted.length) : 0,
      principal_total: round2(posted.reduce((s, p) => s + p.principal_component, 0)),
      interest_total: round2(posted.reduce((s, p) => s + p.interest_component, 0)),
    },
    by_method: [...byMethodMap.values()].sort((a, b) => b.total - a.total),
    by_agent: [...byAgentMap.values()].sort((a, b) => b.total - a.total),
    daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    rows: items,
  };
}

router.get(
  '/reports/collections',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role === 'agent') throw forbidden('Managers and admins can view the full collection report');
    const m = monthBounds();
    res.json(await buildCollectionsReport({
      from: dateStr(req.query.from, m.from), to: dateStr(req.query.to, m.to),
      branchId: String(req.query.branchId || '').trim() || undefined,
    }));
  })
);

router.get(
  '/reports/outstanding',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role === 'agent') throw forbidden('Managers and admins can view the outstanding report');
    res.json(await buildOutstanding(String(req.query.branchId || '').trim() || undefined, String(req.query.loan_type || '').trim() || undefined));
  })
);

router.get(
  '/reports/profit-loss',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role === 'agent') throw forbidden('Managers and admins can view profit and loss');
    const m = monthBounds();
    res.json(await buildProfitLoss(dateStr(req.query.from, m.from), dateStr(req.query.to, m.to), String(req.query.branchId || '').trim() || undefined));
  })
);

/* ------------------------------- Exports ------------------------------- */

const fmtMoney = (n: unknown) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const moneyCol = (key: string, label: string, width = 82): PdfColumn => ({ key, label, width, align: 'right' });

router.get(
  '/reports/export',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role === 'agent') throw forbidden('Managers and admins can export financial reports');
    const m = monthBounds();
    const report = String(req.query.report || 'collections');
    const format = String(req.query.format || 'pdf').toLowerCase();
    const from = dateStr(req.query.from, m.from);
    const to = dateStr(req.query.to, m.to);
    const branchId = String(req.query.branchId || '').trim() || undefined;
    const loanType = String(req.query.loan_type || '').trim() || undefined;
    const stamp = today();
    const branchName = branchId ? (await db.query<any>('SELECT name FROM branches WHERE id = $1', [branchId])).rows[0]?.name || 'Branch' : 'All branches';

    let title = '';
    let filename = '';
    let columns: (PdfColumn & { excelWidth?: number })[] = [];
    let rows: Record<string, any>[] = [];
    let pdfRows: Record<string, any>[] = [];
    let summary: { label: string; value: string }[] = [];

    if (report === 'collections') {
      const data = await buildCollectionsReport({ from, to, branchId });
      title = 'Collection Report';
      filename = `collections-${from}-to-${to}`;
      columns = [
        { key: 'date', label: 'Date', width: 62 }, { key: 'receipt', label: 'Receipt', width: 95 },
        { key: 'customer', label: 'Customer', width: 105 }, { key: 'loan', label: 'Loan', width: 82 },
        { key: 'method', label: 'Method', width: 50, align: 'center' }, moneyCol('amount', 'Amount', 78),
        moneyCol('principal', 'Principal', 78), moneyCol('interest', 'Interest', 72), { key: 'agent', label: 'Agent', width: 68 },
        { key: 'status', label: 'Status', width: 52, align: 'center' },
      ];
      rows = data.rows.map((p) => ({
        date: dayString(p.paid_at), receipt: p.receipt_no, customer: p.customer_name, loan: p.loan_number, method: p.method,
        amount: p.amount, principal: p.principal_component, interest: p.interest_component, agent: p.agent_name || '', status: p.status,
      }));
      pdfRows = rows.map((p) => ({ ...p, amount: fmtMoney(p.amount), principal: fmtMoney(p.principal), interest: fmtMoney(p.interest) }));
      summary = [
        { label: 'Total collection (posted)', value: fmtMoney(data.summary.total_collection) },
        { label: 'Payments', value: `${data.summary.count} posted / ${data.summary.reversed_count} reversed` },
        { label: 'Principal', value: fmtMoney(data.summary.principal_total) },
        { label: 'Interest income', value: fmtMoney(data.summary.interest_total) },
      ];
    } else if (report === 'outstanding') {
      const data = await buildOutstanding(branchId, loanType);
      title = 'Outstanding Report';
      filename = `outstanding-${stamp}`;
      columns = [
        { key: 'loan', label: 'Loan', width: 82 }, { key: 'type', label: 'Type', width: 50 },
        { key: 'customer', label: 'Customer', width: 110 }, { key: 'mobile', label: 'Mobile', width: 70 },
        moneyCol('principal', 'Principal', 76), moneyCol('out_principal', 'Outstanding principal', 86),
        moneyCol('out_interest', 'Outstanding interest', 82), moneyCol('out_total', 'Total outstanding', 82),
        { key: 'overdue', label: 'Overdue', width: 48, align: 'center' }, moneyCol('overdue_amount', 'Overdue amount', 76),
      ];
      rows = data.items.map((i) => ({
        loan: i.loan_number, type: i.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal', customer: i.customer_name, mobile: i.mobile,
        principal: i.principal, out_principal: i.outstanding_principal, out_interest: i.outstanding_interest, out_total: i.outstanding_total,
        overdue: i.overdue_count, overdue_amount: i.overdue_amount,
      }));
      pdfRows = rows.map((r) => ({ ...r, principal: fmtMoney(r.principal), out_principal: fmtMoney(r.out_principal), out_interest: fmtMoney(r.out_interest), out_total: fmtMoney(r.out_total), overdue_amount: fmtMoney(r.overdue_amount) }));
      summary = [
        { label: 'Outstanding principal', value: fmtMoney(data.summary.outstanding_principal) },
        { label: 'Outstanding interest', value: fmtMoney(data.summary.outstanding_interest) },
        { label: 'Total outstanding', value: fmtMoney(data.summary.outstanding_total) },
        { label: 'Overdue accounts', value: `${data.summary.overdue_accounts} (${fmtMoney(data.summary.overdue_amount)})` },
      ];
    } else if (report === 'profit_loss') {
      const data = await buildProfitLoss(from, to, branchId);
      title = 'Profit and Loss Statement';
      filename = `profit-loss-${from}-to-${to}`;
      columns = [{ key: 'group', label: 'Group', width: 220 }, { key: 'account', label: 'Account', width: 280 }, moneyCol('amount', 'Amount', 140) ];
      rows = [
        ...data.income.map((i) => ({ group: 'Income', account: i.account, amount: i.amount })),
        ...data.expenses.map((e) => ({ group: 'Expense', account: e.account, amount: e.amount })),
        { group: 'Result', account: 'Net profit', amount: data.net_profit },
      ];
      pdfRows = rows.map((r) => ({ ...r, amount: fmtMoney(r.amount) }));
      summary = [
        { label: 'Total income', value: fmtMoney(data.total_income) }, { label: 'Total expenses', value: fmtMoney(data.total_expenses) },
        { label: 'Net profit', value: fmtMoney(data.net_profit) },
      ];
    } else if (report === 'customers') {
      const p: unknown[] = [];
      const cond = branchId ? (p.push(branchId), ' AND c.branch_id = $1') : '';
      const r = await db.query<any>(
        `SELECT c.customer_code, c.full_name, c.mobile, c.city, c.kyc_status, b.name AS branch_name,
                (SELECT COUNT(*)::int FROM loans l WHERE l.customer_id = c.id) AS loans,
                COALESCE((SELECT SUM(l.outstanding_principal + l.outstanding_interest) FROM loans l WHERE l.customer_id = c.id AND l.status='active'),0) AS outstanding
         FROM customers c JOIN branches b ON b.id = c.branch_id WHERE 1=1${cond} ORDER BY c.created_at DESC`, p
      );
      title = 'Customer Report'; filename = `customers-${stamp}`;
      columns = [
        { key: 'code', label: 'Customer ID', width: 95 }, { key: 'name', label: 'Full name', width: 150 },
        { key: 'mobile', label: 'Mobile', width: 85 }, { key: 'city', label: 'City', width: 90 },
        { key: 'kyc', label: 'KYC', width: 65, align: 'center' }, { key: 'loans', label: 'Loans', width: 50, align: 'center' },
        moneyCol('outstanding', 'Outstanding', 100), { key: 'branch', label: 'Branch', width: 95 },
      ];
      rows = r.rows.map((x) => ({ code: x.customer_code, name: x.full_name, mobile: x.mobile, city: x.city || '', kyc: x.kyc_status, loans: Number(x.loans), outstanding: num(x.outstanding), branch: x.branch_name }));
      pdfRows = rows.map((x) => ({ ...x, outstanding: fmtMoney(x.outstanding) }));
      summary = [{ label: 'Customers', value: String(rows.length) }, { label: 'Total outstanding', value: fmtMoney(rows.reduce((s, x) => s + x.outstanding, 0)) }];
    } else if (report === 'loans') {
      const p: unknown[] = [];
      const cond = branchId ? (p.push(branchId), ' AND l.branch_id = $1') : '';
      const r = await db.query<any>(
        `SELECT l.loan_number, l.loan_type, c.full_name AS customer_name, l.principal, l.interest_rate, l.interest_method,
                l.payment_frequency, l.status, l.total_paid, l.outstanding_principal + l.outstanding_interest AS outstanding, l.start_date
         FROM loans l JOIN customers c ON c.id = l.customer_id WHERE 1=1${cond} ORDER BY l.created_at DESC`, p
      );
      title = 'Loan Portfolio Report'; filename = `loans-${stamp}`;
      columns = [
        { key: 'loan', label: 'Loan', width: 88 }, { key: 'type', label: 'Type', width: 58 }, { key: 'customer', label: 'Customer', width: 120 },
        moneyCol('principal', 'Principal', 80), { key: 'rate', label: 'Rate %', width: 48, align: 'right' },
        { key: 'frequency', label: 'Frequency', width: 62 }, { key: 'status', label: 'Status', width: 55 },
        moneyCol('paid', 'Paid', 78), moneyCol('outstanding', 'Outstanding', 82), { key: 'start', label: 'Start date', width: 74 },
      ];
      rows = r.rows.map((l) => ({ loan: l.loan_number, type: l.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal', customer: l.customer_name, principal: num(l.principal), rate: num(l.interest_rate), frequency: l.payment_frequency, status: l.status, paid: num(l.total_paid), outstanding: num(l.outstanding), start: dayString(l.start_date) }));
      pdfRows = rows.map((l) => ({ ...l, principal: fmtMoney(l.principal), paid: fmtMoney(l.paid), outstanding: fmtMoney(l.outstanding) }));
      summary = [{ label: 'Loans', value: String(rows.length) }, { label: 'Total principal', value: fmtMoney(rows.reduce((s, l) => s + l.principal, 0)) }, { label: 'Total outstanding', value: fmtMoney(rows.reduce((s, l) => s + l.outstanding, 0)) }];
    } else if (report === 'cash_book' || report === 'bank_book') {
      const isCash = report === 'cash_book';
      const data = await buildCashBook({ accountName: isCash ? 'Cash in Hand' : 'Bank', from, to, branchId });
      title = isCash ? 'Cash Book' : 'Bank Book'; filename = `${isCash ? 'cash' : 'bank'}-book-${from}-to-${to}`;
      columns = [
        { key: 'date', label: 'Date', width: 76 }, { key: 'entry', label: 'Entry', width: 100 }, { key: 'description', label: 'Description', width: 340 },
        moneyCol('debit', 'Receipt', 110), moneyCol('credit', 'Payment', 110), moneyCol('balance', 'Balance', 115),
      ];
      rows = data.entries.map((e) => ({ date: e.entry_date, entry: e.entry_no, description: e.description, debit: e.debit, credit: e.credit, balance: e.balance }));
      pdfRows = rows.map((e) => ({ ...e, debit: fmtMoney(e.debit), credit: fmtMoney(e.credit), balance: fmtMoney(e.balance) }));
      summary = [{ label: 'Opening balance', value: fmtMoney(data.opening_balance) }, { label: 'Receipts', value: fmtMoney(data.total_debit) }, { label: 'Payments', value: fmtMoney(data.total_credit) }, { label: 'Closing balance', value: fmtMoney(data.closing_balance) }];
    } else if (report === 'expenses') {
      const p: unknown[] = [from, to];
      let cond = '';
      if (branchId) { p.push(branchId); cond = ' AND e.branch_id = $3'; }
      const r = await db.query<any>(
        `SELECT e.expense_date, e.category, e.description, e.amount, e.payment_method, b.name AS branch_name
         FROM expenses e JOIN branches b ON b.id = e.branch_id
         WHERE e.expense_date >= $1::date AND e.expense_date <= $2::date${cond} ORDER BY e.expense_date DESC`, p
      );
      title = 'Expense Report'; filename = `expenses-${from}-to-${to}`;
      columns = [
        { key: 'date', label: 'Date', width: 78 }, { key: 'category', label: 'Category', width: 110 }, { key: 'description', label: 'Description', width: 240 },
        { key: 'method', label: 'Method', width: 65, align: 'center' }, moneyCol('amount', 'Amount', 95), { key: 'branch', label: 'Branch', width: 95 },
      ];
      rows = r.rows.map((e) => ({ date: dayString(e.expense_date), category: e.category, description: e.description, method: e.payment_method, amount: num(e.amount), branch: e.branch_name }));
      pdfRows = rows.map((e) => ({ ...e, amount: fmtMoney(e.amount) }));
      summary = [{ label: 'Expenses', value: String(rows.length) }, { label: 'Total', value: fmtMoney(rows.reduce((s, e) => s + e.amount, 0)) }];
    } else if (report === 'daily_closing') {
      const date = dateStr(req.query.date, today());
      const data = await buildDailyClosing(date, branchId);
      title = 'Daily Closing Report'; filename = `daily-closing-${date}`;
      columns = [{ key: 'item', label: 'Item', width: 360 }, moneyCol('amount', 'Amount', 200) ];
      rows = [
        { item: 'Cash opening balance', amount: data.cash.opening }, { item: 'Cash receipts', amount: data.cash.receipts },
        { item: 'Cash payments', amount: data.cash.payments }, { item: 'Cash closing balance', amount: data.cash.closing },
        { item: 'Bank opening balance', amount: data.bank.opening }, { item: 'Bank receipts', amount: data.bank.receipts },
        { item: 'Bank payments', amount: data.bank.payments }, { item: 'Bank closing balance', amount: data.bank.closing },
        { item: 'Collections (posted payments)', amount: data.collections.total }, { item: 'Expenses', amount: data.expenses.total },
        { item: 'Loans disbursed', amount: data.disbursements.total },
      ];
      pdfRows = rows.map((r) => ({ ...r, amount: fmtMoney(r.amount) }));
      summary = [{ label: 'Date', value: date }, { label: 'Cash closing', value: fmtMoney(data.cash.closing) }, { label: 'Bank closing', value: fmtMoney(data.bank.closing) }, { label: 'Collections', value: fmtMoney(data.collections.total) }];
    } else {
      throw new Error('Unknown report type');
    }

    const subtitle = `${branchName} | ${from} to ${to}`;
    if (format === 'xlsx') {
      await sendExcel(res, `${filename}.xlsx`, [{
        name: title.slice(0, 28),
        columns: columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.round((c.excelWidth || c.width) / 6)) })),
        rows,
      }]);
    } else if (format === 'csv') {
      const csvRows = rows.map((row) => {
        const out: Record<string, unknown> = {};
        columns.forEach((c) => { out[c.label] = row[c.key]; });
        return out;
      });
      sendCsv(res, `${filename}.csv`, csvRows);
    } else {
      streamTablePdf(res, `${filename}.pdf`, title, subtitle, columns.map(({ excelWidth: _e, ...c }) => c), pdfRows, summary);
    }
  })
);

export default router;
