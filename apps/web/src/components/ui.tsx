import React from 'react';
import { Loader2 } from 'lucide-react';

export function Button({ children, variant = 'primary', size = 'md', loading, className = '', ...props }: any) {
  return (
    <button className={`btn btn-${variant} btn-${size} ${loading ? 'btn-loading' : ''} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 size={16} className="spin" />}
      {children}
    </button>
  );
}

export function Input({ label, error, className = '', ...props }: any) {
  return (
    <label className={`field ${className}`}>
      {label && <span className="field-label">{label}</span>}
      <input className={`input ${error ? 'input-error' : ''}`} {...props} />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Select({ label, error, children, className = '', ...props }: any) {
  return (
    <label className={`field ${className}`}>
      {label && <span className="field-label">{label}</span>}
      <select className={`input ${error ? 'input-error' : ''}`} {...props}>{children}</select>
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Textarea({ label, error, className = '', ...props }: any) {
  return (
    <label className={`field ${className}`}>
      {label && <span className="field-label">{label}</span>}
      <textarea className={`input textarea ${error ? 'input-error' : ''}`} {...props} />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Card({ title, subtitle, actions, children, className = '' }: any) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Badge({ tone = 'neutral', children }: any) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Empty({ title = 'No records found', hint }: any) {
  return <div className="empty"><p className="empty-title">{title}</p>{hint && <p className="empty-hint">{hint}</p>}</div>;
}

export function Spinner() {
  return <div className="spinner-wrap"><Loader2 size={28} className="spin" /></div>;
}

export function Modal({ open, onClose, title, children, width = 720 }: any) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: width }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Table({ columns, rows, onRowClick, empty }: any) {
  if (!rows?.length) return empty || <Empty />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>{columns.map((c: any) => <th key={c.key} style={{ width: c.width, textAlign: c.align || 'left' }}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r: any, i: number) => (
            <tr key={r.id || i} onClick={() => onRowClick?.(r)} className={onRowClick ? 'row-clickable' : ''}>
              {columns.map((c: any) => <td key={c.key} style={{ textAlign: c.align || 'left' }}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
