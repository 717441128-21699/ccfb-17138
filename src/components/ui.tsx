import type { ReactNode } from 'react';

export function Card({ title, extra, children, className = '' }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title || extra ? (
        <header className="card-header">
          <h2>{title}</h2>
          {extra}
        </header>
      ) : null}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Stat({ label, value, unit, tone = 'default', hint }: { label: string; value: ReactNode; unit?: string; tone?: 'default' | 'good' | 'warn' | 'bad' | 'accent'; hint?: string }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {value}
        {unit ? <span className="stat-unit">{unit}</span> : null}
      </div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

export function Badge({ tone = 'default', children }: { tone?: 'default' | 'good' | 'warn' | 'bad' | 'accent'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="toggle-row">
      <button type="button" className={`switch ${checked ? 'on' : ''}`} role="switch" aria-checked={checked} onClick={onChange}>
        <span />
      </button>
      <span>{label}</span>
    </label>
  );
}

export function Progress({ value, max, tone }: { value: number; max: number; tone?: 'good' | 'warn' | 'bad' }) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1e-6, max)) * 100));
  return (
    <div className={`progress ${tone ? `progress-${tone}` : ''}`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

export function formatPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

export function formatMm(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${v.toFixed(digits)}`;
}
