import { UnsupportedState } from "../components/PageKit";

/**
 * COMMAND 13 — Release & environments.
 *
 * Release, deployment, and schema identity are outside this app's data: the
 * Command Center has no CI, migration, or deployment records to read, and
 * promotion/rollback are not frontend actions. Per the reference rules, no
 * promote/rollback buttons exist and no deployment success is implied.
 */
export default function Release() {
  return (
    <section aria-labelledby="release-heading">
      <header className="page-header">
        <h1 id="release-heading">Release &amp; environments</h1>
        <p className="page-subtitle">Read-only release evidence — none is available in this dataset.</p>
      </header>
      <UnsupportedState
        heading="Release and environment records are not available"
        summary="This Command Center has no record of source revisions, deployed builds, schema heads, or gate results, so no environment matrix can be shown."
        points={[
          "No environment matrix is shown — exact source SHAs, deployed revisions, and schema heads live in the deployment pipeline, not in this app, and are never inferred from branch status.",
          "No promotion gate checklist is shown — CI results, schema parity, acceptance evidence, and rollback plans must come from verified external systems.",
          "No promote or rollback buttons exist — release promotion is not a Base44 frontend action and no authorized release workflow is connected here.",
          "Deployment status of any environment is never claimed from this screen.",
        ]}
      />
    </section>
  );
}
