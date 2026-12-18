import { useEffect, useState, type ReactNode } from "react";

/**
 * Shared Command Center page primitives for the demo screens.
 *
 * The demo screens run only in explicit demo mode, on a generated sample
 * dataset. These components exist so every screen says plainly that its
 * figures are sample data, what is not available and why — never presenting a
 * sample value as an authoritative one and never rendering inert decorative
 * controls.
 */

interface UnavailableProps {
  /** Short, specific reason the value cannot be shown. */
  reason: string;
  /** Optional inline label preceding the marker. */
  label?: string;
  /**
   * Table cells: show only the marker and keep the reason for screen readers
   * and the tooltip. The panel states the reason once in visible text.
   */
  compact?: boolean;
}

/**
 * Renders an explicit "not available" marker with an accessible reason.
 * Used for fields that exist in the reference design but have no
 * corresponding figures in the sample dataset.
 */
export function Unavailable({ reason, label, compact = false }: UnavailableProps) {
  return (
    <span className={compact ? "unavailable unavailable-compact" : "unavailable"}>
      {label ? <span className="unavailable-label">{label}</span> : null}
      <span className="unavailable-marker" title={reason}>
        Not available
      </span>
      <span className={compact ? "unavailable-reason visually-hidden" : "unavailable-reason"}>{reason}</span>
    </span>
  );
}

interface UnsupportedStateProps {
  /** What the screen would show when a real backend exists. */
  heading: string;
  /** One-sentence statement of what is missing. */
  summary: string;
  /** Concrete consequences — what the screen intentionally does not do. */
  points: string[];
}

/**
 * Full-page "unsupported" state for screens whose backing records (support
 * cases, staff roles, release evidence…) do not exist in the sample dataset.
 * No sample tables, no fake actions.
 */
export function UnsupportedState({ heading, summary, points }: UnsupportedStateProps) {
  return (
    <section className="unsupported-panel" aria-labelledby="unsupported-heading">
      <span className="unsupported-badge" aria-hidden="true">
        ◌
      </span>
      <h2 id="unsupported-heading">{heading}</h2>
      <p>{summary}</p>
      <ul className="unsupported-points">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <p className="unsupported-footnote">
        No sample records or actions are shown for this screen. Controls appear here only when a
        verified data source and an authorized workflow exist.
      </p>
    </section>
  );
}

interface DataViewNoteProps {
  children: ReactNode;
}

/** Scope note for a panel of sample figures: the tag says what the numbers are. */
export function DataViewNote({ children }: DataViewNoteProps) {
  return (
    <p className="panel-note data-view-note">
      <span className="note-tag">Sample data</span>
      {children}
    </p>
  );
}

interface SampleOnlyNoteProps {
  /** What on this panel is per-business detail; defaults to a generic sentence. */
  children?: ReactNode;
}

/**
 * Note for panels that show detail about one business — its bookings, refunds,
 * merchant volume, plan or events. Platform staff may read only the four
 * aggregate views (D-010, SI-15), which carry no business identity, so this
 * detail exists only in the demo's sample dataset.
 */
export function SampleOnlyNote({ children }: SampleOnlyNoteProps) {
  return (
    <p className="panel-note data-view-note sample-only-note">
      <span className="note-tag">Sample data only</span>
      {children ?? "This per-business detail exists only in the demo's sample dataset."} The
      connected Command Center gives platform staff aggregate figures only: no per-business
      bookings, refunds, payments, customer records or booking references.
    </p>
  );
}

/**
 * Moves focus to the first enabled control inside `container`. A clear or reset
 * button usually removes itself when it is used; calling this first keeps
 * keyboard focus in the filter bar instead of letting it fall to the page body.
 */
export function focusFirstControl(container: HTMLElement | null) {
  container
    ?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), button:not([disabled])")
    ?.focus();
}

/** True while the element's content is wider than the element itself. */
function useHorizontalOverflow(element: HTMLElement | null): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    if (!element) return;
    const update = () => setOverflowing(element.scrollWidth > element.clientWidth + 1);
    update();
    // Not available in every environment (jsdom under test, for example).
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [element]);
  return overflowing;
}

/** Whether focus arrived from the keyboard (false where :focus-visible is unsupported). */
function focusIsVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Shows the start of a focused scroll region: its header row and the top of its
 * focus ring. A region taller than the window cannot be shown whole, so the
 * browser centres it or lines up its bottom edge, which can leave its start
 * off screen or under the page's sticky banner. Its scroll margin is the space
 * the page reserves at the top (journey.css, .demo-content); scrollIntoView
 * honours it.
 */
function revealRegionStart(region: HTMLElement) {
  const reserved = parseFloat(getComputedStyle(region).scrollMarginTop) || 0;
  if (region.getBoundingClientRect().top < reserved - 1) region.scrollIntoView?.({ block: "start" });
}

interface DataTableProps {
  /** Accessible name of the table; also names its scroll region when it overflows. */
  label: string;
  /** Lets the table shrink below the default minimum width (tables in narrow panels). */
  compact?: boolean;
  /** The table's <thead> and <tbody>. */
  children: ReactNode;
}

/**
 * A named data table inside its own horizontal scroll container.
 *
 * The table never widens the page: when it cannot fit, it scrolls inside this
 * container, and while it overflows the container is a named, focusable region
 * so every column can be reached from the keyboard as well as by touch or
 * pointer. When everything fits it stays a plain wrapper with no extra tab stop.
 * A resize, zoom or rotation can make the table fit while the region itself
 * holds focus; removing its tab stop then would drop focus to the page body, so
 * the region stays focusable until focus leaves it. When the keyboard moves
 * focus onto the region, its start is brought into view if it is hidden; a
 * click inside the table never scrolls the page.
 */
export function DataTable({ label, compact = false, children }: DataTableProps) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const overflowing = useHorizontalOverflow(element);
  const [focused, setFocused] = useState(false);
  return (
    <div
      ref={setElement}
      className="table-wrap"
      onFocus={(event) => {
        if (event.target !== event.currentTarget) return;
        setFocused(true);
        // Only when focus moved here from another control by keyboard: not on a
        // click, and not when the window gives focus back.
        if (event.relatedTarget && focusIsVisible(event.currentTarget)) revealRegionStart(event.currentTarget);
      }}
      onBlur={(event) => {
        // When the window loses focus the region stays the active element and
        // gets focus back with the window, so it keeps its tab stop.
        if (event.target === event.currentTarget && document.activeElement !== event.currentTarget) {
          setFocused(false);
        }
      }}
      {...(overflowing || focused
        ? { role: "region", "aria-label": `${label} (scrolls sideways)`, tabIndex: 0 }
        : {})}
    >
      <table className={compact ? "data-table data-table-compact" : "data-table"} aria-label={label}>
        {children}
      </table>
    </div>
  );
}
