import {expect,it,vi} from 'vitest';
import {createRuntimeClient,type BookingAppearance,type BookingAppearanceWrite} from '../src/index';

const tenantId='11111111-1111-4111-8111-111111111111';
const userId='33333333-3333-4333-8333-333333333333';
const design='#bl5-YWJj_y0-';
const theme={name:'Evening',design:'#bl5-B'};
const read={p_tenant:tenantId,p_expected_revision:null,p_design:null,p_name:null,p_mutation:null};
const empty={tenantId,revision:0,design:null,themes:[],mutationId:null};
type Input={p_tenant:string;p_expected_revision:number|null;p_design:string|null;p_name:string|null;p_mutation:string|null};
type Stored=BookingAppearance & {tenantId:string; mutationId:string|null};

async function fixture(){
  const url='https://example.supabase.co';
  const state:{row:Stored}={row:empty};
  function apply(body:Input){
    if(body.p_design!==null){
      expect(body.p_expected_revision).toBe(state.row.revision);
      const {p_name:name,p_design:design}=body;
      state.row={...state.row,revision:state.row.revision+1,mutationId:body.p_mutation,
        ...(name===null?{design}:{themes:[...state.row.themes.filter(item=>item.name!==name),{name,design}]})};
    }
    return Response.json(state.row);
  }
  const rpc=vi.fn<(body:Input)=>Promise<Response>>(async input=>apply(input));
  const client=createRuntimeClient({url,publishableKey:'sb_publishable_synthetic_fixture',tenantId,
    allowMembershipDiscovery:true},async(input,init)=>{
    if(String(input).includes('/token?'))return Response.json({access_token:'synthetic-owner'});
    if(String(input).endsWith('/user'))return Response.json({id:userId});
    expect(String(input)).toBe(url+'/rest/v1/rpc/booking_appearance');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-owner');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return rpc(JSON.parse(String(init?.body)));
  });
  await client.signIn('owner@example.test','synthetic');
  const load=()=>client.bookingAppearance(tenantId);
  const save=(write:BookingAppearanceWrite={revision:0,design})=>client.bookingAppearance(tenantId,write);
  return {client,rpc,load,save,state,apply};
}

it('reads without creating a row, separately saves defaults and themes, and verifies every write',async()=>{
  const {rpc,load,save}=await fixture();
  await expect(load()).resolves.toEqual({revision:0,design:null,themes:[]});
  await expect(save({revision:0,...theme})).resolves.toEqual({revision:1,design:null,themes:[theme]});
  await expect(save({revision:1,design})).resolves.toEqual({revision:2,design,themes:[theme]});
  const updated={...theme,design:'#bl5-new'};
  await expect(save({revision:2,...updated})).resolves.toEqual({revision:3,design,themes:[updated]});
  await expect(load()).resolves.toEqual({revision:3,design,themes:[updated]});
  const mutation=expect.stringMatching(/^[a-f0-9-]{36}$/);
  expect(rpc.mock.calls).toEqual([
    [read],[{...read,p_expected_revision:0,p_design:theme.design,p_name:theme.name,p_mutation:mutation}],[read],
    [{...read,p_expected_revision:1,p_design:design,p_mutation:mutation}],[read],
    [{...read,p_expected_revision:2,p_design:updated.design,p_name:theme.name,p_mutation:mutation}],[read],[read],
  ]);
  expect(new Set(rpc.mock.calls.map(([input])=>input.p_mutation).filter(Boolean)).size).toBe(3);
});

it('reconciles a lost theme reply by reading once without replaying the write',async()=>{
  const {rpc,save,apply}=await fixture();
  rpc.mockImplementationOnce(async body=>{apply(body);throw new Error('reply lost');});
  await expect(save({revision:0,...theme})).resolves.toEqual({revision:1,design:null,themes:[theme]});
  expect(rpc.mock.calls.map(([request])=>request.p_design)).toEqual([theme.design,null]);
});

