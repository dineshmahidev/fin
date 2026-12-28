import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, setToken, getToken } from '../lib/api';
import type { AuthUser } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => void;
  refresh: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    const token = getToken();
    if (!token) { setUser(null); setLoading(false); return; }
    try {
      const me = await api<{ user: any }>('/api/auth/me');
      const u = me.user;
      setUser({
        id: u.id, name: u.name, email: u.email, role: u.role, branchId: u.branch_id,
        branchName: u.branch_name, mustChangePassword: !!u.must_change_password,
      });
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const login = async (email: string, password: string) => {
    const res = await api<{ token: string; user: any }>('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password }),
    });
    setToken(res.token);
    const u: AuthUser = {
      id: res.user.id, name: res.user.name, email: res.user.email, role: res.user.role,
      branchId: res.user.branchId, branchName: res.user.branchName, mustChangePassword: !!res.user.mustChangePassword,
    };
    setUser(u);
    return u;
  };

  const logout = () => { setToken(null); setUser(null); };

  const changePassword = async (current: string, next: string) => {
    await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
    if (user) setUser({ ...user, mustChangePassword: false });
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refresh, changePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside provider');
  return ctx;
}
