/**
 * Shared Command Center page primitives for honest data presentation.
 *
 * These components exist so every screen states plainly what is recorded,
 * what is not available, and why — never substituting sample values for
 * authoritative ones and never rendering inert decorative controls.
 */

interface UnavailableProps {
  /** Short, specific reason the value cannot be shown. */
  reason: string;
  /** Optional inline label preceding the marker. */
  label?: string;
}

/**
 * Renders an explicit "not available" marker with an accessible reason.
 * Used for fields that exist in the reference design but have no
 * corresponding recorded data in the current dataset.
 */
export function Unavailable({ reason, label }: UnavailableProps) {
  return (
    <span className="unavailable">
      {label ? <span className="unavailable-label">{label}</span> : null}
      <span className="unavailable-marker" title={reason}>
        Not available
      </span>
      <span className="unavailable-reason">{reason}</span>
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
 * Full-page honest "unsupported" state for screens whose backing records
 * (support cases, staff roles, release evidence…) do not exist in the
 * current dataset. No sample tables, no fake actions.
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
  children: React.ReactNode;
}

/** Provenance / scope note attached to a panel of recorded data. */
export function DataViewNote({ children }: DataViewNoteProps) {
  return (
    <p className="panel-note data-view-note">
      <span className="note-tag">Recorded data</span>
      {children}
    </p>
  );
}
