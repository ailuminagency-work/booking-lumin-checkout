// Base44 visual QA only. No auth, network, real tenant IDs, or persistence.
import {OwnerCalendar,OwnerInventory,type InventoryService} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {compileJourney,inspectJourney,type OwnerJourney} from '@lumin/workflow';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN} from '../src/connected/stagingCheckoutOrigin';

export const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const previewTenant=id(1), previewService=id(2);
const base:InventoryService={
  id:previewService,name:'Harbor guest suite',description:'Guest-suite cleaning, with configurable options and extras.',
  active:true,price:6500,taxRateBp:0,durationMinutes:60,capacity:1,mode:'TIME_SLOT_SERVICE',
  turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,rental:null,detailing:null,
  addons:[{id:'windows',name:'Interior windows',price:1000}],
  questions:[{id:'cleaning_level',prompt:'Cleaning level',kind:'single_choice',required:true,
    choices:[{id:'standard',label:'Standard',priceDelta:0},{id:'deep',label:'Deep clean',priceDelta:2000}],
    unitPrice:0,minQty:0,maxQty:1}],
};
const rows=OwnerInventory.parse({
  tenantId:previewTenant,businessType:'HOUSEKEEPING',currency:'USD',revision:1,lastMutationId:id(4),
  lastObjectId:previewService,locations:[],categories:[],resources:[],
  services:[base,{...base,id:id(3),name:'Move-out cleaning',description:'A longer service for vacant rooms.',price:14500,durationMinutes:120,addons:[],questions:[]}],
});
export function scope(tenant:string){
  if(tenant!==previewTenant)throw new SettingsError('forbidden');
}
function selected(tenant:string,serviceId:string){
  scope(tenant);
  const service=rows.services.find(s=>s.id===serviceId);
  if(!service)throw new SettingsError('unsupported');
  return service;
}
export const readOnly=async():Promise<never>=>{throw new SettingsError('unsupported');};
function snapshot(date:string|null=null,days:1|7=1){
  const now=new Date().toISOString();
  return OwnerCalendar.parse({tenantId:previewTenant,timezone:'UTC',revision:0,lastMutationId:null,
    date:date??now.slice(0,10),days,now,defaults:null,events:[],blocks:[],inventory:rows,
    schedules:[{scope:'business',targetId:null,windows:[1,2,3,4,5].map(weekday=>({weekday,startMinute:540,endMinute:1020})),special:[],policy:null},
      ...rows.services.map(s=>({scope:'service',targetId:s.id,windows:[],special:[],
        policy:{leadTimeMinutes:30,horizonDays:30,slotIntervalMinutes:30,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}}))]});
}
type Settings=RuntimeClient['settings'];
// Real editors accept only this local read adapter. Every connected write is
// deliberately refused; the preview cannot create a booking or publication.
const settings={
  inventory:async(tenant:string)=>{scope(tenant);return structuredClone(rows);},
  journey:async(tenant:string,serviceId:string):Promise<OwnerJourney>=>{
    selected(tenant,serviceId);
    return {tenantId:previewTenant,serviceId,timezone:'UTC',inventoryRevision:rows.revision,calendarRevision:0,revision:0,
      checkoutOrigin:RAILWAY_STAGING_CHECKOUT_ORIGIN,lastMutationId:null,draft:null,versions:[],activeVersionId:null,
      installationId:null,issues:[],publishedIssues:[]};
  },
  calendar:async(tenant:string,date:string|null=null,days:1|7=1)=>{scope(tenant);return snapshot(date,days);},
  media:async(tenant:string)=>{scope(tenant);return {tenantId:previewTenant,assets:[],covers:[]};},
  validateJourney:async(tenant,document)=>{
    selected(tenant,document.serviceId);
    const calendar=snapshot(),issues=inspectJourney(calendar,document);
    return {tenantId:previewTenant,serviceId:document.serviceId,issues,contract:issues.length?null:compileJourney(calendar,document)};
  },
  saveInventory:readOnly,saveCalendar:readOnly,saveJourney:readOnly,saveMedia:readOnly,
  mediaContent:readOnly,checkCalendar:readOnly,
} satisfies Pick<Settings,'inventory'|'journey'|'calendar'|'media'|'validateJourney'|'saveInventory'|'saveCalendar'|'saveJourney'|'saveMedia'|'mediaContent'|'checkCalendar'>;

const bookingAppearance:RuntimeClient['bookingAppearance']=async(tenant,write)=>{
  scope(tenant);
  if(write)return readOnly();
  return {design:null,revision:0,themes:[]};
};
// The studio needs only appearance, auth revision and settings reads. The
// tests below prove this adapter never acquires a real RuntimeClient or auth.
export const previewClient={settings,bookingAppearance,authContextRevision:()=>0} as unknown as RuntimeClient;
