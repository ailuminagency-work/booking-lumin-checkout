import {lazy, useState} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {BrowserDraftCatalog} from './connected/OwnerInventoryPage';
import {LuminMark} from './components/PortalStart';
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
  if (!services.length) return <section className="editor-journey-empty">
    <h1>Booking Journey</h1>
    <p>Start with a service you offer.</p>
    <Link className="btn btn-primary" to="/services">Create a service draft</Link>
  </section>;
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
      <strong><LuminMark/> Booking Lumin</strong>
      <nav aria-label="Preview pages" aria-busy={busy} onClickCapture={event=>{if(busy)event.preventDefault();}}>
        <Link aria-disabled={busy} to="/services" aria-current={!journey?'page':undefined}>Services &amp; Prices</Link>
        <Link aria-disabled={busy} to="/booking-journey" aria-current={journey?'page':undefined}
          aria-label="Open Booking Journey">Booking Journey</Link>
      </nav>
      <a className="editor-sign-in" href="https://booking-lumin-portal-staging-staging.up.railway.app/"
        target="_blank" rel="noopener noreferrer" aria-label="Sign in to the staging Portal (opens in a new tab)">
        Sign in <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15 15 5M5 5h10v10"/></svg>
      </a>
    </header>
    <main className="content" id="main-content">
      {journey ? <DraftJourney key={search} serviceId={new URLSearchParams(search).get('service')}/> : <BrowserDraftCatalog onBusy={setBusy} client={draftCatalog} tenantId={draftId}/>}
    </main>
  </div>;
}
