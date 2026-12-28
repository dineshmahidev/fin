import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs } from '../lib/api';
import { dateLabel } from '../lib/format';
import { Button, Input, Card, Table, Spinner, Empty } from '../components/ui';

export default function Audit() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/api/admin/audit${qs({ q, action, page, limit: 30 })}`);
      setItems(res.items || []); setTotal(res.total || 0);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [q, action, page, toast]);

  useEffect(() => { void load(); }, [load]);

  const columns = [
    { key: 'created_at', label: 'When', width: 130, render: (r: any) => dateLabel(r.created_at) + ' ' + new Date(r.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) },
    { key: 'user_name', label: 'User', width: 130 },
    { key: 'action', label: 'Action', width: 180 },
    { key: 'entity_type', label: 'Entity', width: 100 },
    { key: 'entity_id', label: 'Entity ID', width: 150 },
    { key: 'ip_address', label: 'IP', width: 100 },
    { key: 'details', label: 'Details', width: 300, render: (r: any) => <code className="code">{JSON.stringify(r.details || {})}</code> },
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('audit')}</h1>
          <p className="page-subtitle">Immutable record of staff actions</p>
        </div>
      </div>
      <Card>
        <div className="toolbar">
          <Input value={q} onChange={(e: any) => { setQ(e.target.value); setPage(1); }} placeholder="Search user, action, details..." />
          <Input value={action} onChange={(e: any) => { setAction(e.target.value); setPage(1); }} placeholder="Action filter" />
        </div>
        {loading ? <Spinner /> : <Table columns={columns} rows={items} empty={<Empty title="No audit entries" />} />}
        <div className="pagination">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span>Page {page} of {Math.max(1, Math.ceil(total / 30))}</span>
          <Button variant="ghost" size="sm" disabled={page >= Math.ceil(total / 30)} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </Card>
    </div>
  );
}
