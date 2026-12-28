import {useMemo} from 'react';
import {Link,Navigate,useLocation} from 'react-router-dom';
import {ConnectedDashboard} from '../src/connected/ConnectedDashboard';
import {ConnectedAnalytics} from '../src/connected/ConnectedAnalytics';
import {ConnectedPayments} from '../src/connected/ConnectedPayments';
import {OwnerOperationsPage} from '../src/connected/OwnerOperationsPage';
import {OwnerCalendarPage} from '../src/connected/OwnerCalendarPage';
import {operationsClient} from './preview-operations';
import {PortalShell} from '../src/components/Layout';
import {PortalRoutes,UnavailablePage} from '../src/components/PortalRoutes';
import {OwnerInventoryPage} from '../src/connected/OwnerInventoryPage';
import {OwnerJourneyPage,type PendingJourney} from '../src/connected/OwnerJourneyPage';
import {OwnerMediaPage} from '../src/connected/OwnerMediaPage';
import {V5Studio} from '../src/connected/V5Studio';
import {stagingPortal} from '../src/base44-staging';
import './editors-preview.css';
import {previewClient,previewTenant} from './connected-preview-data';

// Use the same route slots and components as the connected owner portal.
// This is an explicit QA document, not an alternate authenticated app.
export function ConnectedEditorsPreview({operations=false}:{operations?:boolean}){
  const {pathname}=useLocation();
  const edits=useMemo(()=>new Map<string,PendingJourney>(),[]);
  const client=operations?operationsClient:previewClient;
  const common={role:'BUSINESS_OWNER',tenantId:previewTenant,client:client.settings,mediaEnabled:true};
  const unavailable=(title:string)=><UnavailablePage title={title}><a href={stagingPortal} target="_blank" rel="noopener noreferrer">Open connected staging for this workspace</a></UnavailablePage>;
  return <PortalShell tenantName="Editor preview" roleLabel="Sample data" mode="connected" sessionBar
    showPayments={operations} connectedCapabilities={{inventory:true,journey:true,calendar:operations,operations}}
    connectedDestinations={operations?['/media','/analytics']:['/media']}>
    <div className="editor-preview-note" role="note" aria-label="Visual preview boundary">
      <strong>Design preview</strong>
      <span>Sample data only. Saving, publishing and payments are disabled.</span>
      <a href={stagingPortal} target="_blank" rel="noopener noreferrer">Open signed-in staging ↗</a>
    </div>
    <PortalRoutes mode="connected" canSwitchResources={operations}
      dashboard={operations?<ConnectedDashboard {...common} businessName="Sample workspace" analyticsHref="/analytics"/>:<Navigate replace to="/services"/>}
      analytics={operations?<ConnectedAnalytics {...common}/>:undefined}
      calendar={operations?<OwnerCalendarPage key={pathname} {...common}/>:undefined}
      operations={operations?<OwnerOperationsPage key={pathname} {...common} legacy={unavailable('Earlier booking')}/>:undefined}
      payments={operations?<ConnectedPayments client={client} tenantId={previewTenant} role={common.role}
        recordsEnabled attentionEnabled={false} acknowledgmentEnabled={false}/>:undefined}
      inventory={<OwnerInventoryPage {...common} journeyEnabled calendarEnabled journeyEdits={edits} legacy={()=>null}/>}
      journey={<OwnerJourneyPage {...common} edits={edits}/>}
      media={<OwnerMediaPage {...common} inventoryEnabled/>}
      embed={<V5Studio client={client} tenantId={previewTenant} initial="guided" inventoryEnabled journeyEnabled mediaEnabled>
        <section><h2>Earlier forms</h2><p>Earlier published forms are not accessible in this isolated preview.</p><Link to="/services">Return to Services</Link></section>
      </V5Studio>}
      bookings={unavailable('Bookings')} settings={unavailable('Settings')}/>
  </PortalShell>;
}
