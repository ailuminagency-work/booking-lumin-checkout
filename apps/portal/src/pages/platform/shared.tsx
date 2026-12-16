import type { ReactNode } from "react";

/** Presentation-only building blocks for the platform screens (front-end previews). */

export function LxHeader({ title, subtitle, eyebrow, children }: { title: string; subtitle?: string; eyebrow?: string; children?: ReactNode }) {
  return (
    <header className="lx-header">
      <div>
        {eyebrow ? <p className="lx-eyebrow">{eyebrow}</p> : null}
        <h1>{title}</h1>
        {subtitle ? <p className="lx-subtitle">{subtitle}</p> : null}
      </div>
      {children ? <div className="lx-header-actions">{children}</div> : null}
    </header>
  );
}

export function LxStat({ label, value, hint, delta }: { label: string; value: string; hint?: string; delta?: string }) {
  return (
    <div className="lx-stat">
      <span className="lx-stat-label">{label}</span>
      <span className="lx-stat-value">{value}</span>
      <span className="lx-stat-hint">
        {delta ? <em className="lx-delta">{delta}</em> : null}
        {hint}
      </span>
    </div>
  );
}

const TONES: Record<string, string> = {
  green: "lx-pill lx-pill-green",
  amber: "lx-pill lx-pill-amber",
  violet: "lx-pill lx-pill-violet",
  red: "lx-pill lx-pill-red",
  blue: "lx-pill lx-pill-blue",
  grey: "lx-pill lx-pill-grey",
};

export function LxPill({ tone = "grey", children }: { tone?: keyof typeof TONES | string; children: ReactNode }) {
  return <span className={TONES[tone] ?? TONES.grey}>{children}</span>;
}

export function LxAvatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.split(" ").filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  const hue = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  return (
    <span className="lx-avatar" aria-hidden="true" style={{ width: size, height: size, background: `hsl(${hue} 70% 94%)`, color: `hsl(${hue} 55% 34%)` }}>
      {initials}
    </span>
  );
}

export function LxBars({ data }: { data: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...data.map(item => item.value));
  return (
    <div className="lx-bars" role="img" aria-label={`Monthly values: ${data.map(item => `${item.label} ${item.value}`).join(", ")}`}>
      {data.map(item => (
        <div className="lx-bar-col" key={item.label}>
          <span className="lx-bar" style={{ height: `${Math.round((item.value / max) * 100)}%` }} />
          <span className="lx-bar-label">{item.label}</span>
        </div>
      ))}
    </div>
  );
}

export function LxTable({ columns, children }: { columns: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap lx-table">
      <table className="data-table">
        <thead>
          <tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function LxToolbar({ children }: { children: ReactNode }) {
  return <div className="lx-toolbar">{children}</div>;
}
