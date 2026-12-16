import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Chart } from '../components/Chart';
import { CommandIcon } from '../components/CommandIcon';
import { DataTable } from '../components/PageKit';
import {
  activeTenantCount, adapterHealthSnapshots, apiFailureRateByMonth, bookingsMoMGrowthPct,
  formatPct, gmvMoMGrowthPct, latestMonth, monthlyTotals, platformRevenueForMonth,
  recentFailures, shortMonthLabel, totalsForMonth,
} from '../data/api';
import { formatCount, formatTimestamp, usd } from '../lib/format';

export default function Overview() {
  const [range, setRange] = useState(12);
  const [volume, setVolume] = useState(false);
  const last = latestMonth();
  const current = totalsForMonth(last);
  const revenue = platformRevenueForMonth(last);
  const totals = monthlyTotals().slice(-range);
  const adapters = adapterHealthSnapshots();
  const rate = apiFailureRateByMonth().find(row => row.month === last)?.ratePct;
  const high = recentFailures().filter(row => row.severity === 'high').length;
  const metrics = [
    { name: 'Active businesses', value: formatCount(activeTenantCount()), note: 'Current directory snapshot', to: '/businesses?status=active', icon: '/businesses' },
    { name: 'Bookings this month', value: formatCount(current.bookings), note: `${formatPct(bookingsMoMGrowthPct())} vs last month`, to: `/bookings?month=${last}`, icon: '/bookings' },
    { name: 'GMV this month', value: usd(current.gmvMinorUnits), note: `merchant volume — not Lumin revenue · ${formatPct(gmvMoMGrowthPct())} MoM`, to: `/economics?month=${last}`, icon: '/economics' },
    { name: 'Platform revenue this month', value: usd(revenue.subscriptionRevenueMinorUnits + revenue.transactionRevenueMinorUnits), note: 'Subscriptions and transaction fees', to: `/economics?month=${last}`, icon: '/subscriptions' },
  ];
  // Each item's icon colour follows its own status, never its list position.
  const attention: Array<{ title: string; detail: string; to: string; icon: string; tone: string }> = [
    ...adapters.filter(a => a.status !== 'ok').map(a => ({
      title: `Integration issue — ${a.provider}`, detail: `${a.kind} · ${a.status} · ${formatCount(a.errorCount24h)} errors in 24h`,
      to: `/integrations?provider=${encodeURIComponent(a.provider)}`, icon: '/integrations', tone: a.status,
    })),
    { title: 'API health', detail: rate == null ? 'Failure rate unavailable' : `${rate.toFixed(2)}% failure rate · ${last}`, to: '/health', icon: '/health', tone: 'neutral' },
    // These are failure events from the sample feed, not audit or incident records.
    { title: 'High-severity events', detail: `${formatCount(high)} in the sample failure feed`, to: '/audit', icon: '/audit', tone: 'neutral' },
  ];
  return <section aria-labelledby="overview-heading">
    <header className="page-header overview-header">
      <div><h1 id="overview-heading">Platform overview</h1>
        <p className="page-subtitle">Sample business activity and system health · Reporting month: {last} · USD</p>
      </div>
      <Link className="btn btn-primary" to="/health"><CommandIcon name="/health" /> View health</Link>
    </header>
    <div className="tile-grid overview-metrics">
      {metrics.map(m => <Link key={m.name} className="tile metric" to={m.to}>
        <span className="icon-box"><CommandIcon name={m.icon} /></span>
        <h2 className="tile-label">{m.name}</h2><p className="tile-value">{m.value}</p><p className="tile-caption">{m.note}</p>
      </Link>)}
    </div>
    <div className="panel-grid overview-grid">
      <article className="panel">
        <div className="overview-header">
          <h2 className="panel-title">Platform activity</h2>
          <select aria-label="Activity period" className="select-input" value={range} onChange={e => setRange(Number(e.target.value))}>
            {[3, 6, 12].map(n => <option key={n} value={n}>Last {n} months</option>)}
          </select>
        </div>
        <div className="series-switch">
          {['Bookings', 'Merchant volume'].map((name, i) => <button key={name} className="btn btn-ghost" aria-pressed={volume === Boolean(i)} onClick={() => setVolume(Boolean(i))}>{name}</button>)}
        </div>
        <Chart variant={volume ? 'line' : 'bar'} labels={totals.map(t => shortMonthLabel(t.month))}
          padLeft={volume ? 100 : 52} formatValue={volume ? usd : formatCount}
          series={[{name: volume ? 'Merchant volume' : 'Bookings', values: totals.map(t => volume ? t.gmvMinorUnits : t.bookings), color: volume ? '#087e79' : '#7155eb'}]}
          ariaLabel={`${volume ? 'Merchant volume' : 'Bookings'} over ${range} months ending ${last}`} />
        <details className="activity-data"><summary>View monthly values</summary>
          <DataTable label={`Sample bookings and merchant volume by month, last ${range} months`} compact>
            <thead><tr><th>Month</th><th>Bookings</th><th>GMV</th></tr></thead><tbody>
            {totals.map(t => <tr key={t.month}><td>{t.month}</td><td>{formatCount(t.bookings)}</td><td>{usd(t.gmvMinorUnits)}</td></tr>)}
          </tbody></DataTable>
        </details>
      </article>
      <article className="panel">
        <h2 className="panel-title">Operational attention</h2>
        {attention.map(a => <Link className={`attention-link tone-${a.tone}`} key={a.detail} to={a.to}>
          <span className="icon-box"><CommandIcon name={a.icon} /></span><span>{a.title}<small>{a.detail}</small></span><CommandIcon name="arrow" />
        </Link>)}
        <p className="incident-note"><strong>Service incidents</strong> · Not tracked — no incident records exist in this dataset.</p>
      </article>
    </div>
    <div className="panel-grid overview-grid">
      <article className="panel">
        <h2 className="panel-title">Recent platform bookings</h2>
        {totals.slice(-3).reverse().map(t => <Link className="attention-link" key={t.month} to={`/bookings?month=${t.month}`}>
          <span>{t.month}</span><span>{formatCount(t.bookings)} bookings<small>{usd(t.gmvMinorUnits)} merchant volume</small></span><CommandIcon name="arrow" />
        </Link>)}
        <p className="incident-note">Individual reservation references, offerings, and payment states are not part of this dataset.</p>
      </article>
      <article className="panel"><h2 className="panel-title">Adapter health</h2>
        {adapters.map(a => <Link key={a.kind} className="provider-row" to={`/integrations?provider=${encodeURIComponent(a.provider)}`}>
          <span>{a.provider}<small>{a.kind} · {formatTimestamp(a.checkedAt)} UTC</small></span>
          <span className={`pill pill-${a.status}`}><span className="pill-dot" />{a.status}</span>
        </Link>)}
      </article>
    </div>
  </section>;
}
