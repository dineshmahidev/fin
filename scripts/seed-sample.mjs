/** Seed realistic sample data into a running FinancePro API. Usage: node scripts/seed-sample.mjs [baseUrl] */
const BASE = process.argv[2] || 'http://localhost:4000';

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) {
    console.error(`  FAIL ${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  }
  return { status: res.status, ok: res.ok, data };
}

function dateOnly(d) { return d.toISOString().slice(0, 10); }
function addDays(s, n) { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return dateOnly(d); }
function addMonths(s, n) {
  const d = new Date(s + 'T00:00:00Z'); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return dateOnly(d);
}

async function login(email, password) {
  const r = await request('/api/auth/login', { method: 'POST', body: { email, password } });
  if (!r.ok) throw new Error('login failed ' + email);
  return r.data;
}

async function main() {
  console.log(`Seeding sample data -> ${BASE}`);
  const admin = await login('admin@financepro.local', 'Admin@12345');
  const manager = await login('manager@financepro.local', 'Manager@12345');
  const agent = await login('agent@financepro.local', 'Agent@12345');
  const adminToken = admin.token, managerToken = manager.token, agentToken = agent.token;
  const branchId = admin.user.branchId;
  const agentId = agent.user.id;

  const today = dateOnly(new Date());

  const customers = [
    { full_name: 'Ravi Kumar', mobile: '9000000000', address: '12 Anna Nagar, Chennai', city: 'Chennai', pincode: '600040', aadhaar: '123456789012', pan: 'ABCDE1234F', kyc_status: 'verified', nominee_name: 'Meena Kumar', nominee_mobile: '9000000000', nominee_relation: 'Spouse', guarantor_name: 'Suresh Kumar', guarantor_mobile: '9000000000', guarantor_address: '5 Mount Road, Chennai', guarantor_relation: 'Brother', notes: 'Good repayment history' },
    { full_name: 'Priya Sharma', mobile: '9000000000', address: '45 T Nagar, Chennai', city: 'Chennai', pincode: '600017', aadhaar: '234567890123', pan: 'BCDEF2345G', kyc_status: 'verified', nominee_name: 'Anil Sharma', nominee_mobile: '9000000000', nominee_relation: 'Husband' },
    { full_name: 'Mohammed Ali', mobile: '9000000000', address: '8 Triplicane, Chennai', city: 'Chennai', pincode: '600005', aadhaar: '345678901234', pan: 'CDEFG3456H', kyc_status: 'pending' },
    { full_name: 'Lakshmi Venkat', mobile: '9000000000', address: '22 Adyar, Chennai', city: 'Chennai', pincode: '600020', aadhaar: '456789012345', pan: 'DEFGH4567I', kyc_status: 'verified' },
    { full_name: 'Karthik Rajan', mobile: '9000000000', address: '7 Velachery, Chennai', city: 'Chennai', pincode: '600042', aadhaar: '567890123456', pan: 'EFGHI5678J', kyc_status: 'rejected', notes: 'PAN mismatch' },
    { full_name: 'Anitha Devi', mobile: '9000000000', address: '33 Porur, Chennai', city: 'Chennai', pincode: '600116', aadhaar: '678901234567', pan: 'FGHIJ6789K', kyc_status: 'verified' },
  ];

  const custIds = [];
  for (const c of customers) {
    const r = await request('/api/customers', { token: managerToken, method: 'POST', body: c });
    if (r.ok) { custIds.push(r.data.id); console.log('customer', r.data.customer_code, r.data.full_name); }
  }

  // Loan 1: vehicle, active, partial payments
  const l1 = await request('/api/loans', { token: agentToken, method: 'POST', body: {
    customer_id: custIds[0], loan_type: 'vehicle', principal: 100000, interest_rate: 12, interest_method: 'reducing',
    tenure_count: 12, payment_frequency: 'monthly', start_date: addMonths(today, -2), first_due_date: addMonths(today, -1),
    purpose: 'Working capital', disbursement_method: 'cash',
    vehicle: { registration_number: 'TN 01 AB 1234', vehicle_type: 'Car', make_model: 'Maruti Swift', owner_name: 'Ravi Kumar', rc_number: 'RC-001', valuation: 350000, valuation_date: today, valuation_source: 'Independent valuer' },
  }});
  if (l1.ok) {
    await request(`/api/loans/${l1.data.id}/approve`, { token: managerToken, method: 'POST', body: { note: 'Documents verified' } });
    await request(`/api/loans/${l1.data.id}/verify-rc`, { token: managerToken, method: 'POST', body: { verified: true, note: 'RC checked' } });
    // pay 2 EMIs
    const detail = await request(`/api/loans/${l1.data.id}`, { token: managerToken });
    const emi = detail.data.schedule[0].total_due;
    await request('/api/payments', { token: agentToken, method: 'POST', body: { loan_id: l1.data.id, amount: emi, method: 'cash', notes: 'EMI 1' } });
    await request('/api/payments', { token: managerToken, method: 'POST', body: { loan_id: l1.data.id, amount: emi, method: 'upi', reference: 'UTR1001', agent_id: agentId, notes: 'EMI 2' } });
    console.log('loan1 active', l1.data.loan_number);
  }

  // Loan 2: personal, settled
  const l2 = await request('/api/loans', { token: managerToken, method: 'POST', body: {
    customer_id: custIds[1], loan_type: 'personal', principal: 50000, interest_rate: 10, interest_method: 'flat',
    tenure_count: 10, payment_frequency: 'weekly', start_date: addMonths(today, -1), first_due_date: addDays(today, -20),
    purpose: 'Medical expenses', disbursement_method: 'bank',
  }});
  if (l2.ok) {
    const ap = await request(`/api/loans/${l2.data.id}/approve`, { token: adminToken, method: 'POST', body: {} });
    const settleAmount = ap.data.settlement_amount;
    await request('/api/payments', { token: managerToken, method: 'POST', body: { loan_id: l2.data.id, amount: settleAmount, method: 'bank', payment_type: 'settlement' } });
    console.log('loan2 settled', l2.data.loan_number);
  }

  // Loan 3: pending
  const l3 = await request('/api/loans', { token: agentToken, method: 'POST', body: {
    customer_id: custIds[2], loan_type: 'vehicle', principal: 75000, interest_rate: 14, interest_method: 'reducing',
    tenure_count: 6, payment_frequency: 'monthly', start_date: today, first_due_date: addMonths(today, 1),
    purpose: 'Business', disbursement_method: 'cash',
    vehicle: { registration_number: 'TN 09 CD 5678', vehicle_type: 'Bike', make_model: 'Honda Activa', owner_name: 'Mohammed Ali', rc_number: 'RC-002', valuation: 90000, valuation_date: today, valuation_source: 'Dealer' },
  }});
  if (l3.ok) console.log('loan3 pending', l3.data.loan_number);

  // Loan 4: active with overdue (first due in past)
  const l4 = await request('/api/loans', { token: managerToken, method: 'POST', body: {
    customer_id: custIds[3], loan_type: 'personal', principal: 30000, interest_rate: 18, interest_method: 'reducing',
    tenure_count: 6, payment_frequency: 'monthly', start_date: addMonths(today, -3), first_due_date: addMonths(today, -2),
    purpose: 'Education', disbursement_method: 'cash',
  }});
  if (l4.ok) {
    await request(`/api/loans/${l4.data.id}/approve`, { token: managerToken, method: 'POST', body: {} });
    console.log('loan4 active-overdue', l4.data.loan_number);
  }

  // Loan 5: rejected
  const l5 = await request('/api/loans', { token: agentToken, method: 'POST', body: {
    customer_id: custIds[4], loan_type: 'personal', principal: 20000, interest_rate: 20, interest_method: 'flat',
    tenure_count: 4, payment_frequency: 'weekly', start_date: today, first_due_date: addDays(today, 7),
    purpose: 'Personal', disbursement_method: 'bank',
  }});
  if (l5.ok) {
    await request(`/api/loans/${l5.data.id}/reject`, { token: managerToken, method: 'POST', body: { note: 'KYC rejected' } });
    console.log('loan5 rejected', l5.data.loan_number);
  }

  // Expenses
  for (const e of [
    { category: 'Office rent', description: 'Branch rent', amount: 15000, payment_method: 'bank', expense_date: addMonths(today, 0).slice(0, 8) + '05' },
    { category: 'Stationery', description: 'Printing and forms', amount: 1200, payment_method: 'cash', expense_date: today },
    { category: 'Travel', description: 'Field collection travel', amount: 800, payment_method: 'cash', expense_date: addDays(today, -3) },
  ]) {
    await request('/api/accounting/expenses', { token: managerToken, method: 'POST', body: e });
  }
  console.log('expenses added');

  // Notifications already generated by system; add a manual one
  await request('/api/notifications', { token: managerToken }); // list
  console.log('Done.');
}

main().catch((e) => { console.error(e); process.exit(1); });
