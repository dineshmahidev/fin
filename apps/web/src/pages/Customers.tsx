import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs, API_BASE } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { money } from '../lib/format';
import { Button, Input, Select, Card, Table, Modal, Badge, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';
import { Plus, Eye } from 'lucide-react';

const emptyForm: any = {
  full_name: '', mobile: '', email: '', address: '', city: '', pincode: '', aadhaar: '', pan: '',
  nominee_name: '', nominee_mobile: '', nominee_relation: '', guarantor_name: '', guarantor_mobile: '',
  guarantor_address: '', guarantor_relation: '', kyc_status: 'pending', branch_id: '',
};

export default function Customers() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [kycVerified, setKycVerified] = useState(0);
  const [kycPending, setKycPending] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [kyc, setKyc] = useState('');
  const [page, setPage] = useState(1);
  const [branches, setBranches] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [viewDetail, setViewDetail] = useState<any>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewPhoto, setViewPhoto] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<'details' | 'history'>('details');
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(emptyForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/api/customers${qs({ q, kycStatus: kyc, page, limit: 15 })}`);
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [q, kyc, page, toast]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api('/api/customers?limit=1000').then((r: any) => {
      const all = r.items || [];
      setKycVerified(all.filter((c: any) => c.kyc_status === 'verified').length);
      setKycPending(all.filter((c: any) => c.kyc_status !== 'verified').length);
    }).catch(() => {});
  }, []);
  useSocket(() => { void load(); }, [load]);

  useEffect(() => {
    api('/api/branches').then((r: any) => setBranches(r.items || [])).catch(() => {});
  }, []);

  const openCreate = () => { setEditing(null); setForm({ ...emptyForm, branch_id: branches[0]?.id || '' }); setModalOpen(true); };
  const openView = async (c: any) => {
    setViewOpen(true);
    setViewLoading(true);
    setViewDetail(null);
    setViewPhoto(null);
    setViewTab('details');
    try {
      const d = await api(`/api/customers/${c.id}`);
      setViewDetail(d);
      if (d.photo_url) {
        const token = localStorage.getItem('financepro_token');
        fetch(`${API_BASE}/api/customers/${c.id}/photo`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
          .then((r) => (r.ok ? r.blob() : null))
          .then((b) => { if (b) setViewPhoto(URL.createObjectURL(b)); })
          .catch(() => {});
      }
    } catch (e: any) { toast.push(e.message, 'error'); setViewOpen(false); }
    finally { setViewLoading(false); }
  };

  const openEdit = (c: any) => {
    setEditing(c);
    setForm({
      full_name: c.full_name, mobile: c.mobile, email: c.email || '', address: c.address || '', city: c.city || '',
      pincode: c.pincode || '', aadhaar: '', pan: '', nominee_name: c.nominee_name || '', nominee_mobile: c.nominee_mobile || '',
      nominee_relation: c.nominee_relation || '', guarantor_name: c.guarantor_name || '', guarantor_mobile: c.guarantor_mobile || '',
      guarantor_address: c.guarantor_address || '', guarantor_relation: c.guarantor_relation || '', kyc_status: c.kyc_status,
      branch_id: c.branch_id,
    });
    setModalOpen(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: any = { ...form };
      if (!payload.aadhaar) delete payload.aadhaar;
      if (!payload.pan) delete payload.pan;
      if (editing) {
        await api(`/api/customers/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast.push('Customer updated', 'success');
      } else {
        await api('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
        toast.push('Customer created', 'success');
      }
      setModalOpen(false);
      void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };

  const remove = async (c: any) => {
    if (!window.confirm(`Delete ${c.full_name}? This is allowed only before any loan is created.`)) return;
    try {
      await api(`/api/customers/${c.id}`, { method: 'DELETE' });
      toast.push('Customer deleted', 'success');
      void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
  };

  const columns = [
    { key: 'customer_code', label: 'Customer ID', width: 120 },
    { key: 'full_name', label: 'Full name', width: 160 },
    { key: 'mobile', label: 'Mobile', width: 120 },
    { key: 'address', label: 'Address', width: 200, render: (r: any) => (r.address ? (r.address.length > 40 ? r.address.slice(0, 40) + '…' : r.address) : '-') },
    { key: 'kyc_status', label: 'KYC', width: 90, render: (r: any) => <Badge tone={r.kyc_status === 'verified' ? 'success' : r.kyc_status === 'rejected' ? 'danger' : 'warning'}>{r.kyc_status}</Badge> },
    { key: 'branch_name', label: 'Branch', width: 110 },
    { key: 'actions', label: 'Actions', width: 150, render: (r: any) => (
      <div className="row-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => openView(r)}><Eye size={14} /> View</button>
        <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>Edit</button>
      </div>
    )},
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('customers')}</h1>
          <p className="page-subtitle">{total} customers on record</p>
        </div>
        <Button onClick={openCreate}><Plus size={16} /> New customer</Button>
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/multiple-user.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Total customers</div>
            <div className="metric-value"><CountUp value={total} /></div>
          </div>
        </div>
        <div className="metric-card metric-navy">
          <div className="metric-icon"><img src="/icons/multiple-user.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">On this page</div>
            <div className="metric-value"><CountUp value={items.length} /></div>
          </div>
        </div>
        <div className="metric-card metric-success">
          <div className="metric-icon"><img src="/icons/verified.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Verified KYC</div>
            <div className="metric-value"><CountUp value={kycVerified} /></div>
          </div>
        </div>
        <div className="metric-card metric-warning">
          <div className="metric-icon"><img src="/icons/lightening.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Pending KYC</div>
            <div className="metric-value"><CountUp value={kycPending} /></div>
          </div>
        </div>
      </div>

      <Card>
        <div className="toolbar">
          <div className="search-box">
            <img src="/icons/magnifying-glass.png" width={16} height={16} alt="" className="nav-icon-img" />
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, ID, mobile, city..." />
          </div>
          <Select value={kyc} onChange={(e: any) => { setKyc(e.target.value); setPage(1); }}>
            <option value="">All KYC</option>
            <option value="pending">Pending</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
          </Select>
        </div>
        {loading ? <Spinner /> : (
          <Table columns={columns} rows={items} empty={<Empty title="No customers found" hint="Create the first customer to start lending." />} />
        )}
        <div className="pagination">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span>Page {page} of {Math.max(1, Math.ceil(total / 15))}</span>
          <Button variant="ghost" size="sm" disabled={page >= Math.ceil(total / 15)} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit customer' : 'New customer'} width={820}>
        <form onSubmit={save} className="form-grid">
          <Input label="Full name" value={form.full_name} onChange={(e: any) => setForm({ ...form, full_name: e.target.value })} required />
          <Input label="Mobile" value={form.mobile} onChange={(e: any) => setForm({ ...form, mobile: e.target.value })} required />
          <Input label="Email" value={form.email} onChange={(e: any) => setForm({ ...form, email: e.target.value })} />
          <Input label="City" value={form.city} onChange={(e: any) => setForm({ ...form, city: e.target.value })} />
          <Input label="Pincode" value={form.pincode} onChange={(e: any) => setForm({ ...form, pincode: e.target.value })} />
          <Select label="KYC status" value={form.kyc_status} onChange={(e: any) => setForm({ ...form, kyc_status: e.target.value })}>
            <option value="pending">Pending</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
          </Select>
          <Input label="Address" className="span-2" value={form.address} onChange={(e: any) => setForm({ ...form, address: e.target.value })} />
          <Input label={editing ? 'Aadhaar (leave blank to keep)' : 'Aadhaar'} value={form.aadhaar} onChange={(e: any) => setForm({ ...form, aadhaar: e.target.value })} placeholder="12 digits" />
          <Input label={editing ? 'PAN (leave blank to keep)' : 'PAN'} value={form.pan} onChange={(e: any) => setForm({ ...form, pan: e.target.value })} placeholder="ABCDE1234F" />
          <Select label="Branch" value={form.branch_id} onChange={(e: any) => setForm({ ...form, branch_id: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
          </Select>
          <div className="form-section span-2">Nominee</div>
          <Input label="Nominee name" value={form.nominee_name} onChange={(e: any) => setForm({ ...form, nominee_name: e.target.value })} />
          <Input label="Nominee mobile" value={form.nominee_mobile} onChange={(e: any) => setForm({ ...form, nominee_mobile: e.target.value })} />
          <Input label="Nominee relation" value={form.nominee_relation} onChange={(e: any) => setForm({ ...form, nominee_relation: e.target.value })} />
          <div className="form-section span-2">Guarantor</div>
          <Input label="Guarantor name" value={form.guarantor_name} onChange={(e: any) => setForm({ ...form, guarantor_name: e.target.value })} />
          <Input label="Guarantor mobile" value={form.guarantor_mobile} onChange={(e: any) => setForm({ ...form, guarantor_mobile: e.target.value })} />
          <Input label="Guarantor relation" value={form.guarantor_relation} onChange={(e: any) => setForm({ ...form, guarantor_relation: e.target.value })} />
          <Input label="Guarantor address" className="span-2" value={form.guarantor_address} onChange={(e: any) => setForm({ ...form, guarantor_address: e.target.value })} />
          <div className="form-actions span-2">
            {editing && <Button type="button" variant="danger" onClick={() => { setModalOpen(false); void remove(editing); }}>Delete</Button>}
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>{t('cancel')}</Button>
            <Button type="submit" loading={saving}>{editing ? t('update') : t('create')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={viewOpen} onClose={() => { if (viewPhoto) URL.revokeObjectURL(viewPhoto); setViewPhoto(null); setViewOpen(false); }} title={viewDetail?.full_name || 'Customer details'} width={900}>
        {viewLoading || !viewDetail ? <Spinner /> : (
          <div>
            <div className="view-customer-head">
              <div className="view-photo">
                {viewPhoto ? <img src={viewPhoto} alt={viewDetail.full_name} /> : <div className="photo-placeholder">{viewDetail.full_name?.charAt(0) || '?'}</div>}
              </div>
              <div className="view-customer-info">
                <h3>{viewDetail.full_name}</h3>
                <div className="view-customer-sub">{viewDetail.customer_code} · {viewDetail.mobile} · {viewDetail.city || '-'}</div>
                <div className="view-customer-sub">KYC: <strong>{viewDetail.kyc_status}</strong> · Branch: {viewDetail.branch_name}</div>
              </div>
            </div>

            {(viewDetail.loans || []).length ? (viewDetail.loans || []).map((l: any) => (
              <div key={l.id} className="view-loan-card">
                <div className="view-loan-row"><span>Loan number</span><strong>{l.loan_number}</strong></div>
                <div className="view-loan-row"><span>Vehicle / Asset</span><strong>{l.loan_type === 'vehicle' ? `${l.vehicle_type || ''} ${l.registration_number || ''}`.trim() || '-' : 'Personal'}</strong></div>
                <div className="view-loan-row"><span>Tenure</span><strong>{l.term_months} months</strong></div>
                <div className="view-loan-row"><span>Principal</span><strong>{money(l.principal)}</strong></div>
                <div className="view-loan-row"><span>Outstanding</span><strong>{money((l.outstanding_principal || 0) + (l.outstanding_interest || 0))}</strong></div>
                <div className="view-loan-row"><span>Status</span><strong>{l.status}</strong></div>
              </div>
            )) : <Empty title="No loans for this customer" />}

            <div className="tabs" style={{ marginTop: 12 }}>
              <button className={`tab ${viewTab === 'details' ? 'tab-active' : ''}`} onClick={() => setViewTab('details')}>Details</button>
              <button className={`tab ${viewTab === 'history' ? 'tab-active' : ''}`} onClick={() => setViewTab('history')}>History</button>
            </div>

            {viewTab === 'details' && (
              <div className="profile-fields" style={{ marginTop: 12 }}>
                <div><span>Email</span><strong>{viewDetail.email || '-'}</strong></div>
                <div><span>Address</span><strong>{viewDetail.address || '-'}</strong></div>
                <div><span>Aadhaar</span><strong>{viewDetail.aadhaar_masked || '-'}</strong></div>
                <div><span>PAN</span><strong>{viewDetail.pan_masked || '-'}</strong></div>
                <div><span>Nominee</span><strong>{viewDetail.nominee_name || '-'}</strong></div>
                <div><span>Guarantor</span><strong>{viewDetail.guarantor_name || '-'}</strong></div>
              </div>
            )}

            {viewTab === 'history' && (
              (viewDetail.payments || []).length ? (
                <table className="table table-compact" style={{ marginTop: 12 }}>
                  <thead><tr><th>Receipt</th><th>Loan</th><th className="text-right">Amount</th><th>Method</th><th>Date</th></tr></thead>
                  <tbody>
                    {(viewDetail.payments || []).map((p: any) => (
                      <tr key={p.id}>
                        <td>{p.receipt_no}</td>
                        <td>{p.loan_number}</td>
                        <td className="text-right">{money(p.amount)}</td>
                        <td>{p.method?.toUpperCase()}</td>
                        <td>{new Date(p.paid_at).toLocaleDateString('en-IN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty title="No payments recorded" />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
