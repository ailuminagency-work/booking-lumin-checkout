import {OwnerSetup} from './OwnerSetup';
import {ConnectedBusinessProfileInitializer} from './ConnectedBusinessProfileInitializer';
import {forgetPortal,gotNoAnswer,hasPortalResume,requestPortalPeer,answerPortalPeer,type PortalPeer} from '@lumin/runtime-client';
import {useNavigate} from 'react-router-dom';
import {ConnectedOverview} from './ConnectedOverview';
import {ConnectedDashboard} from './ConnectedDashboard';
import {ArrangementAssistant,AssistantDestinations,AssistantPictures,type ArrangementReader} from './AssistantDestinations';
import {AssistantDock} from './AssistantDock';
import {useAssistantAccess} from './useAssistantAccess';
import {clearAllAssistantDrafts,clearAssistantDrafts} from './assistant-draft';
import {ConnectedAnalytics} from './ConnectedAnalytics';
import {useBusinessName} from './useBusinessName';
import {ConnectedBookingList} from './ConnectedBookingList';
import {OwnerCalendarPage} from './OwnerCalendarPage';
import {OwnerMediaPage,pictureLibrary} from './OwnerMediaPage';
import type {PendingJourney} from './OwnerJourneyPage';
import {ConnectedRouteLoader} from './ConnectedRouteLoader';
import {holdReloadHints,rememberRouteReloadTenant,takeRouteReloadTenant,takeProcessorJourney,type ProcessorJourney} from './route-reload-hint';
import {ConnectedPaymentAttention} from './ConnectedPaymentAttention';
import {ConnectedPayments} from './ConnectedPayments';
import {ConnectedSettings} from './ConnectedSettings';
import {OperatingSettingsPage} from './OperatingSettingsPage';
import {OwnerOperationsPage} from './OwnerOperationsPage';
import {newOperationBookingFilters} from './OperationBookings';
import {createVerifier} from './connection-proof';
import {stagingPortal} from '../base44-staging';
import type {productionPortal} from '../production-owner';
import {ConnectedSignIn} from './ConnectedSignIn';
import {ServiceDraftContext,ServiceDraftRecovery} from './service-draft';
import {PortalStart,PortalUnreachable} from '../components/PortalStart';
import {ConnectedServiceCatalog} from './ConnectedServiceCatalog';
import {ConnectedDetailingCatalog} from './ConnectedDetailingCatalog';
import {Fragment,useCallback,useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {createAssistantClient,createRuntimeClient,type RuntimeConfig,type Membership,type BookingRow,type ServiceRow} from '@lumin/runtime-client';
import { PortalShell } from "../components/Layout";
import { PortalRoutes } from "../components/PortalRoutes";
import {Link,useLocation} from 'react-router-dom';
import {ConnectedBookingDetail} from './ConnectedBookingDetail';
import {ConnectedBookingFormLoader} from './ConnectedBookingFormLoader';
import {ConnectedBusinessOnboarding} from './ConnectedBusinessOnboarding';
import {ConnectedBusinessImportDraft} from './ConnectedBusinessImportDraft';
import {ConnectedWebsiteDiscovery} from './ConnectedWebsiteDiscovery';
import type {BusinessProfile,OwnerBookingPeriodCounts} from '@lumin/contracts';
const loadJourney=()=>import('./OwnerJourneyPage').then(module=>module.OwnerJourneyPage);
const loadInventory=()=>import('./OwnerInventoryPage').then(module=>module.OwnerInventoryPage);
const noReadFailures={bookings:false,services:false};
const readDeadlineMs=15_000;
const sessionExpiredMessage='Please sign in again to view your business records.';
type ReadOutcome<T>={status:'fulfilled';value:T}|{status:'unavailable'};

function readByDeadline<T>(request:Promise<T>,onSettled:()=>void,onTimeout?:()=>void):Promise<ReadOutcome<T>>{
 return new Promise(resolve=>{
  const finish=(outcome:ReadOutcome<T>)=>{
   clearTimeout(deadline);
   // A late reply cannot change the resolved data, but a 401 can still invalidate this session.
   onSettled();
   resolve(outcome);
  };
  const deadline=setTimeout(()=>{onTimeout?.();resolve({status:'unavailable'});},readDeadlineMs);
  void request.then(value=>finish({status:'fulfilled',value}),()=>finish({status:'unavailable'}));
 });
}
const googleOAuthStateKey='booking-lumin-google-oauth-state',googleOAuthVerifierKey='booking-lumin-google-oauth-verifier',googleOAuthRedirectStateParam='booking_lumin_google_oauth_state';
const oauthStores=['sessionStorage','localStorage'] as const;
// Keep each proof and state together. Never pair one tab's state with a
// different tab's verifier when one of the stores is blocked or incomplete.
function takeGoogleBinding(state:string|null){
 if(!state)return null;
 let proof:string|null=null;
 for(const name of oauthStores){
  try{
   const storage=window[name];
   if(storage.getItem(googleOAuthStateKey)!==state)continue;
   proof??=storage.getItem(googleOAuthVerifierKey);
   storage.removeItem(googleOAuthStateKey);storage.removeItem(googleOAuthVerifierKey);
  }catch{/* Storage may be unavailable in this browser. */}
 }
 return proof;
}
function saveGoogleBinding(state:string,verifier:string){
 let wrote=false;
 for(const name of oauthStores){
  try{
   const storage=window[name];
   storage.removeItem(googleOAuthStateKey);
   storage.setItem(googleOAuthVerifierKey,verifier);
   storage.setItem(googleOAuthStateKey,state);
   wrote=true;
  }catch{/* The other store may still work. */}
 }
 if(!wrote)throw Error('OAuth storage unavailable.');
}
function removeGoogleOAuthValue(key:string):void{
 try{sessionStorage.removeItem(key)}catch{}
 try{localStorage.removeItem(key)}catch{}
}
type PublicationFlags=Readonly<{customerFields:string|undefined;conditionalCustomerFields:string|undefined}>;
const buildPublicationFlags:PublicationFlags={
 customerFields:import.meta.env.VITE_CUSTOMER_FIELD_PUBLICATION_STAGING,
 conditionalCustomerFields:import.meta.env.VITE_CONDITIONAL_CUSTOMER_FIELD_PUBLICATION_STAGING,
};

export function ConnectedPortal({
 config,
 staging=false,
 production,
 publicationFlags=buildPublicationFlags,
}:{
 config:RuntimeConfig;
 staging?:boolean;
 production?:ReturnType<typeof productionPortal>;
 publicationFlags?:PublicationFlags;
}){
 const attentionAcknowledgmentEnabled=import.meta.env.VITE_PAYMENT_ATTENTION_ACKNOWLEDGMENT==='true';
 const location=useLocation();
 const navigate=useNavigate();
 const wave1=staging&&!!config.bookingApiOrigin&&import.meta.env.VITE_OWNER_SETUP_STAGING==='true';
 // A static pilot can serve the same reload handler without enabling unrelated setup endpoints.
 const pilot=staging&&window.location.origin===stagingPortal;
 const canonical=production?.portal??(pilot?stagingPortal:undefined);
 const resumeEnabled=!!production||wave1||(pilot&&!!config.bookingApiOrigin&&import.meta.env.VITE_PORTAL_RESUME_STAGING==='true');
 const operatingSettings=production?.settings??(staging&&!!config.bookingApiOrigin&&import.meta.env.VITE_OPERATING_SETTINGS_STAGING==='true');
 const inventoryEnabled=production?.inventory??(staging&&!!config.bookingApiOrigin&&import.meta.env.VITE_OWNER_INVENTORY_STAGING==='true');
 const mediaEnabled=production?.media??(staging&&!!config.bookingApiOrigin&&import.meta.env.VITE_OWNER_MEDIA_STAGING==='true');
 const calendarEnabled=production?.calendar??(inventoryEnabled&&operatingSettings&&import.meta.env.VITE_OWNER_CALENDAR_STAGING==='true');
 const journeyEnabled=staging&&calendarEnabled&&import.meta.env.VITE_OWNER_JOURNEY_STAGING==='true';
 // This staging server supports saved connection observations but predates owner operations.
 const savedOnly=staging&&!operatingSettings&&!inventoryEnabled&&config.bookingApiOrigin==='https://booking-lumin-api-staging.onrender.com'&&import.meta.env.VITE_STAGING_SAVED_CONNECTIONS==='true';
 const setupRoute=location.pathname.replace(/\/+$/,'')==='/settings/business-type';
 const client=useMemo(()=>{try{return createRuntimeClient({...config,allowMembershipDiscovery:true,assistant:createAssistantClient})}catch{return null}},[config.url,config.publishableKey,config.tenantId,config.bookingApiOrigin]);
 const journeyEdits=useMemo(()=>new Map<string,PendingJourney>(),[client,client?.authContextRevision()]);
 const serviceDraft=useMemo(()=>new ServiceDraftRecovery(JSON.stringify([config.url,config.bookingApiOrigin])),[client]);
 const [,setCreationRevision]=useState(0);
 const credentialClient=useRef(client);
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[members,setMembers]=useState<Membership[]>([]),[tenant,setTenant]=useState('');
 const [drafts,setDrafts]=useState<BookingRow[]>([]),[services,setServices]=useState<ServiceRow[]>([]),[signedIn,setSignedIn]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');const generation=useRef(0),sessionGeneration=useRef(0),lastPath=useRef(location.pathname);
 const operationBookingFilters=useMemo(newOperationBookingFilters,[client,tenant,signedIn,client?.authContextRevision()]);
 const [readFailures,setReadFailures]=useState(noReadFailures);
 const [identitySerial,refreshIdentity]=useState(0);
 const [businessIdentity,setBusinessIdentity]=useState<{client:ReturnType<typeof createRuntimeClient>;tenant:string;auth:number;serial:number;name:string}>();
 // The latest scheduled-counts read: its client, business and sign-in, and how it settled. While it reads it has
 // neither a value nor a failure.
 const [periodCounts,setPeriodCounts]=useState<{
  client:ReturnType<typeof createRuntimeClient>;tenantId:string;auth:number|undefined;value?:OwnerBookingPeriodCounts;failed?:true;
 }|null>(null);
 const periodRead=useRef<AbortController|null>(null);
 const verifiedAuth=useRef<number|undefined>(undefined);
 // A confirmed expiry can erase the runtime actor before the portal hears
 // about it. Keep the verified ID only to clean up this owner's local text.
 const verifiedActor=useRef<string>();
 useEffect(()=>{verifiedActor.current=undefined;},[client]);
 useEffect(()=>()=>periodRead.current?.abort(),[client]);
 useEffect(()=>{generation.current++;sessionGeneration.current++;verifiedAuth.current=undefined;setSignedIn(false);setMembers([]);setTenant('');setDrafts([]);setServices([]);setReadFailures(noReadFailures);if(credentialClient.current!==client){credentialClient.current=client;setEmail('');setPassword('');}setError('');setBusy(false);setUnreachable(false);return()=>{generation.current++;sessionGeneration.current++;client?.signOut();}},[client]);
 const canShare=resumeEnabled&&!!canonical&&window.top===window&&typeof BroadcastChannel!=='undefined';
 const [restoring,setRestoring]=useState(()=>resumeEnabled&&(hasPortalResume()||canShare));
 // Nobody has answered whether this sign-in still holds. The next try asks for everything again.
 const [unreachable,setUnreachable]=useState(false),[resumeTries,setResumeTries]=useState(0);
 const [needsType,setNeedsType]=useState(false);
 const [resumeUnavailable,setResumeUnavailable]=useState(false);
 const [reloadNotice,setReloadNotice]=useState('');
 // Raised by the assistant panel, so that the page beside it reads its records again after an approval.
 const [pageSerial,setPageSerial]=useState(0);
 const [reloadRedirectPending,setReloadRedirectPending]=useState(false);
 const [returnJourney,setReturnJourney]=useState<ProcessorJourney>();
 useEffect(()=>{
  if(!returnJourney)return;
  if(!signedIn||tenant!==returnJourney.tenant||location.pathname!=='/settings/payments'){
   setReturnJourney(undefined);return;
  }
  const timer=setTimeout(()=>setReturnJourney(undefined),Math.max(0,returnJourney.expiresAt-Date.now()));
  return ()=>clearTimeout(timer);
 },[returnJourney,signedIn,tenant,location.pathname]);
 useEffect(()=>{if(reloadRedirectPending&&location.pathname==='/')setReloadRedirectPending(false);},[reloadRedirectPending,location.pathname]);
 const channel=useRef<BroadcastChannel|null>(null);
 // Only request a handoff on initial entry. Signing out must never request one.
 const checkedPeer=useRef<typeof client|undefined>(undefined);
 async function authenticated(at:number,resume=false,peer?:PortalPeer,googleState?:string){
  if(!client||at!==sessionGeneration.current)return;
  const own=await client.memberships();
  if(at!==sessionGeneration.current)return;
  if(peer&&(client.businessImportActor()!==peer.actor||own.length!==1||
    own[0]?.tenant_id!==peer.tenant||own[0]?.role!=='BUSINESS_OWNER'))throw Error('Owner session changed.');
  const recovery=staging&&config.bookingApiOrigin?client.simpleOfferRecoveryTenant():undefined;
  const hint=takeRouteReloadTenant();
  const saved=takeProcessorJourney(client.businessImportActor?.());
  const returning=location.pathname==='/settings/payments'&&saved&&journeyEnabled&&
    own.some(member=>member.tenant_id===saved.tenant&&member.role==='BUSINESS_OWNER')?saved:undefined;
  const routeTenant=resume&&hint&&own.some(member=>member.tenant_id===hint)?hint:returning?.tenant;
  const draft=inventoryEnabled&&!resume&&!recovery&&!routeTenant?
    await serviceDraft.reauthenticate(client.businessImportActor?.(),own.filter(m=>m.role==='BUSINESS_OWNER').map(m=>m.tenant_id),
      googleState,()=>at===sessionGeneration.current):undefined;
  if(at!==sessionGeneration.current)return;
  if(!draft)serviceDraft.clear();
  const first=(recovery&&own.some(member=>member.tenant_id===recovery&&member.role==='BUSINESS_OWNER')?recovery:routeTenant??draft?.tenant??own[0]?.tenant_id)??'';
  // Never restore an editor for a different business when a recovery hint is
  // no longer authorized or an existing unresolved booking/form takes priority.
  if(resume&&hint&&hint!==first){
   setReloadRedirectPending(true);
   setReloadNotice('The previously selected business could not be restored. Verify your business selection before opening an editor.');
   navigate('/',{replace:true});
  }else{setReloadNotice('');setReloadRedirectPending(false);}
  const profile=wave1&&first&&own.some(m=>m.tenant_id===first&&m.role==='BUSINESS_OWNER')
    ?await client.businessProfile(first,AbortSignal.timeout(12000)):null;
  if(at!==sessionGeneration.current)return;
  const journey=returning&&returning.tenant===first&&(!hint||hint===first)?returning:undefined;
  if(resumeEnabled&&!resume){
   channel.current?.postMessage('changed');
   try{await client.rememberPortalSession();setResumeUnavailable(false);}
   catch{if(at===sessionGeneration.current){forgetPortal(false);setResumeUnavailable(true);}}
   if(at!==sessionGeneration.current)return;
   if(wave1&&location.pathname!=='/'&&!journey&&!draft)navigate('/',{replace:true});
  }
  if(draft&&profile?.status!=='uninitialized')navigate(draft.path,{replace:true});
  setReturnJourney(journey);
  setNeedsType(profile?.status==='uninitialized');
  verifiedActor.current=client.businessImportActor?.();
  verifiedAuth.current=client.authContextRevision();setMembers(own);setSignedIn(true);
  setTenant(first);if(first&&profile?.status!=='uninitialized')await load(first);
 }
 // A regular browser reload, like the route retry button, must not silently
 // open a different business when the order of memberships changes.
 useEffect(()=>{
  if(!resumeEnabled||!signedIn||!tenant)return;
  const saveSelection=()=>{if(hasPortalResume()&&!rememberRouteReloadTenant(tenant)&&members.length>1)forgetPortal(false);};
  window.addEventListener('pagehide',saveSelection);
  return ()=>window.removeEventListener('pagehide',saveSelection);
 },[resumeEnabled,signedIn,tenant,members.length]);
 // Defer consuming the one-use callback until the effect survives StrictMode's setup/cleanup probe.
 useEffect(()=>{
  if(!client||signedIn)return;
  let active=true;
  const pendingPeer=new AbortController();
  queueMicrotask(async()=>{
   if(!active)return;
   const query=new URLSearchParams(window.location.search),code=query.get('code'),providerState=query.get('state'),redirectState=query.get(googleOAuthRedirectStateParam),oauthError=query.get('error');
   const invalidFragment=/(?:^#|&)(?:access_token|refresh_token|error|id_token)=/.test(window.location.hash);
   const ambiguous=['code','error','state',googleOAuthRedirectStateParam].some(key=>query.getAll(key).length>1);
   if(invalidFragment||ambiguous||(query.has('code')&&query.has('error'))||(query.has('code')&&!code)||(query.has('error')&&!oauthError)){
    window.history.replaceState(null,'',window.location.pathname);
    setRestoring(false);setError('Google sign-in could not be verified. Start again.');return;
   }
   if(!code&&!oauthError){
    if(!resumeEnabled){setRestoring(false);return;}
    const ask=canShare&&channel.current&&checkedPeer.current!==client&&!hasPortalResume()&&!query.has('state')&&!query.has(googleOAuthRedirectStateParam);
    checkedPeer.current=client;
    if(!ask&&!hasPortalResume()){setRestoring(false);return;}
    const at=++sessionGeneration.current,putBackHints=holdReloadHints();
    const peer=ask&&channel.current?await requestPortalPeer(channel.current,pendingPeer.signal):undefined;
    if(!active||at!==sessionGeneration.current)return;
    if(!hasPortalResume()){setRestoring(false);return;}
    setBusy(true);
    void client.resumePortalSession().then(()=>authenticated(at,true,peer)).catch(error=>{
     if(at!==sessionGeneration.current)return;
     client.signOut();
     if(gotNoAnswer(error)){
      // A lost connection or a busy server has not refused this sign-in, so this tab keeps its sealed envelope. One that
      // came from another tab has to be asked for and checked against that tab once more, like the first time.
      if(peer){forgetPortal(false);checkedPeer.current=undefined;}
      putBackHints();setUnreachable(true);
      return;
     }
     takeRouteReloadTenant();forgetPortal(false);setError(sessionExpiredMessage);
    }).finally(()=>{if(at===sessionGeneration.current){setRestoring(false);setBusy(false);}});
    return;
   }
   checkedPeer.current=client;
   setRestoring(false);
   window.history.replaceState(null,'',window.location.pathname);
   // Supabase/Google may replace the provider state with its own UUID. The app-owned
   // binding travels inside the exact redirect URL so it remains verifiable without
   // trusting a provider-generated state value.
   const verifier=takeGoogleBinding(redirectState??providerState);
   if(!verifier){setError('Google sign-in could not be verified. Start again.');return;}
   if(oauthError){setError('Google sign-in was cancelled or rejected.');return;}
   const at=++sessionGeneration.current;setBusy(true);setError('');
   void client.finishOAuthCode(code!,verifier).then(async()=>{
    if(!active||at!==sessionGeneration.current)return;
    await authenticated(at,false,undefined,redirectState??providerState??undefined);
   }).catch(()=>{if(active&&at===sessionGeneration.current){client.signOut();setError('Google sign-in was not completed. Start again.');}}).finally(()=>{if(at===sessionGeneration.current)setBusy(false);});
  });
  return()=>{active=false;pendingPeer.abort();};
 },[client,signedIn,staging,config.bookingApiOrigin,canShare,resumeEnabled,resumeTries]);
 function hasReadSession(session:number,auth:number|undefined){
  if(!client||session!==sessionGeneration.current)return false;
  if(auth===client.authContextRevision())return true;
  endSession(sessionExpiredMessage);
  return false;
 }
 async function load(id:string,expectedService?:{id:string;active:boolean}){
  if(!client)return;
  const session=sessionGeneration.current;
  const auth=verifiedAuth.current;
  const hasCurrentAuth=()=>hasReadSession(session,auth);
  if(!hasCurrentAuth())return;
  const current=++generation.current;
  setBusy(true);
  setError('');
  setDrafts([]);
  setServices([]);
  setReadFailures(noReadFailures);
  // Home reads the scheduled counts with the records; `busy` covers all three, as the earlier Home expects.
  const counts=!savedOnly&&location.pathname==='/'&&config.bookingApiOrigin?readPeriodCounts(id,session,auth):stopPeriodCounts();

  const [bookings,catalog]=await Promise.all([
   readByDeadline(client.bookings(id),hasCurrentAuth),
   readByDeadline(client.services(id,true),hasCurrentAuth),
   counts,
  ]);
  if(current!==generation.current||!hasCurrentAuth())return;

  if(bookings.status==='fulfilled')setDrafts(bookings.value);
  if(catalog.status==='fulfilled'){
   setServices(catalog.value);
   if(expectedService&&!catalog.value.some(row=>row.tenant_id===id&&row.id===expectedService.id&&row.active===expectedService.active)){
    setError('The requested service status was not verified. The catalog shows the latest recorded status. Refresh before trying again.');
   }
  }else if(expectedService)setError('The service update could not be verified. Refresh the catalog before trying again.');
  setReadFailures({bookings:bookings.status==='unavailable',services:catalog.status==='unavailable'});
  setBusy(false);
 }
 function stopPeriodCounts(){
  periodRead.current?.abort();
  periodRead.current=null;
  setPeriodCounts(null);
 }
 /**
  * Reads the scheduled-booking counts on their own: with the records in load(), and beside the snapshot when the
  * connected Home's Refresh dashboard or Retry is used, so both halves of Home come from the same moment. A newer
  * counts read, another load, a business change or another sign-in supersedes it, and its answer is then dropped.
  */
 function readPeriodCounts(id:string,session:number,auth:number|undefined):Promise<void>|undefined{
  if(!client)return;
  periodRead.current?.abort();
  const controller=new AbortController();
  periodRead.current=controller;
  const read={client,tenantId:id,auth};
  setPeriodCounts(read);
  const hasCurrentAuth=()=>hasReadSession(session,auth);
  return readByDeadline(client.readOwnerBookingPeriodCounts(id,controller.signal),hasCurrentAuth,()=>controller.abort()).then(outcome=>{
   if(periodRead.current!==controller||!hasCurrentAuth())return;
   setPeriodCounts(outcome.status==='fulfilled'?{...read,value:outcome.value}:{...read,failed:true});
  });
 }
 function refreshPeriodCounts(){
  const session=sessionGeneration.current,auth=verifiedAuth.current;
  if(!tenant||!config.bookingApiOrigin||!hasReadSession(session,auth))return;
  void readPeriodCounts(tenant,session,auth);
 }
 useEffect(()=>{
  const previous=lastPath.current;lastPath.current=location.pathname;
  const path=location.pathname.replace(/\/+$/,'')||'/';
  if(!signedIn||needsType||!tenant||!['/','/bookings','/bookings/legacy'].includes(path)||previous===location.pathname)return;
  void load(tenant);
 },[location.pathname,signedIn,tenant,needsType]);
 async function login(e:FormEvent){
  e.preventDefault();if(!client||busy)return;
  const at=++sessionGeneration.current;setBusy(true);setError('');
  try{await client.signIn(email,password);await authenticated(at);}
  catch(error){if(at===sessionGeneration.current){client.signOut();setError(error instanceof Error?error.message:'Unable to sign in.');}}
  finally{if(at===sessionGeneration.current){setPassword('');setBusy(false);}}
 }
 async function googleLogin(){
  if(!client||busy)return;
  const at=++sessionGeneration.current;setBusy(true);setError('');
  try{
   const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
   const {verifier,challenge}=await createVerifier();
   if(at!==sessionGeneration.current)return;
   const redirect=new URL(canonical?canonical+'/':window.location.href);redirect.search='';redirect.hash='';redirect.searchParams.set(googleOAuthRedirectStateParam,state);
   const authorize=client.googleAuthorizeUrl(redirect.href,{state,codeChallenge:challenge,allowedOrigins:[canonical??window.location.origin]});
   await serviceDraft.beforeGoogle(state);
   if(at!==sessionGeneration.current)return;
   saveGoogleBinding(state,verifier);
   window.location.assign(authorize);
  }catch{if(at===sessionGeneration.current){removeGoogleOAuthValue(googleOAuthStateKey);removeGoogleOAuthValue(googleOAuthVerifierKey);setError('Google sign-in is unavailable.');setBusy(false);}}
 }
 const endSession=useCallback((message='',clearClient=true,notify=true)=>{
  if(verifiedActor.current)clearAssistantDrafts(verifiedActor.current);
  // This tab still waits for an answer about the sign-in it has kept.
  else if(hasPortalResume())clearAllAssistantDrafts();
  verifiedActor.current=undefined;
  if(message===sessionExpiredMessage&&verifiedAuth.current!==undefined)serviceDraft.expire();
  else serviceDraft.clear();
  generation.current++;
  sessionGeneration.current++;
  checkedPeer.current=client;
  takeRouteReloadTenant();setReloadNotice('');setReloadRedirectPending(false);
  verifiedAuth.current=undefined;
  periodRead.current?.abort();
  setPeriodCounts(null);
  if(clearClient)client?.signOut();
  removeGoogleOAuthValue(googleOAuthStateKey);removeGoogleOAuthValue(googleOAuthVerifierKey);
  if(resumeEnabled){
   if(notify)channel.current?.postMessage('changed');
   forgetPortal(notify);setRestoring(false);setUnreachable(false);setNeedsType(false);setResumeUnavailable(false);
  }
  setSignedIn(false);
  setMembers([]);
  setTenant('');
  setDrafts([]);
  setServices([]);
  setReadFailures(noReadFailures);
  setEmail('');
  setPassword('');
  setError(message);
  setBusy(false);
 },[client,resumeEnabled,serviceDraft]);
 useEffect(()=>{
  if(!resumeEnabled||typeof BroadcastChannel==='undefined')return;
  const events=new BroadcastChannel('booking-lumin-portal-session');
  channel.current=events;
  events.onmessage=event=>{
   // Invalidate pending user and membership reads as well as established sessions.
   if(event.data==='changed')endSession('Sign-in changed in another tab. Sign in again.',true,false);
  };
  return ()=>{events.close();channel.current=null;};
 },[resumeEnabled,endSession]);
 useEffect(()=>{
  const events=channel.current;
  const actor=signedIn?client?.businessImportActor?.():undefined;
  if(!canShare||!events||!client||!actor||!tenant||members.length!==1||members[0]?.tenant_id!==tenant||
     members[0]?.role!=='BUSINESS_OWNER'||resumeUnavailable)return;
  const respond=(event:MessageEvent)=>{
   if(client.authContextRevision()===verifiedAuth.current&&actor===client.businessImportActor())
    answerPortalPeer(events,event.data,{actor,tenant});
  };
  events.addEventListener('message',respond);
  return()=>events.removeEventListener('message',respond);
 },[canShare,client,signedIn,tenant,members,resumeUnavailable,endSession]);
 useEffect(()=>client?.onAuthenticatedSessionInvalidated(({expiredRevision,revision})=>{
  if(verifiedAuth.current===expiredRevision&&client.authContextRevision()===revision)endSession(sessionExpiredMessage,false);
 }),[client,endSession]);
 async function toggle(s:ServiceRow){if(!client||busy||creationLocked)return;const current=generation.current;setBusy(true);setError('');try{await client.setServiceActive(tenant,s.id,!s.active);if(current===generation.current)await load(tenant,{id:s.id,active:!s.active})}catch(e){if(current===generation.current)setError(e instanceof Error?e.message:'Unable to update service.')}finally{if(current===generation.current)setBusy(false)}}
 const creation=signedIn&&staging&&config.bookingApiOrigin?client?.businessCreationState():undefined,creationLocked=creation?.phase==='checking'||creation?.phase==='creating'||creation?.phase==='unknown'||(creation&&client?.simpleOfferLocked());
 async function openCreatedBusiness(profile:BusinessProfile){if(!client)return;const at=sessionGeneration.current,context=generation.current;const own=await client.memberships();if(context!==generation.current)throw Error('The selected business changed. Open the created business again after reviewing its receipt.');if(at!==sessionGeneration.current)throw Error('The signed-in account changed. Sign in again before opening the created business.');if(!own.some(member=>member.tenant_id===profile.tenantId&&member.role==='BUSINESS_OWNER'))throw Error('The created business owner membership could not be verified. The creation receipt is retained. Refresh it before opening.');setMembers(own);setTenant(profile.tenantId);await load(profile.tenantId);}
 const role = members.find(member => member.tenant_id === tenant)?.role;
 const operationsEnabled=calendarEnabled&&role==='BUSINESS_OWNER'&&(production?.operations??(import.meta.env.VITE_OWNER_OPERATIONS_STAGING==='true'));
 const attentionEnabled=!savedOnly&&!!config.bookingApiOrigin&&import.meta.env.VITE_PAYMENT_ATTENTION_VISIBILITY==='true';
 const paymentsAvailable=!!(operationsEnabled||(savedOnly&&role==='BUSINESS_OWNER')||attentionEnabled&&(role==='BUSINESS_OWNER'||role==='BUSINESS_STAFF'));
 // The finished sidebar lists a screen only when its connected screen is live for this owner.
 // Owner operations is the last link of the capability chain, so it implies settings, catalog, calendar and journey.
 const assistantAccess=useAssistantAccess(!savedOnly&&signedIn&&!needsType&&role==='BUSINESS_OWNER'&&config.bookingApiOrigin?client?.assistant:undefined,tenant,verifiedAuth.current);
 // The booking form editor asks the same assistant. When it cannot answer now, the editor keeps to its own fixed patterns.
 const assistantClient=client?.assistant,assistantReady=journeyEnabled&&assistantAccess.data?.status==='ready',assistantSimulated=assistantAccess.data?.connections.model==='simulated';
 const arrangementReader=useMemo<ArrangementReader|undefined>(()=>assistantReady&&assistantClient?{simulated:assistantSimulated,
   rank:(question,signal)=>assistantClient.arrange(tenant,question,signal)}:undefined,[assistantReady,assistantSimulated,assistantClient,tenant]);
 // Cards of the assistant name a picture by its id. The owner's own session shows it.
 const pictures=useMemo(()=>client&&mediaEnabled&&role==='BUSINESS_OWNER'?pictureLibrary(client.settings,tenant):undefined,[client,mediaEnabled,role,tenant]);
 const connectedDestinations=[
  ...(operationsEnabled?['/customers','/leads','/analytics']:[]),
  ...(role==='BUSINESS_OWNER'&&inventoryEnabled?['/services/resources']:[]),
  ...(role==='BUSINESS_OWNER'&&mediaEnabled?['/media']:[]),
  ...(role==='BUSINESS_OWNER'&&calendarEnabled?['/calendar','/calendar/availability']:[]),
  ...(role==='BUSINESS_OWNER'&&operatingSettings?['/integrations']:[]),
  ...(assistantAccess.available?['/operator']:[]),
 ];
 // The profile is requested on Home only, where the dashboard greets the business by name, and once per business and
 // sign-in. Other screens keep their own fixed set of requests and reuse a name that was already read in this sign-in.
 const businessName=useBusinessName(client,tenant,!!operationsEnabled,location.pathname.replace(/\/+$/,'')==='');
 const operationsRoute=operationsEnabled&&/^\/(bookings|customers|leads)(\/|$)/.test(location.pathname)&&location.pathname.replace(/\/+$/,'')!=='/bookings/legacy';
 // Home and Analytics on owner operations have their own refresh control for everything they show. The workspace
 // Refresh would re-read records neither screen shows.
 const ownRefreshRoute=operationsEnabled&&['','/analytics'].includes(location.pathname.replace(/\/+$/,''));
 const periodCountsRead=periodCounts&&periodCounts.client===client&&periodCounts.tenantId===tenant
  &&periodCounts.auth===client?.authContextRevision()?periodCounts:null;
 const currentPeriodCounts=periodCountsRead?.value&&periodCountsRead.value.tenantId.toLowerCase()===tenant.toLowerCase()?periodCountsRead.value:null;
 // How the counts read for this business and sign-in stands when it has no verified counts to show.
 const periodCountsStatus=!periodCountsRead||currentPeriodCounts?undefined:periodCountsRead.value||periodCountsRead.failed?'failed' as const:'reading' as const;
 const authRevision=verifiedAuth.current;
 // Only the selected, authenticated owner workspace may show a verified name.
 // Profile lookup is available on the established owner setup/settings capability.
 const canReadIdentity=!!(signedIn&&!needsType&&tenant&&client&&wave1&&operatingSettings&&role==='BUSINESS_OWNER');
 useEffect(()=>{
  setBusinessIdentity(undefined);
  if(!canReadIdentity||!client||authRevision===undefined)return;
  let active=true;
  const current=()=>active&&client.authContextRevision()===authRevision;
  const verify=async()=>{
   const context=await client.ownerBusinessContext(tenant);
   if(!current()||context.tenantId!==tenant.toLowerCase())return undefined;
   const own=await client.memberships();
   if(!current()||!own.some(member=>member.tenant_id.toLowerCase()===context.tenantId&&member.role==='BUSINESS_OWNER'))return undefined;
   return context.name;
  };
  void readByDeadline(verify(),()=>{}).then(result=>{
   if(current()&&result.status==='fulfilled'&&result.value)setBusinessIdentity({client,tenant,auth:authRevision,serial:identitySerial,name:result.value});
  });
  return()=>{active=false;};
 },[canReadIdentity,client,tenant,authRevision,identitySerial]);
 const verifiedName=canReadIdentity&&businessIdentity?.client===client&&businessIdentity.tenant===tenant&&businessIdentity.auth===authRevision&&businessIdentity.serial===identitySerial?businessIdentity.name:undefined;
 const membershipLabel=(id:string)=>id===tenant&&verifiedName?verifiedName:`Workspace ${id.slice(-8)}`;
 const friendlyRole=(value?:string)=>value==='BUSINESS_OWNER'?'Owner':value==='BUSINESS_STAFF'?'Staff':'Member';
 const readBusinessTimezone=useMemo(()=>{
  if(!client||!tenant||role!=='BUSINESS_OWNER'||!config.bookingApiOrigin)return undefined;
  const session=sessionGeneration.current;
  const hasCurrentAuth=()=>hasReadSession(session,authRevision);
  return async()=>{
   if(!hasCurrentAuth())return undefined;
   let waitingForTimezone=true;
   const verifyTimezone=async()=>{
    const context=await client.ownerBusinessContext(tenant);
    if(!waitingForTimezone||!hasCurrentAuth())return undefined;
    // A member could retain profile read access after losing owner status during that request.
    const memberships=await client.memberships();
    const ownerVerified=memberships.some(member=>member.tenant_id.toLowerCase()===context.tenantId&&member.role==='BUSINESS_OWNER');
    return ownerVerified?context.timezone:undefined;
   };
   const result=await readByDeadline(verifyTimezone(),hasCurrentAuth);
   waitingForTimezone=false;
   if(result.status==='fulfilled'&&hasCurrentAuth())return result.value;
  };
 },[client,tenant,role,config.bookingApiOrigin,authRevision]);
 const firstBusinessEligible=members.length===0&&tenant==='';
 if(resumeEnabled&&client&&(restoring||unreachable||wave1&&signedIn&&(firstBusinessEligible||needsType))){
  return <PortalShell mode="connected" showNavigation={false} tenantName="Business Portal">
   {resumeUnavailable&&<p role="status">Your changes are saved on the server when you save a draft. Sign in again after refreshing this browser.</p>}
   {restoring?<PortalStart label="Checking your sign-in…"/>:unreachable?
    <PortalUnreachable retry={()=>{setUnreachable(false);setRestoring(true);setResumeTries(tries=>tries+1);}} signOut={()=>endSession()}/>:needsType?
    <section><h1>Set up your business</h1>
     <ConnectedBusinessProfileInitializer key={tenant} client={client} tenantId={tenant} role={role} uninitialized blocked={busy}
       onStateChange={()=>setCreationRevision(value=>value+1)}
       onInitialized={profile=>{if(profile.tenantId===tenant){setNeedsType(false);navigate('/',{replace:true});void load(tenant);}}}/>
     <button type="button" onClick={()=>endSession()}>Sign out</button>
    </section>:
    <OwnerSetup key={client.authContextRevision()} client={client} signOut={()=>endSession()}
      open={async profile=>{await openCreatedBusiness(profile);navigate('/',{replace:true});}}/>}
  </PortalShell>;
 }
 const setupState=signedIn&&staging&&config.bookingApiOrigin&&client&&tenant?{profile:client.businessProfileInitializationState(tenant),offer:client.simpleOfferState(tenant)}:undefined;
 const setupSchedule=setupState?.offer.phase==='created'?client?.offerSchedulingState(tenant,setupState.offer.receipt.service.id):undefined;
 const retainedSetup=!!creation&&['checking','creating','unknown','created'].includes(creation.phase)||!!setupState&&(['checking','initializing','unknown'].includes(setupState.profile.phase)||['checking','creating','unknown'].includes(setupState.offer.phase))||!!setupSchedule&&['checking','creating','unknown'].includes(setupSchedule.phase);
 const reloadRoute=()=>{
  // A selected business is only a hint; a resumed account must re-verify it.
  // If storage is unavailable, avoid silently choosing another membership.
  if(!rememberRouteReloadTenant(tenant)&&members.length>1)return false;
  window.location.reload();
  return true;
 };
 const setupPanel=client?<><span id="connected-business-setup" tabIndex={-1}/><ConnectedBusinessOnboarding key={client.authContextRevision()} client={client} tenantId={tenant} role={role} firstBusinessEligible={firstBusinessEligible} staging={staging} apiConfigured={!!config.bookingApiOrigin} contextBusy={busy} onStateChange={()=>setCreationRevision(value=>value+1)} onOpen={openCreatedBusiness}/></>:undefined;
 const ownerBookingApi=!savedOnly&&role==='BUSINESS_OWNER'&&!!config.bookingApiOrigin;
 const bookingDetail=client?<ConnectedBookingDetail
  client={client} tenantId={tenant} services={services}
  canReadPaymentSummary={ownerBookingApi}
  canRescheduleService={staging&&ownerBookingApi}
 />:null;
 const bookingList=<ConnectedBookingList
   showCalendar={calendarEnabled&&role==='BUSINESS_OWNER'}
  key={tenant+':'+verifiedAuth.current}
  bookings={drafts}
  loading={busy||lastPath.current!==location.pathname}
  readFailed={readFailures.bookings}
  readBusinessTimezone={readBusinessTimezone}
 />;
 const serviceList = (managed?:Set<string>) => <Fragment key={tenant}>{(!managed||readFailures.services||services.some(s=>!managed.has(s.id)))&&<ConnectedServiceCatalog services={managed?services.filter(s=>!managed.has(s.id)):services} legacy={!!managed} loading={busy} readFailed={readFailures.services}
  locked={busy||!!creationLocked} onToggle={service=>void toggle(service)} onRetry={()=>void load(tenant)}/>}
  {client&&(!managed||import.meta.env.VITE_BUSINESS_IMPORT_STAGING==='true')&&<ConnectedBusinessImportDraft client={client} tenantId={tenant} role={role} staging={staging} apiConfigured={!!config.bookingApiOrigin} capabilityConfigured={import.meta.env.VITE_BUSINESS_IMPORT_STAGING==='true'} contextBusy={busy}/>}
  {client&&import.meta.env.VITE_WEBSITE_DISCOVERY_STAGING==='true'&&<ConnectedWebsiteDiscovery client={client} tenantId={tenant} role={role} staging={staging} apiConfigured={!!config.bookingApiOrigin} capabilityConfigured contextBusy={busy}/>}
 </Fragment>;
 // The workspace title: the identity-verified owner name where the owner setup identity read is live, otherwise the
 // business name of the operations snapshot, read on Home. Both verify the owner before any name is shown.
 const workspaceName=tenant?(wave1?membershipLabel(tenant):businessName??`Business ${tenant}`):"Business Portal";
 const draftActor=signedIn&&inventoryEnabled&&role==='BUSINESS_OWNER'&&client?.authContextRevision()===verifiedAuth.current?
   client?.businessImportActor?.():undefined;
 return <ServiceDraftContext.Provider value={draftActor?{actor:draftActor,recovery:serviceDraft}:undefined}><ArrangementAssistant.Provider value={arrangementReader}>
 <PortalShell key={signedIn?'workspace':'entry'} mode="connected" sessionBar={!!client} showNavigation={signedIn} showPayments={paymentsAvailable} connectedDestinations={connectedDestinations} connectedCapabilities={{journey:journeyEnabled&&role==='BUSINESS_OWNER'}} tenantName={workspaceName} roleLabel={signedIn ? friendlyRole(role) : "Signed out"}>

  {!client ? <section><h1>Business Portal</h1><p role="alert">Connected mode configuration is missing or invalid.</p></section> : !signedIn ?
   <ConnectedSignIn resumeEnabled={resumeEnabled} email={email} password={password} busy={busy} error={error} staging={staging}
    onEmailChange={setEmail} onPasswordChange={setPassword} onEmailSignIn={login} onGoogleSignIn={googleLogin}/> :
   <><div className="workspace-session owner-session">
    {staging?<span className="workspace-mode is-staging" role="note">Staging · Test data only</span>:<span className="workspace-mode">Connected workspace</span>}
    <button className="btn btn-secondary" onClick={()=>endSession()}>Sign out</button>
    {members.length > 0 && <><label><span>Business</span><select aria-label="Business" disabled={busy||creationLocked} value={tenant} onChange={e => {serviceDraft.clear();setReloadNotice('');setBusinessIdentity(undefined);setTenant(e.target.value); void load(e.target.value)}}>
     {members.map(m => <option key={m.tenant_id} value={m.tenant_id}>{(m.tenant_id===tenant?workspaceName:membershipLabel(m.tenant_id))} — {friendlyRole(m.role)}</option>)}
    </select></label>{(!operatingSettings||!location.pathname.startsWith('/settings'))&&(!inventoryEnabled||!location.pathname.startsWith('/services'))&&
      !operationsRoute&&!ownRefreshRoute&&!(assistantAccess.available&&location.pathname.replace(/\/+$/,'')==='/operator')&&(!paymentsAvailable||!/^\/payments(?:\/|$)/.test(location.pathname))&&(!calendarEnabled||!location.pathname.startsWith('/calendar'))&&(!journeyEnabled||location.pathname.replace(/\/+$/,'')!=='/booking-journey')&&
      <button disabled={busy} onClick={() => void load(tenant)}>Refresh</button>}</>}
   </div>{firstBusinessEligible?<>{setupPanel}</>:retainedSetup&&!setupRoute?<p role="status">A business setup action is pending or retained in this session. Keep its original reviewed details; do not create a replacement. <Link to="/settings/business-type#connected-business-setup">Review retained business setup</Link></p>:null} {!inventoryEnabled&&(!savedOnly||location.pathname.replace(/\/+$/,'')==='/services')&&<ConnectedDetailingCatalog client={client} tenantId={tenant} role={role} staging={staging} apiConfigured={!!config.bookingApiOrigin} contextBusy={busy} onStateChange={()=>setCreationRevision(value=>value+1)}/>} {members.length === 0 ? <p>No business membership is assigned to this account.</p> : reloadRedirectPending&&location.pathname!=='/'?<section><h1>Business selection changed</h1><p role="status">Opening Dashboard to verify your selected business.</p><Link to="/">Return to Dashboard</Link></section>:<PortalRoutes key={pageSerial} mode="connected"
    payments={paymentsAvailable?<ConnectedPayments productionOwner={!!production} key={tenant+':'+client.authContextRevision()} client={client} tenantId={tenant} role={role}
      savedOnly={savedOnly} recordsEnabled={operationsEnabled} attentionEnabled={attentionEnabled} acknowledgmentEnabled={attentionAcknowledgmentEnabled}
      providerSettings={staging&&operatingSettings&&role==='BUSINESS_OWNER'} assistantAvailable={assistantAccess.available}
      canPreviewBookingForm={staging&&!!config.bookingApiOrigin&&role==='BUSINESS_OWNER'}
      canOpenServices={inventoryEnabled&&role==='BUSINESS_OWNER'}/>:undefined}
    operator={/* AssistantDock below is the page. */assistantAccess.available?<></>:assistantAccess.loading?<p role="status">Checking assistant access…</p>:undefined}
    analytics={operationsEnabled?<ConnectedAnalytics key={tenant+':'+client.authContextRevision()} client={client.settings} tenantId={tenant}/>:undefined}
    operations={operationsEnabled?<OwnerOperationsPage key={tenant+":"+client.authContextRevision()+":"+location.pathname}
      client={client.settings} tenantId={tenant} legacy={bookingDetail} documents={ownerBookingApi?client:undefined}
      bookingFilters={operationBookingFilters} testInvoices={staging&&ownerBookingApi&&typeof client.readBookingTestInvoice==='function'&&typeof client.issueBookingTestInvoice==='function'?client:undefined}/>:undefined}
    journey={journeyEnabled?<ConnectedRouteLoader title="Booking Journey" load={loadJourney} reloadPage={reloadRoute} key={tenant+":"+client.authContextRevision()} pageProps={{edits:journeyEdits,client:client.settings,tenantId:tenant,role,mediaEnabled}}/>:undefined} connectedIntegrations={operatingSettings} canSwitchResources={role==='BUSINESS_OWNER'} calendar={calendarEnabled?<OwnerCalendarPage key={tenant+":"+client.authContextRevision()+":"+location.pathname} client={client.settings} tenantId={tenant} role={role}/>:undefined} media={mediaEnabled?<OwnerMediaPage inventoryEnabled={inventoryEnabled} key={tenant+":"+client.authContextRevision()} client={client.settings} tenantId={tenant} role={role}/>:undefined} dashboard={<>{operationsEnabled?
      <ConnectedDashboard key={tenant+':'+client.authContextRevision()} client={client.settings} tenantId={tenant} businessName={businessName}
        periodCounts={!savedOnly&&config.bookingApiOrigin?currentPeriodCounts:undefined} periodCountsStatus={periodCountsStatus}
        refreshPeriodCounts={config.bookingApiOrigin?refreshPeriodCounts:undefined} analyticsHref="/analytics"/>:
      <ConnectedOverview bookings={drafts} services={services} loading={busy} readFailures={readFailures} periodCounts={!savedOnly&&config.bookingApiOrigin?currentPeriodCounts:undefined} onRefresh={()=>void load(tenant)}/>}{attentionEnabled&&<ConnectedPaymentAttention client={client} tenantId={tenant} role={role} acknowledgmentEnabled={attentionAcknowledgmentEnabled}/>}</>} settings={operatingSettings&&!setupRoute? <OperatingSettingsPage productionOwner={!!production} returnJourney={returnJourney} paymentsAvailable={paymentsAvailable} key={tenant+":"+client.authContextRevision()+":"+location.pathname} client={client} tenantId={tenant} role={role} onIdentityVerified={()=>refreshIdentity(value=>value+1)}/>:<ConnectedSettings paymentsAvailable={paymentsAvailable} nested={operatingSettings} client={client} tenantId={tenant} role={role} setupAvailable={staging&&!!config.bookingApiOrigin} setupControls={setupRoute&&role==='BUSINESS_OWNER'?setupPanel:undefined}/>} bookings={bookingList} bookingDetail={bookingDetail} services={serviceList()} inventory={inventoryEnabled?<ConnectedRouteLoader title="Services & Resources" load={loadInventory} reloadPage={reloadRoute} key={tenant+":"+client.authContextRevision()} pageProps={{client:client.settings,tenantId:tenant,role,journeyEnabled,calendarEnabled,mediaEnabled,journeyEdits,legacy:serviceList}}/>:undefined} embed={staging&&config.bookingApiOrigin?(role!=='BUSINESS_OWNER'?<section><p role="alert">Only a business owner can publish a staging paid form.</p></section>:<>{readFailures.services&&<p role="status">The service catalog could not be verified. Refresh to try again.</p>}<ConnectedBookingFormLoader inventoryEnabled={inventoryEnabled} journeyEnabled={journeyEnabled} mediaEnabled={mediaEnabled} key={tenant} client={client} tenantId={tenant} role={role} services={services} staging={staging} customerFieldPublicationAvailable={staging&&publicationFlags.customerFields==='true'} conditionalPublicationAvailable={staging&&publicationFlags.conditionalCustomerFields==='true'} catalogLoading={busy||readFailures.services}/></>):undefined} />}</>}
  {client&&assistantAccess.available&&<AssistantDestinations.Provider value={{operationsEnabled,inventoryEnabled,journeyEnabled,calendarEnabled,operatingSettings}}><AssistantPictures.Provider value={pictures}>
    <AssistantDock key={tenant+':'+authRevision} tenant={tenant} actor={client.businessImportActor?.()} assistant={client.assistant} access={assistantAccess}
      reloadPage={()=>{setPageSerial(serial=>serial+1);void load(tenant);}}/>
  </AssistantPictures.Provider></AssistantDestinations.Provider>}
  {signedIn&&reloadNotice&&<p role="status">{reloadNotice}</p>}
  {signedIn && error && <p role="alert">{error}</p>}
  {signedIn&&resumeUnavailable&&<p role="status">This browser will require sign-in again after a refresh.</p>}
 </PortalShell></ArrangementAssistant.Provider></ServiceDraftContext.Provider>;
}
