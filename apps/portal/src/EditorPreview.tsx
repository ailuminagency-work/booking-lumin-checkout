import {lazy, useState} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {BrowserDraftCatalog} from './connected/OwnerInventoryPage';
import {draftCatalog, draftId, readDrafts} from './editor-drafts';
import './editor-preview.css';

const Journey = lazy(() => import('./pages/platform/BookingJourneyComposer')
  .then(module => ({default: module.BookingJourneyComposerPage})));

function DraftJourney({serviceId}:{serviceId:string|null}) {
  const [services] = useState(()=>{
    try { return readDrafts(draftId).services; }
    catch { return null; }
  });
  if (!services) return <p role="alert">Cannot access browser drafts. Check storage access.</p>;
  const selected = services.find(item=>item.id===serviceId);
  if (serviceId && !selected) return <p role="alert">This draft is unavailable in this browser. Open Services &amp; Prices to select another.</p>;
  return <Journey services={services} selected={selected}/>;
}

export default function EditorPreview() {
  const [busy,setBusy] = useState(false);
  const {pathname,search} = useLocation();
  const journey = /^\/booking-journey\/?$/.test(pathname);
  if (!journey && !/^\/services(\/|$)/.test(pathname)) return <Navigate replace to="/services" />;
  return <div className="booking-studio editor-preview">
    <header className="editor-preview-bar">
      <strong>Booking Lumin</strong>
      <nav aria-label="Preview pages" aria-busy={busy} onClickCapture={event=>{if(busy)event.preventDefault();}}>
        <Link aria-disabled={busy} to="/services" aria-current={!journey?'page':undefined}>Services &amp; Prices</Link>
        <Link aria-disabled={busy} to="/booking-journey" aria-current={journey?'page':undefined}
          aria-label="Open Booking Journey">Booking Journey</Link>
      </nav>
      <span>Local preview</span>
    </header>
    <main className="content" id="main-content">
      <p className="editor-preview-info">Business data is disconnected. This preview cannot reserve a time, take payments or publish changes.</p>
      <p className="editor-preview-launch"><a className="btn btn-primary" href="/portal-preview/">Open Portal demo</a>
        <span>Explore the dashboard, settings and payments with sample data.</span>
      </p>
      {journey ? <DraftJourney key={search} serviceId={new URLSearchParams(search).get('service')}/> : <BrowserDraftCatalog onBusy={setBusy} client={draftCatalog} tenantId={draftId}/>}
    </main>
  </div>;
}
