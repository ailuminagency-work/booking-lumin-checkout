import {ChangeProcessor,isProcessorHandoff,PaymentProcessors,StripeTestDetails} from '@lumin/contracts';
import {OwnerPaymentConnections,derivePaymentConnectionHealth,OwnerInventory, SaveOwnerInventory, inventoryMatches} from '@lumin/contracts';
import {MovePreview,OwnerOperations,PreviewOwnerMove,SaveOwnerOperation,operationMatches,ownerCommandBytes} from '@lumin/contracts';
import {JourneyDocument,JourneyValidation,OwnerJourney,SaveJourney,matchesJourney} from '@lumin/workflow';
import {WebsiteWorkspace,ChangeWebsite,WebsiteOrigin,StyleProposal} from '@lumin/workflow';
import {CalendarCheck, CalendarDate, CalendarProof, OwnerCalendar, SaveOwnerCalendar, calendarMatches, savedCalendarRevision} from '@lumin/contracts';
import {OperatingSettings, operatingSettingsMatch, SaveOperatingSettings, ProviderSettingsRequest, ProviderSettingsState} from '@lumin/contracts';

export class SettingsError extends Error {
  constructor(readonly kind:'stale'|'invalid'|'forbidden'|'session'|'dependency'|'unknown'|'unsupported'){
    super(kind);
  }
}

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
type Actor={token?:string; generation:number};
type Endpoint='payment-processors'|'payment-connections'|'payment-test-details'|'operating-settings'|'provider-settings'|'owner-inventory'|'owner-calendar'|'owner-calendar/check'|'owner-journey'|'owner-journey/validate'|'website-adaptation'|'website-adaptation/discover'|'owner-operations'|'owner-operations/preview'|'owner-media'|'owner-media/content';

