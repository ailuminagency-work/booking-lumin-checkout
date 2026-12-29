import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {OwnerCalendar} from '@lumin/contracts';
import {
  JourneyDocument,JourneySession,JourneySessionRequest,JourneyValidation,OwnerJourney,SaveJourney,
  compileJourney,defaultJourney,inspectJourney,inspectJourneyStructure,journeyWorkflow,matchesJourney,
  type JourneyContract,type OwnerJourneyApi,
} from '@lumin/workflow';
import {readCalendarSnapshot} from './owner-calendar';
import {readInventoryState} from './owner-inventory';
import {FlowError} from './repository';

export type {OwnerJourneyApi} from '@lumin/workflow';
const id=z.string().guid().transform(value=>value.toLowerCase());
const scope=z.tuple([id,id,id]);
const origin=z.string().refine(value=>URL.canParse(value)&&new URL(value).origin===value&&
  !new URL(value).hostname.endsWith('.localhost')&&
  /^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:[1-9][0-9]{0,4})?$/.test(value));
const tokenDigest=(value:string)=>createHash('sha256').update(value).digest('hex');

function offering(calendar:OwnerCalendar,serviceId:string){
  const service=calendar.inventory.services.find(s=>s.id===serviceId);
  if(!service||service.mode==='RESERVATION_GROUP')throw new FlowError('NOT_AVAILABLE');
  return service;
}

function validate(calendar:OwnerCalendar,document:JourneyDocument):JourneyValidation{
  const {serviceId}=document;
  offering(calendar,serviceId);
  const issues=inspectJourney(calendar,document);
  return JourneyValidation.parse({tenantId:calendar.tenantId,serviceId,issues,
    contract:issues.length?null:compileJourney(calendar,document)});
}

export function publishedIssues(calendar:OwnerCalendar,document:JourneyDocument,stored:JourneyContract){
  const result=validate(calendar,document);
  if(!result.contract)return result.issues;
  // SQL separately checks the complete scoped binding including prices.
  // The immutable public version retains its original global revision stamps.
  const {inventoryRevision,calendarRevision}=stored;
  return equal({...result.contract,inventoryRevision,calendarRevision},stored)?[]:[bindingChanged];
}
const bindingChanged='The catalog or calendar changed. Review and publish again.';

// Compare the independently stored workflow to the editable source and each
// immutable contract. Never pass raw PostgreSQL envelopes to a caller.
function reconcile(raw:unknown,calendar:OwnerCalendar,serviceId:string,checkoutOrigin:string):OwnerJourney{
  const record=z.object({
    config:z.unknown(),versions:z.array(z.object({config:z.unknown(),currentBinding:z.boolean()}).passthrough()),
  }).passthrough().parse(raw);
  const {config,versions,...base}=record;
  const state=OwnerJourney.parse({...base,timezone:calendar.timezone,
    versions:versions.map(({config:_,currentBinding:__,...version})=>version),
    issues:[],publishedIssues:[]});
  if(state.tenantId!==calendar.tenantId||state.serviceId!==serviceId||state.checkoutOrigin!==checkoutOrigin||
    state.inventoryRevision!==calendar.inventory.revision||state.calendarRevision!==calendar.revision||
    (state.revision===0)!==(state.draft===null)||!equal(config,state.draft?journeyWorkflow(state.draft):null))
    throw new FlowError('INTERNAL_ERROR');
  for(const [index,version] of state.versions.entries()){
    if(!equal(version.contract.workflow,versions[index]!.config)||
      !equal(version.contract.workflow,journeyWorkflow(version.document))||
      (index>0&&version.revision>=state.versions[index-1]!.revision))throw new FlowError('INTERNAL_ERROR');
  }
  const draft=state.draft??defaultJourney(offering(calendar,serviceId));
  const active=state.versions.find(v=>v.versionId===state.activeVersionId);
  state.issues=inspectJourney(calendar,draft);
  state.publishedIssues=!active?[]:versions[state.versions.indexOf(active)]!.currentBinding?
    publishedIssues(calendar,active.document,active.contract):[bindingChanged];
  return state;
}

function verifyMutation(before:OwnerJourney,after:OwnerJourney,request:SaveJourney,replay:boolean){
  const current=after.versions.find(v=>v.versionId===after.activeVersionId);
  if(after.lastMutationId!==request.idempotencyKey||after.revision!==request.revision+1||
    (before.installationId&&after.installationId!==before.installationId)||
    !equal(after.draft,request.action==='save'?request.document:before.draft)||
    !equal(after.versions.slice(!replay&&request.action==='publish'?1:0),before.versions)||
    (request.action==='save'&&after.activeVersionId!==before.activeVersionId)||
    (request.action==='rollback'&&after.activeVersionId!==request.versionId)||
    (request.action==='publish'&&(!current||current.revision!==after.revision||!equal(current.document,before.draft)))||
    (request.action!=='save'&&after.publishedIssues.length))throw new FlowError('INTERNAL_ERROR');
}

