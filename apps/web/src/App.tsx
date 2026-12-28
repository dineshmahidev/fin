import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { I18nProvider } from './context/I18nContext';
import { ToastProvider } from './context/ToastContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Customers from './pages/Customers';
import CustomerDetail from './pages/CustomerDetail';
import Loans from './pages/Loans';
import LoanDetail from './pages/LoanDetail';
import Collections from './pages/Collections';
import Accounting from './pages/Accounting';
import Reports from './pages/Reports';
import Staff from './pages/Staff';
import Notifications from './pages/Notifications';
import Audit from './pages/Audit';
import Backups from './pages/Backups';
import Settings from './pages/Settings';

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot"><div className="spinner-wrap"><div className="spin" /></div></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword && window.location.pathname !== '/settings') return <Navigate to="/settings" replace />;
  return <>{children}</>;
}

function RoleRoute({ roles, children }: { roles: string[]; children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<Protected><Layout /></Protected>}>
                <Route index element={<Dashboard />} />
                <Route path="customers" element={<Customers />} />
                <Route path="customers/:id" element={<CustomerDetail />} />
                <Route path="loans" element={<Loans />} />
                <Route path="loans/:id" element={<LoanDetail />} />
                <Route path="collections" element={<Collections />} />
                <Route path="accounting" element={<Accounting />} />
                <Route path="reports" element={<Reports />} />
                <Route path="staff" element={<RoleRoute roles={['admin', 'manager']}><Staff /></RoleRoute>} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="audit" element={<RoleRoute roles={['admin', 'manager']}><Audit /></RoleRoute>} />
                <Route path="backups" element={<RoleRoute roles={['admin']}><Backups /></RoleRoute>} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
