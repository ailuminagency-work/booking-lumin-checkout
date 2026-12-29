import {randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import {SaveOwnerOperation} from '@lumin/contracts';
import type {BookingCommand,BookingState} from '@lumin/workflow';
import {RuntimeProblem} from './runtime-configuration';

type Lead=Extract<SaveOwnerOperation,{action:'createLead'}>;
// Both callers verify the service and tenant under their own authority.
// Never pass a guest an owner credential or an owner operations response.
export async function insertLead(c:PoolClient,tenantId:string,input:Lead):Promise<string>{
  const created=await c.query(`insert into lumin.owner_leads(tenant_id,name,email,phone,service_id,requested_date,notes)
    values($1,$2,lower($3),$4,$5,$6,$7) returning id`,[tenantId,input.name,input.email,input.phone,
    input.serviceId,input.requestedDate,input.notes]);
  return created.rows[0].id;
}

export async function saveInquiry(c:PoolClient,state:BookingState,command:Extract<BookingCommand,{action:'inquire'}>){
  const {contract,versionId}=state.website;
  if(!contract.inquiryOnly||versionId!==command.versionId)throw new RuntimeProblem('JOURNEY_UPDATED');
  if(state.phase!=='CONFIGURE'||state.inquiryReceipt||state.quote||state.hold)throw new RuntimeProblem('BOOKING_CONFLICT');
  const {details:d}=command;
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:contract.timezone}).format(new Date(state.now));
  if(d.requestedDate&&d.requestedDate<today)throw new RuntimeProblem('INVALID_CUSTOMER','requestedDate');
  const receipt='INQ-'+randomBytes(8).toString('hex').toUpperCase();
  const notes=[
    'Website quote request '+receipt+' · Journey '+versionId,
    d.endDate&&'Through '+d.endDate,d.guests&&'Guests '+d.guests,
    d.budget&&'Budget '+contract.currency+' '+d.budget,
    d.accommodation&&'Accommodation '+d.accommodation,d.attractions&&'Activities '+d.attractions,
    'Customer request '+d.details,
  ].filter(Boolean).join(' · ');
  const lead=SaveOwnerOperation.safeParse({action:'createLead',idempotencyKey:command.idempotencyKey,
    name:d.name,email:d.email,serviceId:contract.serviceId,requestedDate:d.requestedDate,notes});
  if(!lead.success||lead.data.action!=='createLead')throw new RuntimeProblem('INVALID_CUSTOMER');
  await insertLead(c,contract.tenantId,lead.data);
  return receipt;
}
