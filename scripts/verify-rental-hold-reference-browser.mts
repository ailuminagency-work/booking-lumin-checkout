import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,open,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createRentalHoldReference} from '../apps/api/src/rental-hold-reference';
import {createFlowRepository} from '../apps/api/src/repository';
import {createFrontendServer} from './serve-frontend.mjs';

// Build: node --import tsx scripts/verify-rental-hold-reference-browser.mts build
// Verify with LOCAL_RENTAL_HOLD_BROWSER=1 and a freshly migrated disposable loopback database.
// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx
// scripts/verify-rental-hold-reference-browser.mts verify <playwright-index.mjs> <new-report> <port> <database> <pgdata>
const [mode,playwrightPath,report,portText,database,databaseDirectory]=process.argv.slice(2);
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.ok(mode==='build'||mode==='verify');
assert.equal(git('status','--porcelain','--untracked-files=all'),'','Use a clean committed fixture tree');
const origin='https://rental-checkout.example.test';
const apiOrigin='https://rental-api.example.test';
const ownerOrigin='https://rental-owner.example.test';
const dist=resolve('apps/checkout/dist');
const stamp='rental-hold-reference-build.json';
for(const name of ['.env','.env.local','.env.production','.env.production.local']){
  await lstat(resolve('apps/checkout',name)).then(
    ()=>{throw Error('Use an unconfigured Checkout worktree for a synthetic build');},
    error=>{if(error.code!=='ENOENT')throw error;},
  );
}
async function digest(folder:string,hash=createHash('sha256')){
  for(const item of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(folder,item.name);
    if(path===join(dist,stamp))continue;
    if(item.isDirectory()){await digest(path,hash);continue;}
    assert.ok(item.isFile(),'Unexpected Checkout build link or device');
    hash.update(relative(dist,path).split(sep).join('/')).update('\0').update(createHash('sha256').update(await readFile(path)).digest());
  }
  return hash;
}
const identity=async()=>({commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),
  checkoutSha256:(await digest(dist)).digest('hex')});
if(mode==='build'){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
    VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin});
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('apps/checkout'),env,stdio:'inherit'});
  await writeFile(join(dist,stamp),JSON.stringify(await identity()));
  process.exit(0);
}

