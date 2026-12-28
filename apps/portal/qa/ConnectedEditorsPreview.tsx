import {useMemo} from 'react';
import {Link,Navigate} from 'react-router-dom';
import {PortalShell} from '../src/components/Layout';
import {PortalRoutes,UnavailablePage} from '../src/components/PortalRoutes';
import {OwnerInventoryPage} from '../src/connected/OwnerInventoryPage';
import {OwnerJourneyPage,type PendingJourney} from '../src/connected/OwnerJourneyPage';
import {OwnerMediaPage} from '../src/connected/OwnerMediaPage';
import {V5Studio} from '../src/connected/V5Studio';
import {stagingPortal} from '../src/base44-staging';
import {previewClient,previewTenant} from './connected-preview-data';

// Use the same route slots and components as the connected owner portal.
// This is an explicit QA document, not an alternate authenticated app.
export function ConnectedEditorsPreview(){
  const edits=useMemo(()=>new Map<string,PendingJourney>(),[]);
  const common={role:'BUSINESS_OWNER',tenantId:previewTenant,client:previewClient.settings,mediaEnabled:true};
  const unavailable=(title:string)=><UnavailablePage title={title}><a href={stagingPortal} target="_blank" rel="noopener noreferrer">Open connected staging for this workspace</a></UnavailablePage>;
  return <PortalShell tenantName="Connected editor preview" roleLabel="Visual QA" mode="connected"
    connectedCapabilities={{inventory:true,journey:true}} connectedDestinations={['/media']}>
    <div className="catalog-message" role="note" aria-label="Visual preview boundary">
      <strong>Current connected editors · design preview</strong>
      <p>Isolated sample records. Edit controls and previews use the real components; saving, publishing, payment and real business access are disabled.</p>
      <nav className="catalog-heading" aria-label="Editors">
        <Link to="/services">Services</Link><Link to="/booking-journey">Booking Journey</Link><Link to="/embed">Booking Form</Link>
        <a href={stagingPortal} target="_blank" rel="noopener noreferrer">Open signed-in staging ↗</a>
      </nav>
    </div>
    <PortalRoutes mode="connected" dashboard={<Navigate replace to="/services"/>}
      inventory={<OwnerInventoryPage {...common} journeyEnabled calendarEnabled journeyEdits={edits} legacy={()=>null}/>}
      journey={<OwnerJourneyPage {...common} edits={edits}/>}
      media={<OwnerMediaPage {...common} inventoryEnabled/>}
      embed={<V5Studio client={previewClient} tenantId={previewTenant} initial="guided" inventoryEnabled journeyEnabled mediaEnabled>
        <section><h2>Earlier forms</h2><p>Earlier published forms are not accessible in this isolated preview.</p><Link to="/services">Return to Services</Link></section>
      </V5Studio>}
      bookings={unavailable('Bookings')} settings={unavailable('Settings')}/>
  </PortalShell>;
}
