import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {createMockCalendarProvider,createMockNotificationProvider,createMockPaymentConnectionProvider} from '@lumin/adapters';
import {deriveCodeChallenge} from '@lumin/integrations';
import {
  derivePaymentConnectionHealth, PaymentConnectionSnapshot, PaymentConnectionStatus, PaymentConnectionReason,
  ProviderKey, ProviderSettingsRequest, ProviderSettingsState, providerTestCapabilities, TenantId,
  type ProviderSettingsItem, type ProviderSettingsStatus,
} from '@lumin/contracts';
import {FlowError} from './repository';

export interface ProviderSettingsApi {
  read(actor:string,tenant:string):Promise<ProviderSettingsState>;
  write(actor:string,tenant:string,request:ProviderSettingsRequest):Promise<ProviderSettingsState>;
}

type Fault='revoked'|'timeout'|'malformed'|'wrong_account'|'degraded';
type Observation={
  status:'CONNECTED'|'DEGRADED'|'ACTION_REQUIRED'|'UNKNOWN';
  account:string|null;
  facts:PaymentConnectionSnapshot|null;
};
const inconclusive:Observation={status:'UNKNOWN',account:null,facts:null};
const accountRef=z.string().regex(/^acct_mock_[0-9a-f]{24}$/);
const newAccount=()=> 'acct_mock_'+randomBytes(12).toString('hex');
const sha256=(state:string)=> createHash('sha256').update(state).digest('hex');
const matches=(actual:string,expected:string|null)=>!!expected&&actual.length===expected.length
  &&timingSafeEqual(Buffer.from(actual),Buffer.from(expected));

function paymentStatus(facts:Parameters<typeof derivePaymentConnectionHealth>[0]):Observation['status']{
  const health=derivePaymentConnectionHealth(facts);
  return health==='chargeable'?'CONNECTED':health==='degraded'?'DEGRADED':'ACTION_REQUIRED';
}

// Probes use only ephemeral, local test adapters. No destination, credentials,
// merchant identifier, confirmation or health verdict is accepted from Portal.
async function probe(tenantId:string,provider:ProviderKey,account:string|null,key:string,fault?:Fault):Promise<Observation>{
  if(fault==='timeout')return new Promise<never>(()=>{}); // No response at all.
  const denied=fault==='revoked';
  const restricted=fault==='degraded';
  const wrong={...inconclusive,status:'ACTION_REQUIRED' as const};
  if(provider==='payment'){
    const adapter=createMockPaymentConnectionProvider();
    const flags={
      chargesEnabled:!denied,payoutsEnabled:!denied&&!restricted,onboardingComplete:!denied,
      blockedReason:denied?'credentials_invalid' as const:restricted?'payouts_disabled' as const:null,
    };
    let snapshot:PaymentConnectionSnapshot;
    if(account){
      adapter.providerWillReport(account,flags);
      snapshot=await adapter.inspectConnection(account);
    }else{
      const handoff=await adapter.beginConnection({tenantId,idempotencyKey:key,
        returnUrl:'https://provider.test/return',refreshUrl:'https://provider.test/refresh'});
      account=adapter.completeHandoff(handoff.handoffId,flags).accountId;
      snapshot=await adapter.resolveConnection(handoff.handoffId);
    }
    const result=PaymentConnectionSnapshot.safeParse(fault==='malformed'?{chargesEnabled:true}:
      fault==='wrong_account'?{...snapshot,accountId:newAccount()}:snapshot);
    if(!result.success)return inconclusive;
    const facts=result.data;
    if(facts.provider!=='staging_mock'||facts.accountId!==account||!accountRef.safeParse(account).success)return wrong;
    return {status:paymentStatus({status:'connected',...facts}),account,facts};
  }

  const expected=account??newAccount();
  const grant=z.object({tenantId:TenantId,account:accountRef,provider:ProviderKey,authorized:z.boolean()}).strict()
    .safeParse(fault==='malformed'?{}:{tenantId,provider,authorized:!denied,
      account:fault==='wrong_account'?newAccount():expected});
  if(!grant.success)return inconclusive;
  if(grant.data.account!==expected||grant.data.tenantId!==tenantId||grant.data.provider!==provider)return wrong;
  if(!grant.data.authorized)return {...wrong,account:expected};
  if(provider==='calendar'){
    const adapter=createMockCalendarProvider();
    const bookingId=randomUUID(),now=Date.now();
    const {eventId}=await adapter.createEvent({tenantId,bookingId,title:'Disposable calendar check',
      start:new Date(now).toISOString(),end:new Date(now+60000).toISOString()});
    const found=adapter.listEvents().some(e=>e.eventId===eventId&&e.bookingId===bookingId&&e.tenantId===tenantId);
    await adapter.deleteEvent(tenantId,eventId);
    if(!found||adapter.listEvents().length!==0||!adapter.deletedEventIds().includes(eventId))return inconclusive;
  }else if(!restricted){
    const adapter=createMockNotificationProvider();
    const to=provider==='email'?'probe@example.test':'+12025550101';
    const {messageId}=await adapter.send({tenantId,channel:provider,to,template:'booking_reminder',variables:{}});
    const sent=adapter.sentMessages();
    if(sent.length!==1||!sent.some(m=>m.messageId===messageId&&m.tenantId===tenantId&&m.channel===provider&&m.to===to))
      return inconclusive;
  }
  return {status:restricted?'DEGRADED':'CONNECTED',account:expected,facts:null};
}

