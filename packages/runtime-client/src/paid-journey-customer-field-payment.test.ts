import {describe,expect,it,vi} from 'vitest';
import {createServer} from 'node:http';
import {createRuntimeClient} from './index';
const T='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',I='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',V='cccccccc-cccc-4ccc-8ccc-cccccccccccc',S='dddddddd-dddd-4ddd-8ddd-dddddddddddd',B='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',P='ffffffff-ffff-4fff-8fff-ffffffffffff',origin='https://checkout.example.test';
const render=()=>({versionId:V,renderSchemaVersion:9,submissionMode:'paid_journey_customer_field_request',paymentMode:'staging_mock',simulated:true,service:{id:S,name:'Cleaning',durationMinutes:60,price:{amount:12500,currency:'USD'}},form:{name:'Cleaning',presentation:{accentColor:'#0e7490',layout:'compact'},journey:{schemaVersion:1,stages:['service','options','schedule','information','review_payment','confirmation'].map(kind=>({id:kind,kind,label:kind,enabled:kind!=='options'}))},customerFields:[{id:'custom_gate',kind:'text',label:'Gate',required:true,maxLength:100}],fieldBindings:[{fieldId:'custom_gate',stageId:'information'}]}});
const session=()=>({schemaVersion:2 as const,installationId:I,sessionToken:Buffer.alloc(32).toString('base64url'),expiresAt:new Date(Date.now()+900000).toISOString(),render:render()});
const slot={start:'2030-01-01T09:00:00.000Z',end:'2030-01-01T10:00:00.000Z',remainingCapacity:1};
const input={schemaVersion:2 as const,idempotencyKey:'v9-payment-fixture-0001',requestedStart:slot.start,customer:{name:'Customer',email:'customer@example.test'},answers:{custom_gate:'no'}};
const held=()=>({schemaVersion:2,installationId:I,versionId:V,serviceId:S,bookingId:T,reference:'LMN-'+T.replaceAll('-','').toUpperCase(),state:'draft',confirmed:false,paymentMode:'unavailable',slot:{start:slot.start,end:slot.end},holdId:B,status:'active',expiresAt:new Date(Date.now()+300000).toISOString(),replayed:false});
const payment=()=>({schemaVersion:2,installationId:I,versionId:V,serviceId:S,bookingId:T,paymentId:P,reference:'LMN-'+T.replaceAll('-','').toUpperCase(),state:'confirmed',replayed:false,provider:'staging_mock',simulated:true,realPayment:false,productionMoney:false,amount:12500,currency:'USD'});
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
async function fixture(mode?:'none'|'unknown'){const transport=vi.fn<typeof fetch>().mockResolvedValue(json({ok:true,data:{schemaVersion:2,installationId:I,versionId:V,serviceId:S,durationMinutes:60,slots:[slot]}})),c=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:T,bookingApiOrigin:'https://api.example.test'},transport),s=session();const availability=await c.readPaidJourneyCustomerFieldAvailability(s as never,{from:'2030-01-01T00:00:00Z',to:'2030-01-02T00:00:00Z'},{origin});const hold=held();if(mode!=='none'){if(mode==='unknown')transport.mockRejectedValueOnce(Error('uncertain hold'));else transport.mockResolvedValueOnce(json({ok:true,data:hold}));const attempt=c.holdPaidJourneyCustomerFieldSlot(s as never,availability.slots[0]!,input,{origin});if(mode==='unknown')await expect(attempt).rejects.toMatchObject({delivery:'unknown'});else await attempt;}transport.mockReset().mockResolvedValue(json({ok:true,data:payment()}));return{c,transport,s,hold,selected:availability.slots[0]!};}
describe('V9 explicit simulated payment SDK',()=>{
 it('posts only empty body, canonical RAM bearer and exact origin; confirms immutable server money',async()=>{const f=await fixture(),result=await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin});expect(result).toEqual(payment());expect(Object.isFrozen(result)).toBe(true);expect(f.transport).toHaveBeenCalledOnce();expect(f.transport.mock.calls[0]).toEqual(['https://api.example.test/api/public/paid-journey-customer-field-flow-sessions/mock-payment',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{Origin:origin,Authorization:'Bearer '+f.s.sessionToken,'Content-Type':'application/json'},body:'{}'}]);expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'confirmed',receipt:result});expect(f.c.paidJourneyCustomerFieldHoldState()).toEqual({phase:'blocked'});});
 it('explicit known coherent replay retains payment identity and empty body even after consumed hold deadline',async()=>{const f=await fixture(),first=await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.hold.expiresAt)+1);try{f.transport.mockResolvedValueOnce(json({ok:true,data:{...first,replayed:true}}));expect((await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).replayed).toBe(true);expect(f.transport).toHaveBeenCalledTimes(2);expect(f.transport.mock.calls.map(c=>c[1]?.body)).toEqual(['{}','{}']);}finally{clock.mockRestore();}});
 it.each(['installation','token','render','schema','origin','retry','expiry','auth'])('rejects unbound %s before dispatch',async mode=>{const f=await fixture();let options:any={origin};let clock:ReturnType<typeof vi.spyOn>|undefined;if(mode==='installation')f.s.installationId=B;if(mode==='token')f.s.sessionToken=Buffer.alloc(32,1).toString('base64url');if(mode==='render')f.s.render.service.price.amount=1;if(mode==='schema')(f.s as any).schemaVersion=1;if(mode==='origin')options.origin='https://foreign.example.test';if(mode==='retry')options.retry=true;if(mode==='expiry')clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.hold.expiresAt));if(mode==='auth')f.c.signOut();try{await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,options)).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).not.toHaveBeenCalled();}finally{clock?.mockRestore();}});
 it.each(['amount','currency','bookingId','tenantId','serviceId','customer','answers','confirmed'])('rejects extra authority input %s',async key=>{const f=await fixture();await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,[key]:1} as never)).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).not.toHaveBeenCalled();});
 it.each(['getter','hidden','symbol','prototype'])('rejects unsafe options %s without invoking getters',async mode=>{const f=await fixture(),options:any={origin},get=vi.fn(()=>origin);if(mode==='getter')Object.defineProperty(options,'origin',{get,enumerable:true});if(mode==='hidden')Object.defineProperty(options,'amount',{value:1});if(mode==='symbol')options[Symbol('amount')]=1;if(mode==='prototype')Object.setPrototypeOf(options,{amount:1});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,options)).rejects.toMatchObject({delivery:'not_sent'});expect(get).not.toHaveBeenCalled();expect(f.transport).not.toHaveBeenCalled();});
 it.each(['amount','currency','paymentId','bookingId','reference','version','installation','service','schema','state','provider','simulated','real','production','private','status','JSON','transport','redirect','getter','hidden'])('rejects unverified response %s and preserves private uncertainty',async mode=>{const f=await fixture(),data:any=payment(),get=vi.fn(()=>V);if(mode==='amount')data.amount=1;if(mode==='currency')data.currency='EUR';if(mode==='paymentId')data.paymentId='invalid';if(mode==='bookingId')data.bookingId=B;if(mode==='reference')data.reference='LMN-'+B.replaceAll('-','').toUpperCase();if(mode==='version')data.versionId=B;if(mode==='installation')data.installationId=B;if(mode==='service')data.serviceId=B;if(mode==='schema')data.schemaVersion=1;if(mode==='state')data.state='draft';if(mode==='provider')data.provider='stripe';if(mode==='simulated')data.simulated=false;if(mode==='real')data.realPayment=true;if(mode==='production')data.productionMoney=true;if(mode==='private')data.sessionToken=f.s.sessionToken;if(mode==='getter')Object.defineProperty(data,'versionId',{get,enumerable:true});if(mode==='hidden')Object.defineProperty(data,'secret',{value:'private'});const response=json({});if(mode==='JSON')f.transport.mockResolvedValueOnce(new Response('{'));else if(mode==='transport')f.transport.mockRejectedValueOnce(Error('private'));else{vi.spyOn(response,'json').mockResolvedValue({ok:true,data});if(mode==='redirect')Object.defineProperty(response,'redirected',{value:true});if(mode==='status')Object.defineProperty(response,'status',{value:201});f.transport.mockResolvedValueOnce(response);}await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'unknown'});expect(get).not.toHaveBeenCalled();expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});await expect(f.c.holdPaidJourneyCustomerFieldSlot(f.s as never,f.selected,input,{origin})).rejects.toMatchObject({delivery:'not_sent'});await expect(f.c.issuePaidJourneySession(I)).rejects.toMatchObject({delivery:'not_sent'});await expect(f.c.issuePaidJourneyCustomerFieldSession(I,{origin})).rejects.toMatchObject({delivery:'not_sent'});await expect(f.c.setServiceActive(T,S,false)).rejects.toThrow();expect(f.transport).toHaveBeenCalledOnce();f.c.signOut();expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'blocked'});expect(JSON.stringify(f.c.paidJourneyCustomerFieldPaymentState())).not.toContain(f.s.sessionToken);});
 it.each([['INVALID_REQUEST',400],['FORBIDDEN',403],['NOT_AVAILABLE',404],['CONFLICT',409],['UNSUPPORTED_CONFIG',422],['RATE_LIMITED',429]] as const)('retains hold after exact known rejection %s',async(code,status)=>{const f=await fixture();f.transport.mockResolvedValueOnce(json({ok:false,code},status));await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'rejected'});expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'ready'});expect(f.c.paidJourneyCustomerFieldHoldState()).toEqual({phase:'held',receipt:f.hold});expect(f.transport).toHaveBeenCalledOnce();});
 it('401 drops actor but never clears financial uncertainty',async()=>{const f=await fixture();f.transport.mockResolvedValueOnce(json({ok:false,code:'UNAUTHENTICATED'},401));await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'unknown'});expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'blocked'});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).toHaveBeenCalledOnce();});
 it.each(['abort','auth','expiry','doubleclick','mutation'])('handles delayed response %s without replacing the attempt',async mode=>{const f=await fixture(),controller=new AbortController();let finish!:(value:unknown)=>void;const response=json({});vi.spyOn(response,'json').mockImplementation(()=>new Promise(resolve=>finish=resolve));f.transport.mockResolvedValueOnce(response);const write=f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,signal:controller.signal});await Promise.resolve();let clock:ReturnType<typeof vi.spyOn>|undefined;if(mode==='abort')controller.abort();if(mode==='auth')f.c.signOut();if(mode==='expiry')clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.s.expiresAt));if(mode==='doubleclick')await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});if(mode==='mutation'){f.s.render.service.price.amount=1;f.s.sessionToken='mutated';}finish({ok:true,data:payment()});try{if(mode==='doubleclick'||mode==='mutation')await expect(write).resolves.toMatchObject({amount:12500});else await expect(write).rejects.toMatchObject({delivery:'unknown'});expect(f.transport).toHaveBeenCalledOnce();expect(f.transport.mock.calls[0]![1]?.body).toBe('{}');}finally{clock?.mockRestore();}});
 it('read availability cannot reconcile unknown financial write',async()=>{const f=await fixture();f.transport.mockRejectedValueOnce(Error('lost'));await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'unknown'});f.transport.mockResolvedValueOnce(json({ok:true,data:{schemaVersion:2,installationId:I,versionId:V,serviceId:S,durationMinutes:60,slots:[slot]}}));await f.c.readPaidJourneyCustomerFieldAvailability(f.s as never,{from:'2030-01-01T00:00:00Z',to:'2030-01-02T00:00:00Z'},{origin});expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).toHaveBeenCalledTimes(2);});
 it.each(['authABA','abort','forged','lost'])('actual HTTP delayed financial body %s never retries or falls back',async mode=>{const f=await fixture(),controller=new AbortController();let began!:()=>void,finish!:()=>void;const started=new Promise<void>(resolve=>began=resolve);let calls=0;const server=createServer((req,res)=>{calls++;expect(req.method).toBe('POST');expect(req.url).toBe('/api/public/paid-journey-customer-field-flow-sessions/mock-payment');expect(req.headers.origin).toBe(origin);expect(req.headers.authorization).toBe('Bearer '+f.s.sessionToken);expect(req.headers.apikey).toBeUndefined();let body='';req.on('data',part=>body+=part);req.on('end',()=>{expect(body).toBe('{}');res.writeHead(200,{'content-type':'application/json'});res.write('{"ok":true,"data":');finish=()=>mode==='lost'?res.destroy():res.end(JSON.stringify(mode==='forged'?{...payment(),amount:1}:payment())+'}');began();});});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const addr=server.address();if(!addr||typeof addr==='string')throw Error('loopback');let actor=T;f.transport.mockImplementation(async(url,init)=>String(url).includes('/auth/v1/token')?json({access_token:'private'}):String(url).endsWith('/auth/v1/user')?json({id:actor}):fetch('http://127.0.0.1:'+addr.port+new URL(String(url)).pathname,init));try{const write=f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,signal:controller.signal}),failure=expect(write).rejects.toMatchObject({delivery:'unknown'});await started;if(mode==='authABA')for(const id of [B,T]){actor=id;await f.c.signIn('fixture@example.test','fixture');}if(mode==='abort')controller.abort();finish();await failure;expect(calls).toBe(1);await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});expect(calls).toBe(1);}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}});
});
describe('additional V9 payment retained authority gates',()=>{
 it.each(['none','unknown'] as const)('requires verified held state, not %s',async mode=>{const f=await fixture(mode);await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).not.toHaveBeenCalled();});
 it('pre-aborted input sends no financial attempt',async()=>{const f=await fixture(),controller=new AbortController();controller.abort();await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,signal:controller.signal})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).not.toHaveBeenCalled();expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'ready'});});
 it('hold expiry while reading response retains unknown without accepting stale receipt',async()=>{const f=await fixture();let finish!:(value:unknown)=>void;const response=json({});vi.spyOn(response,'json').mockImplementation(()=>new Promise(resolve=>finish=resolve));f.transport.mockResolvedValueOnce(response);const attempt=f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin});await Promise.resolve();const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.hold.expiresAt));finish({ok:true,data:payment()});try{await expect(attempt).rejects.toMatchObject({delivery:'unknown'});expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).toHaveBeenCalledOnce();}finally{clock.mockRestore();}});
 it.each(['identity','replay','negative'])('known confirmation replay rejects divergent result %s and hides previous receipt',async mode=>{const f=await fixture();await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin});f.transport.mockResolvedValueOnce(mode==='negative'?json({ok:false,code:'CONFLICT'},409):json({ok:true,data:{...payment(),paymentId:mode==='identity'?B:P,replayed:mode==='replay'?false:true}}));await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'unknown'});expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});expect(f.transport).toHaveBeenCalledTimes(2);});
 it('actual HTTP verified confirmation and explicit replay retain one immutable alias with no authority body',async()=>{const f=await fixture();let calls=0;const server=createServer((req,res)=>{calls++;let body='';req.on('data',part=>body+=part);req.on('end',()=>{expect(body).toBe('{}');expect(req.url).toBe('/api/public/paid-journey-customer-field-flow-sessions/mock-payment');res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({ok:true,data:{...payment(),replayed:calls>1}}));});});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const addr=server.address();if(!addr||typeof addr==='string')throw Error('loopback');f.transport.mockImplementation((url,init)=>fetch('http://127.0.0.1:'+addr.port+new URL(String(url)).pathname,init));try{const first=await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin});expect(first.realPayment).toBe(false);expect((await f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).paymentId).toBe(first.paymentId);expect(calls).toBe(2);}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}});
});

