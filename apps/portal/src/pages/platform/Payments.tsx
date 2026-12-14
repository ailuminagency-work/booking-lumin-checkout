import { useState } from "react";
import { LxBars, LxHeader, LxPill, LxStat, LxTable, LxToolbar } from "./shared";
import "./platform.css";

/** Front-end layout for Payments and Payment details (design preview, sample records). */

const REVENUE = [
  { label: "Jul", value: 1240 }, { label: "Aug", value: 1680 }, { label: "Sep", value: 1420 },
  { label: "Oct", value: 2010 }, { label: "Nov", value: 2480 }, { label: "Dec", value: 2840 },
];

const TRANSACTIONS = [
  { ref: "LMN-8F2K1", customer: "Jordan Miller", method: "Visa •••• 4242", amount: "$210.00", status: "Paid", tone: "green", date: "Dec 12, 2026" },
  { ref: "LMN-7C4P9", customer: "Sarah Chen", method: "Mastercard •••• 8210", amount: "$95.00", status: "Paid", tone: "green", date: "Dec 12, 2026" },
  { ref: "LMN-5T1B6", customer: "Michael Ross", method: "Apple Pay", amount: "$180.00", status: "Pending", tone: "amber", date: "Dec 11, 2026" },
  { ref: "LMN-2Q8Z3", customer: "Lisa Brown", method: "Visa •••• 1188", amount: "$320.00", status: "Refunded", tone: "red", date: "Dec 10, 2026" },
  { ref: "LMN-6H0Y4", customer: "David Kim", method: "Visa •••• 9034", amount: "$140.72", status: "Paid", tone: "green", date: "Dec 9, 2026" },
];

const TABS = ["Transactions", "Payouts", "Refunds"];

export function PaymentsPage() {
  const [tab, setTab] = useState("Transactions");
  const [selected, setSelected] = useState<string | null>(null);
  const record = TRANSACTIONS.find(item => item.ref === selected);

  return (
    <div>
      <LxHeader title="Payments" subtitle="Revenue, transactions and payout records.">
        <button type="button">Export</button>
        <button type="button" className="lx-primary">Request payout</button>
      </LxHeader>

      <div className="lx-stat-grid">
        <LxStat label="Total revenue" value="$18,420" delta="+12%" hint="last 30 days" />
        <LxStat label="Transactions" value="142" hint="42 this week" />
        <LxStat label="Average order" value="$129.72" delta="+3%" hint="per booking" />
        <LxStat label="Next payout" value="$9,245" hint="Dec 18, 2026" />
      </div>

      <div className="lx-split">
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Revenue</h2><LxPill tone="violet">Last 6 months</LxPill></div>
          <LxBars data={REVENUE} />
        </section>
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Payout schedule</h2><LxPill tone="green">Daily</LxPill></div>
          <ul className="lx-list">
            <li className="lx-row"><span className="lx-row-main"><strong>Dec 18, 2026</strong><small>Visa •••• 4242</small></span><strong>$9,245.00</strong></li>
            <li className="lx-row"><span className="lx-row-main"><strong>Dec 11, 2026</strong><small>Visa •••• 4242</small></span><strong>$7,180.00</strong></li>
            <li className="lx-row"><span className="lx-row-main"><strong>Dec 4, 2026</strong><small>Visa •••• 4242</small></span><strong>$6,420.00</strong></li>
          </ul>
        </section>
      </div>

      <div className="lx-toolbar" role="tablist" aria-label="Payment views">
        {TABS.map(item => (
          <button key={item} type="button" role="tab" className="lx-chip" aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>

      <LxTable columns={["Reference", "Customer", "Method", "Amount", "Status", "Date", ""]}>
        {TRANSACTIONS.map(item => (
          <tr key={item.ref}>
            <td><strong>{item.ref}</strong></td>
            <td>{item.customer}</td>
            <td>{item.method}</td>
            <td className="num">{item.amount}</td>
            <td><LxPill tone={item.tone}>{item.status}</LxPill></td>
            <td>{item.date}</td>
            <td><button type="button" onClick={() => setSelected(item.ref)}>Details</button></td>
          </tr>
        ))}
      </LxTable>

      {record ? (
        <section className="lx-panel" aria-label="Payment details">
          <div className="lx-panel-head">
            <h2>Payment details</h2>
            <button type="button" onClick={() => setSelected(null)}>Close</button>
          </div>
          <div className="lx-split">
            <dl>
              <dt>Reference</dt><dd>{record.ref}</dd>
              <dt>Customer</dt><dd>{record.customer}</dd>
              <dt>Method</dt><dd>{record.method}</dd>
              <dt>Date</dt><dd>{record.date}</dd>
            </dl>
            <dl>
              <dt>Amount</dt><dd>{record.amount}</dd>
              <dt>Status</dt><dd><LxPill tone={record.tone}>{record.status}</LxPill></dd>
              <dt>Processing fee</dt><dd>$6.24</dd>
              <dt>Net</dt><dd>{record.amount}</dd>
            </dl>
          </div>
        </section>
      ) : null}
    </div>
  );
}
