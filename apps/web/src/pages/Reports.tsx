import React, { useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs, downloadFile } from '../lib/api';
import { money, dateLabel, today } from '../lib/format';
import { Button, Input, Select, Card, Table, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';


export default function Reports() {
  const { t } = useI18n();
  const toast = useToast();
  const [report, setReport] = useState('collections');
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [to, setTo] = useState(today());
  const [branchId, setBranchId] = useState('');
  const [loanType, setLoanType] = useState('');
  const [branches, setBranches] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  React.useEffect(() => { api('/api/branches').then((r: any) => setBranches(r.items || [])).catch(() => {}); }, []);

  const load = async () => {
    setLoading(true);
    try {
      if (report === 'collections') setData(await api(`/api/reports/collections${qs({ from, to, branchId })}`));
      else if (report === 'outstanding') setData(await api(`/api/reports/outstanding${qs({ branchId, loan_type: loanType })}`));
      else if (report === 'profitloss') setData(await api(`/api/reports/profit-loss${qs({ from, to, branchId })}`));
      else setData(null);
    } catch (e: any) { toast.push(e.message, 'error'); }
    finally { setLoading(false); }
  };

  const doExport = async (format: string) => {
    try {
      const params: any = { report, format };
      if (report !== 'outstanding') { params.from = from; params.to = to; }
      if (branchId) params.branchId = branchId;
      if (loanType) params.loan_type = loanType;
      if (report === 'dailyclosing') params.date = to;
      await downloadFile(`/api/reports/export${qs(params)}`, `${report}-${format}.${format === 'xlsx' ? 'xlsx' : format === 'csv' ? 'csv' : 'pdf'}`);
      toast.push('Export downloaded', 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('reports')}</h1>
          <p className="page-subtitle">Collections, outstanding, profit & loss and exports</p>
        </div>
        <div className="row-actions">
          <Button variant="ghost" onClick={() => doExport('pdf')}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> PDF</Button>
          <Button variant="ghost" onClick={() => doExport('xlsx')}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> Excel</Button>
          <Button variant="ghost" onClick={() => doExport('csv')}><img src="/icons/download.png" width={14} height={14} alt="" className="nav-icon-img" /> CSV</Button>
        </div>
      </div>

      <div className="metric-grid">
        <div className="metric-card metric-teal">
          <div className="metric-icon"><img src="/icons/business-report.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
          <div className="metric-content">
            <div className="metric-label">Report types</div>
            <div className="metric-value"><CountUp value={9} /></div>
          </div>
        </div>
      </div>

      <Card>
        <div className="toolbar">
          <Select value={report} onChange={(e: any) => { setReport(e.target.value); setData(null); }}>
            <option value="collections">Collections</option>
            <option value="outstanding">Outstanding</option>
            <option value="profitloss">Profit & loss</option>
            <option value="customers">Customers</option>
            <option value="loans">Loans</option>
            <option value="cash_book">Cash book</option>
            <option value="bank_book">Bank book</option>
            <option value="expenses">Expenses</option>
            <option value="daily_closing">Daily closing</option>
          </Select>
          {report !== 'outstanding' && report !== 'daily_closing' && <>
            <Input type="date" value={from} onChange={(e: any) => setFrom(e.target.value)} />
            <Input type="date" value={to} onChange={(e: any) => setTo(e.target.value)} />
          </>}
          {report === 'daily_closing' && <Input type="date" value={to} onChange={(e: any) => setTo(e.target.value)} />}
          <Select value={branchId} onChange={(e: any) => setBranchId(e.target.value)}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          {report === 'outstanding' && (
            <Select value={loanType} onChange={(e: any) => setLoanType(e.target.value)}>
              <option value="">All types</option>
              <option value="vehicle">Vehicle RC</option>
              <option value="personal">Personal</option>
            </Select>
          )}
          <Button onClick={load}>Load</Button>
        </div>

        {loading && <Spinner />}
        {!loading && report === 'collections' && data && (
          <>
            <div className="summary-strip">
              <div><span>Total collection</span><strong>{money(data.summary.total_collection)}</strong></div>
              <div><span>Payments</span><strong>{data.summary.count} posted / {data.summary.reversed_count} reversed</strong></div>
              <div><span>Principal</span><strong>{money(data.summary.principal_total)}</strong></div>
              <div><span>Interest</span><strong>{money(data.summary.interest_total)}</strong></div>
            </div>
            <Table columns={[
              { key: 'paid_at', label: 'Date', width: 100, render: (r: any) => dateLabel(r.paid_at) },
              { key: 'receipt_no', label: 'Receipt', width: 120 },
              { key: 'customer_name', label: 'Customer', width: 140 },
              { key: 'loan_number', label: 'Loan', width: 100 },
              { key: 'method', label: 'Method', width: 70 },
              { key: 'amount', label: 'Amount', width: 100, align: 'right', render: (r: any) => money(r.amount) },
              { key: 'agent_name', label: 'Agent', width: 110 },
              { key: 'status', label: 'Status', width: 80 },
            ]} rows={data.rows} empty={<Empty />} />
          </>
        )}

        {!loading && report === 'outstanding' && data && (
          <>
            <div className="summary-strip">
              <div><span>Accounts</span><strong>{data.summary.accounts}</strong></div>
              <div><span>Outstanding principal</span><strong>{money(data.summary.outstanding_principal)}</strong></div>
              <div><span>Outstanding interest</span><strong>{money(data.summary.outstanding_interest)}</strong></div>
              <div><span>Total outstanding</span><strong>{money(data.summary.outstanding_total)}</strong></div>
              <div><span>Overdue</span><strong>{data.summary.overdue_accounts} ({money(data.summary.overdue_amount)})</strong></div>
            </div>
            <Table columns={[
              { key: 'loan_number', label: 'Loan', width: 100 },
              { key: 'loan_type', label: 'Type', width: 80 },
              { key: 'customer_name', label: 'Customer', width: 140 },
              { key: 'mobile', label: 'Mobile', width: 100 },
              { key: 'principal', label: 'Principal', width: 100, align: 'right', render: (r: any) => money(r.principal) },
              { key: 'outstanding_principal', label: 'Outstanding principal', width: 120, align: 'right', render: (r: any) => money(r.outstanding_principal) },
              { key: 'outstanding_interest', label: 'Outstanding interest', width: 120, align: 'right', render: (r: any) => money(r.outstanding_interest) },
              { key: 'outstanding_total', label: 'Total', width: 110, align: 'right', render: (r: any) => money(r.outstanding_total) },
              { key: 'overdue_count', label: 'Overdue', width: 70, align: 'center' },
            ]} rows={data.items} empty={<Empty />} />
          </>
        )}

        {!loading && report === 'profitloss' && data && (
          <>
            <div className="summary-strip">
              <div><span>Income</span><strong>{money(data.total_income)}</strong></div>
              <div><span>Expenses</span><strong>{money(data.total_expenses)}</strong></div>
              <div><span>Net profit</span><strong>{money(data.net_profit)}</strong></div>
            </div>
            <div className="grid-2">
              <Card title="Income"><Table columns={[{ key: 'account', label: 'Account', width: 220 }, { key: 'amount', label: 'Amount', width: 120, align: 'right', render: (r: any) => money(r.amount) }]} rows={data.income} empty={<Empty />} /></Card>
              <Card title="Expenses"><Table columns={[{ key: 'account', label: 'Account', width: 220 }, { key: 'amount', label: 'Amount', width: 120, align: 'right', render: (r: any) => money(r.amount) }]} rows={data.expenses} empty={<Empty />} /></Card>
            </div>
          </>
        )}

        {!loading && !['collections', 'outstanding', 'profitloss'].includes(report) && (
          <Empty title="Use Export to generate this report" hint="Collections, outstanding and profit & loss can be viewed here; all report types can be exported to PDF, Excel or CSV." />
        )}
      </Card>
    </div>
  );
}
