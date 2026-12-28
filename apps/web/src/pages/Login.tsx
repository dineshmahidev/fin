import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { Button, Input, Card } from '../components/ui';

export default function Login() {
  const { login } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('admin@financepro.local');
  const [password, setPassword] = useState('Admin@12345');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const user = await login(email, password);
      toast.push(`Welcome, ${user.name}`, 'success');
      navigate(user.mustChangePassword ? '/settings' : '/');
    } catch (err: any) {
      setError(err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark large">FP</div>
          <h1>FinancePro</h1>
          <p>Premium lending management for Tamil Nadu money-lending operations</p>
        </div>
        <form onSubmit={submit} className="login-form">
          <Input label="Email address" type="email" value={email} onChange={(e: any) => setEmail(e.target.value)} required />
          <Input label="Password" type="password" value={password} onChange={(e: any) => setPassword(e.target.value)} required />
          {error && <div className="form-error">{error}</div>}
          <Button type="submit" loading={loading} className="login-submit">{t('signIn')}</Button>
        </form>
        <div className="login-hint">
          <strong>Demo accounts</strong>
          <div>admin@financepro.local / Admin@12345</div>
          <div>manager@financepro.local / Manager@12345</div>
          <div>agent@financepro.local / Agent@12345</div>
        </div>
      </div>
    </div>
  );
}
