import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { Button, Input } from '../components/ui';

const DEMO_ACCOUNTS = [
  { role: 'Admin', desc: 'Full access & reports', email: 'admin@financepro.local', password: 'Admin@12345', tone: 'primary' },
  { role: 'Manager', desc: 'Approvals & accounting', email: 'manager@financepro.local', password: 'Manager@12345', tone: 'teal' },
  { role: 'Agent', desc: 'Field collections & KYC', email: 'agent@financepro.local', password: 'Agent@12345', tone: 'neutral' },
];

export default function Login() {
  const { login } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('admin@financepro.local');
  const [password, setPassword] = useState('Admin@12345');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const doLogin = async (loginEmail: string, loginPassword: string) => {
    setLoading(true);
    setError('');
    try {
      const user = await login(loginEmail, loginPassword);
      toast.push(`Welcome, ${user.name}`, 'success');
      navigate('/');
    } catch (err: any) {
      setError(err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await doLogin(email, password);
  };

  const quickLogin = async (acc: (typeof DEMO_ACCOUNTS)[number]) => {
    setEmail(acc.email);
    setPassword(acc.password);
    await doLogin(acc.email, acc.password);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-logo-wrap">
            <svg width="46" height="46" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="fpLoginGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#4CC2FF" />
                  <stop offset="100%" stopColor="#0078D4" />
                </linearGradient>
              </defs>
              <rect width="32" height="32" rx="9" fill="url(#fpLoginGrad)" />
              <path d="M9 22V15.5M16 22V10M23 22V13.5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
              <circle cx="16" cy="7" r="1.5" fill="#FFFFFF" />
            </svg>
            <span className="login-demo-pill">Live Demo</span>
          </div>
          <h1>FinancePro</h1>
          <p>Lending &amp; collection management workspace</p>
        </div>

        <form onSubmit={submit} className="login-form">
          <Input label="Email address" type="email" value={email} onChange={(e: any) => setEmail(e.target.value)} required />
          <Input label="Password" type="password" value={password} onChange={(e: any) => setPassword(e.target.value)} required />
          {error && <div className="form-error">{error}</div>}
          <Button type="submit" loading={loading} className="login-submit">{t('signIn')}</Button>
        </form>

        <div className="login-demo-box">
          <div className="login-demo-head">
            <strong>Quick demo sign in</strong>
            <span>Tap any role</span>
          </div>
          <div className="login-demo-list">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.role}
                type="button"
                disabled={loading}
                onClick={() => void quickLogin(acc)}
                className="login-demo-btn"
              >
                <div className="login-demo-btn-top">
                  <span className={`login-role-tag role-${acc.tone}`}>{acc.role}</span>
                  <span className="login-demo-desc">{acc.desc}</span>
                </div>
                <div className="login-demo-creds">{acc.email} · {acc.password}</div>
              </button>
            ))}
          </div>
          <p className="login-demo-note">Sample demo environment — passwords are locked and cannot be changed.</p>
        </div>
      </div>
    </div>
  );
}
