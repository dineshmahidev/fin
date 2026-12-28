import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { money, dateLabel, today, addMonths } from '../lib/format';
import { Button, Input, Select, Card, Table, Modal, Badge, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';
import { Plus } from 'lucide-react';

const emptyLoan: any = {
  customer_id: '', loan_type: 'vehicle', principal: '', interest_rate: '12', interest_method: 'reducing',
  tenure_count: '12', payment_frequency: 'monthly', start_date: today(), first_due_date: addMonths(today(), 1),
  purpose: '', disbursement_method: 'cash', branch_id: '',
  vehicle: { registration_number: '', vehicle_type: 'Car', make_model: '', owner_name: '', rc_number: '', valuation: '', valuation_date: today(), valuation_source: '', insurance_expiry: '' },
};

export default function Loans() {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [customers, setCustomers] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<any>(emptyLoan);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/api/loans${qs({ q, status, loanType: type, page, limit: 15 })}`);
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [q, status, type, page, toast]);

  useEffect(() => { void load(); }, [load]);
  useSocket(() => { void load(); }, [load]);

  useEffect(() => {
    api(`/api/customers${qs({ limit: 200 })}`).then((r: any) => setCustomers(r.items || [])).catch(() => {});
    api('/api/branches').then((r: any) => setBranches(r.items || [])).catch(() => {});
  }, []);

  const onTypeChange = (loanType: string) => {
    const f = { ...form, loan_type: loanType };
    if (loanType === 'personal') f.vehicle = undefined;
    else if (!f.vehicle) f.vehicle = emptyLoan.vehicle;
    setForm(f);
  };
  const onFreqChange = (freq: string) => {
    const f = { ...form, payment_frequency: freq };
    if (freq === 'monthly') f.first_due_date = addMonths(f.start_date || today(), 1);
    if (freq === 'weekly') f.first_due_date = new Date(new Date(f.start_date || today()).getTime() + 7 * 86400000).toISOString().slice(0, 10);
    if (freq === 'daily') f.first_due_date = new Date(new Date(f.start_date || today()).getTime() + 86400000).toISOString().slice(0, 10);
    setForm(f);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: any = {
        customer_id: form.customer_id, loan_type: form.loan_type, principal: Number(form.principal),
        interest_rate: Number(form.interest_rate), interest_method: form.interest_method,
        tenure_count: Number(form.tenure_count), payment_frequency: form.payment_frequency,
        start_date: form.start_date, first_due_date: form.first_due_date, purpose: form.purpose,
        disbursement_method: form.disbursement_method, branchId: form.branch_id,
      };
      if (form.loan_type === 'vehicle') {
        payload.vehicle = {
          registration_number: form.vehicle.registration_number, vehicle_type: form.vehicle.vehicle_type,
          make_model: form.vehicle.make_model, owner_name: form.vehicle.owner_name, rc_number: form.vehicle.rc_number,
          valuation: Number(form.vehicle.valuation) || undefined, valuation_date: form.vehicle.valuation_date || undefined,
          valuation_source: form.vehicle.valuation_source || undefined, insurance_expiry: form.vehicle.insurance_expiry || undefined,
        };
      }
      await api('/api/loans', { method: 'POST', body: JSON.stringify(payload) });
      toast.push('Loan application created', 'success');
      setModalOpen(false);
      setForm({ ...emptyLoan, branch_id: user?.branchId || '' });
      void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };

  const columns = [
    { key: 'loan_number', label: 'Loan', width: 120 },
    { key: 'customer', label: 'Customer', width: 150, render: (r: any) => r.customer?.full_name || '-' },
    { key: 'loan_type', label: 'Type', width: 90, render: (r: any) => r.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal' },
    { key: 'principal', label: 'Principal', width: 110, align: 'right', render: (r: any) => money(r.principal) },
    { key: 'interest_method', label: 'Method', width: 90 },
    { key: 'status', label: 'Status', width: 90, render: (r: any) => <Badge tone={r.status === 'active' ? 'success' : r.status === 'pending' ? 'warning' : 'neutral'}>{r.status}</Badge> },
    { key: 'outstanding', label: 'Outstanding', width: 120, align: 'right', render: (r: any) => money((r.outstanding_principal || 0) + (r.outstanding_interest || 0)) },
    { key: 'next_due', label: 'Next due', width: 110, render: (r: any) => r.next_due_date ? dateLabel(r.next_due_date) : '-' },
    { key: 'actions', label: '', width: 80, render: (r: any) => <Link to={`/loans/${r.id}`} className="btn btn-ghost btn-sm">View</Link> },
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('loans')}</h1>
          <p className="page-subtitle">{total} loan applications</p>
        </div>
        <Button onClick={() => { setForm({ ...emptyLoan, branch_id: user?.branchId || '' }); setModalOpen(true); }}><Plus size={16} /> New loan</Button>
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/coins.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Total loans</div>
            <div className="metric-value"><CountUp value={total} /></div>
          </div>
        </div>
        <div className="metric-card metric-navy">
          <div className="metric-icon"><img src="/icons/coins.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">On this page</div>
            <div className="metric-value"><CountUp value={items.length} /></div>
          </div>
        </div>
        <div className="metric-card metric-success">
          <div className="metric-icon"><img src="/icons/verified.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Active (page)</div>
            <div className="metric-value"><CountUp value={items.filter((l: any) => l.status === 'active').length} /></div>
          </div>
        </div>
        <div className="metric-card metric-warning">
          <div className="metric-icon"><img src="/icons/lightening.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Pending (page)</div>
            <div className="metric-value"><CountUp value={items.filter((l: any) => l.status === 'pending').length} /></div>
          </div>
        </div>
      </div>

      <Card>
        <div className="toolbar">
          <div className="search-box">
            <img src="/icons/magnifying-glass.png" width={16} height={16} alt="" className="nav-icon-img" />
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search loan number or customer..." />
          </div>
          <Select value={status} onChange={(e: any) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="active">Active</option>
            <option value="closed">Closed</option>
            <option value="settled">Settled</option>
            <option value="rejected">Rejected</option>
          </Select>
          <Select value={type} onChange={(e: any) => { setType(e.target.value); setPage(1); }}>
            <option value="">All types</option>
            <option value="vehicle">Vehicle RC</option>
            <option value="personal">Personal</option>
          </Select>
        </div>
        {loading ? <Spinner /> : <Table columns={columns} rows={items} empty={<Empty title="No loans found" />} />}
        <div className="pagination">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span>Page {page} of {Math.max(1, Math.ceil(total / 15))}</span>
          <Button variant="ghost" size="sm" disabled={page >= Math.ceil(total / 15)} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="New loan application" width={860}>
        <form onSubmit={save} className="form-grid">
          <Select label="Customer" value={form.customer_id} onChange={(e: any) => setForm({ ...form, customer_id: e.target.value })} required>
            <option value="">Select customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.full_name}</option>)}
          </Select>
          <Select label="Loan type" value={form.loan_type} onChange={(e: any) => onTypeChange(e.target.value)}>
            <option value="vehicle">Vehicle RC loan</option>
            <option value="personal">Personal loan</option>
          </Select>
          <Input label="Principal" type="number" value={form.principal} onChange={(e: any) => setForm({ ...form, principal: e.target.value })} required />
          <Input label="Interest rate (% p.a.)" type="number" step="0.01" value={form.interest_rate} onChange={(e: any) => setForm({ ...form, interest_rate: e.target.value })} required />
          <Select label="Interest method" value={form.interest_method} onChange={(e: any) => setForm({ ...form, interest_method: e.target.value })}>
            <option value="reducing">Reducing balance</option>
            <option value="flat">Flat</option>
          </Select>
          <Select label="Frequency" value={form.payment_frequency} onChange={(e: any) => onFreqChange(e.target.value)}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </Select>
          <Input label="Tenure (instalments)" type="number" value={form.tenure_count} onChange={(e: any) => setForm({ ...form, tenure_count: e.target.value })} required />
          <Input label="Start date" type="date" value={form.start_date} onChange={(e: any) => setForm({ ...form, start_date: e.target.value })} required />
          <Input label="First due date" type="date" value={form.first_due_date} onChange={(e: any) => setForm({ ...form, first_due_date: e.target.value })} required />
          <Select label="Disbursement" value={form.disbursement_method} onChange={(e: any) => setForm({ ...form, disbursement_method: e.target.value })}>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
          </Select>
          <Select label="Branch" value={form.branch_id} onChange={(e: any) => setForm({ ...form, branch_id: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Input label="Purpose" className="span-2" value={form.purpose} onChange={(e: any) => setForm({ ...form, purpose: e.target.value })} />

          {form.loan_type === 'vehicle' && (
            <>
              <div className="form-section span-2">Vehicle and RC details</div>
              <Input label="Registration number" value={form.vehicle.registration_number} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, registration_number: e.target.value } })} required />
              <Input label="Make and model" value={form.vehicle.make_model} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, make_model: e.target.value } })} />
              <Input label="Owner name" value={form.vehicle.owner_name} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, owner_name: e.target.value } })} required />
              <Input label="RC number" value={form.vehicle.rc_number} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, rc_number: e.target.value } })} required />
              <Input label="Valuation" type="number" value={form.vehicle.valuation} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, valuation: e.target.value } })} />
              <Input label="Valuation date" type="date" value={form.vehicle.valuation_date} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, valuation_date: e.target.value } })} />
              <Input label="Valuation source" value={form.vehicle.valuation_source} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, valuation_source: e.target.value } })} />
              <Input label="Insurance expiry" type="date" value={form.vehicle.insurance_expiry} onChange={(e: any) => setForm({ ...form, vehicle: { ...form.vehicle, insurance_expiry: e.target.value } })} />
            </>
          )}

          <div className="form-actions span-2">
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>{t('cancel')}</Button>
            <Button type="submit" loading={saving}>{t('create')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
