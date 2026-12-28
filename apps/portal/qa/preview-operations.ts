// Opt-in visual fixture only. One snapshot drives the calendar, register and detail links.
import {OwnerCalendar,OwnerOperations} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {id,previewClient,readOnly,scope} from './connected-preview-data';

const now=new Date().toISOString();
const today=now.slice(0,10);
const start=today+'T10:00:00.000Z',end=today+'T11:00:00.000Z';
const past=now>=end;
const guest={name:'Sample guest',email:'guest.reservations+harbor-suite@example.test',phone:null};
const photo=id(5);
async function cover(){
  const {default:src}=await import('../../checkout/src/assets/services/cleaning.jpg?inline');
  return src.slice('data:image/jpeg;base64,'.length);
}

async function records(tenant:string){
  const {services,currency}=await previewClient.settings.inventory(tenant);
  const service=services[0]!;
  const total={amount:service.price,currency},zero={amount:0,currency};
  return OwnerOperations.parse({tenantId:tenant,timezone:'UTC',now,receipt:null,
    services:services.map(({id,name,active})=>({id,name,active,website:null})),
    customers:[{id:id(6),...guest}],
    leads:[{id:id(7),name:'Sample inquiry',email:'inquiry@example.test',phone:null,revision:0,state:'NEW',createdAt:now,
      serviceId:service.id,requestedDate:null,notes:'Is linen service included?',bookingId:null,customerId:null}],
    bookings:[{id:id(8),reference:'Sample 001',revision:1,state:past?'completed':'confirmed',phase:past?'COMPLETED':now>=start?'IN_SERVICE':'UPCOMING',
      actions:[],customerId:id(6),customer:guest,serviceId:service.id,serviceName:service.name,mode:service.mode,start,end,
      location:'Harbor suite',resourceId:null,resourceName:null,category:null,quantity:1,answers:[{label:'Cleaning level',value:'Standard'}],
      pricing:{lines:[{code:'service',label:service.name,amount:total}],subtotal:total,total,tax:zero,deposit:zero},
      paymentState:'succeeded',provider:'mock',paid:service.price,paymentId:id(9),quoteId:id(10),versionId:id(11),
      pickupAt:null,returnAt:null,startOdometer:null,endOdometer:null,odometer:null,maintenanceAt:null,maintenanceDue:false,
      turnaroundUntil:null,periods:1,periodMinutes:null,maxPeriods:1,history:[{action:'confirmed',at:today+'T00:00:00.000Z',note:null},
        ...(past?[{action:'completed',at:end,note:null}]:[])]}],
  });
}

const settings={
  ...previewClient.settings,
  readOwnerOperations:records,saveOwnerOperation:readOnly,previewOwnerMove:readOnly,
  async calendar(tenant,date,days){
    const calendar=await previewClient.settings.calendar(tenant,date??today,days);
    const first=Date.parse(calendar.date);
    const inView=Date.parse(start)>=first&&Date.parse(start)<first+calendar.days*86400000;
    const booking=(await records(tenant)).bookings[0]!;
    return OwnerCalendar.parse({...calendar,now,events:inView?[{id:booking.id,bookingId:booking.id,kind:booking.state,
      start,end,serviceId:booking.serviceId,resourceId:null,quantity:1,label:booking.serviceName}]:[]});
  },
  async media(tenant){
    const {services}=await previewClient.settings.inventory(tenant);
    return {tenantId:tenant,assets:[{id:photo,tenantId:tenant,kind:'image',mimeType:'image/jpeg',bytes:atob(await cover()).length,
      altText:'Sample cleaning service',storageKey:'sample/cleaning.jpg',createdAt:now,updatedAt:now}],
      covers:[{assetId:photo,serviceId:services[0]!.id}]};
  },
  async mediaContent(tenant,assetId){
    scope(tenant);
    if(assetId!==photo)throw new SettingsError('unsupported');
    return {tenantId:tenant,assetId,mimeType:'image/jpeg',contentBase64:await cover()};
  },
} satisfies RuntimeClient['settings'];

export const operationsClient={...previewClient,settings};
