import React, { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, downloadFile, API_BASE } from '../lib/api';
import { money, dateLabel } from '../lib/format';
import { useSocket } from '../hooks/useSocket';
import { Button, Card, Spinner, Empty, Badge } from '../components/ui';


export default function CustomerDetail() {
  const { id } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setDetail(await api(`/api/customers/${id}`)); }
    catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [id, toast]);

  useEffect(() => { void load(); }, [load]);
  useSocket(() => { void load(); }, [load]);

  useEffect(() => {
    if (!detail?.customer?.photo_url) { setPhotoUrl(null); return; }
    let url: string | null = null;
    const token = localStorage.getItem('financepro_token');
    fetch(`${API_BASE}/api/customers/${id}/photo`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b) { url = URL.createObjectURL(b); setPhotoUrl(url); } })
      .catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id, detail?.customer?.photo_url]);

  const uploadPhoto = async (file: File) => {
    const fd = new FormData(); fd.append('photo', file);
    try { await api(`/api/customers/${id}/photo`, { method: 'POST', body: fd }); toast.push('Photo uploaded', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const removePhoto = async () => {
    try { await api(`/api/customers/${id}/photo`, { method: 'DELETE' }); toast.push('Photo removed', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const uploadDoc = async (file: File, docType: string) => {
    const fd = new FormData(); fd.append('document', file); fd.append('doc_type', docType);
    try { await api(`/api/customers/${id}/documents`, { method: 'POST', body: fd }); toast.push('Document uploaded', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };
  const removeDoc = async (docId: string) => {
    try { await api(`/api/customers/documents/${docId}`, { method: 'DELETE' }); toast.push('Document removed', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };

  if (loading) return <Spinner />;
  if (!detail) return <Empty title="Customer not found" />;
  const c = detail;
  const stats = detail.stats || {};
  const loans = detail.loans || [];
  const payments = detail.payments || [];
  const documents = detail.documents || [];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{c.full_name}</h1>
          <p className="page-subtitle">{c.customer_code} · {c.mobile} · {c.city || '-'}</p>
        </div>
        <Link to="/customers" className="btn btn-ghost">Back to customers</Link>
      </div>

      <div className="grid-2">
        <Card title="Profile" actions={
          <label className="btn btn-ghost btn-sm">
            <img src="/icons/camera.png" width={14} height={14} alt="" className="nav-icon-img" /> Upload photo
            <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadPhoto(e.target.files[0])} />
          </label>
        }>
          <div className="profile-grid">
            <div className="photo-box">
              {photoUrl ? (
                <img src={photoUrl} alt={c.full_name} />
              ) : <div className="photo-placeholder">{(c.full_name || '?').charAt(0)}</div>}
              {c.photo_url && <button className="btn btn-ghost btn-sm" onClick={removePhoto}><img src="/icons/bin.png" width={14} height={14} alt="" className="nav-icon-img" /> Remove</button>}
            </div>
            <div className="profile-fields">
              <div><span>Mobile</span><strong>{c.mobile}</strong></div>
              <div><span>Email</span><strong>{c.email || '-'}</strong></div>
              <div><span>Address</span><strong>{c.address || '-'}</strong></div>
              <div><span>Aadhaar</span><strong>{c.aadhaar_masked || '-'}</strong></div>
              <div><span>PAN</span><strong>{c.pan_masked || '-'}</strong></div>
              <div><span>KYC</span><strong><Badge tone={c.kyc_status === 'verified' ? 'success' : 'warning'}>{c.kyc_status}</Badge></strong></div>
              <div><span>Nominee</span><strong>{c.nominee_name || '-'} {c.nominee_relation ? `(${c.nominee_relation})` : ''}</strong></div>
              <div><span>Guarantor</span><strong>{c.guarantor_name || '-'}</strong></div>
              <div><span>Branch</span><strong>{c.branch_name}</strong></div>
            </div>
          </div>
          <div className="stats-row">
            <div><span>Loans</span><strong>{loans.length}</strong></div>
            <div><span>Active</span><strong>{loans.filter((l: any) => l.status === 'active').length}</strong></div>
            <div><span>Total disbursed</span><strong>{money((stats.vehicle_disbursed || 0) + (stats.personal_disbursed || 0))}</strong></div>
            <div><span>Outstanding</span><strong>{money(stats.outstanding || 0)}</strong></div>
            <div><span>Paid</span><strong>{money(stats.total_repaid || 0)}</strong></div>
          </div>
        </Card>

        <Card title="Documents">
          <label className="btn btn-ghost btn-sm" style={{ marginBottom: 12, display: 'inline-flex' }}>
            <img src="/icons/cloud.png" width={14} height={14} alt="" className="nav-icon-img" /> Upload document
            <input type="file" hidden onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) { const type = window.prompt('Document type (Aadhaar, PAN, RC, Photo, Other)', 'Aadhaar') || 'Other'; void uploadDoc(f, type); }
            }} />
          </label>
          {(detail.documents || []).length ? (
            <div className="doc-list">
              {(detail.documents || []).map((d: any) => (
                <div key={d.id} className="doc-row">
                  <img src="/icons/bill.png" width={16} height={16} alt="" className="nav-icon-img" />
                  <div>
                    <div className="doc-type">{d.doc_type}</div>
                    <div className="doc-meta">{d.file_name} · {dateLabel(d.created_at)}</div>
                  </div>
                  <div className="row-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/customers/documents/${d.id}/download`, d.file_name)}>Download</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => removeDoc(d.id)}><img src="/icons/bin.png" width={14} height={14} alt="" className="nav-icon-img" /></button>
                  </div>
                </div>
              ))}
            </div>
          ) : <Empty title="No documents uploaded" />}
        </Card>
      </div>

      <Card title="Loans">
        {(detail.loans || []).length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Loan</th><th>Type</th><th>Vehicle / Asset</th><th>Status</th><th className="text-right">Principal</th><th className="text-right">Outstanding</th><th>Next due</th><th></th></tr></thead>
              <tbody>
                {(detail.loans || []).map((l: any) => (
                  <tr key={l.id}>
                    <td>{l.loan_number}</td>
                    <td>{l.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal'}</td>
                    <td>{l.loan_type === 'vehicle' ? `${l.vehicle_type || ''} ${l.registration_number || ''}`.trim() || '-' : '-'}</td>
                    <td><Badge tone={l.status === 'active' ? 'success' : l.status === 'closed' || l.status === 'settled' ? 'neutral' : 'warning'}>{l.status}</Badge></td>
                    <td className="text-right">{money(l.principal)}</td>
                    <td className="text-right">{money(l.outstanding_principal + l.outstanding_interest)}</td>
                    <td>{l.next_due_date ? dateLabel(l.next_due_date) : '-'}</td>
                    <td><Link to={`/loans/${l.id}`} className="btn btn-ghost btn-sm">View</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No loans for this customer" />}
      </Card>

      <Card title="Payment history">
        {(detail.payments || []).length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Loan</th><th className="text-right">Amount</th><th>Method</th><th>Date</th><th>Collected by</th><th></th></tr></thead>
              <tbody>
                {(detail.payments || []).map((p: any) => (
                  <tr key={p.id}>
                    <td>{p.receipt_no}</td>
                    <td>{p.loan_number}</td>
                    <td className="text-right">{money(p.amount)}</td>
                    <td>{p.method?.toUpperCase()}</td>
                    <td>{dateLabel(p.paid_at)}</td>
                    <td>{p.collected_by_name || '-'}</td>
                    <td><button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`)}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> Download receipt</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No payments recorded" />}
      </Card>
    </div>
  );
}
