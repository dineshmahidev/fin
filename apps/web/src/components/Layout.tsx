import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { api } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
// Sticker icons loaded from /icons (see apps/web/public/icons)
import { Menu, Moon } from 'lucide-react';

const navItems = (role: string) => [
  { to: '/', label: 'dashboard', iconSrc: '/icons/launchpad.png', roles: ['admin', 'manager', 'agent'] },
  { to: '/customers', label: 'customers', iconSrc: '/icons/multiple-user.png', roles: ['admin', 'manager', 'agent'] },
  { to: '/loans', label: 'loans', iconSrc: '/icons/coins.png', roles: ['admin', 'manager', 'agent'] },
  { to: '/collections', label: 'collections', iconSrc: '/icons/receipt.png', roles: ['admin', 'manager', 'agent'] },
  { to: '/accounting', label: 'accounting', iconSrc: '/icons/calculator.png', roles: ['admin', 'manager'] },
  { to: '/reports', label: 'reports', iconSrc: '/icons/business-report.png', roles: ['admin', 'manager'] },
  { to: '/staff', label: 'staff', iconSrc: '/icons/multiple-user.png', roles: ['admin', 'manager'] },
  { to: '/notifications', label: 'notifications', iconSrc: '/icons/bell.png', roles: ['admin', 'manager', 'agent'] },
  { to: '/audit', label: 'audit', iconSrc: '/icons/verified.png', roles: ['admin', 'manager'] },
  { to: '/backups', label: 'backups', iconSrc: '/icons/database.png', roles: ['admin'] },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const loadUnread = async () => {
    try {
      const res = await api<{ unread_count: number }>('/api/notifications?limit=1');
      setUnread(res.unread_count || 0);
    } catch { /* ignore */ }
  };

  useEffect(() => { void loadUnread(); }, [user?.id]);

  useSocket((event) => {
    if (event === 'notification:changed') void loadUnread();
    if (event === 'force:logout') { logout(); navigate('/login'); }
  }, [user?.id]);

  const items = navItems(user?.role || 'agent').filter((n) => n.roles.includes(user?.role || 'agent'));

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="icon-btn mobile-only" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
        <div className="topbar-title-block">
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="topbar-brand-svg">
            <defs>
              <linearGradient id="fpTopGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#4CC2FF" />
                <stop offset="100%" stopColor="#0078D4" />
              </linearGradient>
            </defs>
            <rect width="32" height="32" rx="9" fill="url(#fpTopGrad)" />
            <path d="M9 22V15.5M16 22V10M23 22V13.5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
            <circle cx="16" cy="7" r="1.5" fill="#FFFFFF" />
          </svg>
          <div>
            <div className="topbar-subtitle">Dashboard</div>
            <div className="topbar-title">FinancePro</div>
          </div>
        </div>
        <div className="topbar-search">
          <img src="/icons/magnifying-glass.png" width={16} height={16} alt="" className="nav-icon-img" />
          <input placeholder="Search..." />
        </div>
        <div className="topbar-actions">
          <button className="topbar-profile-btn" onClick={() => setProfileOpen((v) => !v)}>
            <div className="avatar">{user?.name?.charAt(0) || 'U'}</div>
            <span className="topbar-profile-name">{user?.name?.split(' ')[0] || 'User'}</span>
          </button>
          <button className="icon-btn topbar-hide-mobile" onClick={() => setLang(lang === 'en' ? 'ta' : 'en')} title={t('language')}>
            <img src="/icons/globe.png" width={18} height={18} alt="" className="nav-icon-img" /><span className="icon-label">{lang.toUpperCase()}</span>
          </button>
          <button className="icon-btn topbar-hide-mobile" onClick={toggle} title={t('theme')}>
            {theme === 'light' ? <Moon size={18} /> : <img src="/icons/sun.png" width={18} height={18} alt="" className="nav-icon-img" />}
          </button>
          <button className="icon-btn badge-host" onClick={() => navigate('/notifications')} title={t('notifications')} aria-label={t('notifications')}>
            <img src="/icons/bell.png" width={18} height={18} alt="" className="nav-icon-img" />
            {unread > 0 && <span className="badge-dot">{unread > 9 ? '9+' : unread}</span>}
          </button>
          <button
            className="icon-btn topbar-logout-btn"
            onClick={() => { logout(); navigate('/login'); }}
            title={t('signOut')}
            aria-label={t('signOut')}
          >
            <img src="/icons/log-out.png" width={18} height={18} alt="" className="nav-icon-img" />
            <span className="icon-label topbar-hide-mobile">{t('signOut')}</span>
          </button>
        </div>
      </header>
      <div className="app-body">
        <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
          <button className="icon-btn mobile-only sidebar-close" onClick={() => setMobileOpen(false)}><img src="/icons/letter-x.png" width={18} height={18} alt="" className="nav-icon-img" /></button>
          <nav className="sidebar-nav">
            {items.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`} onClick={() => setMobileOpen(false)}>
                <img src={item.iconSrc} width={20} height={20} alt="" className="nav-icon-img" />
                <span>{t(item.label)}</span>
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-footer">
            <button
              type="button"
              className="nav-link sidebar-logout"
              onClick={() => { setMobileOpen(false); logout(); navigate('/login'); }}
              title={t('signOut')}
            >
              <img src="/icons/log-out.png" width={20} height={20} alt="" className="nav-icon-img" />
              <span>{t('signOut')}</span>
            </button>
          </div>
        </aside>
        <main className="content">
          <Outlet />
        </main>
      </div>
      {profileOpen && (
        <div className="profile-popup-backdrop" onClick={() => setProfileOpen(false)} />
      )}
      {profileOpen && (
        <div className="profile-popup">
          <div className="profile-popup-name">{user?.name}</div>
          <div className="profile-popup-role">{user?.role} · {user?.branchName}</div>
          <div className="profile-popup-actions">
            <button className="nav-link profile-popup-link" onClick={() => { setProfileOpen(false); setLang(lang === 'en' ? 'ta' : 'en'); }}>
              <img src="/icons/globe.png" width={16} height={16} alt="" className="nav-icon-img" /><span>{lang === 'en' ? 'Tamil' : 'English'}</span>
            </button>
            <button className="nav-link profile-popup-link" onClick={() => { setProfileOpen(false); toggle(); }}>
              {theme === 'light' ? <Moon size={16} /> : <img src="/icons/sun.png" width={16} height={16} alt="" className="nav-icon-img" />}<span>{theme === 'light' ? 'Dark mode' : 'Light mode'}</span>
            </button>
            <button className="nav-link profile-popup-link" onClick={() => { setProfileOpen(false); logout(); navigate('/login'); }}>
              <img src="/icons/log-out.png" width={16} height={16} alt="" className="nav-icon-img" /><span>{t('signOut')}</span>
            </button>
          </div>
        </div>
      )}
      {mobileOpen && <div className="sidebar-overlay" onClick={() => setMobileOpen(false)} />}
    </div>
  );
}