// One authentication generation covers the entire operation, including the
// independent read after a lost response. Never resume with a different token.
export function createSettingsClient(origin:string|undefined,transport:typeof fetch,auth:()=>Actor,invalidate:()=>void){
  function session(actor:Actor){
    if(!actor.token||actor.generation!==auth().generation||actor.token!==auth().token)throw new SettingsError('session');
  }
  async function call(actor:Actor,endpoint:Endpoint,tenant:string,body?:unknown,query=''):Promise<unknown>{
    session(actor);
    if(!uuid.test(tenant))throw new SettingsError('invalid');
    if(!origin)throw new SettingsError('unsupported');
    const failed=()=>new SettingsError(body?'unknown':'dependency');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const response=await transport(origin+'/api/'+endpoint+'?tenantId='+tenant.toLowerCase()+query,{
        method:body?'POST':'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        signal:controller.signal,headers:{Authorization:'Bearer '+actor.token,...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),
      });
      session(actor);
      if(response.status===401){invalidate();throw new SettingsError('session');}
      if(response.status===403)throw new SettingsError('forbidden');
      if(response.status===409)throw new SettingsError('stale');
      if(response.status===400)throw new SettingsError('invalid');
      if([404,422].includes(response.status))throw new SettingsError('unsupported');
      if(response.status!==200)throw failed();
      const result=await response.json();
      session(actor);
      if(controller.signal.aborted||result?.ok!==true||result.data?.tenantId!==tenant.toLowerCase())throw failed();
      return result.data;
    }catch(error){
      if(error instanceof SettingsError)throw error;
      session(actor);
      throw failed();
    }finally{clearTimeout(timer);}
  }
  async function read(tenant:string,actor=auth()){
    const result=OperatingSettings.safeParse(await call(actor,'operating-settings',tenant));
    if(!result.success)throw new SettingsError('dependency');
    return result.data;
  }
  const range=(date:string|null,days:1|7)=>{
    if((date!==null&&!CalendarDate.safeParse(date).success)||(days!==1&&days!==7))throw new SettingsError('invalid');
    return '&days='+days+(date?'&date='+date:'');
  };
  async function calendar(tenant:string,date:string|null,days:1|7,actor=auth()){
    const result=OwnerCalendar.safeParse(await call(actor,'owner-calendar',tenant,undefined,range(date,days)));
    if(!result.success||result.data.days!==days||(date&&result.data.date!==date))throw new SettingsError('dependency');
    return result.data;
  }
  async function media(tenant:string,actor=auth()){
    const data=await call(actor,'owner-media',tenant) as {tenantId?:string;assets?:unknown};
    if(data?.tenantId!==tenant.toLowerCase()||!Array.isArray(data.assets))throw new SettingsError('dependency');
    return data as {tenantId:string;covers?:Array<{serviceId:string;assetId:string}>;assets:Array<{id:string;mimeType:string;bytes:number;altText:string|null;createdAt:string}>};
  }
  async function mediaContent(tenant:string,assetId:string,actor=auth()){
    if(!uuid.test(assetId))throw new SettingsError('invalid');
    const data=await call(actor,'owner-media/content',tenant,undefined,'&assetId='+assetId.toLowerCase()) as {tenantId?:string;assetId?:string;contentBase64?:string;mimeType?:string};
    if(data?.tenantId!==tenant.toLowerCase()||data.assetId!==assetId.toLowerCase()||typeof data.contentBase64!=='string')throw new SettingsError('dependency');
    return data as {tenantId:string;assetId:string;mimeType:string;contentBase64:string};
  }
  async function saveMedia(tenant:string,body:unknown){
    const actor=auth();
    const data=await call(actor,'owner-media',tenant,body) as {tenantId?:string;assets?:unknown};
    if(data?.tenantId!==tenant.toLowerCase()||!Array.isArray(data.assets))throw new SettingsError('dependency');
    return data as {tenantId:string;covers?:Array<{serviceId:string;assetId:string}>;assets:Array<{id:string;mimeType:string;bytes:number;altText:string|null}>};
  }
  async function inventory(tenant:string,actor=auth()){
    const result=OwnerInventory.safeParse(await call(actor,'owner-inventory',tenant));
    if(!result.success)throw new SettingsError('dependency');
    return result.data;
  }
  async function journey(tenant:string,serviceId:string,actor={...auth()}){
    if(!uuid.test(serviceId))throw new SettingsError('invalid');
    const result=OwnerJourney.safeParse(await call(actor,'owner-journey',tenant,undefined,'&serviceId='+serviceId));
    if(!result.success||result.data.serviceId!==serviceId.toLowerCase())throw new SettingsError('dependency');
    return result.data;
  }
  async function paymentProcessors(tenant:string,actor={...auth()}){
    const result=PaymentProcessors.safeParse(await call(actor,'payment-processors',tenant));
    if(!result.success||result.data.authorizationUrl!==undefined)throw new SettingsError('dependency');
    return result.data;
  }
  async function providers(tenant:string,actor=auth()){
    const result=ProviderSettingsState.safeParse(await call(actor,'provider-settings',tenant));
    if(!result.success||result.data.intent)throw new SettingsError('dependency');
    return result.data;
  }
  async function website(tenant:string,serviceId:string,actor={...auth()}){
    if(!uuid.test(serviceId))throw new SettingsError('invalid');
    const result=WebsiteWorkspace.safeParse(await call(actor,'website-adaptation',tenant,undefined,'&serviceId='+serviceId));
    if(!result.success||result.data.serviceId!==serviceId.toLowerCase())throw new SettingsError('dependency');
    return result.data;
  }
  const reconcileError=(error:unknown):never=>{
    if(error instanceof SettingsError&&['session','forbidden','stale'].includes(error.kind))throw error;
    throw new SettingsError('unknown');
  };
  return {
    read:(tenant:string)=>read(tenant),
    providers:(tenant:string)=>providers(tenant),
    paymentProcessors:(tenant:string)=>paymentProcessors(tenant),
    async stripeTestDetails(tenant:string,revision:number):Promise<StripeTestDetails>{
      if(!Number.isSafeInteger(revision)||revision<=0)throw new SettingsError('invalid');
      const result=StripeTestDetails.safeParse(await call({...auth()},'payment-test-details',tenant,undefined,'&revision='+revision));
      if(!result.success)throw new SettingsError('dependency');
      const observed=Date.parse(result.data.observedAt);
      if(result.data.revision!==revision||!Number.isFinite(observed)||Math.abs(Date.now()-observed)>=60000)
        throw new SettingsError('stale');
      return result.data;
    },
    async changePaymentProcessor(tenant:string,input:ChangeProcessor):Promise<PaymentProcessors>{
      const actor={...auth()},change=ChangeProcessor.safeParse(input);
      if(!change.success)throw new SettingsError('invalid');
      const {id,action,revision}=change.data;
      let receipt:PaymentProcessors|undefined;
      try{
        const ack=PaymentProcessors.safeParse(await call(actor,'payment-processors',tenant,change.data));
        if(ack.success)receipt=ack.data;
      }catch(error){
        if(!(error instanceof SettingsError)||error.kind!=='unknown')throw error;
      }
      // A network failure never repeats onboarding. Recover saved state first.
      try{
        const fresh=await paymentProcessors(tenant,actor);
        session(actor);
        const row=fresh.processors.find(p=>p.id===id);
        const ack=receipt?.processors.find(p=>p.id===id);
        if(!row||row.revision<=revision||!ack||ack.revision!==row.revision||ack.status!==row.status)
          throw new SettingsError('unknown');
        if(action==='refresh'&&!receipt?.authorizationUrl)return fresh;
        if(action==='begin'&&row.status==='AUTHORIZING'&&receipt?.authorizationUrl&&isProcessorHandoff(id,receipt.authorizationUrl))
          return {...fresh,authorizationUrl:receipt.authorizationUrl};
        throw new SettingsError('unknown');
      }catch(error){return reconcileError(error);}
    },
    async journeyPaymentStatus(tenant:string){
      const snapshot=OwnerPaymentConnections.safeParse(await call({...auth()},'payment-connections',tenant));
      if(!snapshot.success)throw new SettingsError('dependency');
      const connections=snapshot.data.connections;
      if(new Set(connections.map(c=>c.provider)).size!==connections.length||
        connections.some(c=>c.health!==derivePaymentConnectionHealth(c)||
          (c.lastObservedAt!==null&&!Number.isFinite(Date.parse(c.lastObservedAt))))){
        throw new SettingsError('dependency');
      }
      // Keep provider account references outside React state.
      return connections.map(({provider,health,blockedReason,onboardingComplete,lastObservedAt})=>
        ({provider,health,blockedReason,onboardingComplete,lastObservedAt}));
    },
    media:(tenant:string)=>media(tenant),
    mediaContent:(tenant:string,assetId:string)=>mediaContent(tenant,assetId),
    saveMedia:(tenant:string,body:unknown)=>saveMedia(tenant,body),
    inventory:(tenant:string)=>inventory(tenant),
    async readOwnerOperations(tenant:string){
      const result=OwnerOperations.safeParse(await call(auth(),'owner-operations',tenant));
      if(!result.success||result.data.receipt)throw new SettingsError('dependency');
      return result.data;
    },
    async previewOwnerMove(tenant:string,input:PreviewOwnerMove){
      if(!PreviewOwnerMove.safeParse(input).success)throw new SettingsError('invalid');
      const result=MovePreview.safeParse(await call(auth(),'owner-operations/preview',tenant,input));
      if(!result.success||result.data.bookingId!==input.bookingId||result.data.revision!==input.revision)
        throw new SettingsError('dependency');
      return result.data;
    },
    async saveOwnerOperation(tenant:string,request:SaveOwnerOperation):Promise<OwnerOperations>{
      const actor={...auth()},parsed=SaveOwnerOperation.safeParse(request);
      if(!parsed.success)throw new SettingsError('invalid');
      const input=parsed.data;
      if(!globalThis.crypto?.subtle)throw new SettingsError('unsupported');
      const hash=await crypto.subtle.digest('SHA-256',ownerCommandBytes(input));
      const digest=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
      try{await call(actor,'owner-operations',tenant,input);}
      catch(error){if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;}
      try{
        const result=OwnerOperations.safeParse(await call(actor,'owner-operations',tenant,undefined,'&receipt='+input.idempotencyKey));
        if(!result.success)throw new SettingsError('unknown');
        const view=result.data,r=view.receipt;
        if(r&&(r.digest!==digest||[...view.leads,...view.bookings].some(o=>o.id===r.objectId&&o.revision>r.revision)))
          throw new SettingsError('stale');
        if(!operationMatches(view,input,digest))throw new SettingsError('unknown');
        return view;
      }catch(error){return reconcileError(error);}
    },
    journey:(tenant:string,serviceId:string)=>journey(tenant,serviceId),
    website:(tenant:string,serviceId:string)=>website(tenant,serviceId),
    async discoverStyle(tenant:string,serviceId:string,url:string){
      if(!uuid.test(serviceId)||!WebsiteOrigin.safeParse(url).success)throw new SettingsError('invalid');
      const result=await call({...auth()},'website-adaptation/discover',tenant,{serviceId,url}) as Record<string,unknown>;
      const proposal=StyleProposal.safeParse(result.proposal);
      if(result.origin!==url||result.serviceId!==serviceId||!proposal.success)throw new SettingsError('dependency');
      return proposal.data;
    },
    async changeWebsite(tenant:string,request:ChangeWebsite){
      const actor={...auth()},parsed=ChangeWebsite.safeParse(request);
      if(!parsed.success)throw new SettingsError('invalid');
      const input=parsed.data;
      try{
        await call(actor,'website-adaptation',tenant,input);
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      try{
        const current=await website(tenant,input.serviceId,actor);
        if(current.revision>input.revision+1)throw new SettingsError('stale');
        const pin=current.installation;
        const agrees=input.action==='save'?JSON.stringify(current.profile)===JSON.stringify(input.profile):
          pin&&pin.installationId===input.installationId&&pin.versionId===input.versionId&&
          current.profile?.origin===pin.origin&&!['BROKEN','UPDATE_REQUIRED'].includes(current.health);
        if(!agrees||current.lastMutationId!==input.idempotencyKey||current.revision!==input.revision+1)
          throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
    async validateJourney(tenant:string,document:JourneyDocument){
      const input=JourneyDocument.safeParse(document);
      if(!input.success)throw new SettingsError('invalid');
      const result=JourneyValidation.safeParse(await call({...auth()},'owner-journey/validate',tenant,input.data));
      if(!result.success||result.data.serviceId!==input.data.serviceId||
         (result.data.contract&&!matchesJourney(input.data,result.data.contract)))throw new SettingsError('dependency');
      return result.data;
    },
    async saveJourney(tenant:string,request:SaveJourney){
      const actor={...auth()},body=SaveJourney.safeParse(request);
      if(!body.success)throw new SettingsError('invalid');
      const input=body.data;
      try{
        await call(actor,'owner-journey',tenant,input);
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      try{
        const current=await journey(tenant,input.serviceId,actor);
        if(current.revision>input.revision+1||current.inventoryRevision!==input.inventoryRevision||
            current.calendarRevision!==input.calendarRevision)throw new SettingsError('stale');
        if(current.revision!==input.revision+1||current.lastMutationId!==input.idempotencyKey)
          throw new SettingsError('unknown');
        const active=current.versions.find(v=>v.versionId===current.activeVersionId);
        const agreed=input.action==='save'?JSON.stringify(current.draft)===JSON.stringify(input.document):
          active&&!current.publishedIssues.length&&(input.action==='rollback'?active.versionId===input.versionId:
            active.revision===current.revision&&JSON.stringify(current.draft)===JSON.stringify(active.document));
        if(!agreed)throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
    calendar:(tenant:string,date:string|null=null,days:1|7=1)=>calendar(tenant,date,days),
    async saveCalendar(tenant:string,request:SaveOwnerCalendar,date:string|null=null,days:1|7=1){
      const actor=auth(),body=SaveOwnerCalendar.safeParse(request);
      if(!body.success)throw new SettingsError('invalid');
      const input=body.data;
      try{
        await call(actor,'owner-calendar',tenant,input,range(date,days));
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      try{
        const current=await calendar(tenant,date,days,actor);
        if(current.revision>savedCalendarRevision(input)||current.inventory.revision!==input.inventoryRevision||
          current.timezone!==input.timezone)throw new SettingsError('stale');
        if(!calendarMatches(current,input))throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
    async checkCalendar(tenant:string,request:CalendarCheck,snapshot?:OwnerCalendar){
      const actor=auth(),parsed=CalendarCheck.safeParse(request);
      if(!parsed.success)throw new SettingsError('invalid');
      const input=parsed.data;
      const result=CalendarProof.safeParse(await call(actor,'owner-calendar/check',tenant,input));
      if(!result.success||result.data.serviceId!==input.serviceId||result.data.quantity!==input.quantity||
        Date.parse(result.data.start)!==Date.parse(input.start)||result.data.periods!==input.periods||
        (input.resourceId&&result.data.options.some(o=>o.resourceId!==input.resourceId)))throw new SettingsError('dependency');
      if(snapshot&&(result.data.tenantId!==snapshot.tenantId||result.data.revision!==snapshot.revision||
        result.data.inventoryRevision!==snapshot.inventory.revision||result.data.timezone!==snapshot.timezone))
        throw new SettingsError('stale');
      return result.data;
    },
    async saveInventory(tenant:string,request:SaveOwnerInventory){
      const actor=auth(),body=SaveOwnerInventory.safeParse(request);
      if(!body.success)throw new SettingsError('invalid');
      const input=body.data;
      try{
        await call(actor,'owner-inventory',tenant,input);
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      // The independent read must identify this exact mutation, including a
      // server-assigned creation ID. Never repeat a POST to learn its result.
      try{
        const current=await inventory(tenant,actor);
        if(current.revision>input.revision+1)throw new SettingsError('stale');
        if(current.revision!==input.revision+1||!inventoryMatches(current,input))
          throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
    async save(tenant:string,request:SaveOperatingSettings){
      const actor=auth(),body=SaveOperatingSettings.safeParse(request);
      if(!body.success)throw new SettingsError('invalid');
      const input=body.data;
      try{
        await call(actor,'operating-settings',tenant,input);
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      try{
        const current=await read(tenant,actor);
        if(current.revision>input.revision+1)throw new SettingsError('stale');
        if(!operatingSettingsMatch(current,input))throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
    async changeProvider(tenant:string,request:ProviderSettingsRequest){
      const actor=auth(),body=ProviderSettingsRequest.safeParse(request);
      if(!body.success)throw new SettingsError('invalid');
      let ack:ProviderSettingsState|undefined;
      try{
        const result=ProviderSettingsState.safeParse(await call(actor,'provider-settings',tenant,body.data));
        if(result.success)ack=result.data;
      }catch(error){
        if(!(error instanceof SettingsError&&error.kind==='unknown'))throw error;
      }
      try{
        const current=await providers(tenant,actor);
        const actual=current.connections.find(c=>c.provider===request.provider);
        const receipt=ack?.connections.find(c=>c.provider===request.provider);
        if(!actual||!receipt||actual.revision!==receipt.revision||actual.revision!==request.revision+1||
          actual.status!==receipt.status||actual.accountLabel!==receipt.accountLabel||
          actual.checkedAt!==receipt.checkedAt||actual.expiresAt!==receipt.expiresAt||
          actual.capabilities.length!==receipt.capabilities.length||
          actual.capabilities.some((cap,i)=>cap!==receipt.capabilities[i]))
          throw new SettingsError('unknown');
        if(request.action==='begin'){
          if(actual.status!=='AUTHORIZING'||ack?.intent?.provider!==request.provider)throw new SettingsError('unknown');
          return {...current,intent:ack.intent};
        }
        const verification=request.action==='refresh'||(request.action==='callback'&&request.decision==='approve');
        if(ack?.intent||actual.status==='AUTHORIZING'||actual.status==='EXPIRED'||
          (request.action==='disconnect'&&actual.status!=='DISCONNECTED')||
          (verification&&!['CONNECTED','DEGRADED','UNKNOWN','ACTION_REQUIRED'].includes(actual.status)))
          throw new SettingsError('unknown');
        return current;
      }catch(error){return reconcileError(error);}
    },
  };
}
