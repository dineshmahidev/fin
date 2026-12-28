import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { Button, Input, Card } from '../components/ui';

export default function Settings() {
  const { user, changePassword } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useTheme();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) { toast.push('New passwords do not match', 'error'); return; }
    setSaving(true);
    try {
      await changePassword(current, next);
      toast.push('Password changed', 'success');
      setCurrent(''); setNext(''); setConfirm('');
    } catch (err: any) { toast.push(err.message, 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('settings')}</h1>
          <p className="page-subtitle">Profile, security and preferences</p>
        </div>
      </div>

      <div className="grid-2">
        <Card title="Profile">
          <div className="profile-fields">
            <div><span>Name</span><strong>{user?.name}</strong></div>
            <div><span>Email</span><strong>{user?.email}</strong></div>
            <div><span>Role</span><strong>{user?.role}</strong></div>
            <div><span>Branch</span><strong>{user?.branchName}</strong></div>
          </div>
        </Card>

        <Card title="Preferences">
          <div className="pref-row">
            <span>{t('theme')}</span>
            <div className="row-actions">
              <Button variant={theme === 'light' ? 'primary' : 'ghost'} size="sm" onClick={() => setTheme('light')}>{t('light')}</Button>
              <Button variant={theme === 'dark' ? 'primary' : 'ghost'} size="sm" onClick={() => setTheme('dark')}>{t('dark')}</Button>
            </div>
          </div>
          <div className="pref-row">
            <span>{t('language')}</span>
            <div className="row-actions">
              <Button variant={lang === 'en' ? 'primary' : 'ghost'} size="sm" onClick={() => setLang('en')}>English</Button>
              <Button variant={lang === 'ta' ? 'primary' : 'ghost'} size="sm" onClick={() => setLang('ta')}>தமிழ்</Button>
            </div>
          </div>
        </Card>
      </div>

      <Card title={t('changePassword')}>
        {user?.mustChangePassword && <div className="info-box">You must change your temporary password before continuing.</div>}
        <form onSubmit={submit} className="form-grid">
          <Input label={t('currentPassword')} type="password" value={current} onChange={(e: any) => setCurrent(e.target.value)} required />
          <Input label={t('newPassword')} type="password" value={next} onChange={(e: any) => setNext(e.target.value)} required />
          <Input label={t('confirmPassword')} type="password" value={confirm} onChange={(e: any) => setConfirm(e.target.value)} required />
          <div className="form-actions span-2">
            <Button type="submit" loading={saving}>{t('changePassword')}</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
