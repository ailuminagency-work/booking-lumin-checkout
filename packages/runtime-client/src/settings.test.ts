import {expect,it,vi} from 'vitest';
import {ProviderKey, ownerCommandBytes, type SaveOperatingSettings} from '@lumin/contracts';
import {createSettingsClient} from './settings';

const tenant='71ca4e21-7e37-4d21-b638-6bc2424585e4';
const identity:SaveOperatingSettings={action:'identity',revision:0,idempotencyKey:'unique-attempt-0001',
  name:'Test',email:'',phone:'+12025550101',locale:'en-US',timezone:'UTC',websiteUrl:'',acknowledgeTimezone:false};
const settings={tenantId:tenant,revision:1,status:'active',businessType:'VEHICLE_RENTAL',name:'Test',slug:'test',
  phone:identity.phone,locale:'en-US',email:'',websiteUrl:'',currency:'USD',timezone:'UTC',timezoneLocked:false,
  setupSource:'manual',setupWebsiteUrl:'',defaults:null,lastMutationId:identity.idempotencyKey,lastLocationId:null,locations:[]};
const refresh={action:'refresh',provider:'payment',revision:7} as const;
const now='2026-01-01T12:15:00.000Z';
function connections(patch:Record<string,unknown>={}){
  const connections=ProviderKey.options.map(provider=>provider==='payment'?
    {provider,revision:8,status:'CONNECTED',accountLabel:'Test account · befa32',checkedAt:now,expiresAt:null,
     capabilities:['Test charges','Test payouts'],...patch}:
    {provider,revision:0,status:'NOT_CONNECTED',accountLabel:null,checkedAt:null,expiresAt:null,capabilities:[]});
  return {tenantId:tenant,mode:'TEST',connections,intent:null};
}
function fixture(...responses:unknown[]){
  const auth={generation:1,token:'synthetic-owner-access'},invalidate=vi.fn();
  const transport=vi.fn(async (_url:Parameters<typeof fetch>[0],_options?:RequestInit)=>{
    const payload=responses.shift();
    if(payload instanceof Error)throw payload;
    if(typeof payload==='number')return new Response(null,{status:payload});
    if(typeof payload==='function')return payload();
    return Response.json({ok:true,data:payload});
  });
  const client=createSettingsClient('https://api.example.test',transport,()=>({...auth}),invalidate);
  return {auth,transport,client,invalidate};
}

const leadRequest={action:'createLead',name:'Test User',email:'Owner@Example.test',
  serviceId:crypto.randomUUID(),idempotencyKey:crypto.randomUUID()} as const;