describe('V9 uncertain test payment status',()=>{
 const confirmed=()=>({schemaVersion:2,status:'confirmed',installationId:I,versionId:V,serviceId:S,
  reference:payment().reference,amount:12500,currency:'USD',simulated:true});
 async function uncertain(){
  const f=await fixture();
  f.transport.mockRejectedValueOnce(Error('response lost'));
  await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'unknown'});
  return f;
 }
 it('uses a read-only GET with the original private session after the hold deadline',async()=>{
  const f=await uncertain();
  const token=f.s.sessionToken;
  f.s.sessionToken='different';
  const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.hold.expiresAt)+1);
  try{
   f.transport.mockResolvedValueOnce(json({ok:true,data:confirmed()}));
   const status=await f.c.readPaidJourneyCustomerFieldPaymentStatus({origin});
   expect(status).toEqual(confirmed());
   expect(Object.isFrozen(status)).toBe(true);
   expect(f.transport.mock.calls[1]).toEqual([
    'https://api.example.test/api/public/paid-journey-customer-field-flow-sessions/payment-status',
    {method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{Origin:origin,Authorization:'Bearer '+token}},
   ]);
   expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});
   await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin,retry:true})).rejects.toMatchObject({delivery:'not_sent'});
   expect(f.transport).toHaveBeenCalledTimes(2);
  }finally{clock.mockRestore();}
 });
 it('leaves a valid unverified read inconclusive and the writer fenced',async()=>{
  const f=await uncertain();
  const data={schemaVersion:2,status:'unverified'};
  f.transport.mockResolvedValueOnce(json({ok:true,data}));
  await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin})).resolves.toEqual(data);
  await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});
  expect(f.transport).toHaveBeenCalledTimes(2);
 });
 it.each([
  {installationId:B},{versionId:B},{serviceId:B},{reference:'LMN-'+B.replaceAll('-','').toUpperCase()},
  {amount:123},{currency:'EUR'},{paymentId:P},{simulated:false},
 ])('withholds a nonmatching or unscoped receipt %o',async patch=>{
  const f=await uncertain();
  f.transport.mockResolvedValueOnce(json({ok:true,data:{...confirmed(),...patch}}));
  await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin})).rejects.toMatchObject({delivery:'unknown'});
  expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'unknown'});
 });
 it('does not dispatch for a ready, wrong-origin, aborted or expired context',async()=>{
  const fresh=await fixture(),f=await uncertain(),controller=new AbortController();
  controller.abort();
  await expect(fresh.c.readPaidJourneyCustomerFieldPaymentStatus({origin})).rejects.toMatchObject({delivery:'not_sent'});
  await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin:'https://other.example.test'})).rejects.toMatchObject({delivery:'not_sent'});
  await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin,signal:controller.signal})).rejects.toMatchObject({delivery:'not_sent'});
  const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(f.s.expiresAt));
  try{
   await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin})).rejects.toMatchObject({delivery:'not_sent'});
  }finally{clock.mockRestore();}
  expect(fresh.transport).not.toHaveBeenCalled();
  expect(f.transport).toHaveBeenCalledOnce();
 });
 it.each(['new read','sign out','abort'] as const)('ignores a delayed result after %s',async action=>{
  const f=await uncertain(),controller=new AbortController(),slow=json({});
  let finish!:(value:unknown)=>void;
  vi.spyOn(slow,'json').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  f.transport.mockResolvedValueOnce(slow);
  const read=f.c.readPaidJourneyCustomerFieldPaymentStatus({origin,signal:controller.signal});
  const rejected=expect(read).rejects.toMatchObject({delivery:'unknown'});
  await Promise.resolve();
  if(action==='new read'){
   f.transport.mockResolvedValueOnce(json({ok:true,data:confirmed()}));
   await expect(f.c.readPaidJourneyCustomerFieldPaymentStatus({origin})).resolves.toEqual(confirmed());
  }else if(action==='sign out')f.c.signOut();
  else controller.abort();
  finish({ok:true,data:confirmed()});
  await rejected;
  expect(f.transport.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);
 });
});

