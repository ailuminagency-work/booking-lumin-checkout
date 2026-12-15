import { Link } from "react-router-dom";
import { UnsupportedState } from "../components/PageKit";
import { adapterHealthSnapshots, recentFailures } from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

/**
 * COMMAND 10 — Support management.
 *
 * No support case records, no support backend, and no authorized case
 * workflow exist in this Command Center. Per the reference rules: when a
 * support backend is absent, label the screen a proposal, hide write
 * controls, and never render a fake case register.
 *
 * The scoped alternatives below are read-only screens over data that *is*
 * recorded (the operational event feed and adapter observations). They are
 * links, never case actions: no case is created, assigned, or resolved by
 * following them.
 */
export default function Support() {
  const failures = recentFailures();
  const adapters = adapterHealthSnapshots();
  const latestEvent = failures[0]?.timestamp;

  return (
    <section aria-labelledby="support-heading">
      <header className="page-header">
        <h1 id="support-heading">Support management</h1>
        <p className="page-subtitle">Proposed screen — no support backend is connected.</p>
      </header>
      <UnsupportedState
        heading="Support case records are not available"
        summary="This Command Center has no connected support backend, so there are no recorded cases, notes, or timelines to manage."
        points={[
          "No case register is shown — an empty table would falsely imply an empty support system.",
          "No “New case” form or “Record note” control is offered — case creation requires an authorized, audited support workflow that does not exist here.",
          "No assignment or resolution controls exist — state transitions must be persisted by a real backend.",
        ]}
      />

      <article className="panel">
        <h2 className="panel-title">What a connected support backend would need</h2>
        <p className="panel-note">
          These are the fields the reference screen expects. None of them can be read or written from
          this app today, so each is listed as unavailable instead of being filled with sample values.
        </p>
        <ul className="context-list">
          <li>
            <span>Case register</span>
            <span className="context-value">
              <span className="unavailable-marker" title="No support case records exist in this dataset.">
                Not available
              </span>
            </span>
          </li>
          <li>
            <span>Case notes / timeline</span>
            <span className="context-value">
              <span className="unavailable-marker" title="Notes require a case record and an authorized write path; neither exists.">
                Not available
              </span>
            </span>
          </li>
          <li>
            <span>Priority and state</span>
            <span className="context-value">
              <span className="unavailable-marker" title="No priority or state is recorded for any business issue.">
                Not available
              </span>
            </span>
          </li>
          <li>
            <span>Assignment and resolution</span>
            <span className="context-value">
              <span className="unavailable-marker" title="Approved state transitions require a real backend; none is connected.">
                Not available
              </span>
            </span>
          </li>
          <li>
            <span>Support action audit trail</span>
            <span className="context-value">
              <span className="unavailable-marker" title="No administrative audit log of staff actions is recorded in this dataset.">
                Not available
              </span>
            </span>
          </li>
        </ul>
      </article>

      <article className="panel">
        <h2 className="panel-title">Scoped alternatives — recorded, read-only</h2>
        <p className="panel-note">
          Until an authorized support backend is connected, these recorded views answer the questions
          a case register would answer. Following a link creates no case and changes no record.
        </p>
        <ul className="attention-list">
          <li className="attention-item">
            <span className="attention-title">Recorded operational events</span>
            <span className="attention-meta">
              {formatCount(failures.length)} events in the platform feed
              {latestEvent ? ` · most recent ${formatTimestamp(latestEvent)} UTC` : ""} · booking
              attempts, webhook receipts, function errors. No case state, owner, or note is attached.
            </span>
            <Link className="link" to="/audit">
              Open audit &amp; incidents
            </Link>
          </li>
          <li className="attention-item">
            <span className="attention-title">Provider observations</span>
            <span className="attention-meta">
              {adapters.length} adapter observations, platform-wide · connection state is recorded;
              delivery success and per-business scope are not.
            </span>
            <Link className="link" to="/integrations">
              Open integration monitoring
            </Link>
          </li>
          <li className="attention-item">
            <span className="attention-title">Service health and release evidence</span>
            <span className="attention-meta">
              Recorded adapter status and API failure rate; release gates, revisions, and
              environments are not recorded.
            </span>
            <Link className="link" to="/health">
              Open system health
            </Link>
          </li>
          <li className="attention-item">
            <span className="attention-title">Business records</span>
            <span className="attention-meta">
              Directory entries and recorded activity for the business named in a reported issue.
            </span>
            <Link className="link" to="/businesses">
              Open businesses
            </Link>
          </li>
        </ul>
        <p className="panel-note">
          Missing-permission and duplicate-case states are not modelled here: with no case backend
          there is no permission model and no case identity to deduplicate against.
        </p>
      </article>
    </section>
  );
}
