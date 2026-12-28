import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, downloadFile } from '../lib/api';
import { dateLabel } from '../lib/format';
import { Button, Card, Table, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';


export default function Backups() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const res = await api('/api/admin/backups'); setItems(res.items || []); }
    catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    setCreating(true);
    try { await api('/api/admin/backups', { method: 'POST' }); toast.push('Backup created', 'success'); void load(); }
    catch (e: any) { toast.push(e.message, 'error'); }
    finally { setCreating(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('backups')}</h1>
          <p className="page-subtitle">Logical JSON backups of all business data</p>
        </div>
        <Button onClick={create} loading={creating}><img src="/icons/database.png" width={16} height={16} alt="" className="nav-icon-img" /> Create backup</Button>
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/database.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Total backups</div>
            <div className="metric-value"><CountUp value={items.length} /></div>
          </div>
        </div>
      </div>
      <Card>
        {loading ? <Spinner /> : (
          <Table columns={[
            { key: 'created_at', label: 'Created', width: 150, render: (r: any) => dateLabel(r.created_at) },
            { key: 'file_name', label: 'File', width: 260 },
            { key: 'kind', label: 'Kind', width: 80 },
            { key: 'size_bytes', label: 'Size', width: 100, align: 'right', render: (r: any) => `${Math.round(r.size_bytes / 1024)} KB` },
            { key: 'created_by_name', label: 'By', width: 120 },
            { key: 'available', label: 'Available', width: 80, render: (r: any) => r.available ? 'Yes' : 'No' },
            { key: 'actions', label: '', width: 100, render: (r: any) => <button className="btn btn-ghost btn-sm" onClick={() => downloadFile(`/api/admin/backups/${r.id}/download`, r.file_name)}>Download</button> },
          ]} rows={items} empty={<Empty title="No backups yet" />} />
        )}
      </Card>
      <Card title="Restore">
        <p className="muted">Restore is performed on the server using the CLI to avoid accidental data loss:</p>
        <pre className="code-block">npm run restore -w @financepro/api -- backup-file.json.gz --yes</pre>
        <p className="muted">Set FINANCEPRO_DATA_DIR to point at the target data folder. The operation replaces all current data.</p>
      </Card>
    </div>
  );
}
