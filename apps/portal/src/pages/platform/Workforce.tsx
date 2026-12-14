import { LxAvatar, LxHeader, LxPill, LxStat, LxTable } from "./shared";
import "./platform.css";

/** Front-end layout for Workforce (design preview, sample records). */

const TEAM = [
  { name: "Carlos Mendoza", role: "Lead Detailer", email: "carlos@arubadetail.com", services: "All services", next: "Today 14:00", status: "Available", tone: "green" },
  { name: "Emma Wilson", role: "Detailer", email: "emma@arubadetail.com", services: "Interior, Express", next: "Today 15:30", status: "On job", tone: "blue" },
  { name: "James Smith", role: "Detailer", email: "james@arubadetail.com", services: "Full Detail", next: "Tomorrow 09:00", status: "Available", tone: "green" },
  { name: "David Brown", role: "Apprentice", email: "david@arubadetail.com", services: "Express Wash", next: "Wed 10:00", status: "Away", tone: "amber" },
  { name: "Ana Bulia", role: "Owner", email: "ana@arubadetail.com", services: "All services", next: "—", status: "Available", tone: "green" },
];

export function WorkforcePage() {
  return (
    <div>
      <LxHeader title="Workforce" subtitle="Team members, roles and availability.">
        <button type="button">Shift planner</button>
        <button type="button" className="lx-primary">+ Invite team member</button>
      </LxHeader>

      <div className="lx-stat-grid">
        <LxStat label="Team members" value="5" hint="4 active today" />
        <LxStat label="Scheduled hours" value="38h" hint="this week" />
        <LxStat label="Utilisation" value="82%" delta="+6%" hint="of available hours" />
        <LxStat label="Open shifts" value="2" hint="unassigned" />
      </div>

      <LxTable columns={["Team member", "Role", "Services", "Next booking", "Status", ""]}>
        {TEAM.map(member => (
          <tr key={member.email}>
            <td>
              <span className="lx-cell-main">
                <LxAvatar name={member.name} />
                <span><strong>{member.name}</strong><small>{member.email}</small></span>
              </span>
            </td>
            <td>{member.role}</td>
            <td>{member.services}</td>
            <td>{member.next}</td>
            <td><LxPill tone={member.tone}>{member.status}</LxPill></td>
            <td><button type="button">Manage</button></td>
          </tr>
        ))}
      </LxTable>
    </div>
  );
}
