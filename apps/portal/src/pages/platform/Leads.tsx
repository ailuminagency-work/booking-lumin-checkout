import { useState } from "react";
import { LxAvatar, LxHeader, LxPill, LxStat, LxTable, LxToolbar } from "./shared";
import "./platform.css";

/** Front-end layout for the Leads screen (design preview, sample records). */

const LEADS = [
  { name: "Maya Chen", email: "maya.chen@example.com", source: "Website form", created: "Dec 12, 2026", value: "$340", status: "New", tone: "violet" },
  { name: "Derek Olson", email: "derek.olson@example.com", source: "Instagram", created: "Dec 11, 2026", value: "$180", status: "Contacted", tone: "blue" },
  { name: "Priya Raman", email: "priya.raman@example.com", source: "Google", created: "Dec 10, 2026", value: "$620", status: "Qualified", tone: "green" },
  { name: "Tom Whitaker", email: "tom.whitaker@example.com", source: "Referral", created: "Dec 9, 2026", value: "$95", status: "New", tone: "violet" },
  { name: "Sofia Alvarez", email: "sofia.alvarez@example.com", source: "Website form", created: "Dec 8, 2026", value: "$1,240", status: "Converted", tone: "green" },
  { name: "Liam Foster", email: "liam.foster@example.com", source: "Walk-in", created: "Dec 7, 2026", value: "$150", status: "Lost", tone: "red" },
];

const FILTERS = ["All", "New", "Contacted", "Qualified", "Converted", "Lost"];

export function LeadsPage() {
  const [filter, setFilter] = useState("All");
  const rows = filter === "All" ? LEADS : LEADS.filter(lead => lead.status === filter);

  return (
    <div>
      <LxHeader title="Leads" subtitle="Enquiries that have not become bookings yet, newest first.">
        <button type="button">Import leads</button>
        <button type="button" className="lx-primary">+ New lead</button>
      </LxHeader>

      <div className="lx-stat-grid">
        <LxStat label="New this week" value="24" delta="+18%" hint="vs last week" />
        <LxStat label="Qualified" value="11" hint="ready for a quote" />
        <LxStat label="Conversion rate" value="46%" delta="+4%" hint="leads to bookings" />
        <LxStat label="Avg. response" value="2h 14m" hint="first reply time" />
      </div>

      <LxToolbar>
        <input type="search" placeholder="Search leads by name, email or source" aria-label="Search leads" />
        <div className="lx-chips" role="group" aria-label="Filter leads by status">
          {FILTERS.map(item => (
            <button key={item} type="button" className="lx-chip" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>
          ))}
        </div>
      </LxToolbar>

      <LxTable columns={["Lead", "Source", "Created", "Est. value", "Status", ""]}>
        {rows.map(lead => (
          <tr key={lead.email}>
            <td>
              <span className="lx-cell-main">
                <LxAvatar name={lead.name} />
                <span><strong>{lead.name}</strong><small>{lead.email}</small></span>
              </span>
            </td>
            <td>{lead.source}</td>
            <td>{lead.created}</td>
            <td className="num">{lead.value}</td>
            <td><LxPill tone={lead.tone}>{lead.status}</LxPill></td>
            <td><button type="button">Open</button></td>
          </tr>
        ))}
      </LxTable>
      {rows.length === 0 ? <p className="lx-muted">No leads with this status.</p> : null}
    </div>
  );
}
