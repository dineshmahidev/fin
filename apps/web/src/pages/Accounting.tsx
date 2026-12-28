import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { api, qs, downloadFile } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { money, dateLabel, today } from '../lib/format';
import { Button, Input, Select, Card, Table, Modal, Spinner, Empty, Textarea } from '../components/ui';
import CountUp from '../components/CountUp';
import { Plus } from 'lucide-react';

const TAB_LABELS: Record<string, string> = {
  expenses: 'Expenses', cashbook: 'Cash book', bankbook: 'Bank book', journal: 'Journal',
  ledger: 'Ledger', trial: 'Trial balance', dailyclosing: 'Daily closing', profitloss: 'Profit & loss',
};

export default function Accounting() {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState('expenses');
  const [branches, setBranches] = useState<any[]>([]);
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [to, setTo] = useState(today());

  useEffect(() => {
    api('/api/branches').then((r: any) => setBranches(r.items || [])).catch(() => {});
  }, []);

  useSocket(() => { /* refresh active tab data by re-running effect through tab state */ }, []);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('accounting')}</h1>
          <p className="page-subtitle">Double-entry books, cash, bank and profit & loss</p>
        </div>
      </div>

      <div className="accounting-top-row">
        <div className="accounting-card">
          <div className="metric-card metric-teal">
            <div className="metric-icon"><img src="/icons/calculator.png" width={20} height={20} alt="" className="nav-icon-img" /></div>
            <div className="metric-content">
              <div className="metric-label">Branches</div>
              <div className="metric-value"><CountUp value={branches.length} /></div>
            </div>
          </div>
        </div>
        <div className="tabs accounting-tabs">
          {Object.keys(TAB_LABELS).map((tb) => <button key={tb} className={`tab ${tab === tb ? 'tab-active' : ''}`} onClick={() => setTab(tb)}>{TAB_LABELS[tb]}</button>)}
        </div>
      </div>

      <div className="filter-bar">
        <Select value={branchId} onChange={(e: any) => setBranchId(e.target.value)}>
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
        <Input type="date" value={from} onChange={(e: any) => setFrom(e.target.value)} />
        <Input type="date" value={to} onChange={(e: any) => setTo(e.target.value)} />
      </div>

      {tab === 'expenses' && <ExpensesTab branchId={branchId} from={from} to={to} branches={branches} toast={toast} user={user} t={t} />}
      {tab === 'cashbook' && <BookTab account="cash" from={from} to={to} branchId={branchId} />}
      {tab === 'bankbook' && <BookTab account="bank" from={from} to={to} branchId={branchId} />}
      {tab === 'journal' && <JournalTab from={from} to={to} branchId={branchId} />}
      {tab === 'ledger' && <LedgerTab from={from} to={to} branchId={branchId} />}
      {tab === 'trial' && <TrialTab from={from} to={to} branchId={branchId} />}
      {tab === 'dailyclosing' && <DailyClosingTab branchId={branchId} />}
      {tab === 'profitloss' && <ProfitLossTab from={from} to={to} branchId={branchId} />}
    </div>
  );
}

