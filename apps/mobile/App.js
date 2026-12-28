import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, FlatList, ActivityIndicator,
  Alert, StyleSheet, SafeAreaView, StatusBar,
} from 'react-native';

import { Platform } from 'react-native';
const API_BASE = process.env.EXPO_PUBLIC_API_URL || 'http://10.55.43.66:4000';

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const base = (typeof global !== 'undefined' && global.__API_BASE__) || API_BASE;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

const money = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function App() {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);
  const [screen, setScreen] = useState('login');
  const [loading, setLoading] = useState(false);
  const [apiUrl, setApiUrl] = useState(API_BASE);

  const login = async (email, password, url) => {
    const base = (url || apiUrl).replace(/\/$/, '');
    setLoading(true);
    try {
      const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const text = await res.text();
      let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      // store base for later calls
      global.__API_BASE__ = base;
      setToken(data.token);
      setUser(data.user);
      setScreen('home');
    } catch (e) { Alert.alert('Sign in failed', e.message); }
    finally { setLoading(false); }
  };

  const logout = () => { setToken(null); setUser(null); setScreen('login'); };

  if (!token) return <LoginScreen onLogin={login} loading={loading} apiUrl={apiUrl} setApiUrl={setApiUrl} />;

  const nav = (s) => setScreen(s);
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.headerTitle}>FinancePro</Text>
        <Text style={styles.headerSub}>{user?.name} · {user?.role}</Text>
      </View>
      <View style={styles.content}>
        {screen === 'home' && <HomeScreen token={token} />}
        {screen === 'customers' && <CustomersScreen token={token} />}
        {screen === 'loans' && <LoansScreen token={token} />}
        {screen === 'collections' && <CollectionsScreen token={token} />}
        {screen === 'notifications' && <NotificationsScreen token={token} />}
        {screen === 'settings' && <SettingsScreen token={token} user={user} onLogout={logout} />}
      </View>
      <View style={styles.tabbar}>
        {(
          user?.role === 'agent'
            ? [['home', 'Home'], ['customers', 'Customers'], ['collections', 'Collect'], ['notifications', 'Alerts'], ['settings', 'Settings']]
            : [['home', 'Home'], ['customers', 'Customers'], ['loans', 'Loans'], ['collections', 'Collect'], ['notifications', 'Alerts'], ['settings', 'Settings']]
        ).map(([key, label]) => (
          <TouchableOpacity key={key} style={[styles.tab, screen === key && styles.tabActive]} onPress={() => nav(key)}>
            <Text style={[styles.tabText, screen === key && styles.tabTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

function LoginScreen({ onLogin, loading, apiUrl, setApiUrl }) {
  const [email, setEmail] = useState('agent@financepro.local');
  const [password, setPassword] = useState('Agent@12345');
  const [url, setUrl] = useState(apiUrl);
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.loginWrap}>
        <Text style={styles.loginTitle}>FinancePro</Text>
        <Text style={styles.loginSub}>Lending operations on mobile</Text>
        <TextInput style={styles.input} value={url} onChangeText={(v) => { setUrl(v); setApiUrl(v); }} placeholder="API URL (e.g. http://192.168.1.5:4000)" autoCapitalize="none" />
        <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" autoCapitalize="none" />
        <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry />
        <TouchableOpacity style={styles.primaryBtn} onPress={() => onLogin(email, password, url)} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Sign in</Text>}
        </TouchableOpacity>
        <Text style={styles.loginHint}>Default agent: agent@financepro.local / Agent@12345</Text>
      </View>
    </SafeAreaView>
  );
}

function HomeScreen({ token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/api/dashboard', { token }).then(setData).catch((e) => Alert.alert('Error', e.message)).finally(() => setLoading(false));
  }, [token]);
  if (loading) return <ActivityIndicator style={{ marginTop: 40 }} />;
  if (!data) return <Text style={styles.empty}>Could not load dashboard</Text>;
  const m = data.metrics;
  const cards = [
    ['Customers', m.total_customers], ['Active loans', m.active_loans], ["Today's collection", money(m.today_collection)],
    ['This month', money(m.month_collection)], ['Outstanding', money(m.total_outstanding_principal + m.total_outstanding_interest)],
    ['Overdue', `${m.overdue_accounts} (${money(m.overdue_amount)})`],
  ];
  if (m.my_collection_month !== undefined) cards.push(['My collection', money(m.my_collection_month)]);
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.sectionTitle}>Dashboard</Text>
      <View style={styles.cardGrid}>
        {cards.map(([label, value]) => (
          <View key={label} style={styles.metricCard}>
            <Text style={styles.metricLabel}>{label}</Text>
            <Text style={styles.metricValue}>{value}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.sectionTitle}>Upcoming dues</Text>
      {(data.upcoming_dues || []).map((d) => (
        <View key={d.id} style={styles.listRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.listTitle}>{d.customer_name} · {d.loan_number}</Text>
            <Text style={styles.listSub}>Instalment #{d.installment_no} · due {d.due_date}</Text>
          </View>
          <Text style={styles.listAmount}>{money(d.balance)}</Text>
        </View>
      ))}
      {!data.upcoming_dues?.length && <Text style={styles.empty}>No upcoming dues</Text>}
    </ScrollView>
  );
}

function CustomersScreen({ token }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ full_name: '', mobile: '', city: '', address: '', aadhaar: '', pan: '' });
  const load = useCallback(() => {
    setLoading(true);
    api('/api/customers?limit=50', { token }).then((r) => setItems(r.items || [])).catch((e) => Alert.alert('Error', e.message)).finally(() => setLoading(false));
  }, [token]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    try {
      await api('/api/customers', { method: 'POST', token, body: form });
      Alert.alert('Success', 'Customer created');
      setForm({ full_name: '', mobile: '', city: '', address: '', aadhaar: '', pan: '' });
      setShowForm(false); load();
    } catch (e) { Alert.alert('Error', e.message); }
  };
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>Customers</Text>
        <TouchableOpacity onPress={() => setShowForm(!showForm)}><Text style={styles.link}>{showForm ? 'Cancel' : '+ New'}</Text></TouchableOpacity>
      </View>
      {showForm && (
        <View style={styles.formCard}>
          <TextInput style={styles.input} placeholder="Full name" value={form.full_name} onChangeText={(v) => setForm({ ...form, full_name: v })} />
          <TextInput style={styles.input} placeholder="Mobile" value={form.mobile} onChangeText={(v) => setForm({ ...form, mobile: v })} keyboardType="phone-pad" />
          <TextInput style={styles.input} placeholder="City" value={form.city} onChangeText={(v) => setForm({ ...form, city: v })} />
          <TextInput style={styles.input} placeholder="Address" value={form.address} onChangeText={(v) => setForm({ ...form, address: v })} />
          <TextInput style={styles.input} placeholder="Aadhaar" value={form.aadhaar} onChangeText={(v) => setForm({ ...form, aadhaar: v })} keyboardType="number-pad" />
          <TextInput style={styles.input} placeholder="PAN" value={form.pan} onChangeText={(v) => setForm({ ...form, pan: v })} autoCapitalize="characters" />
          <TouchableOpacity style={styles.primaryBtn} onPress={create}><Text style={styles.primaryBtnText}>Create customer</Text></TouchableOpacity>
        </View>
      )}
      {loading ? <ActivityIndicator /> : (
        <FlatList data={items} keyExtractor={(i) => i.id} renderItem={({ item }) => (
          <View style={styles.listRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.listTitle}>{item.full_name}</Text>
              <Text style={styles.listSub}>{item.customer_code} · {item.mobile} · {item.city || '-'}</Text>
            </View>
            <Text style={styles.listAmount}>{item.kyc_status}</Text>
          </View>
        )} ListEmptyComponent={<Text style={styles.empty}>No customers</Text>} />
      )}
    </ScrollView>
  );
}

