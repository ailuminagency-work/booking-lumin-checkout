import {createHash,randomUUID} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {
  RentalConfig,RentalReferenceAvailability,RentalReferenceHoldInput,RentalReferenceHoldStatus,
  RentalReferenceId,RentalReferenceInterval,RentalReferenceOffer,RentalReferenceToken,Selection,rentalReferenceAttemptBinding,
} from '@lumin/contracts';
import {FlowError,readAvailabilitySlots} from './repository';

const prefix='/api/public/rental-hold-installations/';
const Scope=z.object({
  tenantId:RentalReferenceId,versionId:RentalReferenceId,serviceId:RentalReferenceId,resourceId:RentalReferenceId,
  serviceName:z.string(),vehicleName:z.string(),rental:RentalConfig.strict(),
}).strict();
type Scope=z.infer<typeof Scope>;
const StoredAttempt=z.object({request_hash:z.string(),outcome:z.enum(['held','unavailable'])}).strict();
const StoredHold=z.object({
  reference:z.string(),start:z.date(),end:z.date(),expires_at:z.date(),
  status:z.enum(['unverified','held','expired','ended']),
}).strict();
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const noBody=(req:IncomingMessage)=>req.headers['transfer-encoding']===undefined&&
  (req.headers['content-length']===undefined||req.headers['content-length']==='0');

export const isRentalHoldReferencePath=(pathname:string)=>pathname.startsWith(prefix);
export const rentalHoldReferenceEnabled=(env:Record<string,string|undefined>)=>
  env.BOOKING_LUMIN_ENV==='staging'&&env.BOOKING_LUMIN_RENTAL_HOLD_REFERENCE==='1';

function mapError(cause:unknown){
  if(cause instanceof FlowError)return cause;
  switch((cause as {code?:string}|undefined)?.code){
    case '42501':return new FlowError('FORBIDDEN');
    case '0A000':
    case '42883':return new FlowError('UNSUPPORTED_CONFIG');
    case '22023':return new FlowError('INVALID_REQUEST');
    case '40001':
    case '40P01':
    case '55P03':
    case '57014':
    case '23505':return new FlowError('CONFLICT');
    default:return new FlowError('INTERNAL_ERROR');
  }
}

