import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs, downloadFile } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { money, dateLabel, today } from '../lib/format';
import { Button, Input, Select, Card, Table, Modal, Badge, Spinner, Empty, Textarea } from '../components/ui';
import CountUp from '../components/CountUp';
import { Plus, Undo2, Check, X } from 'lucide-react';

export default function Collections() {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [loans, setLoans] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [payForm, setPayForm] = useState<any>({ loan_id: '', amount: '', method: 'cash', reference: '', paid_at: today(), payment_type: 'regular', agent_id: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<any>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversals, setReversals] = useState<any[]>([]);
  const [reviewTarget, setReviewTarget] = useState<any>(null);
  const [reviewNote, setReviewNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/api/payments${qs({ q, method, status, from, to, page, limit: 15 })}`);
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [q, method, status, from, to, page, toast]);

  const loadReversals = useCallback(async () => {
    if (!['admin', 'manager'].includes(user?.role || '')) return;
    try {
      const res = await api('/api/payments/reversals?status=pending');
      setReversals(res.items || []);
    } catch { /* ignore */ }
  }, [user?.role]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadReversals(); }, [loadReversals]);
  useSocket(() => { void load(); void loadReversals(); }, [load, loadReversals]);

  useEffect(() => {
    api(`/api/loans${qs({ status: 'active', limit: 200 })}`).then((r: any) => setLoans(r.items || [])).catch(() => {});
    if (['admin', 'manager'].includes(user?.role || '')) {
      api('/api/staff').then((r: any) => setAgents((r.items || []).filter((u: any) => u.role === 'agent' && u.is_active))).catch(() => {});
    }
  }, [user?.role]);

  const selectedLoan = loans.find((l) => l.id === payForm.loan_id);

  const recordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/api/payments', { method: 'POST', body: JSON.stringify({
        loan_id: payForm.loan_id, amount: Number(payForm.amount), method: payForm.method,
        reference: payForm.reference || undefined, paid_at: payForm.paid_at, payment_type: payForm.payment_type,
        agent_id: payForm.agent_id || undefined, notes: payForm.notes || undefined,
      }) });
      toast.push('Payment recorded', 'success');
      setPayOpen(false);
      setPayForm({ loan_id: '', amount: '', method: 'cash', reference: '', paid_at: today(), payment_type: 'regular', agent_id: '', notes: '' });
      void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };

  const requestReverse = async () => {
    try {
      const res = await api(`/api/payments/${reverseTarget.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: reverseReason }) });
      toast.push(res.message || 'Reversal request sent', res.status === 'pending' ? 'info' : 'success');
      setReverseTarget(null); setReverseReason('');
      void load(); void loadReversals();
    } catch (err: any) { toast.push(err.message, 'error'); }
  };

  const reviewReversal = async (approve: boolean) => {
    if (!reviewTarget) return;
    try {
      if (approve) {
        await api(`/api/payments/reversals/${reviewTarget.id}/approve`, { method: 'POST', body: JSON.stringify({ note: reviewNote }) });
        toast.push('Reversal approved', 'success');
      } else {
        await api(`/api/payments/reversals/${reviewTarget.id}/reject`, { method: 'POST', body: JSON.stringify({ note: reviewNote }) });
        toast.push('Reversal rejected', 'info');
      }
      setReviewTarget(null); setReviewNote('');
      void load(); void loadReversals();
    } catch (err: any) { toast.push(err.message, 'error'); }
  };

  const columns = [
    { key: 'receipt_no', label: 'Receipt', width: 130 },
    { key: 'customer_name', label: 'Customer', width: 140 },
    { key: 'loan_number', label: 'Loan', width: 110 },
    { key: 'amount', label: 'Amount', width: 100, align: 'right', render: (r: any) => money(r.amount) },
    { key: 'principal_component', label: 'Principal', width: 95, align: 'right', render: (r: any) => money(r.principal_component) },
    { key: 'interest_component', label: 'Interest', width: 90, align: 'right', render: (r: any) => money(r.interest_component) },
    { key: 'method', label: 'Method', width: 70 },
    { key: 'paid_at', label: 'Date', width: 100, render: (r: any) => dateLabel(r.paid_at) },
    { key: 'agent_name', label: 'Agent', width: 110 },
    { key: 'status', label: 'Status', width: 80, render: (r: any) => <Badge tone={r.status === 'posted' ? 'success' : 'danger'}>{r.status}</Badge> },
    { key: 'actions', label: '', width: 150, render: (r: any) => (
      <div className="row-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/payments/${r.id}/receipt`, `${r.receipt_no}.pdf`)}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> Receipt</button>
        {r.status === 'posted' && ['admin', 'manager'].includes(user?.role || '') && (
          <button className="btn btn-ghost btn-sm" onClick={() => { setReverseTarget(r); setReverseReason(''); }}><Undo2 size={14} /></button>
        )}
      </div>
    )},
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('collections')}</h1>
          <p className="page-subtitle">{total} payment records</p>
        </div>
        <Button onClick={() => setPayOpen(true)}><Plus size={16} /> Record payment</Button>
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/receipt.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Payment records</div>
            <div className="metric-value"><CountUp value={total} /></div>
          </div>
        </div>
        <div className="metric-card metric-navy">
          <div className="metric-icon"><img src="/icons/receipt.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">On this page</div>
            <div className="metric-value"><CountUp value={items.length} /></div>
          </div>
        </div>
        <div className="metric-card metric-success">
          <div className="metric-icon"><img src="/icons/verified.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Posted (page)</div>
            <div className="metric-value"><CountUp value={items.filter((p: any) => p.status === 'posted').length} /></div>
          </div>
        </div>
        <div className="metric-card metric-danger">
          <div className="metric-icon"><img src="/icons/letter-x.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Reversed (page)</div>
            <div className="metric-value"><CountUp value={items.filter((p: any) => p.status === 'reversed').length} /></div>
          </div>
        </div>
      </div>

      {reversals.length > 0 && (
        <Card title="Reversal approvals pending" subtitle={`${reversals.length} requests need admin action`}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Customer</th><th>Loan</th><th className="text-right">Amount</th><th>Requested by</th><th>Reason</th><th></th></tr></thead>
              <tbody>
                {reversals.map((r) => (
                  <tr key={r.id}>
                    <td>{r.receipt_no}</td><td>{r.customer_name}</td><td>{r.loan_number}</td>
                    <td className="text-right">{money(r.amount)}</td><td>{r.requested_by_name}</td><td>{r.reason}</td>
                    <td>
                      {user?.role === 'admin' && (
                        <div className="row-actions">
                          <button className="btn btn-ghost btn-sm" onClick={() => { setReviewTarget(r); setReviewNote(''); }}><Check size={14} /> Review</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card>
        <div className="toolbar">
          <div className="search-box">
            <img src="/icons/magnifying-glass.png" width={16} height={16} alt="" className="nav-icon-img" />
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search receipt, customer, loan..." />
          </div>
          <Select value={method} onChange={(e: any) => { setMethod(e.target.value); setPage(1); }}>
            <option value="">All methods</option>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
            <option value="upi">UPI</option>
            <option value="cheque">Cheque</option>
          </Select>
          <Select value={status} onChange={(e: any) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="posted">Posted</option>
            <option value="reversed">Reversed</option>
          </Select>
          <Input type="date" value={from} onChange={(e: any) => { setFrom(e.target.value); setPage(1); }} />
          <Input type="date" value={to} onChange={(e: any) => { setTo(e.target.value); setPage(1); }} />
        </div>
        {loading ? <Spinner /> : <Table columns={columns} rows={items} empty={<Empty title="No payments found" />} />}
        <div className="pagination">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span>Page {page} of {Math.max(1, Math.ceil(total / 15))}</span>
          <Button variant="ghost" size="sm" disabled={page >= Math.ceil(total / 15)} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </Card>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Record payment" width={760}>
        <form onSubmit={recordPayment} className="form-grid">
          <Select label="Loan" value={payForm.loan_id} onChange={(e: any) => setPayForm({ ...payForm, loan_id: e.target.value })} required className="span-2">
            <option value="">Select active loan</option>
            {loans.map((l) => <option key={l.id} value={l.id}>{l.loan_number} · {l.customer?.full_name} · outstanding {money((l.outstanding_principal || 0) + (l.outstanding_interest || 0))}</option>)}
          </Select>
          {selectedLoan && (
            <div className="info-box span-2">
              Outstanding principal {money(selectedLoan.outstanding_principal)} · interest {money(selectedLoan.outstanding_interest)} · settlement {money(selectedLoan.settlement_amount)}
            </div>
          )}
          <Input label="Amount" type="number" step="0.01" value={payForm.amount} onChange={(e: any) => setPayForm({ ...payForm, amount: e.target.value })} required />
          <Select label="Method" value={payForm.method} onChange={(e: any) => setPayForm({ ...payForm, method: e.target.value })}>
            <option value="cash">Cash</option><option value="bank">Bank</option><option value="upi">UPI</option><option value="cheque">Cheque</option>
          </Select>
          <Select label="Payment type" value={payForm.payment_type} onChange={(e: any) => setPayForm({ ...payForm, payment_type: e.target.value })}>
            <option value="regular">Regular</option><option value="settlement">Final settlement</option>
          </Select>
          <Input label="Paid date" type="date" value={payForm.paid_at} onChange={(e: any) => setPayForm({ ...payForm, paid_at: e.target.value })} />
          <Input label="Reference / UTR" value={payForm.reference} onChange={(e: any) => setPayForm({ ...payForm, reference: e.target.value })} />
          {['admin', 'manager'].includes(user?.role || '') && (
            <Select label="Collection agent" value={payForm.agent_id} onChange={(e: any) => setPayForm({ ...payForm, agent_id: e.target.value })}>
              <option value="">Self</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          )}
          <Input label="Notes" className="span-2" value={payForm.notes} onChange={(e: any) => setPayForm({ ...payForm, notes: e.target.value })} />
          <div className="form-actions span-2">
            <Button type="button" variant="ghost" onClick={() => setPayOpen(false)}>{t('cancel')}</Button>
            <Button type="submit" loading={saving}>Record payment</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!reverseTarget} onClose={() => setReverseTarget(null)} title="Reverse payment">
        <div className="form-grid">
          <Textarea label="Reason (required)" value={reverseReason} onChange={(e: any) => setReverseReason(e.target.value)} required />
          <div className="form-actions span-2">
            <Button variant="ghost" onClick={() => setReverseTarget(null)}>{t('cancel')}</Button>
            <Button variant="danger" onClick={requestReverse}>Request reversal</Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!reviewTarget} onClose={() => setReviewTarget(null)} title="Review reversal request">
        <div className="form-grid">
          <div className="info-box span-2">
            Receipt {reviewTarget?.receipt_no} · {money(reviewTarget?.amount)} · {reviewTarget?.reason}
          </div>
          <Textarea label="Review note" value={reviewNote} onChange={(e: any) => setReviewNote(e.target.value)} />
          <div className="form-actions span-2">
            <Button variant="ghost" onClick={() => setReviewTarget(null)}>{t('cancel')}</Button>
            <Button variant="danger" onClick={() => reviewReversal(false)}><X size={14} /> Reject</Button>
            <Button onClick={() => reviewReversal(true)}><Check size={14} /> Approve</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
