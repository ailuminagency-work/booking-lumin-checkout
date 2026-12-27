import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, ReactNode } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** Building blocks for the platform screens: presentation parts, and the drafts behind URL-backed controls. */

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

/** The first character as a reader sees it: a whole emoji or accented letter, never half of a surrogate pair. */
function firstCharacter(text: string) {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) return segment;
  }
  return Array.from(text)[0] ?? "";
}

/** Up to two initials for an avatar, one from each of the first two words of a name. */
export function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(part => firstCharacter(part)).join("").toUpperCase();
}

// Cap lightness across the full hue wheel, including yellow and green initials.
export function avatarStyle(name: string, size: number) {
  const hue = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  return { width: size, height: size, background: `hsl(${hue} 72% 95%)`, color: `hsl(${hue} 52% 27%)` };
}

export function LxAvatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span className="lx-avatar" aria-hidden="true" style={avatarStyle(name, size)}>
      {initials(name)}
    </span>
  );
}

/**
 * `value` sets the bar height. `text` is the value as it should be announced, already formatted
 * (for example "USD 980.98"); without it the accessible name falls back to the number.
 */
export function LxBars({ data }: { data: Array<{ label: string; value: number; text?: string }> }) {
  const max = Math.max(1, ...data.map(item => item.value));
  return (
    <div className="lx-bars" role="img" aria-label={`Monthly values: ${data.map(item => `${item.label} ${item.text ?? item.value}`).join(", ")}`}>
      {data.map(item => (
        <div className="lx-bar-col" key={item.label}>
          {/* The track is the whole scale: a bar's height is its share of the largest value. */}
          <span className="lx-bar-track">
            {item.value > 0 ? <span className="lx-bar" style={{ height: `${Math.round((item.value / max) * 10000) / 100}%` }} /> : null}
          </span>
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

/* ----- URL-backed controls ----- */

/**
 * A control that mirrors a URL parameter shows a local draft and writes the URL itself. The router
 * hands each of those writes back as a later, deferred update, which must not overwrite what has been
 * typed since. Every other navigation (Back/Forward, a link, another control) is the URL changing
 * underneath the drafts, and they have to follow it.
 *
 * Returns the navigate options for the component's own writes: they replace the history entry instead
 * of adding one, and carry a mark. `adopt` runs after every navigation that is not one of those writes.
 */
export function useOwnUrlWrites(adopt: () => void) {
  const location = useLocation();
  const type = useNavigationType();
  const [options] = useState(() => ({ replace: true, state: { draft: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` } }));
  const seen = useRef(location.key);
  useLayoutEffect(() => {
    if (seen.current === location.key) return;
    seen.current = location.key;
    const own = type === "REPLACE" && (location.state as { draft?: unknown } | null)?.draft === options.state.draft;
    if (!own) adopt();
  });
  return options;
}

/** How long a date typed on the keyboard may rest before it is applied without Enter or leaving the field. */
export const DATE_SETTLE_MS = 600;

/**
 * Draft for an `<input type="date">` whose value is applied somewhere else, such as the URL.
 *
 * While a date is typed on the keyboard the browser reports a value at every step: "0002-10-15" before
 * the year is complete, or a real but unintended date while the day or the year is still to come. A typed
 * value is therefore applied once the user is done with it: on Enter, on leaving the field, or after a
 * short rest. A value that does not come from the keyboard (the date picker) is applied at once.
 *
 * Only a value `accepts` approves is applied. One that is still refused when the user leaves the field is
 * reported as `rejected`, or with `revert` the field goes back to the applied value.
 */
export function useDateDraft(applied: string, accepts: (value: string) => boolean, apply: (value: string) => void, revert = false) {
  const [value, setValue] = useState(applied);
  const [rejected, setRejected] = useState(false);
  // `base` is the value last applied from here or last taken from outside; `value` is what the field holds.
  const field = useRef({ value: applied, base: applied, typing: false, timer: undefined as ReturnType<typeof setTimeout> | undefined, accepts, apply });
  useLayoutEffect(() => { field.current.accepts = accepts; field.current.apply = apply; });
  useEffect(() => () => clearTimeout(field.current.timer), []);

  /** Take a value from outside (the URL) and drop whatever was being typed. */
  function reset(next: string) {
    clearTimeout(field.current.timer);
    field.current.value = field.current.base = next;
    setValue(next);
    setRejected(false);
  }
  /** `final`: the user pressed Enter or left the field, so a refused value will not be completed. */
  function settle(final: boolean) {
    const draft = field.current;
    clearTimeout(draft.timer);
    if (draft.value === draft.base) setRejected(false);
    else if (draft.accepts(draft.value)) { draft.base = draft.value; setRejected(false); draft.apply(draft.value); }
    else if (final && revert) reset(draft.base);
    else if (final) setRejected(true);
  }
  return {
    value, rejected, reset,
    /** Props for the date input. */
    bind: {
      value,
      onChange(event: ChangeEvent<HTMLInputElement>) {
        const draft = field.current;
        draft.value = event.target.value;
        setValue(draft.value);
        clearTimeout(draft.timer);
        if (draft.typing) draft.timer = setTimeout(() => settle(false), DATE_SETTLE_MS);
        else settle(true);
      },
      onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "Enter") settle(true); else field.current.typing = true;
      },
      onKeyUp() { field.current.typing = false; },
      onBlur() { field.current.typing = false; settle(true); },
    },
  };
}
