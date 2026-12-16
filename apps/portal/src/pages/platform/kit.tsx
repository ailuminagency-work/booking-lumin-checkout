import type { ReactNode } from "react";
import { PortalIcon } from "../../components/icons";
import "./kit.css";

/**
 * Booking Lumin premium kit: elevated cards, gradient hero parts, switches and
 * pills used by the owner portal screens. Icons come from the shared library.
 * Presentation only.
 */

/** Icon alias so kit screens read consistently. */
export const KitIcon = PortalIcon;

export function KitCard({
  id,
  icon,
  tone = "violet",
  title,
  description,
  actions,
  footer,
  children,
  index = 0,
}: {
  id?: string;
  icon: string;
  tone?: "violet" | "blue" | "green" | "amber";
  title: string;
  description?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  index?: number;
}) {
  return (
    <section className="kit-card" id={id} style={{ ["--kit-i" as string]: index }}>
      <header className="kit-card-head">
        <span className="kit-icon-tile" data-tone={tone} aria-hidden="true">
          <KitIcon name={icon} size={19} />
        </span>
        <div className="kit-card-title">
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {actions ? <div className="kit-card-actions">{actions}</div> : null}
      </header>
      <div className="kit-card-body">{children}</div>
      {footer ? <footer className="kit-card-foot">{footer}</footer> : null}
    </section>
  );
}

export function KitStat({
  icon,
  tone = "violet",
  label,
  value,
  hint,
  testId,
  index = 0,
}: {
  icon: string;
  tone?: "violet" | "blue" | "green" | "amber";
  label: string;
  value: ReactNode;
  hint?: string;
  testId?: string;
  index?: number;
}) {
  return (
    <div className="kit-stat" style={{ ["--kit-i" as string]: index }}>
      <div className="kit-stat-top">
        <span className="kit-icon-tile" data-tone={tone} aria-hidden="true">
          <KitIcon name={icon} size={18} />
        </span>
      </div>
      <span className="kit-stat-label">{label}</span>
      <span className="kit-stat-value" data-testid={testId}>
        {value}
      </span>
      {hint ? <span className="kit-stat-hint">{hint}</span> : null}
    </div>
  );
}

const PILL_TONES = ["violet", "green", "amber", "grey", "blue", "red"] as const;
export type KitTone = (typeof PILL_TONES)[number];

export function KitPill({ tone = "grey", icon, children }: { tone?: KitTone; icon?: string; children: ReactNode }) {
  return (
    <span className="kit-pill" data-tone={tone}>
      {icon ? <KitIcon name={icon} size={13} strokeWidth={1.9} /> : <i aria-hidden="true" />}
      {children}
    </span>
  );
}

export function KitSwitchRow({
  icon,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  icon: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="kit-switch-row" data-checked={checked}>
      <span className="kit-switch-icon" aria-hidden="true">
        <KitIcon name={icon} size={17} />
      </span>
      <div className="kit-switch-main">
        <strong>{label}</strong>
        {hint ? <small>{hint}</small> : null}
      </div>
      <button
        type="button"
        role="switch"
        className="kit-switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span aria-hidden="true" />
      </button>
    </div>
  );
}

export function KitAvatar({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const hue = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  return (
    <span
      className="kit-avatar"
      aria-hidden="true"
      style={{ width: size, height: size, background: `hsl(${hue} 72% 95%)`, color: `hsl(${hue} 52% 36%)` }}
    >
      {initials}
    </span>
  );
}