function LoansScreen({ token }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [form, setForm] = useState({
    customer_id: '', loan_type: 'personal', principal: '', interest_rate: '12', interest_method: 'reducing',
    tenure_count: '10', payment_frequency: 'monthly', start_date: new Date().toISOString().slice(0, 10),
    first_due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), purpose: '',
    disbursement_method: 'cash', vehicle: { registration_number: '', owner_name: '', rc_number: '' },
  });
  const load = useCallback(() => {
    setLoading(true);
    api('/api/loans?limit=50', { token }).then((r) => setItems(r.items || [])).catch((e) => Alert.alert('Error', e.message)).finally(() => setLoading(false));
    api('/api/customers?limit=200', { token }).then((r) => setCustomers(r.items || [])).catch(() => {});
  }, [token]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    try {
      const payload = {
        customer_id: form.customer_id, loan_type: form.loan_type, principal: Number(form.principal),
        interest_rate: Number(form.interest_rate), interest_method: form.interest_method,
        tenure_count: Number(form.tenure_count), payment_frequency: form.payment_frequency,
        start_date: form.start_date, first_due_date: form.first_due_date, purpose: form.purpose,
        disbursement_method: form.disbursement_method,
      };
      if (form.loan_type === 'vehicle') payload.vehicle = form.vehicle;
      await api('/api/loans', { method: 'POST', token, body: payload });
      Alert.alert('Success', 'Loan application created');
      setShowForm(false); load();
    } catch (e) { Alert.alert('Error', e.message); }
  };
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>Loans</Text>
        <TouchableOpacity onPress={() => setShowForm(!showForm)}><Text style={styles.link}>{showForm ? 'Cancel' : '+ New'}</Text></TouchableOpacity>
      </View>
      {showForm && (
        <View style={styles.formCard}>
          <Text style={styles.label}>Customer</Text>
          <View style={styles.pickerRow}>
            {customers.slice(0, 8).map((c) => (
              <TouchableOpacity key={c.id} style={[styles.chip, form.customer_id === c.id && styles.chipActive]} onPress={() => setForm({ ...form, customer_id: c.id })}>
                <Text style={styles.chipText}>{c.full_name}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.label}>Loan type</Text>
          <View style={styles.pickerRow}>
            {['vehicle', 'personal'].map((t) => (
              <TouchableOpacity key={t} style={[styles.chip, form.loan_type === t && styles.chipActive]} onPress={() => setForm({ ...form, loan_type: t })}>
                <Text style={styles.chipText}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput style={styles.input} placeholder="Principal" value={form.principal} onChangeText={(v) => setForm({ ...form, principal: v })} keyboardType="numeric" />
          <TextInput style={styles.input} placeholder="Interest rate %" value={form.interest_rate} onChangeText={(v) => setForm({ ...form, interest_rate: v })} keyboardType="numeric" />
          <TextInput style={styles.input} placeholder="Tenure (instalments)" value={form.tenure_count} onChangeText={(v) => setForm({ ...form, tenure_count: v })} keyboardType="numeric" />
          <TextInput style={styles.input} placeholder="Start date YYYY-MM-DD" value={form.start_date} onChangeText={(v) => setForm({ ...form, start_date: v })} />
          <TextInput style={styles.input} placeholder="First due date YYYY-MM-DD" value={form.first_due_date} onChangeText={(v) => setForm({ ...form, first_due_date: v })} />
          {form.loan_type === 'vehicle' && (
            <>
              <TextInput style={styles.input} placeholder="Registration number" value={form.vehicle.registration_number} onChangeText={(v) => setForm({ ...form, vehicle: { ...form.vehicle, registration_number: v } })} />
              <TextInput style={styles.input} placeholder="Owner name" value={form.vehicle.owner_name} onChangeText={(v) => setForm({ ...form, vehicle: { ...form.vehicle, owner_name: v } })} />
              <TextInput style={styles.input} placeholder="RC number" value={form.vehicle.rc_number} onChangeText={(v) => setForm({ ...form, vehicle: { ...form.vehicle, rc_number: v } })} />
            </>
          )}
          <TouchableOpacity style={styles.primaryBtn} onPress={create}><Text style={styles.primaryBtnText}>Create application</Text></TouchableOpacity>
        </View>
      )}
      {loading ? <ActivityIndicator /> : (
        <FlatList data={items} keyExtractor={(i) => i.id} renderItem={({ item }) => (
          <View style={styles.listRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.listTitle}>{item.loan_number} · {item.customer?.full_name}</Text>
              <Text style={styles.listSub}>{item.loan_type} · {item.status} · outstanding {money((item.outstanding_principal || 0) + (item.outstanding_interest || 0))}</Text>
            </View>
          </View>
        )} ListEmptyComponent={<Text style={styles.empty}>No loans</Text>} />
      )}
    </ScrollView>
  );
}

function CollectionsScreen({ token }) {
  const [loans, setLoans] = useState([]);
  const [form, setForm] = useState({ loan_id: '', amount: '', method: 'cash', payment_type: 'regular', notes: '' });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api('/api/loans?status=active&limit=200', { token }).then((r) => setLoans(r.items || [])).catch(() => {});
  }, [token]);
  const selected = loans.find((l) => l.id === form.loan_id);
  const submit = async () => {
    setSaving(true);
    try {
      await api('/api/payments', { method: 'POST', token, body: {
        loan_id: form.loan_id, amount: Number(form.amount), method: form.method,
        payment_type: form.payment_type, notes: form.notes,
      } });
      Alert.alert('Success', 'Payment recorded');
      setForm({ loan_id: '', amount: '', method: 'cash', payment_type: 'regular', notes: '' });
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setSaving(false); }
  };
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.sectionTitle}>Record payment</Text>
      <View style={styles.formCard}>
        <Text style={styles.label}>Loan</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
          {loans.map((l) => (
            <TouchableOpacity key={l.id} style={[styles.chip, form.loan_id === l.id && styles.chipActive]} onPress={() => setForm({ ...form, loan_id: l.id })}>
              <Text style={styles.chipText}>{l.loan_number}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        {selected && <Text style={styles.listSub}>Outstanding {money((selected.outstanding_principal || 0) + (selected.outstanding_interest || 0))} · Settlement {money(selected.settlement_amount)}</Text>}
        <TextInput style={styles.input} placeholder="Amount" value={form.amount} onChangeText={(v) => setForm({ ...form, amount: v })} keyboardType="numeric" />
        <Text style={styles.label}>Method</Text>
        <View style={styles.pickerRow}>
          {['cash', 'bank', 'upi', 'cheque'].map((m) => (
            <TouchableOpacity key={m} style={[styles.chip, form.method === m && styles.chipActive]} onPress={() => setForm({ ...form, method: m })}>
              <Text style={styles.chipText}>{m}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.label}>Type</Text>
        <View style={styles.pickerRow}>
          {['regular', 'settlement'].map((t) => (
            <TouchableOpacity key={t} style={[styles.chip, form.payment_type === t && styles.chipActive]} onPress={() => setForm({ ...form, payment_type: t })}>
              <Text style={styles.chipText}>{t}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextInput style={styles.input} placeholder="Notes" value={form.notes} onChangeText={(v) => setForm({ ...form, notes: v })} />
        <TouchableOpacity style={styles.primaryBtn} onPress={submit} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Record payment</Text>}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

function NotificationsScreen({ token }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/api/notifications?limit=50', { token }).then((r) => setItems(r.items || [])).catch(() => {}).finally(() => setLoading(false));
  }, [token]);
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.sectionTitle}>Notifications</Text>
      {loading ? <ActivityIndicator /> : items.map((n) => (
        <View key={n.id} style={styles.listRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.listTitle}>{n.title}</Text>
            <Text style={styles.listSub}>{n.message}</Text>
            <Text style={styles.listSub}>{n.created_at}</Text>
          </View>
        </View>
      ))}
      {!loading && !items.length && <Text style={styles.empty}>No notifications</Text>}
    </ScrollView>
  );
}

function SettingsScreen({ token, user, onLogout }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const change = async () => {
    if (next !== confirm) { Alert.alert('Error', 'Passwords do not match'); return; }
    try {
      await api('/api/auth/change-password', { method: 'POST', token, body: { currentPassword: current, newPassword: next } });
      Alert.alert('Success', 'Password changed');
      setCurrent(''); setNext(''); setConfirm('');
    } catch (e) { Alert.alert('Error', e.message); }
  };
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.sectionTitle}>Profile</Text>
      <View style={styles.formCard}>
        <Text style={styles.listTitle}>{user?.name}</Text>
        <Text style={styles.listSub}>{user?.email} · {user?.role} · {user?.branchName}</Text>
      </View>
      <Text style={styles.sectionTitle}>Change password</Text>
      <View style={styles.formCard}>
        <TextInput style={styles.input} placeholder="Current password" value={current} onChangeText={setCurrent} secureTextEntry />
        <TextInput style={styles.input} placeholder="New password" value={next} onChangeText={setNext} secureTextEntry />
        <TextInput style={styles.input} placeholder="Confirm password" value={confirm} onChangeText={setConfirm} secureTextEntry />
        <TouchableOpacity style={styles.primaryBtn} onPress={change}><Text style={styles.primaryBtnText}>Change password</Text></TouchableOpacity>
      </View>
      <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: '#DC2626' }]} onPress={onLogout}>
        <Text style={styles.primaryBtnText}>Sign out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#005A9E' },
  header: { backgroundColor: '#0078D4', padding: 16, paddingTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  headerSub: { color: '#DCEAF7', fontSize: 12, marginTop: 2 },
  content: { flex: 1, backgroundColor: '#F4F7FB' },
  tabbar: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingBottom: 4 },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  tabActive: { borderTopWidth: 2, borderTopColor: '#0078D4' },
  tabText: { fontSize: 11, color: '#6B7280', fontWeight: '600' },
  tabTextActive: { color: '#0078D4' },
  pad: { padding: 14, paddingBottom: 30 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#0B1F3A', marginBottom: 10 },
  metricCard: { backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: '#DCE3EE' },
  metricLabel: { fontSize: 11, color: '#5B6B82', textTransform: 'uppercase', fontWeight: '600' },
  metricValue: { fontSize: 18, fontWeight: '700', color: '#0B1F3A', marginTop: 4 },
  cardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  listRow: { backgroundColor: '#fff', borderRadius: 10, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#DCE3EE', flexDirection: 'row', alignItems: 'center' },
  listTitle: { fontWeight: '600', fontSize: 14, color: '#0F172A' },
  listSub: { fontSize: 12, color: '#5B6B82', marginTop: 2 },
  listAmount: { fontWeight: '700', color: '#0B1F3A' },
  empty: { color: '#5B6B82', textAlign: 'center', marginTop: 24 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#DCE3EE', borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 14 },
  primaryBtn: { backgroundColor: '#0078D4', padding: 14, borderRadius: 10, alignItems: 'center', marginTop: 6 },
  loginHint: { color: '#9AA9C2', fontSize: 11, textAlign: 'center', marginTop: 12 },
  primaryBtnText: { color: '#fff', fontWeight: '700' },
  link: { color: '#0F766E', fontWeight: '600' },
  formCard: { backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#DCE3EE' },
  label: { fontSize: 12, color: '#5B6B82', fontWeight: '600', marginBottom: 6, marginTop: 8 },
  pickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#DCE3EE', backgroundColor: '#fff' },
  chipActive: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  chipText: { fontSize: 12, color: '#0F172A' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  loginWrap: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#005A9E' },
  loginTitle: { color: '#fff', fontSize: 28, fontWeight: '800', textAlign: 'center' },
  loginSub: { color: '#9AA9C2', textAlign: 'center', marginBottom: 24 },
});