async function leadSnapshot(){
  const hash=await crypto.subtle.digest('SHA-256',ownerCommandBytes(leadRequest));
  const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  const id=crypto.randomUUID();
  return {tenantId:tenant,timezone:'UTC',now,services:[],bookings:[],customers:[],
    leads:[{id,revision:0,name:leadRequest.name,email:leadRequest.email.toLowerCase(),serviceId:leadRequest.serviceId,
      phone:null,requestedDate:null,notes:null,state:'NEW',createdAt:now,bookingId:null,customerId:null}],
    receipt:{objectId:id,revision:0,idempotencyKey:leadRequest.idempotencyKey,action:'createLead',digest}};
}
it('reconciles a lost lead acknowledgement by reading its own receipt exactly once',async()=>{
  const state=await leadSnapshot();
  const {client,transport}=fixture(new Error('acknowledgement lost'),state);
  await expect(client.saveOwnerOperation(tenant,leadRequest)).resolves.toEqual(state);
  expect(transport.mock.calls.map(([,init])=>init?.method)).toEqual(['POST','GET']);
  expect(transport.mock.calls[1]?.[0]).toBe('https://api.example.test/api/owner-operations?tenantId='+tenant+
    '&receipt='+leadRequest.idempotencyKey);
});
it('rejects a success reply when the fresh lead, receipt or revision disagrees',async()=>{
  const state=await leadSnapshot();
  for(const [readback,kind] of [
    [{...state,receipt:null},'unknown'],
    [{...state,receipt:{...state.receipt,digest:'0'.repeat(64)}},'stale'],
    [{...state,leads:[{...state.leads[0],revision:1}]},'stale'],
    [{...state,leads:[{...state.leads[0],email:'different@example.test'}]},'unknown'],
    [new Error('read unavailable'),'unknown'],
  ] as const){
    const {client,transport}=fixture(state,readback);
    await expect(client.saveOwnerOperation(tenant,leadRequest)).rejects.toMatchObject({kind});
    expect(transport.mock.calls.map(([,init])=>init?.method)).toEqual(['POST','GET']);
  }
});
it('stops reconciliation if the owner signs out during an operation',async()=>{
  const f=fixture(()=>{f.auth.generation++;throw new Error('transport dropped');});
  await expect(f.client.saveOwnerOperation(tenant,leadRequest)).rejects.toMatchObject({kind:'session'});
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it('recovers an exact normalized write from an independent read without resubmitting',async()=>{
  const {client,transport}=fixture(new Error('reply lost'),settings);
  expect(await client.save(tenant,{...identity,phone:'+1 (202) 555-0101'})).toEqual(settings);
  expect(transport.mock.calls.map(([,options])=>options?.method)).toEqual(['POST','GET']);
  expect(transport.mock.calls[1]?.[1]).toMatchObject({cache:'no-store',credentials:'omit',redirect:'error'});
});
it.each([{phone:'+12025550102'},{lastMutationId:'different-attempt-1'},{revision:2},{tenantId:crypto.randomUUID()},
  {label:'unexpected'}])('rejects mismatched business readback %j',async change=>{
  const {client}=fixture(settings,{...settings,...change});
  await expect(client.save(tenant,identity)).rejects.toMatchObject({kind:'revision' in change?'stale':'unknown'});
});
it('does not continue a lost acknowledgement under a replacement login',async()=>{
  const f=fixture(()=>{f.auth.generation++;return Response.json({ok:true,data:settings});});
  await expect(f.client.save(tenant,identity)).rejects.toMatchObject({kind:'session'});
  expect(f.transport).toHaveBeenCalledTimes(1);
});
it('invalidates the session if access expires during readback',async()=>{
  const f=fixture(settings,401);
  await expect(f.client.save(tenant,identity)).rejects.toMatchObject({kind:'session'});
  expect(f.invalidate).toHaveBeenCalledOnce();
});
it.each([403,409,400])('does not retry a rejected mutation (%s)',async status=>{
  const f=fixture(status);
  await expect(f.client.save(tenant,identity)).rejects.toThrow();
  expect(f.transport).toHaveBeenCalledTimes(1);
});
it('only returns the verified connection read',async()=>{
  const f=fixture(connections(),connections());
  expect(await f.client.changeProvider(tenant,refresh)).toEqual(connections());
  expect(f.transport).toHaveBeenCalledTimes(2);
});
it.each([{checkedAt:null},{checkedAt:'2026-01-01T12:15:05.000Z'},{accountLabel:null},{accountLabel:'Test account · 123abc'},
  {capabilities:['Test charges']},{revision:7},{revision:9},{secret:'example'}])('rejects incompatible provider readback %j',async change=>{
  const f=fixture(connections(),connections(change));
  await expect(f.client.changeProvider(tenant,refresh)).rejects.toMatchObject({kind:'unknown'});
});
it('refuses a consistent pair of receipts for a newer operation',async()=>{
  const f=fixture(connections({revision:9}),connections({revision:9}));
  await expect(f.client.changeProvider(tenant,refresh)).rejects.toMatchObject({kind:'unknown'});
});
it('refuses a connected result for disconnect, even when both responses agree',async()=>{
  const f=fixture(connections(),connections());
  await expect(f.client.changeProvider(tenant,{...refresh,action:'disconnect'})).rejects.toMatchObject({kind:'unknown'});
});
it('drops a provider intent outside the authorization handoff',async()=>{
  const f=fixture({...connections({status:'AUTHORIZING',expiresAt:now,capabilities:[]}),
    intent:{provider:'payment',expiresAt:now,state:'x'.repeat(43)}});
  await expect(f.client.providers(tenant)).rejects.toMatchObject({kind:'dependency'});
});
it('cannot change currency, account status or capabilities from the browser',async()=>{
  const f=fixture();
  await expect(f.client.save(tenant,{...identity,currency:'EUR'} as SaveOperatingSettings)).rejects.toMatchObject({kind:'invalid'});
  await expect(f.client.changeProvider(tenant,{...refresh,status:'CONNECTED'} as typeof refresh)).rejects.toMatchObject({kind:'invalid'});
  expect(f.transport).not.toHaveBeenCalled();
});