function ExpensesTab({ branchId, from, to, branches, toast, user, t }: any) {
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<any>({ category: '', description: '', amount: '', payment_method: 'cash', expense_date: today(), branchId: '' });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await api(`/api/accounting/expenses${qs({ from, to, branchId, limit: 100 })}`);
      setItems(res.items || []); setSummary(res.summary || {});
    } catch (e: any) { toast.push(e.message, 'error'); }
  };
  useEffect(() => { void load(); }, [from, to, branchId]);

  const save = async (e: any) => {
    e.preventDefault(); setSaving(true);
    try {
      await api('/api/accounting/expenses', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount), branchId: form.branchId || branchId || user.branchId }) });
      toast.push('Expense recorded', 'success'); setModalOpen(false); void load();
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Delete this expense?')) return;
    try { await api(`/api/accounting/expenses/${id}`, { method: 'DELETE' }); toast.push('Expense deleted', 'success'); void load(); }
    catch (err: any) { toast.push(err.message, 'error'); }
  };

  return (
    <div>
      <div className="section-actions">
        <div className="info-chip">Total {money(summary.total || 0)} · Cash {money(summary.cash_total || 0)} · Bank {money(summary.bank_total || 0)}</div>
        <Button onClick={() => { setForm({ category: '', description: '', amount: '', payment_method: 'cash', expense_date: today(), branchId: branchId || '' }); setModalOpen(true); }}><Plus size={16} /> Add expense</Button>
      </div>
      <Card>
        <Table columns={[
          { key: 'expense_date', label: 'Date', width: 100, render: (r: any) => dateLabel(r.expense_date) },
          { key: 'category', label: 'Category', width: 120 },
          { key: 'description', label: 'Description', width: 260 },
          { key: 'payment_method', label: 'Method', width: 80 },
          { key: 'amount', label: 'Amount', width: 100, align: 'right', render: (r: any) => money(r.amount) },
          { key: 'branch_name', label: 'Branch', width: 110 },
          { key: 'actions', label: '', width: 90, render: (r: any) => <button className="btn btn-ghost btn-sm" onClick={() => remove(r.id)}><img src="/icons/bin.png" width={14} height={14} alt="" className="nav-icon-img" /></button> },
        ]} rows={items} empty={<Empty title="No expenses in this period" />} />
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record expense">
        <form onSubmit={save} className="form-grid">
          <Input label="Category" value={form.category} onChange={(e: any) => setForm({ ...form, category: e.target.value })} required />
          <Input label="Amount" type="number" step="0.01" value={form.amount} onChange={(e: any) => setForm({ ...form, amount: e.target.value })} required />
          <Select label="Payment method" value={form.payment_method} onChange={(e: any) => setForm({ ...form, payment_method: e.target.value })}>
            <option value="cash">Cash</option><option value="bank">Bank</option>
          </Select>
          <Input label="Expense date" type="date" value={form.expense_date} onChange={(e: any) => setForm({ ...form, expense_date: e.target.value })} required />
          <Select label="Branch" value={form.branchId} onChange={(e: any) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Input label="Description" className="span-2" value={form.description} onChange={(e: any) => setForm({ ...form, description: e.target.value })} required />
          <div className="form-actions span-2">
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>{t('cancel')}</Button>
            <Button type="submit" loading={saving}>{t('save')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function BookTab({ account, from, to, branchId }: any) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    const path = account === 'cash' ? '/api/accounting/cash-book' : '/api/accounting/bank-book';
    api(`${path}${qs({ from, to, branchId })}`).then(setData).catch(() => {});
  }, [account, from, to, branchId]);
  if (!data) return <Spinner />;
  return (
    <Card title={account === 'cash' ? 'Cash book' : 'Bank book'} subtitle={`${data.from} to ${data.to}`}>
      <div className="summary-strip">
        <div><span>Opening</span><strong>{money(data.opening_balance)}</strong></div>
        <div><span>Receipts</span><strong>{money(data.total_debit)}</strong></div>
        <div><span>Payments</span><strong>{money(data.total_credit)}</strong></div>
        <div><span>Closing</span><strong>{money(data.closing_balance)}</strong></div>
      </div>
      <Table columns={[
        { key: 'entry_date', label: 'Date', width: 100 },
        { key: 'entry_no', label: 'Entry', width: 130 },
        { key: 'description', label: 'Description', width: 320 },
        { key: 'debit', label: 'Receipt', width: 100, align: 'right', render: (r: any) => money(r.debit) },
        { key: 'credit', label: 'Payment', width: 100, align: 'right', render: (r: any) => money(r.credit) },
        { key: 'balance', label: 'Balance', width: 110, align: 'right', render: (r: any) => money(r.balance) },
      ]} rows={data.entries} empty={<Empty title="No entries in this period" />} />
    </Card>
  );
}

