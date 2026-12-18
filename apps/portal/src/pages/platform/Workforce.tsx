import { usePortal } from "../../components/PortalProvider";
import { listMembers } from "../../data/api";
import { LxAvatar, LxHeader, LxPill, LxTable } from "./shared";
import "./platform.css";

/**
 * Workforce screen. The workspace keeps real member records, so the directory
 * lists them with their assigned role. Shifts, live availability, utilisation
 * and worker assignment are not recorded in this workspace: those columns are
 * not shown and no metric is invented for them. Worker invitations and
 * assignment actions are not supported, so no control offers them.
 */

const ROLE_LABELS: Record<string, string> = {
  BUSINESS_OWNER: "Owner",
  BUSINESS_STAFF: "Staff",
};

export function WorkforcePage() {
  const { ctx, store } = usePortal();
  const members = listMembers(ctx, store);

  return (
    <div>
      <LxHeader
        title="Workforce"
        subtitle="Workspace members and their access role."
      />

      <section className="lx-panel" aria-label="Staff directory">
        <div className="lx-panel-head">
          <h2>Staff directory</h2>
        </div>
        <p className="lx-muted">
          {members.length === 0
            ? "No member records are assigned to this workspace."
            : `${members.length} workspace ${members.length === 1 ? "member" : "members"}.`}
        </p>

        {members.length > 0 && (
          <LxTable columns={["Member", "Email", "Role", "Shift and availability"]}>
            {members.map((member) => (
              <tr key={member.id}>
                <td>
                  <span className="lx-cell-main">
                    <LxAvatar name={member.name} />
                    <span>
                      <strong>{member.name}</strong>
                    </span>
                  </span>
                </td>
                <td>{member.email}</td>
                <td>
                  <LxPill tone={member.role === "BUSINESS_OWNER" ? "violet" : "blue"}>
                    {ROLE_LABELS[member.role] ?? member.role}
                  </LxPill>
                </td>
                <td>
                  <span className="lx-muted">Not recorded in this workspace.</span>
                </td>
              </tr>
            ))}
          </LxTable>
        )}

        <p className="lx-muted">
          Shift planning, resource eligibility and assignments are not supported
          here, so no schedule or capacity figure is shown. Member access is
          managed by the workspace membership settings; this screen cannot invite
          or remove a member.
        </p>
      </section>
    </div>
  );
}
