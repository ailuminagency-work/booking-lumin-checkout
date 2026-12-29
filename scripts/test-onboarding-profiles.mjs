// Disposable local PostgreSQL only. Exercise the existing role boundary and two competing sessions.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

await withWaveOneDatabase(async pool=>{
  for(const name of ['single_business_account','staging_business_type','existing_business_profile_initialization','business_import_draft']){
    const src=await readFile(new URL('../supabase/tests/'+name+'_tests.sql',import.meta.url),'utf8');
    // pg aborts the batch on the first exception. Only omit psql directives.
    await pool.query(src.replace(/^\\(?:set ON_ERROR_STOP on|echo\b.*)$/gm,''));
    console.log('Passed existing suite',name);
  }
  const actor=randomUUID(), tenant=randomUUID(), key=randomUUID(), other=randomUUID(), existing=randomUUID();
  const type='TOURS_EXPERIENCES';
  await pool.query("insert into auth.users(id,email) values ($1,'tour-new@example.test'),($2,'tour-existing@example.test')",[actor,other]);
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values ($1,'Tour fixture','tour-existing','America/Aruba','USD')",[existing]);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[existing,other]);
  const first=await pool.connect(),second=await pool.connect();
  const create="select public.create_staging_business($1,$2,'Island fixture',$3,'America/Aruba','USD',$4,$5) as profile";
  const same=[actor,tenant,'tour-new',type,key];
  try{
    await first.query('set role service_role');
    await second.query('set role service_role');
    await first.query('begin');
    const profile={schemaVersion:1,tenantId:tenant,businessType:type,templateVersion:1};
    assert.deepEqual((await first.query(create,same)).rows[0].profile,profile);
    // Intentionally use a different key, slug and type to bypass the ordinary replay lock.
    const rival=second.query(create,[actor,randomUUID(),'tour-rival','AUTO_DETAILING',randomUUID()]).then(()=>null,e=>e.code);
    let blocked=false;
    try{
      for(let i=0;i<100&&!blocked;i++){
        blocked=(await pool.query('select $1::int = any(pg_blocking_pids($2::int)) as waiting',[first.processID,second.processID])).rows[0].waiting;
        if(!blocked)await sleep(10);
      }
    }finally{await first.query('commit');}
    assert.equal(await rival,'42501','the second business must be refused');
    assert.equal(blocked,true,'the second session must wait for the uncommitted membership');
    assert.deepEqual((await first.query(create,[actor,randomUUID(),'tour-new',type,key])).rows[0].profile,profile);
    await assert.rejects(first.query(create,[actor,randomUUID(),'tour-new','AUTO_DETAILING',key]),{code:'40001'});
    await assert.rejects(first.query(create,[actor,randomUUID(),'tour-new','TOUR',key]),{code:'22023'});
    assert.deepEqual((await first.query('select public.owner_business_profile($1,$2) as profile',[actor,tenant])).rows[0].profile,profile);
    await assert.rejects(first.query('select public.owner_business_profile($1,$2)',[other,tenant]),{code:'42501'});
    assert.deepEqual((await first.query('select public.initialize_staging_business_profile($1,$2,$3,$4) as profile',
      [other,existing,type,randomUUID()])).rows[0].profile,{...profile,tenantId:existing});

    const websiteUrl='https://island.example.test/';
    const draft={schemaVersion:1,websiteUrl,candidates:[{
      id:'tour-type',fieldKey:'business.type',kind:'business_type',value:type,confidence:0.6,decision:'pending',
      source:{type:'website_page',url:websiteUrl,observedAt:'2026-12-03T12:00:00Z'},validation:{state:'unverified'},
    }]};
    const save='select public.save_business_import_draft($1,$2,$3,$4) as result';
    assert.equal((await first.query(save,[actor,tenant,draft,randomUUID()])).rows[0].result.status,'pending');
    draft.candidates[0].value='TOUR';
    await assert.rejects(first.query(save,[actor,tenant,draft,randomUUID()]),{code:'22023'});
    assert.deepEqual((await pool.query('select tenant_id,role from public.tenant_members where user_id=$1',[actor])).rows,
      [{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
    assert.equal((await pool.query("select id from public.tenants where slug='tour-rival'")).rowCount,0);
    for(const table of ['services','bookings','payments']){
      assert.equal((await pool.query('select 1 from public.'+table+' where tenant_id=$1',[tenant])).rowCount,0);
    }
    console.log('Passed tours profile creation, initialization, import review boundary, same-key replay and concurrent distinct-key exclusion.');
  }finally{
    first.release(true);
    second.release(true);
  }
});