assert.equal(process.env.LOCAL_RENTAL_HOLD_BROWSER,'1');
assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwrightPath&&report&&isAbsolute(report)&&databaseDirectory);
const reportRelative=relative(resolve('.'),resolve(report));
assert.ok(reportRelative.startsWith('..'+sep)||isAbsolute(reportRelative),'Store evidence outside the fixture tree');
assert.match(database??'',/^lumin_rental_ref_[a-z0-9_]{1,26}$/);
assert.match(portText??'',/^[1-9]\d{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']){
  assert.equal(process.env[key],undefined,'Remove alternate database configuration');
}
const directory=await realpath(databaseDirectory);
const pathParts=relative(await realpath(tmpdir()),directory).split(sep);
assert.ok(pathParts.length===2&&/^booking-lumin-(?:rental-reference-browser|import-price-browser)-[a-f0-9]{32}$/.test(pathParts[0])&&pathParts[1]==='pgdata');
const build=await identity();
assert.deepEqual(JSON.parse(await readFile(join(dist,stamp),'utf8')),build);
const file=await open(report,'wx');
await file.writeFile('{"status":"INCOMPLETE"}');
await file.close();
const proof:any={...build,scope:'Synthetic Checkout, ordinary HTTP, isolated loopback PostgreSQL',status:'INCOMPLETE',external:[],errors:[]};
const pool=new Pool({host:'127.0.0.1',port,database,user:'postgres',max:8,connectionTimeoutMillis:5000,statement_timeout:15000});
const {chromium}=await import(pathToFileURL(resolve(playwrightPath)).href);
const servers=[];
let browser;
let stage='Fixture provisioning';
try{
  const db=(await pool.query("select current_database() name, current_setting('data_directory') d, current_setting('server_version') version, host(inet_server_addr()) host, inet_server_port() port, current_user actor")).rows[0];
  assert.equal(db.name,database);
  assert.equal(await realpath(db.d),directory);
  assert.equal(db.host,'127.0.0.1');
  assert.equal(db.port,port);
  assert.equal(db.actor,'postgres');
  proof.postgres=db.version;
  const actor=randomUUID(),tenant=randomUUID(),service=randomUUID(),vehicle=randomUUID(),flow=randomUUID(),version=randomUUID(),installation=randomUUID();
  const otherTenant=randomUUID(),otherService=randomUUID();
  const seed=await pool.connect();
  try{
    await seed.query('begin');
    assert.equal((await seed.query("select pg_try_advisory_xact_lock(hashtextextended('lumin:rental-reference-fixture',0)) as locked")).rows[0].locked,true);
    assert.equal((await seed.query('select exists(select 1 from public.tenants) or exists(select 1 from auth.users) as occupied')).rows[0].occupied,false);
    await seed.query('insert into auth.users(id,email) values($1,$2)',[actor,'rental-owner-'+actor+'@example.test']);
    await seed.query("select public.create_staging_business($1,$2,'Synthetic Vehicle Rental',$3,'UTC','USD','VEHICLE_RENTAL',$4)",
      [actor,tenant,'rental-'+tenant,'rental-fixture-'+tenant]);
    await seed.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price,duration_minutes,rental) values($1,$2,'rental','Hourly rental','USD',0,60,$3::jsonb)",
      [service,tenant,JSON.stringify({periodMinutes:60,pricePerPeriod:12500,minPeriods:1,maxPeriods:4,depositAmount:0})]);
    await seed.query("insert into public.resources(id,tenant_id,name,kind,capacity,active) values($1,$2,'Synthetic rental vehicle','vehicle',1,true)",[vehicle,tenant]);
    await seed.query('insert into public.service_resources(tenant_id,service_id,resource_id,quantity_required) values($1,$2,$3,1)',[tenant,service,vehicle]);
    await seed.query('insert into public.scheduling_policies(tenant_id,service_id,lead_time_minutes,horizon_days,slot_interval_minutes) values($1,$2,0,7,30)',[tenant,service]);
    await seed.query('insert into public.availability_rules(tenant_id,service_id,weekday,start_minute,end_minute,capacity) select $1,$2,n,540,1020,1 from generate_series(0,6)n',[tenant,service]);
    await seed.query("insert into public.flows(id,tenant_id,name,status) values($1,$2,'Rental reference','active')",[flow,tenant]);
    await seed.query("insert into public.flow_versions(id,tenant_id,flow_id,source_revision,submission_mode,config) values($1,$2,$3,1,'unconfirmed_request',$4::jsonb)",
      [version,tenant,flow,JSON.stringify({key:'rental_hold_reference_v1',steps:[{key:'rental',kind:'info',title:'Rental reference'}]})]);
    await seed.query('insert into public.flow_installations(id,tenant_id,flow_id,version_id,allowed_origins) values($1,$2,$3,$4,$5::jsonb)',
      [installation,tenant,flow,version,JSON.stringify([origin])]);
    await seed.query('update public.flows set published_version_id=$1 where id=$2',[version,flow]);
    await seed.query('insert into public.rental_hold_reference_installations values($1,$2,$3,$4,$5,$6)',[installation,tenant,flow,version,service,vehicle]);
    await seed.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Unrelated synthetic tenant',$2,'UTC','USD')",[otherTenant,'other-'+otherTenant]);
    await seed.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price) values($1,$2,'simple','Unrelated service','USD',10000)",[otherService,otherTenant]);
    await seed.query('insert into public.scheduling_policies(tenant_id,service_id,lead_time_minutes,horizon_days,slot_interval_minutes) values($1,$2,0,7,30)',[otherTenant,otherService]);
    await seed.query('commit');
  }catch(error){await seed.query('rollback');throw error;}
  finally{seed.release();}

  async function counts(){
    return (await pool.query('select (select count(*)::int from public.bookings) bookings,(select count(*)::int from public.customers) customers,'+
      '(select count(*)::int from public.resource_reservations) reservations,(select count(*)::int from public.rental_hold_reference_attempts) attempts,'+
      "(select count(*)::int from public.payments) payments,(select count(*)::int from public.bookings where state='confirmed') confirmations,"+
      '(select count(*)::int from public.capacity_holds) service_holds')).rows[0];
  }
  const empty={bookings:0,customers:0,reservations:0,attempts:0,payments:0,confirmations:0,service_holds:0};
  assert.deepEqual(await counts(),empty);
  let reachedHold=()=>{},resumeHold=()=>{};
  const holdPending=new Promise<void>(resolve=>{reachedHold=resolve;});
  const unblockHold=new Promise<void>(resolve=>{resumeHold=resolve;});
  // Pause the actual hold transaction after its claim insert, before its commit.
  const holdPool=new Proxy(pool,{get(target,key){
    if(key==='connect')return async()=>{
      const client=await target.connect();
      return new Proxy(client,{get(connection,property){
        if(property==='query')return async(...args:Parameters<typeof connection.query>)=>{
          const result=await Reflect.apply(connection.query,connection,args);
          if(typeof args[0]==='string'&&args[0].startsWith('insert into public.rental_hold_reference_attempts')&&result.rowCount===1){
            reachedHold();
            await unblockHold;
          }
          return result;
        };
        const member=Reflect.get(connection,property);
        return typeof member==='function'?member.bind(connection):member;
      }});
    };
    const member=Reflect.get(target,key);
    return typeof member==='function'?member.bind(target):member;
  }});
  const api=createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[ownerOrigin],customerOrigins:[origin],
    rentalHoldReference:createRentalHoldReference(holdPool,[origin])});
  const web=await createFrontendServer('checkout',dist);
  const listen=async server=>{
    servers.push(server);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  };
  const [apiLocal,webLocal]=await Promise.all([listen(api),listen(web)]);
  const apiPath='/api/public/rental-hold-installations/'+installation+'/';
  const unauthorized=await fetch(apiLocal+apiPath+'offer',{headers:{Origin:ownerOrigin}});
  assert.equal(unauthorized.status,403);
  await unauthorized.arrayBuffer();
  const unprovisioned=await fetch(apiLocal+'/api/public/rental-hold-installations/'+randomUUID()+'/offer',{headers:{Origin:origin}});
  assert.equal(unprovisioned.status,404);
  await unprovisioned.arrayBuffer();
  proof.publicationBoundary=true;

  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const slot={start:day+'T10:00:00.000Z',end:day+'T12:00:00.000Z'};
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
  proof.chrome=browser.version();
  const writes:number[]=[];
  proof.holdResponses=writes;
  const destinations=new Map([[origin,webLocal],[apiOrigin,apiLocal]]);
  async function openCustomer(viewport:number,index:number,interval=slot,fault?:'before-send'|'after-commit'){
    const context=await browser.newContext({viewport:{width:viewport,height:900},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
    const contact={name:'Rental customer '+index,email:'rental-customer-'+index+'@example.test'};
    const posts:Array<{key:string|undefined;body:string|null;receipt?:{reference:string;expiresAt:string}}>=[];
    const reads:Array<{reference:string;expiresAt:string}>=[];
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),target=destinations.get(url.origin);
      if(!target){proof.external.push(url.origin);return route.abort();}
      const isHold=url.origin===apiOrigin&&url.pathname===apiPath+'hold';
      const post=isHold&&request.method()==='POST'?{key:request.headers().authorization,body:request.postData()}:undefined;
      if(post){
        posts.push(post);
        if(fault==='before-send'&&posts.length===1)return route.abort();
      }
      const reply=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:12000});
      if(post){
        writes.push(reply.status());
        if(reply.status()===200)posts[posts.length-1]!.receipt=(await reply.json()).data;
        if(fault==='after-commit'&&posts.length===1){
          assert.equal(reply.status(),200);
          return route.abort();
        }
      }else if(isHold&&request.method()==='GET'&&reply.status()===200){
        reads.push((await reply.json()).data);
      }
      return route.fulfill({response:reply});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror',error=>proof.errors.push(error.name));
    await page.goto(origin+'/checkout/rental/flow/'+installation);
    await page.getByRole('heading',{name:'Synthetic rental vehicle'}).waitFor();
    await page.getByLabel('Pickup time (UTC)').fill(interval.start.slice(0,16));
    await page.getByLabel('Return time (UTC)').fill(interval.end.slice(0,16));
    await page.getByRole('button',{name:'Check vehicle availability'}).click();
    await page.getByText('The vehicle is available for this interval.').waitFor();
    await page.getByRole('textbox',{name:'Name',exact:true}).fill(contact.name);
    await page.getByRole('textbox',{name:'Email',exact:true}).fill(contact.email);
    return {page,posts,reads,contact};
  }
  const race=await Promise.all([390,1280].map((viewport,index)=>openCustomer(viewport,index)));
  const pages=race.map(customer=>customer.page);
  stage='One live vehicle, two customer attempts';
  await Promise.all(pages.map(page=>page.getByRole('button',{name:'Hold this vehicle'}).click()));
  let alarm:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([holdPending,new Promise<never>((_,reject)=>{
      alarm=setTimeout(()=>reject(Error('No successful open hold transaction reached its claim')),8000);
    })]);
    const unrelated=await pool.connect();
    try{
      await unrelated.query('begin');
      await unrelated.query("set local lock_timeout='500ms'");
      const catalog=await unrelated.query("update public.services set description='Independent catalog edit' where tenant_id=$1 and id=$2",[otherTenant,otherService]);
      const schedule=await unrelated.query('update public.scheduling_policies set lead_time_minutes=15 where tenant_id=$1 and service_id=$2',[otherTenant,otherService]);
      assert.equal(catalog.rowCount,1);
      assert.equal(schedule.rowCount,1);
      await unrelated.query('commit');
    }catch(error){await unrelated.query('rollback');throw error;}
    finally{unrelated.release();}
    proof.unrelatedTenantConfiguredDuringOpenHold=true;
  }finally{
    if(alarm)clearTimeout(alarm);
    resumeHold();
  }
  await Promise.all(pages.map(page=>page.getByRole('heading',{name:'Vehicle held temporarily'}).or(
    page.getByText('The vehicle could not be held for these times.',{exact:false})).waitFor()));
  assert.deepEqual([...writes].sort(),[200,409]);
  const win=(await pages[0].getByRole('heading',{name:'Vehicle held temporarily'}).count())===1?0:1;
  const winner=pages[win],loser=pages[1-win];
  const expected={...empty,bookings:1,customers:1,reservations:1,attempts:2};
  assert.deepEqual(await counts(),expected);
  const records=await pool.query(
    "select b.state,b.pricing,b.selection->>'rentalPeriods' periods,r.status,r.quantity,r.expires_at>clock_timestamp() live,"+
    'r.expires_at<=r.slot_start convertible,r.slot_start as start,r.slot_end as end from public.resource_reservations r '+
    'join public.bookings b on b.id=r.booking_id where r.tenant_id=$1 and r.resource_id=$2',[tenant,vehicle],
  );
  assert.deepEqual(records.rows,[{state:'draft',pricing:{},periods:'2',status:'held',quantity:1,live:true,convertible:true,
    start:new Date(slot.start),end:new Date(slot.end)}]);
  await winner.setViewportSize({width:320,height:900});
  assert.equal(await winner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await winner.getByRole('button',{name:/pay|confirm/i}).count(),0);
  proof.contendedInterval={oneTemporaryHold:true,oneConflict:true,oneDraftCustomerAndResource:true,heldAt320:true};

  stage='Read the held interval after browser reload';
  const initial=await winner.getByText(/^Hold reference:/).innerText();
  await winner.reload();
  await winner.getByRole('button',{name:'Check hold status'}).click();
  await winner.getByRole('heading',{name:'Vehicle held temporarily'}).waitFor();
  assert.equal(await winner.getByText(/^Hold reference:/).innerText(),initial);
  assert.equal(writes.length,2);
  proof.reloadSameHold=true;

  stage='Exercise expiry and re-offer the vehicle';
  // Advance only the synthetic persisted expiry to test the customer result without waiting five minutes.
  await pool.query("with changed as (update public.resource_reservations set expires_at=clock_timestamp()-interval '1 second' where tenant_id=$1 and resource_id=$2 returning id,expires_at) "+
    'update public.rental_hold_reference_attempts a set expires_at=c.expires_at from changed c where c.id=a.reservation_id',[tenant,vehicle]);
  await winner.getByRole('button',{name:'Check hold status'}).click();
  await winner.getByRole('heading',{name:'This hold has ended'}).waitFor();
  await loser.getByRole('button',{name:'Choose new times'}).click();
  await loser.getByRole('button',{name:'Check vehicle availability'}).click();
  await loser.getByText('The vehicle is available for this interval.').waitFor();
  const previousConflict=race[1-win].posts[0]!;
  assert.ok(previousConflict.key&&previousConflict.body);
  const definitive=await fetch(apiLocal+apiPath+'hold',{method:'POST',redirect:'error',
    headers:{Origin:origin,Authorization:previousConflict.key,'Content-Type':'application/json'},body:previousConflict.body});
  assert.equal(definitive.status,409);
  assert.deepEqual(await definitive.json(),{ok:false,code:'CONFLICT',outcome:'unavailable',installationId:installation,versionId:version});
  assert.equal(writes.length,2);
  assert.deepEqual(await counts(),expected);
  proof.expiry={verifiedExistingHoldEnded:true,resourceAvailableAgain:true,fixtureAdvancedExpiry:true};

  stage='Recover a hold lost before dispatch';
  const before=await openCustomer(390,2,{start:day+'T12:00:00.000Z',end:day+'T14:00:00.000Z'},'before-send');
  await before.page.getByRole('button',{name:'Hold this vehicle'}).click();
  await before.page.getByText(/hold result could not be verified/).waitFor();
  assert.deepEqual(await counts(),expected);
  assert.equal(writes.length,2);
  await before.page.reload();
  await before.page.getByRole('button',{name:'Check hold status'}).click();
  const retry=before.page.getByRole('button',{name:'Retry the same hold request'});
  await retry.waitFor();
  await before.page.getByRole('textbox',{name:'Name',exact:true}).fill(before.contact.name);
  await before.page.getByRole('textbox',{name:'Email',exact:true}).fill('different@example.test');
  await retry.click();
  await before.page.getByText(/Enter the same name and email/).waitFor();
  assert.equal(before.posts.length,1);
  await before.page.getByRole('textbox',{name:'Email',exact:true}).fill(before.contact.email);
  await retry.click();
  await before.page.getByRole('heading',{name:'Vehicle held temporarily'}).waitFor();
  assert.equal(before.posts.length,2);
  assert.equal(before.posts[0]!.key,before.posts[1]!.key);
  assert.equal(before.posts[0]!.body,before.posts[1]!.body);
  assert.deepEqual(await counts(),{...expected,bookings:2,customers:2,reservations:2,attempts:3});

  stage='Recover a hold whose committed response was lost';
  const after=await openCustomer(430,3,{start:day+'T14:00:00.000Z',end:day+'T16:00:00.000Z'},'after-commit');
  await after.page.getByRole('button',{name:'Hold this vehicle'}).click();
  await after.page.getByText(/hold result could not be verified/).waitFor();
  const committed=after.posts[0]!.receipt;
  assert.ok(committed);
  await after.page.reload();
  await after.page.getByRole('button',{name:'Check hold status'}).click();
  await after.page.getByRole('heading',{name:'Vehicle held temporarily'}).waitFor();
  assert.equal(after.posts.length,1);
  assert.equal(after.reads.at(-1)?.reference,committed.reference);
  assert.equal(after.reads.at(-1)?.expiresAt,committed.expiresAt);
  assert.equal(await after.page.getByRole('button',{name:'Retry the same hold request'}).count(),0);
  assert.deepEqual(writes.slice(2),[200,200]);
  const persisted={...expected,bookings:3,customers:3,reservations:3,attempts:4};
  assert.deepEqual(await counts(),persisted);
  proof.recovery={beforeSend:{noServerWrite:true,changedContactRefused:true,originalKeyReused:true,oneHeldReceipt:true},
    afterCommit:{oneWrite:true,sameReference:true,sameExpiry:true},definitiveConflictReplayedAfterAvailability:true};
  assert.deepEqual(proof.external,[]);
  assert.deepEqual(proof.errors,[]);
  proof.persisted=persisted;
  proof.status='PASS';
}finally{
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));
  await pool.end();
  await writeFile(report,JSON.stringify(proof.status==='PASS'?proof:{...proof,status:'FAIL',stage},null,2));
}
