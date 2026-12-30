import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { Button, Card } from '../components/ui';

export default function Settings() {
  const { user } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useTheme();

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
        <div className="info-box">
          Demo mode: password changes are disabled so shared demo accounts remain usable for every visitor.
        </div>
      </Card>
    </div>
  );
}
