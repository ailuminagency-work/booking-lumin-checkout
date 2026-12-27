import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {createPaypalSandboxConnection,createStripeConnectProvider,createStripeTestInsights,type StripeConnectProvider} from '@lumin/adapters';
import {
  ChangeProcessor,ConnectionHandoff,isProcessorHandoff,PaymentConnectionSnapshot,PaymentProcessors,
  ProcessorId,TenantId,StripeTestDetails,type PaymentConnectionProvider,type ProviderSettingsStatus,
} from '@lumin/contracts';
import {FlowError} from './repository';

type Gateways={stripe?:StripeConnectProvider;paypal?:PaymentConnectionProvider;
  testInsights?:ReturnType<typeof createStripeTestInsights>};
type Item=PaymentProcessors['processors'][number];
type RecordState={item:Item;handoff:string|null;account:string|null;pending:boolean};
type State={snapshot:PaymentProcessors;records:Map<ProcessorId,RecordState>};
const labels:Partial<Record<ProcessorId,string>>={stripe:'stripe_connect',paypal:'paypal_sandbox'};
const accountFrom=(handoff:string)=>handoff.split('.')[0]!;
const scopedKey=(tenant:string,id:ProcessorId,revision:number)=>
  'bl_'+createHash('sha256').update('sandbox:'+tenant+':'+id+':'+revision).digest('hex').slice(0,48);

// A platform registration is necessary, never sufficient. The database must
// independently permit the provider. This feature never edits that allowlist.
export function sandboxProcessors(env:NodeJS.ProcessEnv,origins:readonly string[]){
  const gateways:Gateways={};
  const origin=env.BOOKING_LUMIN_PROCESSOR_RETURN_ORIGIN;
  if(env.BOOKING_LUMIN_ENV!=='staging')return undefined;
  if(!origin||!origins.includes(origin)||!/^https:\/\/[a-z0-9.-]+$/.test(origin))
    return {gateways,returnUrl:''}; // Owner may still inspect the catalog. No redirect capability.
  const key=env.BOOKING_LUMIN_CONNECT_TEST_KEY, country=env.BOOKING_LUMIN_CONNECT_COUNTRY;
  if(key&&/^sk_test_[A-Za-z0-9]{12,}$/.test(key)&&country&&/^[A-Z]{2}$/.test(country)){
    gateways.stripe=createStripeConnectProvider({secretKey:key,country,
      fetchImpl:(url,init)=>fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(4000)})});
    if(env.BOOKING_LUMIN_STRIPE_TEST_DETAILS==='1'){
      gateways.testInsights=createStripeTestInsights(key,fetch);
    }
  }
  const clientId=env.PAYPAL_SANDBOX_CLIENT_ID,secret=env.PAYPAL_SANDBOX_SECRET,
    partnerId=env.PAYPAL_SANDBOX_PARTNER_ID,attributionId=env.PAYPAL_SANDBOX_ATTRIBUTION_ID;
  if(clientId&&secret&&partnerId&&/^[A-Z0-9]{13}$/.test(partnerId)&&attributionId)
    gateways.paypal=createPaypalSandboxConnection({clientId,secret,partnerId,attributionId});
  return {gateways,returnUrl:origin+'/settings/payments'};
}

