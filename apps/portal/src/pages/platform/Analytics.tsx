import { LxBars, LxHeader, LxPill, LxStat, LxTable } from "./shared";
import "./platform.css";

/** Front-end layout for Analytics (design preview, sample metrics). */

const BOOKINGS = [
  { label: "Jul", value: 62 }, { label: "Aug", value: 78 }, { label: "Sep", value: 71 },
  { label: "Oct", value: 96 }, { label: "Nov", value: 118 }, { label: "Dec", value: 142 },
];

const SERVICES = [
  { name: "Full Detail Package", bookings: 84, revenue: "$8,420", share: "46%", tone: "violet" },
  { name: "Premium Detail", bookings: 42, revenue: "$5,240", share: "28%", tone: "blue" },
  { name: "Interior Reset", bookings: 26, revenue: "$3,180", share: "17%" , tone: "green" },
  { name: "Express Wash", bookings: 18, revenue: "$1,580", share: "9%", tone: "amber" },
];

const SOURCES = [
  { name: "Direct website", value: "52%" }, { name: "Google search", value: "24%" },
  { name: "Instagram", value: "14%" }, { name: "Referral", value: "10%" },
];

export function AnalyticsPage() {
  return (
    <div>
      <LxHeader title="Analytics" subtitle="How customers find, book and return to your business.">
        <button type="button">Last 6 months</button>
        <button type="button" className="lx-primary">Export report</button>
      </LxHeader>

      <div className="lx-stat-grid">
        <LxStat label="Total revenue" value="$18,420" delta="+18%" hint="vs previous period" />
        <LxStat label="Bookings" value="142" delta="+24%" hint="completed and upcoming" />
        <LxStat label="Conversion" value="46%" delta="+4%" hint="visitors who booked" />
        <LxStat label="Repeat rate" value="38%" hint="returning customers" />
      </div>

      <div className="lx-split">
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Bookings per month</h2><LxPill tone="violet">Last 6 months</LxPill></div>
          <LxBars data={BOOKINGS} />
        </section>
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Booking sources</h2><LxPill tone="grey">All channels</LxPill></div>
          <ul className="lx-list">
            {SOURCES.map(source => (
              <li className="lx-row" key={source.name}>
                <span className="lx-row-main"><strong>{source.name}</strong></span>
                <strong>{source.value}</strong>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="lx-panel" style={{ marginTop: 16 }}>
        <div className="lx-panel-head"><h2>Top services</h2><LxPill tone="violet">By revenue</LxPill></div>
        <LxTable columns={["Service", "Bookings", "Revenue", "Share"]}>
          {SERVICES.map(service => (
            <tr key={service.name}>
              <td><span className="lx-cell-main"><LxPill tone={service.tone}>{service.name.slice(0, 1)}</LxPill><strong>{service.name}</strong></span></td>
              <td className="num">{service.bookings}</td>
              <td className="num">{service.revenue}</td>
              <td>{service.share}</td>
            </tr>
          ))}
        </LxTable>
      </section>
    </div>
  );
}
