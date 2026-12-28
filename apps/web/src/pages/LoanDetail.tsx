import React, { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, downloadFile } from '../lib/api';
import { money, dateLabel } from '../lib/format';
import { useSocket } from '../hooks/useSocket';
import { Button, Card, Spinner, Empty, Badge, Modal, Textarea, Input } from '../components/ui';


export default function LoanDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [loan, setLoan] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    try { setLoan(await api(`/api/loans/${id}`)); }
    catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [id, toast]);

  useEffect(() => { void load(); }, [load]);
  useSocket(() => { void load(); }, [load]);

  const approve = async () => {
    try { await api(`/api/loans/${id}/approve`, { method: 'POST', body: JSON.stringify({ note }) }); toast.push('Loan approved and disbursed', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const reject = async () => {
    try { await api(`/api/loans/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason: rejectReason }) }); toast.push('Loan rejected', 'success'); setRejectOpen(false); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const verifyRc = async (verified: boolean) => {
    try { await api(`/api/loans/${id}/verify-rc`, { method: 'POST', body: JSON.stringify({ verified, note }) }); toast.push(verified ? 'RC verified' : 'RC marked unverified', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const deleteLoan = async () => {
    if (!window.confirm('Delete this pending application?')) return;
    try { await api(`/api/loans/${id}`, { method: 'DELETE' }); toast.push('Application deleted', 'success'); window.location.href = '/loans'; }
    catch (e: any) { toast.push(e.message, 'error'); }
  };

  if (loading) return <Spinner />;
  if (!loan) return <Empty title="Loan not found" />;

  const canManage = ['admin', 'manager'].includes(user?.role || '');
  const isPending = loan.status === 'pending';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{loan.loan_number}</h1>
          <p className="page-subtitle">{loan.customer?.full_name} · {loan.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal'} · <Badge tone={loan.status === 'active' ? 'success' : loan.status === 'pending' ? 'warning' : 'neutral'}>{loan.status}</Badge></p>
        </div>
        <div className="row-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/loans/${id}/settlement`, `${loan.loan_number}-statement.pdf`)}><img src="/icons/bill.png" width={14} height={14} alt="" className="nav-icon-img" /> Settlement statement</button>
          {isPending && user?.role === 'admin' && <button className="btn btn-danger btn-sm" onClick={deleteLoan}>Delete</button>}
        </div>
      </div>

      <div className="grid-2">
        <Card title="Loan details">
          <div className="kv-grid">
            <div><span>Principal</span><strong>{money(loan.principal)}</strong></div>
            <div><span>Interest rate</span><strong>{loan.interest_rate}% p.a.</strong></div>
            <div><span>Method</span><strong>{loan.interest_method}</strong></div>
            <div><span>Frequency</span><strong>{loan.payment_frequency}</strong></div>
            <div><span>Tenure</span><strong>{loan.tenure_count} instalments</strong></div>
            <div><span>Total interest</span><strong>{money(loan.total_interest)}</strong></div>
            <div><span>Total payable</span><strong>{money(loan.total_payable)}</strong></div>
            <div><span>Total paid</span><strong>{money(loan.total_paid)}</strong></div>
            <div><span>Outstanding principal</span><strong>{money(loan.outstanding_principal)}</strong></div>
            <div><span>Outstanding interest</span><strong>{money(loan.outstanding_interest)}</strong></div>
            <div><span>Start date</span><strong>{dateLabel(loan.start_date)}</strong></div>
            <div><span>Next due</span><strong>{loan.next_due_date ? `${dateLabel(loan.next_due_date)} · ${money(loan.next_due_amount)}` : '-'}</strong></div>
            <div><span>Overdue</span><strong>{loan.overdue_count} ({money(loan.overdue_amount)})</strong></div>
            <div><span>Settlement amount</span><strong>{money(loan.settlement_amount)}</strong></div>
          </div>
          {isPending && canManage && (
            <div className="approval-box">
              <Textarea label="Approval note (optional)" value={note} onChange={(e: any) => setNote(e.target.value)} />
              <div className="row-actions">
                <Button onClick={approve}><img src="/icons/verified.png" width={16} height={16} alt="" className="nav-icon-img" /> Approve and disburse</Button>
                <Button variant="danger" onClick={() => setRejectOpen(true)}><img src="/icons/letter-x.png" width={16} height={16} alt="" className="nav-icon-img" /> Reject</Button>
              </div>
            </div>
          )}
        </Card>

        {loan.vehicle && (
          <Card title="Vehicle and RC" actions={canManage ? <Button variant="ghost" size="sm" onClick={() => verifyRc(!loan.vehicle.rc_verified)}><img src="/icons/verified.png" width={14} height={14} alt="" className="nav-icon-img" /> {loan.vehicle.rc_verified ? 'Mark unverified' : 'Verify RC'}</Button> : undefined}>
            <div className="kv-grid">
              <div><span>Registration</span><strong>{loan.vehicle.registration_number}</strong></div>
              <div><span>Make / model</span><strong>{loan.vehicle.make_model || '-'}</strong></div>
              <div><span>Owner</span><strong>{loan.vehicle.owner_name}</strong></div>
              <div><span>RC number</span><strong>{loan.vehicle.rc_number}</strong></div>
              <div><span>RC verified</span><strong><Badge tone={loan.vehicle.rc_verified ? 'success' : 'warning'}>{loan.vehicle.rc_verified ? 'Verified' : 'Pending'}</Badge></strong></div>
              <div><span>Valuation</span><strong>{loan.vehicle.valuation ? money(loan.vehicle.valuation) : '-'}</strong></div>
              <div><span>Valuation date</span><strong>{loan.vehicle.valuation_date ? dateLabel(loan.vehicle.valuation_date) : '-'}</strong></div>
              <div><span>Insurance expiry</span><strong>{loan.vehicle.insurance_expiry ? dateLabel(loan.vehicle.insurance_expiry) : '-'}</strong></div>
            </div>
          </Card>
        )}
      </div>

      <Card title="Repayment schedule">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>#</th><th>Due date</th><th className="text-right">Principal</th><th className="text-right">Interest</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
            <tbody>
              {(loan.schedule || []).map((s: any) => (
                <tr key={s.id}>
                  <td>{s.installment_no}</td>
                  <td>{dateLabel(s.due_date)}</td>
                  <td className="text-right">{money(s.principal_due)}</td>
                  <td className="text-right">{money(s.interest_due)}</td>
                  <td className="text-right">{money(s.total_due)}</td>
                  <td className="text-right">{money(s.principal_paid + s.interest_paid)}</td>
                  <td className="text-right">{money(s.balance)}</td>
                  <td><Badge tone={s.status === 'paid' ? 'success' : s.status === 'partial' ? 'warning' : s.is_overdue ? 'danger' : 'neutral'}>{s.is_overdue ? 'overdue' : s.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Payments">
        {(loan.payments || []).length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Date</th><th className="text-right">Amount</th><th className="text-right">Principal</th><th className="text-right">Interest</th><th>Method</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {(loan.payments || []).map((p: any) => (
                  <tr key={p.id}>
                    <td>{p.receipt_no}</td>
                    <td>{dateLabel(p.paid_at)}</td>
                    <td className="text-right">{money(p.amount)}</td>
                    <td className="text-right">{money(p.principal_component)}</td>
                    <td className="text-right">{money(p.interest_component)}</td>
                    <td>{p.method.toUpperCase()}</td>
                    <td><Badge tone={p.status === 'posted' ? 'success' : 'danger'}>{p.status}</Badge></td>
                    <td><button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`)}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> Receipt</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No payments recorded yet" />}
      </Card>

      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="Reject loan application">
        <div className="form-grid">
          <Textarea label="Reason" value={rejectReason} onChange={(e: any) => setRejectReason(e.target.value)} required />
          <div className="form-actions span-2">
            <Button variant="ghost" onClick={() => setRejectOpen(false)}>{t('cancel')}</Button>
            <Button variant="danger" onClick={reject}>Reject</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