export function createPaymentProcessors(pool:Pool,options:{gateways:Gateways;returnUrl:string}){
  const {gateways,returnUrl}=options;
  async function state(db:PoolClient,actor:string,tenant:string):Promise<State>{
    const {rows}=await db.query(
      'select public.payment_connection_facts($1,$2) as facts,array(select provider from public.confirmable_payment_providers) as allowed',
      [actor,tenant]);
    const ledger=await db.query(
      'select distinct on (provider) provider,handoff_id,idempotency_key,account_id,expires_at,resolved_at,created_at from public.payment_connection_handoffs '+
      'where tenant_id=$1 order by provider,created_at desc,handoff_id',[tenant]);
    const records=new Map<ProcessorId,RecordState>();
    const processors=ProcessorId.options.map(id=>{
      const provider=labels[id];
      const gateway=id==='stripe'||id==='paypal'?gateways[id]:undefined;
      const conn=provider?rows[0].facts.connections.find((r:{provider:string})=>r.provider===provider):undefined;
      const latest=ledger.rows.find(row=>row.provider===provider);
      // Other connection paths use the same ledger. Never claim, refresh or
      // replace their records, even for a registered processor of the same name.
      const owned=latest?/^bl_[a-f0-9]{48}$/.test(latest.idempotency_key)&&
        (id==='stripe'?/^acct_[a-zA-Z0-9]{8,64}\.bl_[a-f0-9]{48}$/.test(latest.handoff_id)&&
          latest.handoff_id.endsWith('.'+latest.idempotency_key)&&
          (!conn?.accountId||accountFrom(latest.handoff_id)===conn.accountId)
          :latest.handoff_id===latest.idempotency_key)&&
        (!latest.resolved_at||!!conn?.accountId&&latest.account_id===conn.accountId):!conn;
      const enabled=owned&&!!provider&&gateway?.providerName===provider&&rows[0].allowed.includes(provider);
      const pending=owned&&!!latest&&!latest.resolved_at;
      const checkedAt=conn?.lastObservedAt?new Date(conn.lastObservedAt).toISOString():null;
      const revision=Math.max(checkedAt?Date.parse(checkedAt):0,latest?.created_at.getTime()??0);
      let status:ProviderSettingsStatus='NOT_CONNECTED';
      const actions:Item['actions']=[];
      if(!owned)status='UNKNOWN';
      else if(pending)status=latest.expires_at.getTime()<=Date.now()?'EXPIRED':'AUTHORIZING';
      else if(conn?.accountId){
        if(!enabled||!latest||!checkedAt||Date.parse(checkedAt)>Date.now()||Date.now()-Date.parse(checkedAt)>15*60000)status='UNKNOWN';
        else if(conn.status!=='connected'||!conn.onboardingComplete||!conn.chargesEnabled)status='ACTION_REQUIRED';
        else status=conn.blockedReason||(!conn.payoutsEnabled&&id!=='paypal')?'DEGRADED':'CONNECTED';
      }
      if(enabled){
        // An expired PayPal grant may also remove access to the old tracking
        // lookup. Let the owner authorize again, retaining the original account pin.
        const staleGrant=id==='paypal'&&status==='UNKNOWN'&&!!conn?.accountId&&!!checkedAt&&
          Date.now()-Date.parse(checkedAt)>15*60000;
        if(staleGrant||['NOT_CONNECTED','EXPIRED','ACTION_REQUIRED','DEGRADED','AUTHORIZING'].includes(status))actions.push('begin');
        if(latest&&status!=='EXPIRED')actions.push('refresh');
      }
      const item={id,status,revision,actions,checkedAt};
      records.set(id,{item,handoff:latest?.handoff_id??null,account:conn?.accountId??null,pending});
      return item;
    });
    return {snapshot:PaymentProcessors.parse({tenantId:tenant,mode:'SANDBOX',processors}),records};
  }
  async function authorized<T>(actor:string,tenant:string,lock:string|undefined,run:(db:PoolClient)=>Promise<T>){
    if(!TenantId.safeParse(tenant).success||!TenantId.safeParse(actor).success)throw new FlowError('INVALID_REQUEST');
    const db=await pool.connect();
    let discard=false;
    try{
      await db.query(lock?'begin':'begin isolation level repeatable read');
      await db.query("set local role service_role; set local statement_timeout='4s'; set local lock_timeout='2s'");
      if(lock)await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[tenant+':processor:'+lock]);
      await db.query('select lumin.flow_actor($1,$2,true)',[actor,tenant]);
      const result=await run(db);
      await db.query('commit');
      return result;
    }catch(error){
      try{await db.query('rollback');}catch{discard=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string}).code;
      if(code==='42501')throw new FlowError('FORBIDDEN');
      if(['22023','23505','40001','55P03','40P01'].includes(code??''))throw new FlowError('CONFLICT');
      throw new FlowError('INTERNAL_ERROR');
    }finally{db.release(discard);}
  }
  async function read(actor:string,tenant:string){
    const load=()=>authorized(actor,tenant,undefined,db=>state(db,actor,tenant));
    const before=await load();
    const healthy=before.snapshot.processors.filter(p=>p.status==='CONNECTED');
    if(!healthy.length)return before.snapshot;
    // An earlier verification cannot undo an outage on reload. Never show a
    // green badge unless a fresh provider read agrees with the stored binding.
    // Do not write inconclusive probes into merchant or payment authority.
    const confirmed=new Set<ProcessorId>();
    await Promise.all(healthy.map(async({id})=>{
      const prior=before.records.get(id)!;
      if((id!=='stripe'&&id!=='paypal')||!prior.handoff)return;
      try{
        const current=PaymentConnectionSnapshot.parse(await gateways[id]!.resolveConnection(accountFrom(prior.handoff)));
        if(current.provider===labels[id]&&current.accountId===prior.account&&current.chargesEnabled&&
          current.onboardingComplete&&!current.blockedReason&&(id==='paypal'||current.payoutsEnabled)&&
          Math.abs(Date.now()-Date.parse(current.observedAt))<=60000)confirmed.add(id);
      }catch{/* No positive evidence. Retain the last stored observation and mask its verdict. */}
    }));
    const after=await load();
    for(const row of after.snapshot.processors){
      if(row.status!=='CONNECTED')continue;
      const prior=before.records.get(row.id)!;
      const next=after.records.get(row.id)!;
      if(!confirmed.has(row.id)||prior.account!==next.account||prior.handoff!==next.handoff||
        row.revision!==prior.item.revision)row.status='UNKNOWN';
    }
    return after.snapshot;
  }
  // Explicit owner read. Never persist provider observations or hold a database
  // transaction across a network call. Recheck membership and binding on return.
  async function testDetails(actor:string,tenant:string,revision:number):Promise<StripeTestDetails>{
    const {stripe,testInsights}=gateways;
    if(!testInsights||!stripe)throw new FlowError('UNSUPPORTED_CONFIG');
    const binding=()=>authorized(actor,tenant,undefined,async db=>{
      const record=(await state(db,actor,tenant)).records.get('stripe');
      if(record?.item.status!=='CONNECTED'||record.item.revision!==revision||
        !record.account||!record.handoff||record.pending||accountFrom(record.handoff)!==record.account)
        throw new FlowError('CONFLICT');
      return {account:record.account,handoff:record.handoff};
    });
    const before=await binding();
    let details:StripeTestDetails;
    try{
      const current=PaymentConnectionSnapshot.parse(await stripe.resolveConnection(before.account));
      if(current.provider!=='stripe_connect'||current.accountId!==before.account||current.blockedReason||
        !current.chargesEnabled||!current.payoutsEnabled||!current.onboardingComplete||
        Math.abs(Date.now()-Date.parse(current.observedAt))>60000)throw new FlowError('NOT_AVAILABLE');
      const observedAt=new Date().toISOString();
      const result=await testInsights(before.account);
      details=StripeTestDetails.parse({...result,tenantId:tenant,mode:'SANDBOX',provider:'stripe',revision,observedAt});
    }catch{throw new FlowError('NOT_AVAILABLE');}
    const after=await binding();
    if(before.account!==after.account||before.handoff!==after.handoff)throw new FlowError('CONFLICT');
    return details;
  }
  return {
    read,
    ...(gateways.testInsights?{testDetails}:{}),
    async write(actor:string,tenant:string,cmd:ChangeProcessor):Promise<PaymentProcessors>{
      if(!ChangeProcessor.safeParse(cmd).success)throw new FlowError('INVALID_REQUEST');
      const {id,revision,action}=cmd;
      const eligible=async(db:PoolClient)=>{
        const current=(await state(db,actor,tenant)).records.get(id)!;
        if(current.item.revision!==revision)throw new FlowError('CONFLICT');
        if(!current.item.actions.includes(action))throw new FlowError('UNSUPPORTED_CONFIG');
        return current;
      };
      const previous=await authorized(actor,tenant,undefined,eligible);
      // Never hold a database lock during network I/O. Double submissions
      // converge on the same provider request, then compete on the revision.
      const gateway=id==='stripe'||id==='paypal'?gateways[id]:undefined;
      if(!gateway)throw new FlowError('UNSUPPORTED_CONFIG');
      const key=scopedKey(tenant,id,revision);
      let link:ConnectionHandoff|undefined,verified:PaymentConnectionSnapshot|undefined;
      try{
        if(action==='begin'){
          const urls={returnUrl,refreshUrl:returnUrl};
          link=ConnectionHandoff.parse(id==='stripe'&&previous.handoff?
            await gateways.stripe!.linkExistingAccount(accountFrom(previous.handoff),urls):
            await gateway.beginConnection({tenantId:TenantId.parse(tenant),...urls,idempotencyKey:key}));
          // If the first acknowledgement was lost before we recorded a handoff,
          // Stripe can replay the original account AND its now-expired link.
          // Renew only the link and always require the same verified identity.
          if(id==='stripe'&&!previous.handoff&&Date.parse(link.expiresAt)<=Date.now()){
            if(link.provider!==gateway.providerName||!isProcessorHandoff(id,link.onboardingUrl)||
               !/^acct_[a-zA-Z0-9]{8,64}$/.test(link.handoffId))throw new Error();
            const account=link.handoffId;
            link=ConnectionHandoff.parse(await gateways.stripe!.linkExistingAccount(account,urls));
            if(link.handoffId!==account)throw new Error();
          }
          if(link.provider!==gateway.providerName||!isProcessorHandoff(id,link.onboardingUrl)||
             Date.parse(link.expiresAt)<=Date.now()||Date.parse(link.expiresAt)>Date.now()+3600000||
             (id==='paypal'&&link.handoffId!==key))throw new Error();
          if(id==='stripe'){
            if(!/^acct_[a-zA-Z0-9]{8,64}$/.test(link.handoffId)||
              (previous.handoff&&link.handoffId!==accountFrom(previous.handoff)))throw new Error();
            link={...link,handoffId:link.handoffId+'.'+key};
          }
        }else{
          verified=PaymentConnectionSnapshot.parse(await gateway.resolveConnection(accountFrom(previous.handoff!)));
          if(verified.provider!==gateway.providerName||(previous.account&&verified.accountId!==previous.account)||
             (id==='stripe'&&verified.accountId!==accountFrom(previous.handoff!))||
             Math.abs(Date.parse(verified.observedAt)-Date.now())>60000)throw new Error();
          // A PayPal referral identifies a merchant only after the merchant has
          // granted this partner access. Do not consume the pending handoff or
          // pin an account without that grant. Refreshes of an already resolved
          // handoff must still record observed loss of permission.
          if(id==='paypal'&&previous.pending&&(!verified.onboardingComplete||!verified.chargesEnabled||verified.blockedReason))
            throw new Error();
        }
      }catch{throw new FlowError('INTERNAL_ERROR');}
      return authorized(actor,tenant,id,async db=>{
        const current=await eligible(db);
        if(current.handoff!==previous.handoff||current.account!==previous.account)throw new FlowError('CONFLICT');
        if(link){
          const result=await db.query('select public.begin_payment_connection($1,$2,$3,$4,$5,$6) as value',
            [actor,tenant,link.provider,key,link.handoffId,link.expiresAt]);
          if(result.rows[0].value.handoffId!==link.handoffId)throw new FlowError('CONFLICT');
        }else if(verified){
          const facts=[verified.chargesEnabled,verified.payoutsEnabled,verified.onboardingComplete,
            verified.blockedReason,verified.observedAt];
          if(current.pending)
            await db.query('select public.record_payment_connection($1,$2,$3,$4,$5,$6,$7,$8,$9)',
              [actor,tenant,current.handoff,verified.accountId,...facts]);
          else await db.query('select public.observe_payment_connection($1,$2,$3,$4,$5,$6,$7)',
            [tenant,verified.accountId,...facts]);
        }
        const after=await state(db,actor,tenant),row=after.records.get(id)!;
        if(row.item.revision<=revision||(link&&row.handoff!==link.handoffId)||
          (verified&&(row.account!==verified.accountId||row.item.checkedAt!==verified.observedAt)))throw new FlowError('CONFLICT');
        // A mutation receipt verifies this provider only. The SDK reads the
        // catalog again for a fresh view of all other providers.
        for(const other of after.snapshot.processors)
          if(other.id!==id&&other.status==='CONNECTED')other.status='UNKNOWN';
        return PaymentProcessors.parse({...after.snapshot,...(link?{authorizationUrl:link.onboardingUrl}:{})});
      });
    },
  };
}