export function createRentalHoldReference(pool:Pool,approvedOrigins:readonly string[]){
  async function transaction<T>(installationId:string,origin:string,write:boolean,
    operation:(client:PoolClient,scope:Scope,offer:RentalReferenceOffer)=>Promise<T>){
    if(!approvedOrigins.includes(origin))throw new FlowError('FORBIDDEN');
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query(write?'begin':'begin isolation level repeatable read');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const {rows:[record]}=await client.query('select public.read_rental_hold_reference_scope($1::uuid,$2::text,$3::boolean) scope',[installationId,origin,write]);
      if(record?.scope===null)throw new FlowError('NOT_AVAILABLE');
      const scope=Scope.safeParse(record?.scope);
      if(!scope.success)throw new FlowError('UNSUPPORTED_CONFIG');
      const {periodMinutes,minPeriods,maxPeriods}=scope.data.rental;
      const offer=RentalReferenceOffer.safeParse({
        schemaVersion:1,installationId,versionId:scope.data.versionId,timezone:'UTC',
        serviceName:scope.data.serviceName,vehicleName:scope.data.vehicleName,periodMinutes,minPeriods,maxPeriods,
      });
      if(!offer.success||scope.data.rental.pricePerPeriod<=0||scope.data.rental.depositAmount<0)throw new FlowError('UNSUPPORTED_CONFIG');
      const result=await operation(client,scope.data,offer.data);
      await client.query('commit');
      return result;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      throw mapError(error);
    }finally{client.release(broken);}
  }

  async function availablePeriods(client:PoolClient,scope:Scope,offer:RentalReferenceOffer,interval:RentalReferenceInterval){
    const {start,end}=interval;
    const duration=(Date.parse(end)-Date.parse(start))/60000;
    const periods=duration/offer.periodMinutes;
    if(!Number.isInteger(periods)||periods<offer.minPeriods||periods>offer.maxPeriods)return null;
    // Use database time and exact persisted half-open comparisons for vehicle occupancy.
    const {rows:[state]}=await client.query(
      'select clock_timestamp() as now, $3::timestamptz > clock_timestamp()+interval \'5 minutes\' as future, not exists '+
      "(select 1 from public.resource_reservations where tenant_id=$1::uuid and resource_id=$2::uuid and slot_start<$4::timestamptz "+
      "and slot_end>$3::timestamptz and (status='consumed' or (status='held' and expires_at>clock_timestamp()))) as free",
      [scope.tenantId,scope.resourceId,start,end],
    );
    if(!state?.future||!state.free)return null;
    const now=(state.now as Date).toISOString();
    const slots=await readAvailabilitySlots(client,scope.tenantId,scope.serviceId,
      {timezone:offer.timezone,duration_minutes:duration},start,start,()=>now);
    return slots.slots.some(slot=>slot.start===start&&slot.end===end)?periods:null;
  }

  async function readHeld(client:PoolClient,scope:Scope,installationId:string,origin:string,attemptHash:string){
    const {rows:[stored]}=await client.query(
      'select b.reference,b.slot_start as start,b.slot_end as end,a.expires_at, '+
      "case when b.state<>'draft' or b.payment_id is not null or rr.expires_at is distinct from a.expires_at then 'unverified' "+
      "when rr.status='held' and rr.expires_at>clock_timestamp() then 'held' "+
      "when rr.status='expired' or (rr.status='held' and rr.expires_at<=clock_timestamp()) then 'expired' else 'ended' end status "+
      'from public.rental_hold_reference_attempts a join public.bookings b on b.id=a.booking_id and b.tenant_id=$4::uuid '+
      'join public.resource_reservations rr on rr.id=a.reservation_id and rr.booking_id=b.id and rr.tenant_id=b.tenant_id '+
      "and rr.resource_id=$5::uuid and rr.slot_start=b.slot_start and rr.slot_end=b.slot_end and rr.quantity=1 and b.selection->>'serviceId'=$6 "+
      'where a.installation_id=$1::uuid and a.origin=$2 and a.attempt_hash=$3',
      [installationId,origin,attemptHash,scope.tenantId,scope.resourceId,scope.serviceId],
    );
    return stored===undefined?null:StoredHold.parse(stored);
  }

  async function readAttempt(client:PoolClient,installationId:string,origin:string,attemptHash:string){
    const {rows:[stored]}=await client.query(
      'select outcome,request_hash from public.rental_hold_reference_attempts where installation_id=$1::uuid and origin=$2 and attempt_hash=$3',
      [installationId,origin,attemptHash],
    );
    return stored===undefined?null:StoredAttempt.parse(stored);
  }

  function receipt(offer:RentalReferenceOffer,stored:z.infer<typeof StoredHold>|null,outcome?:'held'|'unavailable'){
    const binding={schemaVersion:1,installationId:offer.installationId,versionId:offer.versionId};
    if(outcome==='unavailable')return RentalReferenceHoldStatus.parse({...binding,status:'unavailable'});
    if(!stored||stored.status==='unverified')return RentalReferenceHoldStatus.parse({...binding,status:'unverified'});
    return RentalReferenceHoldStatus.parse({...binding,status:stored.status,reference:stored.reference,
      expiresAt:stored.expires_at.toISOString(),interval:{start:stored.start.toISOString(),end:stored.end.toISOString()}});
  }

  return {
    offer:(installationId:string,origin:string)=>transaction(installationId,origin,false,async(_client,_scope,offer)=>offer),
    availability:(installationId:string,origin:string,interval:RentalReferenceInterval)=>
      transaction(installationId,origin,false,async(client,scope,offer)=>RentalReferenceAvailability.parse({
        schemaVersion:1,installationId,versionId:offer.versionId,interval,
        status:await availablePeriods(client,scope,offer,interval)===null?'unavailable':'available',
      })),
    read:(installationId:string,origin:string,token:string)=>
      transaction(installationId,origin,false,async(client,scope,offer)=>{
        const attemptHash=hash(token);
        const prior=await readAttempt(client,installationId,origin,attemptHash);
        return receipt(offer,prior?.outcome==='held'?await readHeld(client,scope,installationId,origin,attemptHash):null,prior?.outcome);
      }),
    hold:(installationId:string,origin:string,token:string,input:RentalReferenceHoldInput)=>
      transaction(installationId,origin,true,async(client,scope,offer)=>{
        const attemptHash=hash(token),requestHash=hash(rentalReferenceAttemptBinding(token,input));
        await client.query('select pg_advisory_xact_lock(hashtextextended($1::text,0))',
          ['lumin:rental-reference:'+installationId+':'+origin+':'+attemptHash]);
        const prior=await readAttempt(client,installationId,origin,attemptHash);
        if(prior){
          if(prior.request_hash!==requestHash)throw new FlowError('CONFLICT');
          return receipt(offer,prior.outcome==='held'?await readHeld(client,scope,installationId,origin,attemptHash):null,prior.outcome);
        }
        async function unavailable(){
          await client.query(
            "insert into public.rental_hold_reference_attempts(installation_id,origin,attempt_hash,request_hash,outcome) values($1::uuid,$2,$3,$4,'unavailable')",
            [installationId,origin,attemptHash,requestHash],
          );
          return receipt(offer,null,'unavailable');
        }
        const periods=await availablePeriods(client,scope,offer,input.interval);
        if(periods===null)return unavailable();
        await client.query('savepoint rental_draft');
        const {start,end}=input.interval;
        const selection=Selection.parse({serviceId:scope.serviceId,rentalPeriods:periods});
        const {rows:[draft]}=await client.query(
          'select * from public.create_booking_draft($1::uuid,$2::text,$3::jsonb,$4::timestamptz,$5::timestamptz,$6::jsonb)',
          [scope.tenantId,'rental-hold-reference:'+randomUUID(),JSON.stringify(selection),start,end,JSON.stringify(input.customer)],
        );
        const bookingId=RentalReferenceId.parse(draft?.booking_id);
        const {rows:[hold]}=await client.query(
          "select * from public.reserve_resource($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz,$5::uuid,interval '5 minutes')",
          [scope.tenantId,scope.resourceId,start,end,bookingId],
        );
        if(hold?.result==='NO_CAPACITY'){
          await client.query('rollback to savepoint rental_draft');
          return unavailable();
        }
        if(hold?.result!=='GRANTED'||hold.reservation_status!=='held')throw new FlowError('INTERNAL_ERROR');
        const reservationId=RentalReferenceId.parse(hold.reservation_id);
        const inserted=await client.query(
          'insert into public.rental_hold_reference_attempts(installation_id,origin,attempt_hash,request_hash,booking_id,reservation_id,expires_at) '+
          'select $1::uuid,$2,$3,$4,$5::uuid,id,expires_at from public.resource_reservations where id=$6::uuid and booking_id=$5::uuid '+
          "and tenant_id=$7::uuid and resource_id=$8::uuid and status='held' and quantity=1 and slot_start=$9::timestamptz and slot_end=$10::timestamptz "+
          'and expires_at>clock_timestamp() and expires_at<=slot_start',
          [installationId,origin,attemptHash,requestHash,bookingId,reservationId,scope.tenantId,scope.resourceId,start,end],
        );
        if(inserted.rowCount!==1)throw new FlowError('CONFLICT');
        const result=receipt(offer,await readHeld(client,scope,installationId,origin,attemptHash));
        if(result.status!=='held')throw new FlowError('CONFLICT');
        return result;
      }),
  };
}
export type RentalHoldReferenceApi=ReturnType<typeof createRentalHoldReference>;