// Website loads must validate the same publication without committing an
// intermediate checkout session if the website binding changes during the read.
export function prepareJourneySession(checkoutOrigin:string,source:string,installationId:string,supplied:string|null){
  if(source!==checkoutOrigin)throw new FlowError('FORBIDDEN');
  const params=JourneySessionRequest.safeParse({installationId,token:supplied});
  if(!params.success)throw new FlowError('INVALID_REQUEST');
  const token=supplied??randomBytes(32).toString('hex');
  return async(client:PoolClient)=>{
    const result=await client.query(
      'select public.owner_journey_session($1::uuid,$2::text,$3::text,$4::boolean) as state',
      [params.data.installationId,source,tokenDigest(token),supplied===null]);
    const {calendar,document,...publicState}=result.rows[0].state;
    const session=JourneySession.parse({...publicState,token});
    const saved=JourneyDocument.parse(document);
    if(session.installationId!==params.data.installationId||!matchesJourney(saved,session.contract)||
      !equal(session.contract.workflow,journeyWorkflow(saved)))throw new FlowError('INTERNAL_ERROR');
    if(supplied===null){
      const inventory=readInventoryState(calendar.inventory,session.contract.tenantId);
      const current=OwnerCalendar.parse({...calendar,inventory});
      if(publishedIssues(current,saved,session.contract).length)throw new FlowError('CONFLICT');
    }
    return session;
  };
}

export function createOwnerJourneyApi(pool:Pool,checkoutOrigin:string):OwnerJourneyApi{
  if(!origin.safeParse(checkoutOrigin).success)throw new FlowError('INVALID_REQUEST');
  async function transaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
    for(let attempt=0;;attempt++){
      const client=await pool.connect();
      let broken=false;
      try{
        await client.query('begin isolation level read committed');
        await client.query("set local statement_timeout='5s'");
        await client.query("set local lock_timeout='3s'");
        await client.query('set local role service_role');
        const state=await work(client);
        await client.query('commit');
        return state;
      }catch(error){
        try{await client.query('rollback');}catch{broken=true;}
        if(error instanceof FlowError)throw error;
        const code=(error as {code?:string})?.code;
        if(!broken&&!attempt&&(code==='55P03'||code==='40P01'))continue;
        throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
          ['22023','22003','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
          ['23505','40001','23P01'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
      }finally{client.release(broken);}
    }
  }

  async function owner(actor:string,tenant:string,service:string,request?:SaveJourney){
    const input=scope.safeParse([actor,tenant,service]);
    if(!input.success)throw new FlowError('INVALID_REQUEST');
    const [user,tenantId,serviceId]=input.data;
    return transaction(async client=>{
      const calendar=await readCalendarSnapshot(client,user,tenantId,null,1);
      offering(calendar,serviceId);
      async function load(write?:SaveJourney,projection?:unknown){
        const result=await client.query(
          'select public.owner_journey($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::jsonb) as state',
          [user,tenantId,serviceId,checkoutOrigin,write?JSON.stringify(write):null,projection?JSON.stringify(projection):null]);
        return reconcile(result.rows[0]?.state,calendar,serviceId,checkoutOrigin);
      }
      const before=await load();
      if(!request)return before;
      const replay=before.lastMutationId===request.idempotencyKey;
      if(before.revision!==request.revision+(replay?1:0)||before.inventoryRevision!==request.inventoryRevision||
        before.calendarRevision!==request.calendarRevision)throw new FlowError('CONFLICT');
      let projection:unknown=null;
      // A replay is still sent to SQL. It checks actor, key, payload digest
      // and exact latest revision before returning the original readback.
      if(!replay){
        switch(request.action){
          case 'save':
            if(inspectJourneyStructure(calendar,request.document).length)throw new FlowError('INVALID_REQUEST');
            projection=journeyWorkflow(request.document);
            break;
          case 'publish':{
            if(!before.draft||before.issues.length||
              (!before.publishedIssues.length&&before.versions.some(version=>
                version.versionId===before.activeVersionId&&equal(version.document,before.draft))))
              throw new FlowError('CONFLICT');
            // Location names can change in Settings without advancing the
            // catalog or calendar. Check the exact facts shown for approval.
            const contract=compileJourney(calendar,before.draft);
            const pickup=contract.steps.find(step=>step.kind==='pickup_location')?.choices[0];
            if(request.reviewedTimezone!==undefined&&request.reviewedTimezone!==contract.timezone)
              throw new FlowError('CONFLICT');
            if(contract.mode==='DATE_RANGE_RESOURCE'?
              !pickup||request.reviewedPickup?.id!==pickup.id||request.reviewedPickup.name!==pickup.label:
              request.reviewedPickup!==undefined)throw new FlowError('CONFLICT');
            projection=contract;
            break;
          }
          case 'rollback':{
            const target=before.versions.find(version=>version.versionId===request.versionId);
            if(!target||before.activeVersionId===target.versionId||
              publishedIssues(calendar,target.document,target.contract).length)throw new FlowError('CONFLICT');
            projection=target.contract;
            break;
          }
        }
      }
      const after=await load(request,projection);
      verifyMutation(before,after,request,replay);
      return after;
    });
  }

  return {
    read:(actor,tenant,serviceId)=>owner(actor,tenant,serviceId),
    write:async(actor,tenant,input)=>{
      const request=SaveJourney.safeParse(input);
      if(!request.success)throw new FlowError('INVALID_REQUEST');
      return owner(actor,tenant,request.data.serviceId,request.data);
    },
    validate:async(actor,tenant,input)=>{
      const document=JourneyDocument.safeParse(input);
      if(!document.success)throw new FlowError('INVALID_REQUEST');
      return transaction(async client=>validate(await readCalendarSnapshot(client,actor,tenant,null,1),document.data));
    },
    session:async(source,installationId,supplied)=>
      transaction(prepareJourneySession(checkoutOrigin,source,installationId,supplied)),
  };
}
