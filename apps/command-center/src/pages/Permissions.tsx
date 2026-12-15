import { UnsupportedState } from "../components/PageKit";

/**
 * COMMAND 11 — Administrative permissions.
 *
 * Staff role and permission records are enforced by the platform backend and
 * are not part of this dataset. Nothing here can list staff, review roles, or
 * grant/invite/revoke access, and no editable credential values exist.
 */
export default function Permissions() {
  return (
    <section aria-labelledby="permissions-heading">
      <header className="page-header">
        <h1 id="permissions-heading">Administrative permissions</h1>
        <p className="page-subtitle">
          Access control is enforced by the platform backend — staff records are not available here.
        </p>
      </header>
      <UnsupportedState
        heading="Staff role records are not available"
        summary="No authorized staff directory exists in this dataset, so roles, scopes, and permission matrices cannot be reviewed on this screen."
        points={[
          "No staff table is shown — showing sample staff would misrepresent who actually holds access.",
          "No invite, change, or revoke controls are rendered — access changes require an explicit approved workflow with effect review, which this Command Center does not have.",
          "No credential values of any kind exist in this dataset, editable or otherwise.",
          "Least-privilege enforcement happens in the backend: connected Command Center access requires a verified platform administrator. The role is checked at sign-in and again on every Refresh; if it has been revoked, the aggregates are cleared at that check, not before.",
        ]}
      />
    </section>
  );
}
