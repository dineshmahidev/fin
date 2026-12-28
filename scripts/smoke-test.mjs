/**
 * FinancePro API smoke test.
 * Run against a disposable server:  node scripts/smoke-test.mjs http://localhost:4100
 */
const BASE = process.argv[2] || 'http://localhost:4100';
let passed = 0;
const failures = [];

function check(cond, message) {
  if (cond) { passed++; console.log(`  ok - ${message}`); }
  else { failures.push(message); console.log(`  FAIL - ${message}`); }
}

async function request(path, { method = 'GET', token, body, raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
  if (raw) return res;
  const text = await res.text();
  let data;
  try { data = amountJson(text); } catch { data = text; }
  return { status: res.status, ok: res.ok, data, text };
}
function amountJson(t) { return JSON.parse(t); }

function dateOnly(d) { return d.toISOString().slice(0, 10); }
function addMonths(dateStr, months) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return dateOnly(d);
}

async function main() {
  console.log(`FinancePro smoke test -> ${BASE}`);
  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const adminLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'admin@financepro.local', password: 'Admin@12345' } });
  check(adminLogin.ok && adminLogin.data.token, 'admin sign in');
  const admin = adminLogin.data.token;
  const mgrLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'manager@financepro.local', password: 'Manager@12345' } });
  check(mgrLogin.ok, 'manager sign in');
  const manager = mgrLogin.data.token;
  const agentLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'agent@financepro.local', password: 'Agent@12345' } });
  check(agentLogin.ok, 'collection agent sign in');
  const seedAgent = agentLogin.data.token;
  const agentId = agentLogin.data.user.id;

  const badLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'admin@financepro.local', password: 'wrong' } });
  check(badLogin.status === 401, 'wrong password is rejected');

  // Customer CRUD
  const today = dateOnly(new Date());
  const customer = await request('/api/customers', {
    token: manager, method: 'POST',
    body: {
      full_name: 'Ravi Kumar', mobile: '9876543210', address: '12 Anna Nagar, Chennai', city: 'Chennai', pincode: '600040',
      aadhaar: '123456789012', pan: 'ABCDE1234F', nominee_name: 'Meena Kumar', nominee_mobile: '9876500000', nominee_relation: 'Spouse',
      guarantor_name: 'Suresh Kumar', guarantor_mobile: '9876511111', guarantor_address: '5 Mount Road, Chennai', guarantor_relation: 'Brother',
    },
  });
  check(customer.status === 201 && customer.data.customer_code.startsWith('CUS-'), 'customer created with ID');
  check(customer.data.aadhaar_masked === 'XXXX XXXX 9012' && !JSON.stringify(customer.data).includes('123456789012'), 'Aadhaar is masked and raw value is not returned');
  const customerId = customer.data.id;
  const updatedCustomer = await request(`/api/customers/${customerId}`, { token: manager, method: 'PUT', body: { kyc_status: 'verified', city: 'Chennai' } });
  check(updatedCustomer.ok && updatedCustomer.data.kyc_status === 'verified', 'customer updated and KYC verified');

  // Customer photo + document upload
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const photoForm = new FormData();
  photoForm.append('photo', new Blob([png], { type: 'image/png' }), 'photo.png');
  const photoRes = await request(`/api/customers/${customerId}/photo`, { token: manager, method: 'POST', body: photoForm });
  check(photoRes.status === 201, 'customer photograph uploaded');
  const photo = await request(`/api/customers/${customerId}/photo`, { token: manager, raw: true });
  check(photo.ok && (photo.headers.get('content-type') || '').startsWith('image/png'), 'customer photograph is stored and served securely');

  const docForm = new FormData();
  docForm.append('document', new Blob([Buffer.from('%PDF-1.4 test document')], { type: 'application/pdf' }), 'aadhaar.pdf');
  docForm.append('doc_type', 'Aadhaar');
  const doc = await request(`/api/customers/${customerId}/documents`, { token: manager, method: 'POST', body: docForm });
  check(doc.status === 201 && doc.data.id, 'customer document uploaded');
  const docDl = await request(`/api/customers/documents/${doc.data.id}/download`, { token: manager, raw: true });
  check(docDl.ok && docDl.headers.get('content-type') === 'application/pdf', 'document download works');
  const customerTokenDownload = await request(`/api/customers/documents/${doc.data.id}/download`, { raw: true });
  check(customerTokenDownload.status === 401, 'document download needs authentication');

  // Vehicle RC loan
  const firstDue = addMonths(today, 1);
  const vehicleLoan = await request('/api/loans', {
    token: agent(), method: 'POST',
    body: {
      customer_id: customerId, loan_type: 'vehicle', principal: 100000, interest_rate: 12, interest_method: 'reducing',
      tenure_count: 12, payment_frequency: 'monthly', start_date: today, first_due_date: firstDue, purpose: 'Working capital', disbursement_method: 'cash',
      vehicle: { registration_number: 'tn 01 ab 1234', vehicle_type: 'Car', make_model: 'Maruti Swift', owner_name: 'Ravi Kumar', rc_number: 'RC-TEST-001', valuation: 350000, valuation_date: today, valuation_source: 'Independent valuer' },
    },
  });
  function agent() { return seedAgent; }
  if (!vehicleLoan.ok) console.log('VEHICLE ERROR:', vehicleLoan.status, vehicleLoan.text);
  check(vehicleLoan.status === 201 && vehicleLoan.data.status === 'pending', 'vehicle loan application created');
  const vLoan = vehicleLoan.data;
  check(vLoan.loan_number.startsWith('VH-') && vLoan.schedule.length === 12, 'vehicle loan number and 12-instalment schedule generated');
  const sumPrincipal = Math.round(vLoan.schedule.reduce((s, x) => s + x.principal_due, 0) * 100) / 100;
  check(sumPrincipal === 100000, 'reducing schedule repays the full principal');
  check(vLoan.overdue_count === 0, 'new loan has no overdue instalments');

  const deniedApprove = await request(`/api/loans/${vLoan.id}/approve`, { token: seedAgent, method: 'POST', body: {} });
  check(deniedApprove.status === 403, 'agent cannot approve a loan');
  const approved = await request(`/api/loans/${vLoan.id}/approve`, { token: manager, method: 'POST', body: { note: 'Documents verified' } });
  check(approved.ok && approved.data.status === 'active', 'manager approves and disburses vehicle loan');
  const rc = await request(`/api/loans/${vLoan.id}/verify-rc`, { token: manager, method: 'POST', body: { verified: true, note: 'RC checked with Vahan' } });
  check(rc.ok && rc.data.vehicle.rc_verified === true, 'vehicle RC ownership verified');

  const customerDetail = await request(`/api/customers/${customerId}`, { token: manager });
  check(customerDetail.ok && customerDetail.data.loans.length === 1 && customerDetail.data.documents.length === 1, 'customer profile shows loan and document history');

  // First instalment payment
  const emi = approved.data.schedule[0].total_due;
  const pay = await request('/api/payments', {
    token: seedAgent, method: 'POST',
    body: { loan_id: vLoan.id, amount: emi, method: 'cash', payment_type: 'regular', notes: 'First EMI collected' },
  });
  check(pay.status === 201 && pay.data.payment.receipt_no.startsWith('RCPT-'), 'collection recorded with receipt number');
  check(pay.data.payment.principal_component + pay.data.payment.interest_component === emi || Math.abs(pay.data.payment.principal_component + pay.data.payment.interest_component - emi) < 0.011, 'payment split into principal and interest');
  const afterPay = await request(`/api/loans/${vLoan.id}`, { token: seedAgent });
  check(afterPay.data.schedule[0].status === 'paid', 'instalment marked paid automatically');
  check(Math.abs(afterPay.data.outstanding_principal - (100000 - pay.data.payment.principal_component)) < 0.011, 'outstanding principal reduced automatically');
  check(Math.abs(afterPay.data.outstanding_interest - (approved.data.total_interest - pay.data.payment.interest_component)) < 0.011, 'outstanding interest reduced automatically');
  check(afterPay.data.total_paid === emi, 'loan total paid is updated');

  const receiptPdf = await request(`/api/payments/${pay.data.payment.id}/receipt`, { token: seedAgent, raw: true });
  const receiptBytes = Buffer.from(await receiptPdf.arrayBuffer());
  check(receiptPdf.ok && receiptBytes.subarray(0, 4).toString() === '%PDF' && receiptBytes.length > 800, 'payment receipt PDF generated');

  const overpay = await request('/api/payments', { token: seedAgent, method: 'POST', body: { loan_id: vLoan.id, amount: 9999999, method: 'cash' } });
  check(overpay.status === 400, 'overpayment is rejected');

  // Reversal workflow: manager requests, admin approves
  const revReq = await request(`/api/payments/${pay.data.payment.id}/reverse`, { token: manager, method: 'POST', body: { reason: 'Cash entry was recorded twice' } });
  check(revReq.status === 202 && revReq.data.status === 'pending', 'manager reversal request waits for admin approval');
  const adminDirect = await request(`/api/payments/${pay.data.payment.id}/reverse`, { token: admin, method: 'POST', body: { reason: 'Should wait for approval' } });
  check(adminDirect.status === 409, 'second reversal request for the same payment is blocked');
  const listReq = await request('/api/payments/reversals?status=pending', { token: admin });
  const pendingReq = listReq.data.items.find((r) => r.payment_id === pay.data.payment.id);
  check(Boolean(pendingReq), 'pending reversal is listed for admin');
  const agentApprove = await request(`/api/payments/reversals/${pendingReq.id}/approve`, { token: manager, method: 'POST', body: {} });
  check(agentApprove.status === 403, 'manager cannot approve a reversal');
  const approveRev = await request(`/api/payments/reversals/${pendingReq.id}/approve`, { token: admin, method: 'POST', body: { note: 'Approved after cash check' } });
  check(approveRev.ok && approveRev.data.payment.status === 'reversed', 'admin approves reversal');
  const afterRev = await request(`/api/loans/${vLoan.id}`, { token: manager });
  check(afterRev.data.status === 'active' && afterRev.data.schedule[0].status === 'pending' && Math.abs(afterRev.data.outstanding_principal - 100000) < 0.01, 'reversal restores schedule, loan balance and status');

  // Partial collection on vehicle loan
  const partial = await request('/api/payments', { token: manager, method: 'POST', body: { loan_id: vLoan.id, amount: 5000, method: 'upi', reference: 'UTR123456', agent_id: agentId } });
  check(partial.status === 201 && partial.data.payment.amount === 5000 && partial.data.loan.status === 'active', 'partial payment accepted and assigned to an agent');
  const loanAfterPartial = (await request(`/api/loans/${vLoan.id}`, { token: manager })).data;
  const ledger = await request(`/api/accounting/ledger?loanId=${vLoan.id}&from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  check(ledger.ok && Math.abs(ledger.data.closing_balance - (100000 - 5000)) < 0.01, 'loan ledger closing balance matches outstanding after reversal and partial payment');

  // Personal loan with flat interest and weekly frequency, then final settlement
  const personalLoan = await request('/api/loans', {
    token: manager, method: 'POST',
    body: {
      customer_id: customerId, loan_type: 'personal', principal: 50000, interest_rate: 10, interest_method: 'flat',
      tenure_count: 10, payment_frequency: 'weekly', start_date: today, first_due_date: addMonths(today, 0) === today ? dateOnly(new Date(Date.now() + 7 * 86400000)) : today,
      purpose: 'Medical expenses', disbursement_method: 'bank',
    },
  });
  check(personalLoan.status === 201 && personalLoan.data.loan_type === 'personal' && personalLoan.data.schedule.length === 10, 'personal loan application created');
  let pLoan = personalLoan.data;
  if (pLoan.first_due_date <= today) {
    // Ensure first due date is after start (server requires it not before start; equal is allowed).
  }
  const pApproved = await request(`/api/loans/${pLoan.id}/approve`, { token: admin, method: 'POST', body: {} });
  check(pApproved.ok && pApproved.data.status === 'active', 'personal loan approved and disbursed through bank');
  const stmt = await request(`/api/loans/${pLoan.id}/settlement`, { token: manager, raw: true });
  const stmtBytes = Buffer.from(await stmt.arrayBuffer());
  check(stmt.ok && stmtBytes.subarray(0, 4).toString() === '%PDF' && stmtBytes.length > 1000, 'settlement statement PDF generated');
  const settleAmount = pApproved.data.settlement_amount;
  const wrongSettle = await request('/api/payments', { token: manager, method: 'POST', body: { loan_id: pLoan.id, amount: 1000, method: 'bank', payment_type: 'settlement' } });
  check(wrongSettle.status === 400, 'part payment cannot be marked as final settlement');
  const settle = await request('/api/payments', { token: manager, method: 'POST', body: { loan_id: pLoan.id, amount: settleAmount, method: 'bank', payment_type: 'settlement' } });
  check(settle.status === 201 && settle.data.loan.status === 'settled', 'final settlement closes the loan');
  const pAfter = await request(`/api/loans/${pLoan.id}`, { token: manager });
  check(pAfter.data.outstanding_principal === 0 && pAfter.data.outstanding_interest === 0 && pAfter.data.status === 'settled', 'settled loan has zero outstanding');
  const closedPay = await request('/api/payments', { token: manager, method: 'POST', body: { loan_id: pLoan.id, amount: 100, method: 'cash' } });
  check(closedPay.status === 409, 'settled loan rejects new payments');

  // Expenses and accounting
  const expense = await request('/api/accounting/expenses', { token: manager, method: 'POST', body: { category: 'Office rent', description: 'Branch rent for December', amount: 1500, payment_method: 'cash', expense_date: today } });
  check(expense.status === 201 && expense.data.id, 'expense recorded');
  const expUpdate = await request(`/api/accounting/expenses/${expense.data.id}`, { token: manager, method: 'PUT', body: { category: 'Office rent', description: 'Branch rent for December (revised)', amount: 2000, payment_method: 'cash', expense_date: today } });
  check(expUpdate.ok && expUpdate.data.amount === 2000, 'expense updated');
  const pl = await request(`/api/accounting/profit-loss?from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  const interestPosted = Math.round(pay.data.payment.interest_component * 100) / 100;
  check(pl.ok && Math.abs(pl.data.total_expenses - 2000) < 0.01, 'profit and loss includes expense');
  check(Math.abs(pl.data.total_income - (partial.data.payment.interest_component + settle.data.payment.interest_component)) < 0.02, 'income equals posted interest (reversed payment excluded)');
  const trial = await request(`/api/accounting/trial-balance?from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  check(trial.ok && Math.abs(trial.data.total_debit - trial.data.total_credit) < 0.01, 'trial balance is balanced (double-entry)');
  const cashBook = await request(`/api/accounting/cash-book?from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  check(cashBook.ok && cashBook.data.entries.length > 0 && cashBook.data.closing_balance === cashBook.data.entries[cashBook.data.entries.length - 1].balance, 'cash book running balance is consistent');
  const daily = await request(`/api/accounting/daily-closing?date=${today}`, { token: manager });
  check(daily.ok && daily.data.collections.total >= 0 && daily.data.expenses.total === 2000, 'daily closing is generated');
  const agentAccounting = await request('/api/accounting/profit-loss', { token: seedAgent });
  check(agentAccounting.status === 403, 'agent cannot access profit and loss');
  const expDelete = await request(`/api/accounting/expenses/${expense.data.id}`, { token: manager, method: 'DELETE' });
  check(expDelete.ok, 'expense deleted with its journal');
  const trial2 = await request(`/api/accounting/trial-balance?from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  check(Math.abs(trial2.data.total_debit - trial2.data.total_credit) < 0.01, 'books stay balanced after expense deletion');

  // Dashboard + reports
  const dashboard = await request('/api/dashboard', { token: manager });
  check(dashboard.ok && dashboard.data.metrics.total_customers === 1 && dashboard.data.metrics.active_loans === 1, 'dashboard metrics use live data');
  const expectedCollection = 5000 + settleAmount;
  check(Math.abs(dashboard.data.metrics.today_collection - expectedCollection) < 0.02 && Math.abs(dashboard.data.metrics.month_collection - expectedCollection) < 0.02, 'dashboard collection totals exclude reversed payment');
  check(dashboard.data.trends.length === 6, 'dashboard has six-month collection trend');
  const agentDashboard = await request('/api/dashboard', { token: seedAgent });
  const agentId2 = agentLogin.data.user.id;
  if (!agentDashboard.ok || agentDashboard.data.metrics.my_collection_month !== 5000) console.log('AGENT DASH:', agentDashboard.status, JSON.stringify(agentDashboard.data));
  check(await (async () => {
    // The original seed agent was reassigned the partial payment, so their own collection should be 5000.
    return agentDashboard.ok && agentDashboard.data.metrics.my_collection_month === 5000 && Math.abs(agentDashboard.data.metrics.month_collection - expectedCollection) < 0.02;
  })(), 'agent dashboard shows own collection and branch collection');
  check(agentDashboard.data.metrics.net_profit_month === undefined, 'agent dashboard hides company profit');
  const collReport = await request(`/api/reports/collections?from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager });
  check(collReport.ok && Math.abs(collReport.data.summary.total_collection - expectedCollection) < 0.02 && collReport.data.summary.reversed_count === 1, 'collection report separates posted and reversed payments');
  const outstandingReport = await request('/api/reports/outstanding', { token: manager });
  check(outstandingReport.ok && outstandingReport.data.summary.accounts === 1 && Math.abs(outstandingReport.data.summary.outstanding_total - loanAfterPartial.outstanding_total) < 0.02, 'outstanding report lists active loan');
  const pdfExport = await request(`/api/reports/export?report=outstanding&format=pdf`, { token: manager, raw: true });
  const pdfBuf = Buffer.from(await pdfExport.arrayBuffer());
  check(pdfExport.ok && pdfBuf.subarray(0, 4).toString() === '%PDF' && pdfBuf.length > 1000, 'PDF report export works');
  const xlsxExport = await request(`/api/reports/export?report=collections&format=xlsx&from=${today.slice(0, 8)}01&to=${addMonths(today, 1)}`, { token: manager, raw: true });
  const xlsxBuf = Buffer.from(await xlsxExport.arrayBuffer());
  check(xlsxExport.ok && xlsxBuf.subarray(0, 2).toString() === 'PK' && xlsxBuf.length > 1000, 'Excel report export works');
  const csvExport = await request(`/api/reports/export?report=loans&format=csv`, { token: manager, raw: true });
  check(csvExport.ok && (await csvExport.text()).includes('Loan'), 'CSV report export works');

  // Notifications + WhatsApp configuration guard
  const notif = await request('/api/notifications', { token: manager });
  check(notif.ok && notif.data.items.length > 0, 'in-app notifications are generated for staff');
  const readAll = await request('/api/notifications/read-all', { token: manager, method: 'POST', body: {} });
  check(readAll.ok, 'notifications can be marked read');
  const wa = await request('/api/notifications/whatsapp', { token: manager, method: 'POST', body: { customer_id: customerId, message: 'Dear Ravi, your EMI is due soon.' } });
  check(wa.ok && wa.data.sent === false && wa.data.status === 'not_configured', 'WhatsApp reports not configured without API credentials (no fake send)');
  const waLog = await request('/api/notifications/log/whatsapp', { token: manager });
  check(waLog.ok && waLog.data.items.length === 1, 'WhatsApp attempt is written to delivery log');

  // Staff lifecycle
  const newStaff = await request('/api/staff', { token: admin, method: 'POST', body: { name: 'Priya Field Agent', email: 'priya@financepro.local', mobile: '9000012345', role: 'agent', branchId: adminLogin.data.user.branchId, password: 'Welcome@1234' } });
  check(newStaff.status === 201, 'admin creates a staff account');
  const newLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'priya@financepro.local', password: 'Welcome@1234' } });
  check(newLogin.ok && newLogin.data.user.mustChangePassword === true, 'new staff must change password');
  const newToken = newLogin.data.token;
  const changePw = await request('/api/auth/change-password', { token: newToken, method: 'POST', body: { currentPassword: 'Welcome@1234', newPassword: 'Priya@2026pass' } });
  check(changePw.ok, 'staff changes own password');
  const resetPw = await request(`/api/staff/${newStaff.data.id}/reset-password`, { token: admin, method: 'POST', body: {} });
  check(resetPw.ok && resetPw.data.temporaryPassword, 'admin resets staff password');
  const afterResetLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'priya@financepro.local', password: resetPw.data.temporaryPassword } });
  check(afterResetLogin.ok && afterResetLogin.data.user.mustChangePassword === true, 'temporary password works and forces change');
  const disable = await request(`/api/staff/${newStaff.data.id}`, { token: admin, method: 'DELETE' });
  check(disable.ok, 'admin disables staff account');
  const disabledLogin = await request('/api/auth/login', { method: 'POST', body: { email: 'priya@financepro.local', password: resetPw.data.temporaryPassword } });
  check(disabledLogin.status === 403, 'disabled staff cannot sign in');
  const disabledUse = await request('/api/customers', { token: afterResetLogin.data.token });
  check(disabledUse.status === 401, 'disabled staff token stops working immediately');
  const managerCreateStaff = await request('/api/staff', { token: manager, method: 'POST', body: { name: 'X Y', email: 'x@y.local', role: 'agent', branchId: adminLogin.data.user.branchId, password: 'Welcome@1234' } });
  check(managerCreateStaff.status === 403, 'manager cannot create staff accounts');

  // Audit + backup
  const audit = await request('/api/admin/audit?action=payment.reversed&limit=10', { token: admin });
  check(audit.ok && audit.data.items.some((a) => a.action === 'payment.reversed'), 'audit trail includes reversal');
  const auditAgent = await request('/api/admin/audit', { token: seedAgent });
  check(auditAgent.status === 403, 'agent cannot read audit log');
  const backup = await request('/api/admin/backups', { token: admin, method: 'POST', body: {} });
  check(backup.status === 201 && backup.data.id, 'manual backup created');
  const backupDl = await request(`/api/admin/backups/${backup.data.id}/download`, { token: admin, raw: true });
  const backupBuf = Buffer.from(await backupDl.arrayBuffer());
  check(backupDl.ok && backupBuf[0] === 0x1f && backupBuf[1] === 0x8b, 'backup file downloads as gzip');
  const managerBackup = await request('/api/admin/backups', { token: manager, method: 'POST', body: {} });
  check(managerBackup.status === 403, 'manager cannot create backups');

  // Authorization checks
  const noAuth = await request('/api/customers');
  check(noAuth.status === 401, 'customer list requires sign in');
  const agentList = await request('/api/customers?limit=5', { token: seedAgent });
  check(agentList.ok && agentList.data.items.every((c) => c.branch_id === agentLogin.data.user.branchId), 'agent customer list is branch-scoped');

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) { console.log('Failures:'); failures.forEach((f) => console.log(' - ' + f)); process.exit(1); }
}

main().catch((err) => { console.error('Smoke test aborted:', err); process.exit(1); });
