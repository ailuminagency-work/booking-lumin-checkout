import { UnsupportedState } from "../components/PageKit";

/**
 * COMMAND 10 — Support management.
 *
 * No support case records, no support backend, and no authorized case
 * workflow exist in this Command Center. Per the reference rules: when a
 * support backend is absent, label the screen a proposal, hide write
 * controls, and never render a fake case register.
 */
export default function Support() {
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
    </section>
  );
}
