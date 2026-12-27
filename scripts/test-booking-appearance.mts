// Real codec, authenticated RuntimeClient calls and a fresh local database.
// An in-process transport supplies synthetic auth and binds the request to
// the actual PostgreSQL RPC. No hosted PostgREST or remote project is used.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {createRuntimeClient} from '../packages/runtime-client/src/index';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use the network denial guard');
const bundle=await build({
  stdin:{resolveDir:process.cwd(),contents:[
    'export * from "./packages/flow-ui/src/v5-codec";',
    'export {defaultAppearance} from "./packages/flow-ui/src/v5-appearance";',
  ].join('\n')},
  bundle:true,format:'esm',platform:'browser',write:false,loader:{'.css':'empty'},minify:true,
  define:{'process.env.NODE_ENV':'"production"'},
});
const {defaultAppearance,encodeAppearance,decodeAppearance,installationAppearance,installationFragment}=
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0]!.contents).toString('base64'));

await withWaveOneDatabase(async pool=>{
  const tenantId=randomUUID(),actor=randomUUID();
  await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,'studio-owner@example.test']);
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Studio','studio','UTC','USD')",[tenantId]);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[tenantId,actor]);
  const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic_fixture',tenantId};
  let writes=0,loseReply=false;
  const conflicts:string[]=[];
  const transport:typeof fetch=async(input,init)=>{
    if(String(input).includes('/token?'))return Response.json({access_token:'synthetic-owner'});
    if(String(input).endsWith('/user'))return Response.json({id:actor});
    assert.equal(String(input),config.url+'/rest/v1/rpc/booking_appearance');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer synthetic-owner');
    const body=JSON.parse(String(init?.body));
    if(body.p_design!==null)writes++;
    const connection=await pool.connect();
    try{
      await connection.query('begin');
      await connection.query('set local role authenticated');
      await connection.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor})]);
      const result=await connection.query(
        'select public.booking_appearance(p_tenant=>$1,p_expected_revision=>$2,p_design=>$3,p_name=>$4,p_mutation=>$5) as receipt',
        [body.p_tenant,body.p_expected_revision,body.p_design,body.p_name,body.p_mutation]);
      await connection.query('commit');
      if(loseReply&&body.p_design!==null){loseReply=false;throw new Error('Lost successful reply');}
      return Response.json(result.rows[0].receipt);
    }catch(error){
      await connection.query('rollback');
      if((error as {code?:string}).code!=='40001')throw error;
      conflicts.push(body.p_mutation);
      return Response.json({},{status:409});
    }finally{connection.release();}
  };
  async function editor(){
    const client=createRuntimeClient(config,transport);
    await client.signIn('studio-owner@example.test','fixture');
    return client;
  }
  const a=await editor(),b=await editor();
  const logoId=randomUUID();
  const design=encodeAppearance(defaultAppearance,logoId);
  assert.equal(installationAppearance(design),null);
  const first=await Promise.allSettled([a,b].map(client=>client.bookingAppearance(tenantId,{revision:0,design})));
  assert.equal(first.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(conflicts.length,1);
  assert.equal(writes,2);
  const saved=await b.bookingAppearance(tenantId);
  assert.deepEqual(saved,{revision:1,design,themes:[]});
  const privateView=decodeAppearance(saved.design);
  assert.equal(privateView.logoId,logoId);
  const alternate={...privateView.value,theme:'minimal',accent:'#126575'};
  const theme={name:'Reusable',design:encodeAppearance(alternate)};
  loseReply=true;
  const after=await a.bookingAppearance(tenantId,{revision:saved.revision,...theme});
  assert.deepEqual(after,{revision:2,design,themes:[theme]});
  assert.equal(writes,3);
  await assert.rejects(b.bookingAppearance(tenantId,{revision:1,design:theme.design}),/reload/i);
  assert.equal(conflicts.length,2);
  assert.equal(writes,4);
  const reopened=await (await editor()).bookingAppearance(tenantId);
  assert.deepEqual(reopened,after);
  const applied=decodeAppearance(reopened.themes[0]!.design);
  assert.deepEqual(applied,{value:alternate});
  const legacy='#bl1-121210020100112012';
  const publicLink=installationFragment(privateView.value,legacy);
  assert.deepEqual(installationAppearance(publicLink)?.value,defaultAppearance);
  assert.ok(installationAppearance(publicLink)?.guided);
  assert.equal((await pool.query('select count(*)::int n from public.flow_installations')).rows[0].n,0);
  console.log('PASS concurrent appearance saves, theme recovery, fresh account readback and private logo exclusion');
});