// Faults can only be armed by the process holding this object. No HTTP access.
export function createTestProviderSimulator(){
  const faults=new Map<string,Fault>();
  return {
    arm(tenant:string,provider:ProviderKey,fault:Fault){faults.set(tenant.toLowerCase()+':'+provider,fault);},
    async inspect(tenant:string,provider:ProviderKey,account:string|null,key:string,disconnect:boolean){
      const scope=tenant+':'+provider;
      const fault=disconnect?'revoked':faults.get(scope);
      if(!disconnect)faults.delete(scope);
      let deadline:NodeJS.Timeout|undefined;
      try{
        return await Promise.race([probe(tenant,provider,account,key,fault),new Promise<Observation>(resolve=>{
          deadline=setTimeout(()=>resolve(inconclusive),250);
        })]);
      }catch{return inconclusive;}
      finally{clearTimeout(deadline);}
    },
  };
}

const time=z.string().datetime({offset:true});
const paymentRow=z.object({
  provider:z.literal('staging_mock'),status:PaymentConnectionStatus,accountId:accountRef.nullable(),
  chargesEnabled:z.boolean(),payoutsEnabled:z.boolean(),onboardingComplete:z.boolean(),
  blockedReason:PaymentConnectionReason.nullable(),lastObservedAt:time.nullable(),checkedAt:time.nullable(),
}).strict();
const stored=z.object({
  provider:ProviderKey,revision:z.number().int().nonnegative(),actor:TenantId.nullable(),
  challenge:z.string().nullable(),digest:z.string().nullable(),expiry:time.nullable(),expired:z.boolean(),
  outcome:z.enum(['NOT_CONNECTED','CONNECTED','DEGRADED','ACTION_REQUIRED','DISCONNECTED','UNKNOWN']),
  account:accountRef.nullable(),checked:time.nullable(),
  recorded:z.union([paymentRow,z.object({accountId:accountRef,status:z.string(),checkedAt:time.nullable()}).strict()]).nullable(),
}).strict();
type Row=z.infer<typeof stored>;

function outcome(row:Row):ProviderSettingsStatus{
  if(row.expiry)return row.expired?'EXPIRED':'AUTHORIZING';
  const {recorded,account,provider,outcome:status}=row;
  if(!account)return recorded?.accountId?'UNKNOWN':status;
  if(!recorded||recorded.accountId!==account)return 'UNKNOWN';
  if(status==='UNKNOWN'||status==='ACTION_REQUIRED')return status;
  if(!row.checked||recorded.checkedAt!==row.checked)return 'UNKNOWN';
  if(status==='DISCONNECTED')return recorded.status===(provider==='payment'?'revoked':'not_connected')?status:'UNKNOWN';
  if(provider==='payment'){
    if(!('provider' in recorded)||recorded.lastObservedAt!==row.checked)return 'UNKNOWN';
    if(!recorded.onboardingComplete)return 'ACTION_REQUIRED';
    const current=paymentStatus(recorded);
    return current==='CONNECTED'&&status!=='CONNECTED'?'UNKNOWN':current;
  }
  if(recorded.status==='revoked')return 'ACTION_REQUIRED';
  if(recorded.status==='connected'&&status==='CONNECTED')return status;
  return recorded.status==='error'&&status==='DEGRADED'?status:'UNKNOWN';
}

function item(provider:ProviderKey,row?:Row):ProviderSettingsItem{
  const status=row?outcome(row):'NOT_CONNECTED';
  const capabilities=providerTestCapabilities[provider];
  return {
    provider,status,revision:row?.revision??0,checkedAt:row?.checked??null,expiresAt:row?.expiry??null,
    accountLabel:row?.account&&row.account===row.recorded?.accountId&&status!=='DISCONNECTED'?
      'Test account · '+row.account.slice(-6):null,
    capabilities:status==='CONNECTED'?[...capabilities]:status==='DEGRADED'?capabilities.slice(0,-1):[],
  };
}

async function context(client:PoolClient,actor:string,tenant:string){
  const {rows}=await client.query('select public.test_provider_context($1,$2) as value',[actor,tenant]);
  return z.array(stored).max(4).parse(rows[0]?.value);
}

