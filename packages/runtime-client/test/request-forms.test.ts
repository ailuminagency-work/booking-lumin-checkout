import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenant='11111111-1111-4111-8111-111111111111',flowId='22222222-2222-4222-8222-222222222222';
const serviceId='33333333-3333-4333-8333-333333333333',versionId='44444444-4444-4444-8444-444444444444';
const installationId='55555555-5555-4555-8555-555555555555',another='66666666-6666-4666-8666-666666666666';
const checkout='https://booking-lumin-checkout-staging-staging.up.railway.app';
const service={id:serviceId,name:'Consultation',durationMinutes:30,questions:[
  {kind:'quantity' as const,id:'guests',prompt:'Guests',required:true,choices:[],minQty:1,maxQty:4},
  {kind:'single_choice' as const,id:'area',prompt:'Area',required:true,choices:[{id:'north',label:'North'}]},
]};
const input={service,flowId,name:'Ask for a time',order:['area','guests'],revision:0};
const config={key:'request',steps:input.order.map((questionKey,i)=>({key:'question-'+i,questionKey,kind:'question',required:true}))};
function deferred(){
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  return {pending,release};
}
async function fixture(){
  const state={saved:false,published:false,lose:false,readWrong:false,deny:0,block:undefined as undefined|Promise<void>,
    saveCalls:0,publishCalls:0,wrong:''};
  const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
  const ok=(data:unknown)=>json({ok:true,data});
  const transport=vi.fn<typeof fetch>(async(target,init)=>{
    const url=new URL(String(target)),route=url.pathname;
    if(route==='/auth/v1/token')return json({access_token:'synthetic'});
    if(new Headers(init?.headers).get('Authorization')!=='Bearer synthetic')return json({},401);
    if(route==='/auth/v1/user')return json({id:another});
    if(state.deny)return json({},state.deny);
    if(route.startsWith('/rest/')){
      if(url.searchParams.get('tenant_id')!=='eq.'+tenant||url.searchParams.get('flow_id')!=='eq.'+flowId)return json({},403);
      const row={tenant_id:state.wrong==='tenant'?another:tenant,flow_id:flowId};
      if(route==='/rest/v1/flow_versions')return json([{...row,id:versionId,render_schema_version:1,
        submission_mode:state.wrong==='mode'?'paid_service_request':'unconfirmed_request',source_revision:1,config}]);
      if(route==='/rest/v1/flow_installations')return json([{...row,id:installationId,version_id:state.wrong==='version'?another:versionId,
        allowed_origins:[state.wrong==='origin'?'https://other.invalid':checkout]}]);
    }
    if(url.searchParams.get('tenantId')!==tenant)return json({},403);
    if(route==='/api/services')return ok({services:[service]});
    if(route==='/api/flows')return ok({flows:state.saved?[{flowId,name:input.name,status:state.published?'active':'draft',
      revision:1,serviceId,publishedVersionId:state.published?versionId:null}]:[]});
    if(route==='/api/flows/'+flowId+'/draft'){
      if(init?.method==='POST'){
        state.saveCalls++;
        await state.block;
        state.saved=true;
        if(state.lose)throw Error('Lost save');
        return ok({flowId,revision:1});
      }
      return state.saved?ok({flowId,serviceId,name:state.readWrong?'Other':input.name,revision:1,config,service}):json({},404);
    }
    if(route==='/api/flows/'+flowId+'/publish'){
      state.publishCalls++;
      state.published=true;
      if(state.lose)throw Error('Lost publication');
      return ok({versionId,installationId,hostedPath:state.wrong==='path'?'/checkout/flow/'+another:'/checkout/flow/'+installationId});
    }
    return json({},404);
  });
  const client=createRuntimeClient({url:'https://workspace.supabase.co',tenantId:tenant,publishableKey:'sb_publishable_synthetic',
    bookingApiOrigin:'https://booking-api.example.test'},transport);
  await client.signIn('owner@example.test','synthetic');
  return {client,state,forms:client.requestForms,transport};
}

it('reads eligible questions, checks draft contents, reconciles lost writes and reuses the verified installation',async()=>{
  const {forms,state,transport}=await fixture();
  expect(await forms.catalog(tenant)).toEqual({services:[service],flows:[]});
  state.lose=true;
  const saved=await forms.save(tenant,input);
  expect(saved).toEqual({...input,revision:1});
  const receipt=await forms.publish(tenant,saved,checkout);
  expect(receipt).toEqual({versionId,installationId,hostedPath:'/checkout/flow/'+installationId});
  expect(await forms.publish(tenant,saved,checkout)).toEqual(receipt);
  expect(state.saveCalls).toBe(1);
  expect(state.publishCalls).toBe(1);
  const writes=transport.mock.calls.filter(([url,init])=>String(url).includes('/api/')&&init?.method==='POST');
  expect(writes.map(([,init])=>JSON.parse(String(init!.body)))).toEqual([
    {serviceId,config,name:input.name,expectedRevision:0},{expectedRevision:1,allowedOrigins:[checkout]},
  ]);
});
it('rejects changed submission fields and unapproved Checkout origins before sending',async()=>{
  const {forms,state}=await fixture();
  await expect(forms.save(tenant,{...input,order:['guests','guests']})).rejects.toMatchObject({kind:'invalid'});
  await expect(forms.publish(tenant,{...input,revision:1},checkout+'.example.test')).rejects.toMatchObject({kind:'invalid'});
  expect(state.saveCalls+state.publishCalls).toBe(0);
});
it('does not trust a successful draft acknowledgement when the read disagrees',async()=>{
  const {forms,state}=await fixture();
  state.readWrong=true;
  await expect(forms.save(tenant,input)).rejects.toMatchObject({kind:'unknown'});
});
it.each(['tenant','version','mode','path','origin'])('rejects mismatched publication %s',async mismatch=>{
  const {forms,state}=await fixture();
  const saved=await forms.save(tenant,input);
  state.wrong=mismatch;
  await expect(forms.publish(tenant,saved,checkout)).rejects.toMatchObject({kind:'unknown'});
});
it('blocks concurrent writes, then prevents a late response crossing sign-ins',async()=>{
  const {client,state,forms}=await fixture();
  const gate=deferred();
  state.block=gate.pending;
  const first=forms.save(tenant,input);
  await expect(forms.save(tenant,input)).rejects.toMatchObject({kind:'stale'});
  client.signOut();
  await client.signIn('other@example.test','other');
  gate.release();
  await expect(first).rejects.toMatchObject({kind:'session'});
  expect(state.saveCalls).toBe(1);
});
it('rejects unauthorized access, stale revisions and expired sessions',async()=>{
  const {forms,state}=await fixture();
  await expect(forms.catalog(another)).rejects.toMatchObject({kind:'forbidden'});
  state.deny=403;
  await expect(forms.save(tenant,input)).rejects.toMatchObject({kind:'forbidden'});
  state.deny=409;
  await expect(forms.save(tenant,input)).rejects.toMatchObject({kind:'stale'});
  state.deny=401;
  await expect(forms.save(tenant,input)).rejects.toMatchObject({kind:'session'});
  state.deny=0;
  await expect(forms.catalog(tenant)).rejects.toMatchObject({kind:'session'});
});