describe('V9 reload recovery runtime entry points',()=>{
 const route='https://api.example.test/api/public/paid-journey-customer-field-installations/'+I+'/payment-recovery';
 it('retains the same recovery claim across a lost prepare response and never sends payment while preparing',async()=>{
  const f=await fixture();
  f.transport.mockRejectedValueOnce(Error('lost prepare response'));
  await expect(f.c.preparePaidJourneyCustomerFieldPaymentRecovery(f.s as never,{origin})).rejects.toThrow();
  f.transport.mockResolvedValueOnce(json({ok:true,data:{schemaVersion:2,installationId:I,expiresAt:f.s.expiresAt}}));
  const claim=await f.c.preparePaidJourneyCustomerFieldPaymentRecovery(f.s as never,{origin});
  expect(claim).toMatchObject({installationId:I,expiresAt:f.s.expiresAt,token:expect.stringMatching(/^v9r_/)});
  expect(f.transport.mock.calls.map(([url])=>url)).toEqual([route,route]);
  expect(f.transport.mock.calls[0]![1]?.body).toBe(f.transport.mock.calls[1]![1]?.body);
  expect(JSON.parse(String(f.transport.mock.calls[0]![1]?.body))).toEqual({recoveryDigest:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(String(f.transport.mock.calls[0]![1]?.body)).not.toContain(claim.token);
  expect(f.c.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'ready'});
 });
 it('blocks payment while recovery preparation is pending after the caller opts in',async()=>{
  const f=await fixture();
  let entered!:()=>void;
  let complete!:(response:Response)=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  f.transport.mockImplementationOnce(()=>new Promise<Response>(resolve=>{complete=resolve;entered();}));
  const preparing=f.c.preparePaidJourneyCustomerFieldPaymentRecovery(f.s as never,{origin});
  await started;
  await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});
  expect(f.transport.mock.calls.map(([url])=>url)).toEqual([route]);
  complete(json({ok:true,data:{schemaVersion:2,installationId:I,expiresAt:f.s.expiresAt}}));
  await expect(preparing).resolves.toMatchObject({installationId:I});
  await expect(f.c.mockPayPaidJourneyCustomerField(f.s as never,{origin})).resolves.toEqual(payment());
 });
 it('requires the original held session before dispatch, and permits a read-only restored runtime',async()=>{
  const f=await fixture();
  const alternate={...f.s,installationId:B};
  await expect(f.c.preparePaidJourneyCustomerFieldPaymentRecovery(alternate as never,{origin})).rejects.toMatchObject({delivery:'not_sent'});
  expect(f.transport).not.toHaveBeenCalled();
  const transport=vi.fn<typeof fetch>().mockResolvedValue(json({ok:true,data:{schemaVersion:2,status:'unverified'}}));
  const restored=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:T,bookingApiOrigin:'https://api.example.test'},transport);
  const token='v9r_'+f.s.sessionToken;
  await expect(restored.readPaidJourneyCustomerFieldPaymentRecovery(I,{origin,token,expiresAt:f.s.expiresAt})).resolves.toEqual({schemaVersion:2,status:'unverified'});
  expect(transport.mock.calls[0]).toEqual([route,expect.objectContaining({method:'GET',headers:{Origin:origin,Authorization:'Bearer '+token}})]);
  expect(transport.mock.calls[0]?.[1]?.body).toBeUndefined();
  expect(restored.paidJourneyCustomerFieldPaymentState()).toEqual({phase:'ready'});
 });
});
