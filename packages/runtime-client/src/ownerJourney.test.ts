import {it,expect,vi} from 'vitest';
import type {JourneyDocument,SaveJourney} from '@lumin/workflow';
import {createSettingsClient} from './settings';
import {readJourneySession} from './journey-session';

const tenantId='84b71bbd-a81b-40bc-be3a-a45c79adfe5e',serviceId='7c23294a-64be-4e32-b30a-c39bcbb2d355';
const draft:JourneyDocument={serviceId,steps:[{id:'service',kind:'service',label:'Service',condition:null,required:true}]};
const input:SaveJourney={revision:3,inventoryRevision:1,calendarRevision:2,serviceId,document:draft,
  action:'save',idempotencyKey:'wave-five-save-fixture'};
const state={tenantId,serviceId,timezone:'UTC',inventoryRevision:1,calendarRevision:2,revision:4,
  lastMutationId:input.idempotencyKey,checkoutOrigin:'https://checkout.example.test',draft,
  versions:[],activeVersionId:null,installationId:null,issues:[],publishedIssues:[]};
function fixture(overrides:Record<string,unknown>={},lost=false){
  const session={token:'test',generation:3};
  const transport=vi.fn(async(_:RequestInfo|URL,options?:RequestInit)=>{
    if(options?.method==='POST'&&lost)throw new TypeError('offline');
    return Response.json({ok:true,data:options?.method==='POST'?state:{...state,...overrides}});
  });
  const client=createSettingsClient('https://api.example.test',transport,()=>session,vi.fn());
  return {client,transport,session};
}
it('reads the exact mutation after a lost acknowledgement, without a second write',async()=>{
  const {client,transport}=fixture({},true);
  await expect(client.saveJourney(tenantId,input)).resolves.toEqual(state);
  expect(transport.mock.calls.map(([_,opts])=>opts?.method)).toEqual(['POST','GET']);
  expect(transport.mock.calls[1]?.[0]).toContain('serviceId='+serviceId);
});
it.each([
  [{tenantId:serviceId},'unknown'],[{serviceId:tenantId},'unknown'],[{lastMutationId:'different-request-01'},'unknown'],
  [{draft:null},'unknown'],[{revision:3},'unknown'],[{revision:5},'stale'],[{inventoryRevision:3},'stale'],
  [{calendarRevision:3},'stale'],[{checkoutOrigin:'*'},'unknown'],[{checkoutOrigin:'https://example.test/path'},'unknown'],
] as const)('does not turn a good acknowledgement into success on mismatching readback %o',async(patch,kind)=>{
  const {client,transport}=fixture(patch);
  await expect(client.saveJourney(tenantId,input)).rejects.toMatchObject({kind});
  expect(transport).toHaveBeenCalledTimes(2);
});
it('never follows a late write with a read as another owner',async()=>{
  const {client,session,transport}=fixture();
  const request=client.saveJourney(tenantId,input);
  session.generation++;
  await expect(request).rejects.toMatchObject({kind:'session'});
  expect(transport).toHaveBeenCalledTimes(1);
});
it('public session rejects an unverified reply and does not retry a pinned request as a new visitor',async()=>{
  const token='f'.repeat(64);
  const transport=vi.fn(async(_:RequestInfo|URL,_options?:RequestInit)=>Response.json({ok:true,data:{}}));
  await expect(readJourneySession('https://api.example.test',serviceId,token,transport)).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
  const [url,opts]=transport.mock.calls[0]!;
  expect(url).toBe('https://api.example.test/api/journey-session');
  expect(opts?.credentials).toBe('omit');
  expect(opts?.body).toBe(JSON.stringify({installationId:serviceId,token}));
});
