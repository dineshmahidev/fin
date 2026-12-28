import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { dateLabel } from '../lib/format';
import { Button, Input, Select, Card, Table, Spinner, Empty, Textarea } from '../components/ui';


export default function Notifications() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [customers, setCustomers] = useState<any[]>([]);
  const [waForm, setWaForm] = useState({ customer_id: '', message: '' });
  const [sending, setSending] = useState(false);
  const [log, setLog] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api('/api/notifications?limit=50');
      setItems(res.items || []); setUnread(res.unread_count || 0);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [toast]);

  const loadLog = async () => {
    try { const res = await api('/api/notifications/log/whatsapp'); setLog(res.items || []); } catch { /* ignore */ }
  };

  useEffect(() => { void load(); void loadLog(); api(`/api/customers${qs({ limit: 200 })}`).then((r: any) => setCustomers(r.items || [])).catch(() => {}); }, [load]);
  useSocket(() => { void load(); }, [load]);

  const markRead = async (id: string) => { try { await api(`/api/notifications/${id}/read`, { method: 'POST' }); void load(); } catch (e: any) { toast.push(e.message, 'error'); } };
  const markAll = async () => { try { await api('/api/notifications/read-all', { method: 'POST' }); toast.push('All marked read', 'success'); void load(); } catch (e: any) { toast.push(e.message, 'error'); } };

  const sendWa = async (e: React.FormEvent) => {
    e.preventDefault(); setSending(true);
    try {
      const res = await api('/api/notifications/whatsapp', { method: 'POST', body: JSON.stringify(waForm) });
      toast.push(res.message, res.sent ? 'success' : 'info');
      setWaForm({ customer_id: '', message: '' });
      void loadLog();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSending(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('notifications')}</h1>
          <p className="page-subtitle">{unread} unread</p>
        </div>
        <Button variant="ghost" onClick={markAll}>Mark all read</Button>
      </div>

      <Card title="In-app notifications">
        {loading ? <Spinner /> : (
          <div className="notif-list">
            {items.map((n) => (
              <div key={n.id} className={`notif-row ${n.read_at ? '' : 'notif-unread'}`}>
                <div className="notif-main">
                  <div className="notif-title">{n.title}</div>
                  <div className="notif-message">{n.message}</div>
                  <div className="notif-meta">{n.type} · {dateLabel(n.created_at)}{n.customer_name ? ` · ${n.customer_name}` : ''}</div>
                </div>
                {!n.read_at && <Button variant="ghost" size="sm" onClick={() => markRead(n.id)}>Mark read</Button>}
              </div>
            ))}
            {!items.length && <Empty />}
          </div>
        )}
      </Card>

      <div className="grid-2">
        <Card title="Send WhatsApp (authorised API)">
          <form onSubmit={sendWa} className="form-grid">
            <Select label="Customer" value={waForm.customer_id} onChange={(e: any) => setWaForm({ ...waForm, customer_id: e.target.value })} required className="span-2">
              <option value="">Select customer</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.full_name} · {c.mobile}</option>)}
            </Select>
            <Textarea label="Message" className="span-2" value={waForm.message} onChange={(e: any) => setWaForm({ ...waForm, message: e.target.value })} required />
            <div className="form-actions span-2">
              <Button type="submit" loading={sending}><img src="/icons/delivery-truck.png" width={14} height={14} alt="" className="nav-icon-img" /> Send</Button>
            </div>
          </form>
        </Card>

        <Card title="WhatsApp delivery log">
          <Table columns={[
            { key: 'created_at', label: 'Date', width: 110, render: (r: any) => dateLabel(r.created_at) },
            { key: 'customer_name', label: 'Customer', width: 130 },
            { key: 'message', label: 'Message', width: 260 },
            { key: 'whatsapp_status', label: 'Status', width: 100 },
          ]} rows={log} empty={<Empty />} />
        </Card>
      </div>
    </div>
  );
}
