export type Role = 'admin' | 'manager' | 'agent';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  branchId: string;
  branchName: string;
  mustChangePassword: boolean;
}

export interface Branch { id: string; name: string; code: string; city?: string; phone?: string; address?: string; }

export interface Customer {
  id: string; customer_code: string; full_name: string; mobile: string; email?: string; address?: string; city?: string; pincode?: string;
  aadhaar_masked?: string; pan_masked?: string; nominee_name?: string; nominee_mobile?: string; nominee_relation?: string;
  guarantor_name?: string; guarantor_mobile?: string; guarantor_address?: string; guarantor_relation?: string;
  kyc_status: string; branch_id: string; branch_name?: string; created_at: string; photo_url?: string;
}

export interface ScheduleItem {
  id: string; installment_no: number; due_date: string; principal_due: number; interest_due: number; total_due: number;
  principal_paid: number; interest_paid: number; balance: number; status: string; is_overdue?: boolean;
}

export interface Loan {
  id: string; loan_number: string; loan_type: 'vehicle' | 'personal'; status: string;
  principal: number; interest_rate: number; interest_method: string; tenure_count: number; payment_frequency: string;
  start_date: string; first_due_date: string; total_interest: number; total_payable: number; total_paid: number;
  outstanding_principal: number; outstanding_interest: number; outstanding_total?: number;
  created_by: string; created_at: string; customer: { id: string; full_name: string; customer_code: string; mobile: string };
  branch: { id: string; name: string; code: string }; vehicle?: any; schedule: ScheduleItem[]; payments?: Payment[];
  overdue_count: number; overdue_amount: number; next_due_date?: string; next_due_amount?: number; settlement_amount: number;
}

export interface Payment {
  id: string; receipt_no: string; loan_id: string; loan_number: string; loan_type: string;
  customer_id: string; customer_name: string; customer_code: string; branch_id: string;
  amount: number; principal_component: number; interest_component: number; method: string; reference: string;
  paid_at: string; payment_type: string; status: string; collected_by: string; collected_by_name: string;
  agent_id: string; agent_name: string; notes: string; pending_reversal_id?: string | null;
}

export interface NotificationItem {
  id: string; user_id?: string; customer_id?: string; title: string; message: string; type: string; channel: string;
  whatsapp_status?: string; read_at?: string; created_at: string; customer_name?: string;
}

export interface DashboardData {
  scope: { branch_id: string | null; branch_name: string; role: string };
  metrics: Record<string, number>;
  trends: { month: string; key: string; collections: number; expenses: number }[];
  loan_mix: { loan_type: string; count: number; outstanding: number }[];
  upcoming_dues: any[];
  recent_payments: any[];
  agent_performance: any[];
}
