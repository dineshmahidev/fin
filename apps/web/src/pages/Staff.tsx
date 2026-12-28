import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api } from '../lib/api';
import { money, dateLabel, today } from '../lib/format';
import { Button, Input, Select, Card, Table, Modal, Badge, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';
import { Plus, KeyRound, Power } from 'lucide-react';

export default function Staff() {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({ name: '', email: '', mobile: '', role: 'agent', branchId: '', password: '', is_active: true });
  const [saving, setSaving] = useState(false);
  const [tempPw, setTempPw] = useState('');
  const [collection, setCollection] = useState<any>(null);
  const [collFrom, setCollFrom] = useState(today().slice(0, 8) + '01');
  const [collTo, setCollTo] = useState(today());

  const load = useCallback(async () => {
    setLoading(true);
    try { const res = await api('/api/staff'); setItems(res.items || []); }
    catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { void load(); api('/api/branches').then((r: any) => setBranches(r.items || [])).catch(() => {}); }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', email: '', mobile: '', role: 'agent', branchId: branches[0]?.id || user?.branchId || '', password: '', is_active: true });
    setModalOpen(true);
  };
  const openEdit = (u: any) => {
    setEditing(u);
    setForm({ name: u.name, email: u.email, mobile: u.mobile || '', role: u.role, branchId: u.branch_id, password: '', is_active: u.is_active });
    setModalOpen(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      if (editing) {
        await api(`/api/staff/${editing.id}`, { method: 'PUT', body: JSON.stringify({ name: form.name, mobile: form.mobile, role: form.role, branchId: form.branchId, is_active: form.is_active }) });
        toast.push('Staff updated', 'success');
      } else {
        await api('/api/staff', { method: 'POST', body: JSON.stringify({ name: form.name, email: form.email, mobile: form.mobile, role: form.role, branchId: form.branchId, password: form.password }) });
        toast.push('Staff created', 'success');
      }
      setModalOpen(false); void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };

  const resetPassword = async (u: any) => {
    try {
      const res = await api(`/api/staff/${u.id}/reset-password`, { method: 'POST', body: JSON.stringify({}) });
      setTempPw(res.temporaryPassword);
      toast.push('Password reset', 'success');
    } catch (err: any) { toast.push(err.message, 'error'); }
  };
  const disable = async (u: any) => {
    if (!window.confirm(`Disable ${u.name}?`)) return;
    try { await api(`/api/staff/${u.id}`, { method: 'DELETE' }); toast.push('Staff disabled', 'success'); void load(); }
    catch (err: any) { toast.push(err.message, 'error'); }
  };
  const loadCollection = async () => {
    try { setCollection(await api(`/api/staff/collection-report?from=${collFrom}&to=${collTo}`)); }
    catch (e: any) { toast.push(e.message, 'error'); }
  };

  const columns = [
    { key: 'name', label: 'Name', width: 150 },
    { key: 'email', label: 'Email', width: 180 },
    { key: 'role', label: 'Role', width: 90, render: (r: any) => <Badge tone={r.role === 'admin' ? 'danger' : r.role === 'manager' ? 'warning' : 'neutral'}>{r.role}</Badge> },
    { key: 'branch_name', label: 'Branch', width: 120 },
    { key: 'is_active', label: 'Active', width: 70, render: (r: any) => r.is_active ? 'Yes' : 'No' },
    { key: 'collection_month', label: 'Collection this month', width: 130, align: 'right', render: (r: any) => money(r.collection_month || 0) },
    { key: 'payments_month', label: 'Payments', width: 80, align: 'center' },
    { key: 'actions', label: '', width: 170, render: (r: any) => (
      <div className="row-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => openEdit(r)}>Edit</button>
        <button className="btn btn-ghost btn-sm" onClick={() => resetPassword(r)}><KeyRound size={14} /></button>
        {r.id !== user?.id && r.is_active && <button className="btn btn-ghost btn-sm" onClick={() => disable(r)}><Power size={14} /></button>}
      </div>
    )},
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('staff')}</h1>
          <p className="page-subtitle">{items.length} staff accounts</p>
        </div>
        {user?.role === 'admin' && <Button onClick={openCreate}><Plus size={16} /> New staff</Button>}
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/multiple-user.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Total staff</div>
            <div className="metric-value"><CountUp value={items.length} /></div>
          </div>
        </div>
        <div className="metric-card metric-success">
          <div className="metric-icon"><img src="/icons/verified.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Active staff</div>
            <div className="metric-value"><CountUp value={items.filter((u: any) => u.is_active).length} /></div>
          </div>
        </div>
        <div className="metric-card metric-navy">
          <div className="metric-icon"><img src="/icons/multiple-user.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Managers</div>
            <div className="metric-value"><CountUp value={items.filter((u: any) => u.role === 'manager').length} /></div>
          </div>
        </div>
        <div className="metric-card metric-warning">
          <div className="metric-icon"><img src="/icons/multiple-user.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Agents</div>
            <div className="metric-value"><CountUp value={items.filter((u: any) => u.role === 'agent').length} /></div>
          </div>
        </div>
      </div>

      <Card>
        {loading ? <Spinner /> : <Table columns={columns} rows={items} empty={<Empty />} />}
      </Card>

      <Card title="Branches">
        <Table columns={[
          { key: 'name', label: 'Name', width: 150 },
          { key: 'code', label: 'Code', width: 80 },
          { key: 'city', label: 'City', width: 120 },
          { key: 'phone', label: 'Phone', width: 120 },
          { key: 'customer_count', label: 'Customers', width: 90, align: 'center' },
          { key: 'active_loans', label: 'Active loans', width: 90, align: 'center' },
        ]} rows={branches} empty={<Empty />} />
      </Card>

      <Card title="Collection report" actions={
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Input type="date" value={collFrom} onChange={(e: any) => setCollFrom(e.target.value)} />
          <Input type="date" value={collTo} onChange={(e: any) => setCollTo(e.target.value)} />
          <Button variant="ghost" size="sm" onClick={loadCollection}>Load</Button>
        </div>
      }>
        {collection && (
          <>
            <div className="summary-strip">
              <div><span>Payments</span><strong>{collection.summary.count}</strong></div>
              <div><span>Total</span><strong>{money(collection.summary.total)}</strong></div>
              <div><span>Principal</span><strong>{money(collection.summary.principal)}</strong></div>
              <div><span>Interest</span><strong>{money(collection.summary.interest)}</strong></div>
              <div><span>Pending reversals</span><strong>{collection.summary.pending_reversals}</strong></div>
            </div>
            <Table columns={[
              { key: 'agent_name', label: 'Agent', width: 160 },
              { key: 'count', label: 'Payments', width: 90, align: 'center' },
              { key: 'total', label: 'Collection', width: 120, align: 'right', render: (r: any) => money(r.total) },
            ]} rows={collection.by_agent} empty={<Empty />} />
          </>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit staff' : 'New staff'}>
        <form onSubmit={save} className="form-grid">
          <Input label="Name" value={form.name} onChange={(e: any) => setForm({ ...form, name: e.target.value })} required />
          {!editing && <Input label="Email" type="email" value={form.email} onChange={(e: any) => setForm({ ...form, email: e.target.value })} required />}
          <Input label="Mobile" value={form.mobile} onChange={(e: any) => setForm({ ...form, mobile: e.target.value })} />
          <Select label="Role" value={form.role} onChange={(e: any) => setForm({ ...form, role: e.target.value })}>
            <option value="agent">Agent</option>
            <option value="manager">Manager</option>
            {user?.role === 'admin' && <option value="admin">Admin</option>}
          </Select>
          <Select label="Branch" value={form.branchId} onChange={(e: any) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          {!editing && <Input label="Password" type="password" value={form.password} onChange={(e: any) => setForm({ ...form, password: e.target.value })} required />}
          {editing && (
            <Select label="Active" value={form.is_active ? 'yes' : 'no'} onChange={(e: any) => setForm({ ...form, is_active: e.target.value === 'yes' })}>
              <option value="yes">Active</option>
              <option value="no">Disabled</option>
            </Select>
          )}
          <div className="form-actions span-2">
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>{t('cancel')}</Button>
            <Button type="submit" loading={saving}>{editing ? t('update') : t('create')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!tempPw} onClose={() => setTempPw('')} title="Temporary password">
        <div className="info-box">Share this password securely. The user must change it at next sign in.</div>
        <div className="temp-pw">{tempPw}</div>
        <div className="form-actions"><Button onClick={() => setTempPw('')}>Close</Button></div>
      </Modal>
    </div>
  );
}
