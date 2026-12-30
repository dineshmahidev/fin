import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { money, moneyShort } from '../lib/format';
import { Card, Spinner, Empty } from '../components/ui';
import CountUp from '../components/CountUp';
import { Lottie } from 'lottie-react';
import animationData from '../assets/company.json';


export default function Dashboard() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api('/api/dashboard');
      setData(res);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useSocket(() => { void load(); }, [load]);

  if (loading) return <Spinner />;
  if (!data) return <Empty title="Could not load dashboard" />;

  const m = data.metrics;
  const isAdmin = user?.role !== 'agent';

  const metricCards = [
    { label: t('totalCustomers'), value: m.total_customers, iconSrc: '/icons/multiple-user.png', tone: 'navy' },
    { label: t('activeLoans'), value: m.active_loans, iconSrc: '/icons/bill.png', tone: 'teal' },
    { label: t('todayCollection'), value: money(m.today_collection), iconSrc: '/icons/dollar.png', tone: 'success' },
    { label: t('monthCollection'), value: money(m.month_collection), iconSrc: '/icons/dollar.png', tone: 'success' },
    { label: t('outstanding'), value: money(m.total_outstanding_principal + m.total_outstanding_interest), iconSrc: '/icons/dollar.png', tone: 'warning' },
    { label: t('overdue'), value: `${m.overdue_accounts} (${money(m.overdue_amount)})`, iconSrc: '/icons/lightening.png', tone: 'danger' },
  ];
  if (isAdmin) {
    metricCards.push({ label: t('totalDisbursed'), value: money(m.total_disbursed), iconSrc: '/icons/dollar.png', tone: 'navy' });
    metricCards.push({ label: t('netProfit'), value: money(m.net_profit_month), iconSrc: '/icons/dollar.png', tone: m.net_profit_month >= 0 ? 'success' : 'danger' });
  }
  if (user?.role === 'agent') {
    metricCards.push({ label: t('myCollection'), value: money(m.my_collection_month), iconSrc: '/icons/dollar.png', tone: 'teal' });
  }

  const maxTrend = Math.max(1, ...data.trends.map((x: any) => Math.max(x.collections, x.expenses)));

  return (
    <div className="page">
      <div className="hero-row">
        <div className="hero-card hero-card-big">
          <div>
            <div className="hero-eyebrow">FinancePro</div>
            <h1 className="hero-title">{data.scope.branch_name}</h1>
            <p className="hero-sub">{user?.role} · Lending dashboard</p>
          </div>
          <div className="hero-lottie">
            <Lottie src={animationData} loop autoplay style={{ width: '100%', height: '100%' }} />
          </div>
        </div>
        <div className="hero-side">
          <div className="hero-side-card">
            <img src="/icons/siren.png" width={64} height={64} alt="" className="nav-icon-img" />
            <div className="hero-side-label">Pending applications</div>
            <div className="hero-side-value">{m.pending_applications}</div>
          </div>
          <div className="hero-side-card">
            <img src="/icons/lightening.png" width={64} height={64} alt="" className="nav-icon-img" />
            <div className="hero-side-label">Overdue accounts</div>
            <div className="hero-side-value">{m.overdue_accounts}</div>
          </div>
        </div>
      </div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('dashboard')}</h1>
          <p className="page-subtitle">{data.scope.branch_name} · {user?.role}</p>
        </div>
      </div>

      <div className="metric-grid">
        {metricCards.map((c, i) => (
          <div key={i} className={`metric-card metric-${c.tone}`}>
            <div className="metric-icon"><img src={c.iconSrc} width={20} height={20} alt="" className="nav-icon-img" /></div>
            <div className="metric-content">
              <div className="metric-label">{c.label}</div>
              <div className="metric-value"><CountUp value={c.value} /></div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid-2">
        <Card title={t('collectionTrend')} subtitle="Last 6 months">
          <div className="bar-chart">
            {data.trends.map((trend: any, i: number) => (
              <div key={i} className="bar-group">
                <div className="bar-pair">
                  <div className="bar bar-collections" style={{ height: `${(trend.collections / maxTrend) * 100}%` }} title={`Collections ${money(trend.collections)}`} />
                  <div className="bar bar-expenses" style={{ height: `${(trend.expenses / maxTrend) * 100}%` }} title={`Expenses ${money(trend.expenses)}`} />
                </div>
                <div className="bar-label">{trend.month}</div>
              </div>
            ))}
          </div>
          <div className="chart-legend">
            <span><i className="dot dot-collections" /> Collections</span>
            <span><i className="dot dot-expenses" /> Expenses</span>
          </div>
        </Card>

        <Card title={t('loanMix')} subtitle="Active loans">
          {data.loan_mix.map((lm: any) => (
            <div key={lm.loan_type} className="mix-row">
              <div className="mix-label">{lm.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal'}</div>
              <div className="mix-bar"><div className="mix-fill" style={{ width: `${Math.min(100, (lm.count / Math.max(1, data.loan_mix.reduce((s: number, x: any) => s + x.count, 0))) * 100)}%` }} /></div>
              <div className="mix-value">{lm.count} · {moneyShort(lm.outstanding)}</div>
            </div>
          ))}
          <div className="mini-stats">
            <div><span>Pending applications</span><strong>{m.pending_applications}</strong></div>
            <div><span>Pending instalments</span><strong>{m.pending_instalments}</strong></div>
            <div><span>Overdue accounts</span><strong>{m.overdue_accounts}</strong></div>
          </div>
        </Card>
      </div>

      <div className="grid-2">
        <Card title={t('upcomingDues')} subtitle="Next 7 days">
          {data.upcoming_dues.length ? (
            <div className="list-stack">
              {data.upcoming_dues.map((d: any) => (
                <div key={d.id} className="list-row">
                  <div>
                    <div className="list-title">{d.customer_name} · {d.loan_number}</div>
                    <div className="list-sub">Instalment #{d.installment_no} · due {d.due_date ? new Date(d.due_date).toLocaleDateString('en-IN') : '-'}</div>
                  </div>
                  <div className="list-amount">{money(d.balance)}</div>
                </div>
              ))}
            </div>
          ) : <Empty title="No upcoming dues" />}
        </Card>

        <Card title={t('recentPayments')} subtitle="Latest 6">
          {data.recent_payments.length ? (
            <div className="list-stack">
              {data.recent_payments.map((p: any) => (
                <div key={p.id} className="list-row">
                  <div>
                    <div className="list-title">{p.customer_name} · {p.receipt_no}</div>
                    <div className="list-sub">{p.loan_number} · {p.method.toUpperCase()} · {new Date(p.paid_at).toLocaleDateString('en-IN')}</div>
                  </div>
                  <div className="list-amount">{money(p.amount)}</div>
                </div>
              ))}
            </div>
          ) : <Empty title="No payments yet" />}
        </Card>
      </div>

      {isAdmin && data.agent_performance.length > 0 && (
        <Card title={t('agentPerformance')} subtitle="This month">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Agent</th><th>Payments</th><th className="text-right">Collection</th></tr></thead>
              <tbody>
                {data.agent_performance.map((a: any) => (
                  <tr key={a.id}><td>{a.name}</td><td>{a.count}</td><td className="text-right">{money(a.total)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
