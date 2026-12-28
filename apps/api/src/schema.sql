-- FinancePro schema (PostgreSQL). All money columns are numeric(14,2).

CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  address text,
  city text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches(id),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  mobile text,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','manager','agent')),
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sequences (
  name text PRIMARY KEY,
  value bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY,
  customer_code text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES branches(id),
  full_name text NOT NULL,
  mobile text NOT NULL,
  email text,
  address text NOT NULL,
  city text,
  pincode text,
  photo_file text,
  aadhaar_enc text,
  aadhaar_last4 text,
  pan_enc text,
  pan_last4 text,
  kyc_status text NOT NULL DEFAULT 'pending' CHECK (kyc_status IN ('pending','verified','rejected')),
  nominee_name text,
  nominee_mobile text,
  nominee_relation text,
  guarantor_name text,
  guarantor_mobile text,
  guarantor_address text,
  guarantor_relation text,
  notes text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers(branch_id);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(full_name);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);

CREATE TABLE IF NOT EXISTS customer_documents (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  loan_id uuid,
  doc_type text NOT NULL,
  file_name text NOT NULL,
  stored_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  uploaded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS loans (
  id uuid PRIMARY KEY,
  loan_number text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES branches(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  loan_type text NOT NULL CHECK (loan_type IN ('vehicle','personal')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','closed','settled','rejected')),
  principal numeric(14,2) NOT NULL CHECK (principal > 0),
  interest_rate numeric(6,3) NOT NULL CHECK (interest_rate >= 0),
  interest_method text NOT NULL DEFAULT 'reducing' CHECK (interest_method IN ('reducing','flat')),
  tenure_count integer NOT NULL CHECK (tenure_count > 0 AND tenure_count <= 3600),
  payment_frequency text NOT NULL CHECK (payment_frequency IN ('daily','weekly','monthly')),
  start_date date NOT NULL,
  first_due_date date NOT NULL,
  total_interest numeric(14,2) NOT NULL,
  total_payable numeric(14,2) NOT NULL,
  total_paid numeric(14,2) NOT NULL DEFAULT 0,
  outstanding_principal numeric(14,2) NOT NULL,
  outstanding_interest numeric(14,2) NOT NULL,
  purpose text,
  disbursement_method text NOT NULL DEFAULT 'cash' CHECK (disbursement_method IN ('cash','bank')),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  approval_note text,
  closed_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loans_customer ON loans(customer_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
CREATE INDEX IF NOT EXISTS idx_loans_branch ON loans(branch_id);

CREATE TABLE IF NOT EXISTS vehicle_details (
  loan_id uuid PRIMARY KEY REFERENCES loans(id) ON DELETE CASCADE,
  registration_number text NOT NULL,
  vehicle_type text NOT NULL,
  make_model text,
  owner_name text NOT NULL,
  rc_number text,
  rc_verified boolean NOT NULL DEFAULT false,
  rc_verified_at timestamptz,
  rc_verified_by uuid REFERENCES users(id),
  valuation numeric(14,2) NOT NULL DEFAULT 0,
  valuation_date date,
  valuation_source text,
  insurance_expiry date,
  notes text
);

CREATE TABLE IF NOT EXISTS loan_schedule (
  id uuid PRIMARY KEY,
  loan_id uuid NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  installment_no integer NOT NULL,
  due_date date NOT NULL,
  principal_due numeric(14,2) NOT NULL,
  interest_due numeric(14,2) NOT NULL,
  total_due numeric(14,2) NOT NULL,
  principal_paid numeric(14,2) NOT NULL DEFAULT 0,
  interest_paid numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','paid')),
  UNIQUE (loan_id, installment_no)
);

CREATE INDEX IF NOT EXISTS idx_schedule_loan ON loan_schedule(loan_id);
CREATE INDEX IF NOT EXISTS idx_schedule_due ON loan_schedule(due_date);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY,
  receipt_no text NOT NULL UNIQUE,
  loan_id uuid NOT NULL REFERENCES loans(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  principal_component numeric(14,2) NOT NULL DEFAULT 0,
  interest_component numeric(14,2) NOT NULL DEFAULT 0,
  method text NOT NULL CHECK (method IN ('cash','bank','upi','cheque')),
  reference text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  payment_type text NOT NULL DEFAULT 'regular' CHECK (payment_type IN ('regular','settlement')),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  collected_by uuid REFERENCES users(id),
  agent_id uuid REFERENCES users(id),
  notes text,
  reversed_by uuid REFERENCES users(id),
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_loan ON payments(loan_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments(paid_at);
CREATE INDEX IF NOT EXISTS idx_payments_agent ON payments(agent_id);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  schedule_id uuid NOT NULL REFERENCES loan_schedule(id),
  principal_paid numeric(14,2) NOT NULL DEFAULT 0,
  interest_paid numeric(14,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_alloc_payment ON payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_alloc_schedule ON payment_allocations(schedule_id);

CREATE TABLE IF NOT EXISTS payment_reversals (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id),
  requested_by uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches(id),
  category text NOT NULL,
  description text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','bank')),
  expense_date date NOT NULL,
  recorded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

CREATE TABLE IF NOT EXISTS journal_entries (
  id uuid PRIMARY KEY,
  entry_no text NOT NULL UNIQUE,
  entry_date date NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches(id),
  description text NOT NULL,
  reference_type text,
  reference_id uuid,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id uuid PRIMARY KEY,
  entry_id uuid NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_name text NOT NULL,
  account_type text NOT NULL CHECK (account_type IN ('asset','liability','equity','income','expense')),
  debit numeric(14,2) NOT NULL DEFAULT 0,
  credit numeric(14,2) NOT NULL DEFAULT 0,
  customer_id uuid REFERENCES customers(id),
  loan_id uuid REFERENCES loans(id),
  CHECK (debit >= 0 AND credit >= 0)
);

CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_name);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id),
  title text NOT NULL,
  message text NOT NULL,
  type text NOT NULL DEFAULT 'info',
  channel text NOT NULL DEFAULT 'in_app',
  dedupe_key text UNIQUE,
  whatsapp_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY,
  user_id uuid,
  user_name text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);

-- Audit records are append-only. Updates and deletes are rejected by the database.
CREATE OR REPLACE FUNCTION financepro_block_audit_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is immutable: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_logs;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION financepro_block_audit_change();

CREATE TABLE IF NOT EXISTS backups (
  id uuid PRIMARY KEY,
  file_name text NOT NULL,
  size_bytes bigint NOT NULL,
  kind text NOT NULL DEFAULT 'auto',
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