export function createProviderSettingsApi(pool:Pool,simulator=createTestProviderSimulator()):ProviderSettingsApi{
  async function run(actor:string,tenant:string,request?:ProviderSettingsRequest):Promise<ProviderSettingsState>{
    if(!TenantId.safeParse(actor).success||!TenantId.safeParse(tenant).success)throw new FlowError('INVALID_REQUEST');
    actor=actor.toLowerCase();
    tenant=tenant.toLowerCase();
    const client=await pool.connect();
    let discard=false;
    try{
      await client.query("begin;set local role service_role;set local statement_timeout='5s';set local lock_timeout='2s'");
      // Independent of the app's staging opt-in. The database RPC repeats this
      // gate and verifies current owner membership while holding the tenant lock.
      const scope=await client.query("select current_database() ~ '^lumin_phase_a_' and host(inet_server_addr()) in ('127.0.0.1','::1') as disposable");
      if(scope.rows[0]?.disposable!==true)throw new FlowError('UNSUPPORTED_CONFIG');
      let rows=await context(client,actor,tenant);
      let intent:ProviderSettingsState['intent']=null;
      if(request){
        const {provider,revision}=request;
        const row=rows.find(r=>r.provider===provider);
        if((row?.revision??0)!==revision)throw new FlowError('CONFLICT');
        const action=request.action==='callback'?request.decision:request.action;
        let state:string|null=null,digest:string|null=null,challenge:string|null=null,probeResult:Observation|null=null;
        if(request.action==='begin'){
          state=randomBytes(32).toString('base64url');
          digest=sha256(state);
          challenge=request.challenge;
        }else if(request.action==='callback'){
          digest=sha256(request.state);
          challenge=deriveCodeChallenge(request.verifier);
          if(!row?.expiry||row.expired||row.actor!==actor||!matches(digest,row.digest)||!matches(challenge,row.challenge))
            throw new FlowError('FORBIDDEN');
        }else if(action==='refresh'&&(!row?.account||row.expiry||['DISCONNECTED','ACTION_REQUIRED'].includes(outcome(row)))){
          throw new FlowError('CONFLICT');
        }
        if(action==='approve'||action==='refresh'||(action==='disconnect'&&row?.account)){
          probeResult=await simulator.inspect(tenant,provider,row?.account??null,digest??randomUUID(),action==='disconnect');
          // A failed attempt to reauthorize a revoked or disconnected account
          // never reinstates permission to probe it as a connected account.
          if(action==='approve'&&probeResult.status==='UNKNOWN'&&row?.account&&
            (row.outcome==='ACTION_REQUIRED'||row.outcome==='DISCONNECTED'||
             row.recorded?.status==='revoked'||row.recorded?.status==='not_connected'))
            probeResult={...probeResult,status:'ACTION_REQUIRED'};
          // A failed check must not leave an old healthy channel visible. Keep
          // the existing binding, never any ID supplied by an unexpected reply.
          // Payment observations remain subject to 0093's inconclusive rule.
          if(provider!=='payment'&&!probeResult.account&&row?.account)
            probeResult={...probeResult,account:row.account};
        }
        await client.query('select public.test_provider_apply($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[
          actor,tenant,provider,revision,action,digest,challenge,probeResult?.status??null,
          probeResult?.account??null,probeResult?.facts??null,
        ]);
        rows=await context(client,actor,tenant);
        const verified=rows.find(r=>r.provider===provider);
        if(!verified||verified.revision!==revision+1||(!verified.expiry&&outcome(verified)!==verified.outcome))
          throw new FlowError('CONFLICT');
        if(state&&verified.expiry)intent={state,provider,expiresAt:verified.expiry};
      }
      const response=ProviderSettingsState.parse({tenantId:tenant,mode:'TEST',intent,
        connections:ProviderKey.options.map(p=>item(p,rows.find(r=>r.provider===p)))});
      await client.query('commit');
      return response;
    }catch(error){
      try{await client.query('rollback');}catch{discard=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string})?.code;
      if(code==='42501')throw new FlowError('FORBIDDEN');
      if(code==='22023')throw new FlowError('INVALID_REQUEST');
      if(code==='0A000')throw new FlowError('UNSUPPORTED_CONFIG');
      if(['40001','23505','40P01','55P03'].includes(code??''))throw new FlowError('CONFLICT');
      throw new FlowError('INTERNAL_ERROR');
    }finally{client.release(discard);}
  }
  return {
    read:(actor,tenant)=>run(actor,tenant),
    async write(actor,tenant,input){
      const request=ProviderSettingsRequest.safeParse(input);
      if(!request.success)throw new FlowError('INVALID_REQUEST');
      return run(actor,tenant,request.data);
    },
  };
}
