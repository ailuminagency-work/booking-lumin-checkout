import { useState } from "react";
import { Link } from "react-router-dom";
import "./owner-pages.css";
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
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const search = query.trim().toLowerCase();
  const people = members.filter(person => (!role || person.role === role)
    && [person.name, person.email].some(value => value.toLowerCase().includes(search)));

  return (
    <div className="owp">
      <LxHeader
        title="Workforce"
        subtitle="Workspace members and their access role."
      >
        <Link className="owp-link-button" to="/services/resources">Manage resource capacity</Link>
      </LxHeader>

      <section className="lx-panel" aria-label="Staff directory">
        <div className="lx-panel-head">
          <h2>Staff directory</h2>
        </div>
        <fieldset className="owp-filters">
          <legend>Find a member</legend>
          <label>Search members<input type="search" placeholder="Name or email" value={query} onChange={e => setQuery(e.target.value)} /></label>
          <label>Access role<select value={role} onChange={e => setRole(e.target.value)}>
            <option value="">All roles</option>
            {Array.from(new Set(members.map(m => m.role))).map(value =>
              <option key={value} value={value}>{ROLE_LABELS[value] ?? value}</option>)}
          </select></label>
        </fieldset>
        <p className="lx-muted" role="status">
          {members.length === 0
            ? "No member records are assigned to this workspace."
            : people.length ? people.length + " of " + members.length + " workspace members." : "No members match these filters."}
          {(role || query) && <>{" "}<button className="link-button" type="button" onClick={() => {setQuery(""); setRole("");}}>Clear filters</button></>}
        </p>

        {people.length > 0 && (
          <LxTable columns={["Member", "Email", "Role"]}>
            {people.map((member) => (
              <tr key={member.id}>
                <td>
                  <span className="lx-cell-main">
                    <LxAvatar name={member.name} />
                    <span>
                      <strong>{member.name}</strong>
                    </span>
                  </span>
                </td>
                <td><a href={"mailto:" + encodeURIComponent(member.email).replace("%40", "@")}>{member.email}</a></td>
                <td>
                  <LxPill tone={member.role === "BUSINESS_OWNER" ? "violet" : "blue"}>
                    {ROLE_LABELS[member.role] ?? member.role}
                  </LxPill>
                </td>
              </tr>
            ))}
          </LxTable>
        )}

        <p className="lx-muted">
          This directory shows workspace access only. Shifts and assignments are not recorded.
          Select an email address to start a draft in your mail app.
        </p>
      </section>
    </div>
  );
}
