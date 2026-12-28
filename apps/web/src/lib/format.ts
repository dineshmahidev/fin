export const money = (n: number | string | null | undefined, compact = false) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const moneyShort = (n: number | string | null | undefined) => {
  const v = Number(n || 0);
  if (Math.abs(v) >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return money(v);
};

export const dateLabel = (v: string | null | undefined) => {
  if (!v) return '-';
  const d = new Date(v.includes('T') ? v : `${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

export const today = () => new Date().toISOString().slice(0, 10);

export const addMonths = (ds: string, months: number) => {
  const d = new Date(`${ds}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
};

export const statusTone = (status: string) => {
  if (['active', 'posted', 'verified', 'approved', 'paid', 'closed', 'settled'].includes(status)) return 'success';
  if (['pending', 'partial', 'pending_approval'].includes(status)) return 'warning';
  if (['rejected', 'reversed', 'overdue', 'disabled', 'inactive'].includes(status)) return 'danger';
  return 'neutral';
};