function JournalTab({ from, to, branchId }: any) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    api(`/api/accounting/journal${qs({ from, to, branchId, limit: 200 })}`).then((r: any) => setItems(r.items || [])).catch(() => {});
  }, [from, to, branchId]);
  return (
    <Card title="Journal entries">
      <div className="journal-list">
        {items.map((e) => (
          <div key={e.id} className="journal-entry">
            <div className="journal-head">
              <strong>{e.entry_no}</strong> · {dateLabel(e.entry_date)} · {e.description}
              <span className="journal-branch">{e.branch_name}</span>
            </div>
            <table className="table table-compact">
              <tbody>
                {e.lines.map((l: any) => (
                  <tr key={l.id}>
                    <td>{l.account_name}</td>
                    <td className="text-right">{l.debit ? money(l.debit) : ''}</td>
                    <td className="text-right">{l.credit ? money(l.credit) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!items.length && <Empty />}
      </div>
    </Card>
  );
}

function LedgerTab({ from, to, branchId }: any) {
  const [account, setAccount] = useState('Loans & Advances');
  const [customerId, setCustomerId] = useState('');
  const [loanId, setLoanId] = useState('');
  const [data, setData] = useState<any>(null);
  const load = () => {
    api(`/api/accounting/ledger${qs({ account, customerId, loanId, from, to, branchId })}`).then(setData).catch(() => {});
  };
  useEffect(() => { load(); }, [from, to, branchId]);
  return (
    <Card title="Ledger">
      <div className="toolbar">
        <Select value={account} onChange={(e: any) => setAccount(e.target.value)}>
          <option>Loans & Advances</option>
          <option>Interest Income</option>
          <option>Cash in Hand</option>
          <option>Bank</option>
          <option>Operating Expenses</option>
        </Select>
        <Input placeholder="Customer ID (optional)" value={customerId} onChange={(e: any) => setCustomerId(e.target.value)} />
        <Input placeholder="Loan ID (optional)" value={loanId} onChange={(e: any) => setLoanId(e.target.value)} />
        <Button onClick={load}>Load</Button>
      </div>
      {data && (
        <>
          <div className="summary-strip">
            <div><span>Opening</span><strong>{money(data.opening_balance)}</strong></div>
            <div><span>Debit</span><strong>{money(data.total_debit)}</strong></div>
            <div><span>Credit</span><strong>{money(data.total_credit)}</strong></div>
            <div><span>Closing</span><strong>{money(data.closing_balance)}</strong></div>
          </div>
          <Table columns={[
            { key: 'entry_date', label: 'Date', width: 100 },
            { key: 'entry_no', label: 'Entry', width: 130 },
            { key: 'account_name', label: 'Account', width: 140 },
            { key: 'description', label: 'Description', width: 260 },
            { key: 'debit', label: 'Debit', width: 100, align: 'right', render: (r: any) => money(r.debit) },
            { key: 'credit', label: 'Credit', width: 100, align: 'right', render: (r: any) => money(r.credit) },
            { key: 'balance', label: 'Balance', width: 110, align: 'right', render: (r: any) => money(r.balance) },
          ]} rows={data.entries} empty={<Empty />} />
        </>
      )}
    </Card>
  );
}

function TrialTab({ from, to, branchId }: any) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api(`/api/accounting/trial-balance${qs({ from, to, branchId })}`).then(setData).catch(() => {});
  }, [from, to, branchId]);
  if (!data) return <Spinner />;
  return (
    <Card title="Trial balance">
      <div className="summary-strip">
        <div><span>Total debit</span><strong>{money(data.total_debit)}</strong></div>
        <div><span>Total credit</span><strong>{money(data.total_credit)}</strong></div>
      </div>
      <Table columns={[
        { key: 'account_name', label: 'Account', width: 220 },
        { key: 'account_type', label: 'Type', width: 100 },
        { key: 'debit', label: 'Debit', width: 120, align: 'right', render: (r: any) => money(r.debit) },
        { key: 'credit', label: 'Credit', width: 120, align: 'right', render: (r: any) => money(r.credit) },
        { key: 'balance', label: 'Balance', width: 120, align: 'right', render: (r: any) => money(r.balance) },
      ]} rows={data.items} empty={<Empty />} />
    </Card>
  );
}

function DailyClosingTab({ branchId }: any) {
  const [date, setDate] = useState(today());
  const [data, setData] = useState<any>(null);
  const load = () => { api(`/api/accounting/daily-closing${qs({ date, branchId })}`).then(setData).catch(() => {}); };
  useEffect(() => { load(); }, [date, branchId]);
  if (!data) return <Spinner />;
  return (
    <Card title="Daily closing">
      <div className="toolbar"><Input type="date" value={date} onChange={(e: any) => setDate(e.target.value)} /></div>
      <div className="summary-grid">
        <div className="summary-card"><h4>Cash</h4><div>Opening {money(data.cash.opening)}</div><div>Receipts {money(data.cash.receipts)}</div><div>Payments {money(data.cash.payments)}</div><div><strong>Closing {money(data.cash.closing)}</strong></div></div>
        <div className="summary-card"><h4>Bank</h4><div>Opening {money(data.bank.opening)}</div><div>Receipts {money(data.bank.receipts)}</div><div>Payments {money(data.bank.payments)}</div><div><strong>Closing {money(data.bank.closing)}</strong></div></div>
        <div className="summary-card"><h4>Collections</h4><div>Total {money(data.collections.total)}</div>{data.collections.by_method.map((m: any) => <div key={m.method}>{m.method}: {money(m.total)} ({m.count})</div>)}</div>
        <div className="summary-card"><h4>Expenses</h4><div>Total {money(data.expenses.total)}</div><div>Disbursements {money(data.disbursements.total)} ({data.disbursements.count})</div></div>
      </div>
    </Card>
  );
}

function ProfitLossTab({ from, to, branchId }: any) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api(`/api/accounting/profit-loss${qs({ from, to, branchId })}`).then(setData).catch(() => {});
  }, [from, to, branchId]);
  if (!data) return <Spinner />;
  return (
    <Card title="Profit and loss">
      <div className="summary-strip">
        <div><span>Income</span><strong>{money(data.total_income)}</strong></div>
        <div><span>Expenses</span><strong>{money(data.total_expenses)}</strong></div>
        <div><span>Net profit</span><strong>{money(data.net_profit)}</strong></div>
      </div>
      <div className="grid-2">
        <div>
          <h4>Income</h4>
          <Table columns={[{ key: 'account', label: 'Account', width: 220 }, { key: 'amount', label: 'Amount', width: 120, align: 'right', render: (r: any) => money(r.amount) }]} rows={data.income} empty={<Empty />} />
        </div>
        <div>
          <h4>Expenses</h4>
          <Table columns={[{ key: 'account', label: 'Account', width: 220 }, { key: 'amount', label: 'Amount', width: 120, align: 'right', render: (r: any) => money(r.amount) }]} rows={data.expenses} empty={<Empty />} />
        </div>
      </div>
    </Card>
  );
}