it('does not mistake an identical concurrent save by another editor for its own receipt',async()=>{
  const {rpc,save,state}=await fixture();
  state.row={...empty,revision:1,design,mutationId:userId};
  rpc.mockResolvedValueOnce(Response.json({},{status:409}));
  await expect(save()).rejects.toThrow(/reload/i);
  expect(rpc).toHaveBeenCalledTimes(2);
});

it.each([
  ['other tenant',{tenantId:userId}],
  ['different design',{design:theme.design}],
  ['wrong revision',{revision:2}],
  ['invalid mutation',{mutationId:null}],
  ['extra fields',{serviceId:userId}],
  ['wrong version',{design:'#bl1-121210020100112012'}],
  ['untrusted theme',{themes:[{name:'Bad',design:'javascript:1'}],revision:2}],
  ['duplicate themes',{themes:[theme,theme],revision:3}],
  ['impossible empty row',{revision:0}],
] as const)('rejects mismatched readback after a successful save (%s)',async(_label,delta)=>{
  const {rpc,save,state,apply}=await fixture();
  rpc.mockImplementationOnce(async input=>apply(input))
    .mockImplementationOnce(async()=>Response.json({...state.row,...delta}));
  await expect(save()).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(2);
});

it('does not accept the right design under a different theme name',async()=>{
  const {rpc,save,state,apply}=await fixture();
  rpc.mockImplementationOnce(async input=>apply(input))
    .mockImplementationOnce(async()=>Response.json({...state.row,themes:[{...theme,name:'Another'}]}));
  await expect(save({revision:0,...theme})).rejects.toThrow(/reload/i);
});

it('fails without a verified read, then allows an explicit refresh with no extra writer',async()=>{
  const {rpc,save,load,apply}=await fixture();
  rpc.mockImplementationOnce(async body=>apply(body)).mockRejectedValueOnce(new Error('read failed'));
  await expect(save()).rejects.toThrow(/connection/i);
  await expect(load()).resolves.toEqual({revision:1,design,themes:[]});
  expect(rpc.mock.calls.map(([input])=>input.p_design)).toEqual([design,null,null]);
});

it('drops late writes after account replacement without reading as the new user',async()=>{
  const {client,rpc,save}=await fixture();
  let resolve!:(value:Response)=>void;
  rpc.mockReturnValueOnce(new Promise<Response>(done=>{resolve=done;}));
  const pending=save();
  client.signOut();
  await client.signIn('next@example.test','synthetic');
  resolve(Response.json(empty));
  await expect(pending).rejects.toThrow(/session changed/i);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('invalidates expired auth without issuing a second request',async()=>{
  const {client,rpc,save,load}=await fixture();
  const old=client.authContextRevision();
  rpc.mockResolvedValueOnce(Response.json({}, {status:401}));
  await expect(save()).rejects.toThrow(/session changed/i);
  await expect(load()).rejects.toThrow(/sign in again/i);
  expect(client.authContextRevision()).toBeGreaterThan(old);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('rejects malformed or unbounded writes before making any requests',async()=>{
  const {client,rpc,save}=await fixture();
  await expect(client.bookingAppearance('bad-id')).rejects.toThrow(/invalid/i);
  for(const value of ['#bl5-','#bl5-'+'a'.repeat(1796),'#bl1-121210020100112012',design+'\n',design+'+']){
    await expect(save({revision:0,design:value})).rejects.toThrow(/invalid/i);
  }
  for(const name of ['',' x','x ','a\nb','x'.repeat(65),'\u202e']){
    await expect(save({revision:0,design,name})).rejects.toThrow(/invalid/i);
  }
  for(const revision of [-1,1.1,Number.MAX_SAFE_INTEGER,NaN]){
    await expect(save({revision,design})).rejects.toThrow(/invalid/i);
  }
  expect(rpc).not.toHaveBeenCalled();
});