export async function handleRentalHoldReference(
  api:RentalHoldReferenceApi|undefined,req:IncomingMessage,url:URL,origin:string,
  bearer:()=>string,readBody:()=>Promise<unknown>,
){
  if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
  const route=/^([^/]+)\/(offer|availability|hold)$/.exec(url.pathname.slice(prefix.length));
  if(!route)throw new FlowError('NOT_AVAILABLE');
  const installationId=RentalReferenceId.parse(route[1]),action=route[2];
  if(action==='availability'&&req.method==='GET'&&noBody(req)){
    if([...url.searchParams.keys()].length!==2||url.searchParams.getAll('start').length!==1||
      url.searchParams.getAll('end').length!==1)throw new FlowError('INVALID_REQUEST');
    return api.availability(installationId,origin,RentalReferenceInterval.parse({start:url.searchParams.get('start'),end:url.searchParams.get('end')}));
  }
  if(req.url?.includes('?'))throw new FlowError('INVALID_REQUEST');
  if(action==='offer'&&req.method==='GET'&&noBody(req))return api.offer(installationId,origin);
  if(action!=='hold'||(req.method!=='GET'&&req.method!=='POST'))throw new FlowError('NOT_AVAILABLE');
  const token=RentalReferenceToken.safeParse(bearer());
  if(!token.success)throw new FlowError('UNAUTHENTICATED');
  if(req.method==='POST')return api.hold(installationId,origin,token.data,RentalReferenceHoldInput.parse(await readBody()));
  if(!noBody(req))throw new FlowError('INVALID_REQUEST');
  return api.read(installationId,origin,token.data);
}
