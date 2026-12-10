import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdir,open,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createOwnerBookingPeriodCountsReader} from '../apps/api/src/owner-booking-period-counts';
import {createFlowRepository,createTenantProfileReader} from '../apps/api/src/repository';
import {createBusinessApi} from '../apps/api/src/business';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';

// Build and verify only on a fresh disposable local database. Verify requires
// the checkout's network-denial preload. Baseline capture ignores this untracked fixture.
const [mode,phase,playwright,outputDirectory,portText,database,databaseDirectory]=process.argv.slice(2);
assert.ok(mode==='build'||mode==='verify');
assert.ok(phase==='before'||phase==='after');
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
const head=git('rev-parse','HEAD');
assert.equal(git('status','--porcelain','--untracked-files=no'),'','Use exact committed product files');
const ownerOrigin='https://dashboard-owner.example.test';
const apiOrigin='https://dashboard-api.example.test';
const portalDist=resolve('apps/portal/dist');
const metadata='owner-bookings-build.json';
for(const filename of ['.env','.env.local','.env.production','.env.production.local']){
  await lstat(resolve('apps/portal',filename)).then(
    ()=>{throw Error('Use a clean synthetic Portal environment');},
    error=>{if(error.code!=='ENOENT')throw error;},
  );
}
async function hashFiles(folder:string,hash=createHash('sha256')){
  for(const file of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(folder,file.name);
    if(path===join(portalDist,metadata))continue;
    if(file.isDirectory()){await hashFiles(path,hash);continue;}
    assert.ok(file.isFile());
    hash.update(relative(portalDist,path).split(sep).join('/')).update('\0').update(createHash('sha256').update(await readFile(path)).digest());
  }
  return hash;
}
async function identity(){
  return {head,tree:git('rev-parse','HEAD^{tree}'),portalSha256:(await hashFiles(portalDist)).digest('hex')};
}
if(mode==='build'){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
    VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,
    VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_dashboard_fixture'});
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('apps/portal'),env,stdio:'inherit'});
  await writeFile(join(portalDist,metadata),JSON.stringify(await identity()));
  process.exit(0);
}

assert.equal(process.env.LOCAL_DASHBOARD_BROWSER,'1');
assert.ok(process.execArgv.some((value,index)=>process.execArgv[index-1]==='--import'&&resolve(value)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwright&&outputDirectory&&isAbsolute(outputDirectory)&&databaseDirectory);
const external=relative(resolve('.'),resolve(outputDirectory));
assert.ok(external.startsWith('..'+sep)||isAbsolute(external));
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']){
  assert.equal(process.env[key],undefined,'Unexpected database configuration');
}
assert.match(database??'',/^lumin_phase_a_dashboard_[a-z0-9_]{1,23}$/);
assert.match(portText??'',/^[1-9][0-9]{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const directory=await realpath(databaseDirectory);
assert.match(directory.split(sep).join('/'),/\/system100-invoice-pg-[a-f0-9]{32}\/data$/);
const built=await identity();
assert.deepEqual(JSON.parse(await readFile(join(portalDist,metadata),'utf8')),built);
await mkdir(outputDirectory,{recursive:true});
const reportPath=join(outputDirectory,phase+'-result.json');
const report=await open(reportPath,'wx');
await report.writeFile('{"status":"INCOMPLETE"}');
await report.close();

const fixtureId=(number:number)=>'4f220000-0000-4000-8000-'+String(number).padStart(12,'0');
const [actor,tenant,service,nextId]=[1,2,3,11].map(fixtureId);
const owner={actor,tenant,ownerOrigin,email:'dashboard-owner@example.test',password:randomUUID(),token:randomUUID()};
const clock=new Date(Math.ceil(Date.now()/1800000)*1800000);
const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:8,connectionTimeoutMillis:3000,statement_timeout:10000});
const {chromium}=await import(pathToFileURL(resolve(playwright)).href);
const proof={...built,status:'INCOMPLETE',phase,scope:'Built connected Booking list and detail, non-provider identity fixture, disposable PostgreSQL reads',
  contacts:'synthetic',errors:[],unexpectedAccess:[],countsReads:0,clicks:[],screenshots:[],layout:[],sourceRowsUnchanged:false,case:'populated'};
const servers=[];
let browser;
try{
  const meta=(await pool.query("select current_database() as db,host(inet_server_addr()) as host,inet_server_port() port,current_user as role,current_setting('data_directory') as directory")).rows[0];
  assert.deepEqual([meta.db,meta.host,meta.port,meta.role],[database,'127.0.0.1',port,'postgres']);
  assert.equal(await realpath(meta.directory),directory);
  const seed=await pool.connect();
  try{
    await seed.query('begin');
    assert.equal((await seed.query("select pg_try_advisory_xact_lock(hashtextextended('booking-lumin:dashboard-premium',0)) locked")).rows[0].locked,true);
    assert.deepEqual((await seed.query('select (select count(*)::int from public.tenants) tenants, (select count(*)::int from auth.users) users')).rows[0],{tenants:0,users:0});
    await seed.query('insert into auth.users(id,email) values($1,$2)',[actor,owner.email]);
    await seed.query("select public.create_staging_business($1,$2,'Harbor Housekeeping','synthetic-harbor-housekeeping','UTC','USD','HOUSEKEEPING','dashboard-fixture-0001')",[actor,tenant]);
    await seed.query("insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes,active) values($1,$4,'Signature cleaning','simple','USD',12500,60,true),($2,$4,'Refresh cleaning','simple','USD',6500,60,true),($3,$4,'Archived fixture','simple','USD',2500,60,false)",[service,fixtureId(4),fixtureId(5),tenant]);
    const cases=[[10,'LMN-REQUEST','draft',1],[11,'LMN-NEXT','confirmed',2],[12,'LMN-LATER','confirmed',7],
      [13,'LMN-CLOSED','completed',10],[14,'LMN-CANCELLED','cancelled',24],[15,'LMN-WEEK','confirmed',48]];
    for(const [n,ref,state,hours] of cases){
      const booking=fixtureId(Number(n)), payment=fixtureId(Number(n)+100), slot=new Date(clock.getTime()+Number(hours)*3600000);
      const total={amount:12500,currency:'USD'};
      const pricing={subtotal:total,tax:{amount:0,currency:'USD'},total,deposit:{amount:0,currency:'USD'}};
      await seed.query("insert into public.bookings(id,tenant_id,reference,idempotency_key,selection,pricing,slot_start,slot_end,created_at) values($1,$2,$3,($1::uuid)::text,jsonb_build_object('serviceId',$4::text),$7::jsonb,$5::timestamptz,$5::timestamptz+interval '1 hour',$6::timestamptz)",
        [booking,tenant,ref,service,slot,new Date(clock.getTime()+Number(n)*1000),JSON.stringify(pricing)]);
      if(state==='draft')continue;
      await seed.query("insert into public.capacity_holds(tenant_id,service_id,booking_id,slot_start,slot_end,hold_key,status,expires_at) values($1,$2,$3,$4::timestamptz,$4::timestamptz+interval '1 hour',($3::uuid)::text,'active',clock_timestamp()+interval '5 minutes')",[tenant,service,booking,slot]);
      await seed.query("insert into public.payments(id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency) values($1,$2,$3,'staging_mock',($1::uuid)::text,'succeeded',12500,'USD')",[payment,tenant,booking]);
      await seed.query('select public.confirm_succeeded_payment($1)',[payment]);
      if(state!=='confirmed')await seed.query('update public.bookings set state=$2 where id=$1',[booking,state]);
    }
    await seed.query('commit');
  }catch(error){await seed.query('rollback');throw error;}
  finally{seed.release();}

  const snapshot=async()=>(await pool.query("select jsonb_build_object('bookings',(select jsonb_agg(to_jsonb(b) order by id) from public.bookings b),'payments',(select jsonb_agg(to_jsonb(p) order by id) from public.payments p),'services',(select jsonb_agg(to_jsonb(s) order by id) from public.services s)) data")).rows[0].data;
  const beforeRows=await snapshot();
  let failNextRead=false;
  const counts=createOwnerBookingPeriodCountsReader(pool,()=>clock);
  const expected=await counts(actor,tenant);
  const api=createFlowHttpServer({repository:createFlowRepository(pool),authenticateOwner:async token=>token===owner.token?actor:null,
    ownerOrigins:[ownerOrigin],customerOrigins:[],businessOnboarding:true,businessProfile:createBusinessApi(pool).read,
    tenantProfile:createTenantProfileReader(pool),ownerBookingPeriodCounts:async (ownerId,target)=>{
      if(failNextRead){failNextRead=false;throw Error('Controlled synthetic read failure');}
      return counts(ownerId,target);
    }});
  const frontend=await createFrontendServer('portal',portalDist);
  const fallback=createDetailingFixtureIdentity(pool,owner);
  let failBookingRead=0;
  async function listen(server){
    servers.push(server);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  }
  const [apiLocal,ownerLocal,identityLocal]=await Promise.all([listen(api),listen(frontend),listen(fallback)]);
  const origins=new Map([[apiOrigin,apiLocal],[ownerOrigin,ownerLocal],[detailingFixtureIdentityOrigin,identityLocal]]);
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
  const context=await browser.newContext({viewport:{width:1440,height:980},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),target=origins.get(url.origin),method=request.method();
    const login=method==='POST'&&url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token';
    if(!target||(!login&&method!=='GET'&&method!=='OPTIONS')){proof.unexpectedAccess.push(method);return route.abort();}
    const bookingListRead=method==='GET'&&url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/rest/v1/bookings'&&!url.searchParams.has('id');
    if(bookingListRead&&failBookingRead){return route.fulfill({status:failBookingRead,
      headers:{'Access-Control-Allow-Origin':ownerOrigin},contentType:'application/json',body:'{}'});}
    const response=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:17000});
    if(method==='GET'&&url.origin===apiOrigin&&url.pathname==='/api/bookings/dashboard-counts'){
      proof.countsReads++;
      if(response.status()===200)assert.deepEqual((await response.json()).data,expected);
    }
    return route.fulfill({response});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>proof.errors.push(error.name));
  const home=page.locator('.connected-overview');
  async function signIn(){
    await page.getByLabel('Email',{exact:true}).fill(owner.email);
    await page.getByLabel('Password',{exact:true}).fill(owner.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await home.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
    await home.getByText(/Weeks begin Monday/).waitFor();
  }
  await page.goto(ownerOrigin+'/');
  await signIn();
  await page.goto(ownerOrigin+'/bookings');
  await page.getByLabel('Email',{exact:true}).fill(owner.email);
  await page.getByLabel('Password',{exact:true}).fill(owner.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('heading',{name:'Bookings',exact:true,level:1}).waitFor();
  const booking=page.getByRole('link',{name:'LMN-NEXT',exact:true});
  await booking.waitFor();
  await page.setViewportSize({width:320,height:780});
  const field=page.getByLabel('Booking status');
  await field.selectOption('confirmed');
  await page.getByRole('button',{name:'Filter by scheduled date'}).click();
  const date=page.getByLabel('Scheduled date',{exact:true});
  await date.fill(new Date(clock.getTime()+2*3600000).toISOString().slice(0,10));
  await page.getByText(/^Showing [1-6] of 6 loaded bookings\.$/).waitFor();
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:880});
    const layout=await page.locator('.connected-bookings').evaluate(el=>{
      const frame=document.documentElement.clientWidth,records=el.querySelector('.booking-list-results');
      const controls=[...el.querySelectorAll('select,input,button,a')].map(node=>{
        const r=node.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};});
      return {viewport:frame,body:document.body.scrollWidth,recordsWidth:records?.clientWidth,recordsScroll:records?.scrollWidth,controls};
    });
    assert.ok(layout.recordsWidth&&layout.recordsScroll&&layout.recordsScroll<=layout.recordsWidth+1);
    assert.ok(layout.body<=layout.viewport+1);
    assert.ok(layout.controls.every(control=>control.left>=0&&control.right<=layout.viewport+1&&control.height>=44));
    proof.layout.push(layout);
  }
  await page.setViewportSize({width:320,height:780});
  const before={status:await field.inputValue(),date:await date.inputValue(),visible:await page.getByRole('link',{name:/^LMN-/}).allTextContents()};
  async function capture(file:string){
    const path=join(outputDirectory,file);
    await page.screenshot({path,fullPage:true});
    proof.screenshots.push({file,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});
  }
  await capture('bookings-list-320.png');
  await booking.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading',{name:'Booking LMN-NEXT',exact:true}).waitFor();
  await capture('booking-detail-320.png');
  await page.getByRole('link',{name:'Back to bookings',exact:true}).click();
  await booking.waitFor();
  const after={status:await field.inputValue(),date:await date.inputValue(),visible:await page.getByRole('link',{name:/^LMN-/}).allTextContents()};
  assert.deepEqual(after,before);
  proof.clicks.push('restored verified date and status returning from exact persisted booking');
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  failBookingRead=503;
  await refresh.click();
  const retry=page.getByRole('button',{name:'Retry booking records'});
  await retry.waitFor();
  assert.equal(await booking.count(),0);
  failBookingRead=0;
  await retry.focus();
  await page.keyboard.press('Enter');
  await booking.waitFor();
  assert.equal(await field.inputValue(),'confirmed');
  assert.equal(await date.inputValue(),before.date);
  assert.ok(await page.getByRole('heading',{name:'Recent bookings and requests'}).evaluate(element=>element===document.activeElement));
  proof.clicks.push('ordinary 503 hid records; keyboard Retry restored verified records and filters');

  await page.getByRole('button',{name:'Reset scheduled date'}).focus();
  await page.keyboard.press('Enter');
  assert.equal(await date.inputValue(),'');
  assert.ok(await date.evaluate(element=>element===document.activeElement));
  await page.getByRole('button',{name:'Reset status filter'}).focus();
  await page.keyboard.press('Enter');
  assert.equal(await field.inputValue(),'');
  assert.ok(await field.evaluate(element=>element===document.activeElement));
  await date.fill(before.date);
  await page.getByRole('button',{name:'Refresh business timezone'}).click();
  await date.waitFor();
  assert.equal(await date.inputValue(),'');
  assert.ok((await date.getAttribute('aria-describedby'))?.length);
  await date.fill(before.date);
  await field.selectOption('confirmed');
  proof.clicks.push('Reset controls restored focus and refreshed venue timezone cleared the prior date');

  failBookingRead=401;
  await refresh.click();
  await page.getByLabel('Email',{exact:true}).waitFor();
  assert.equal(await booking.count(),0);
  failBookingRead=0;
  await page.getByLabel('Email',{exact:true}).fill(owner.email);
  await page.getByLabel('Password',{exact:true}).fill(owner.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await booking.waitFor();
  assert.equal(await field.inputValue(),'');
  assert.equal(await date.count(),0);
  proof.clicks.push('real runtime 401 returned to sign-in; fresh sign-in cleared prior filters');
  assert.deepEqual(await snapshot(),beforeRows);
  proof.sourceRowsUnchanged=true;
  assert.deepEqual([proof.errors,proof.unexpectedAccess],[[],[]]);
  proof.status='PASS';

}finally{
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise<void>(finish=>server.close(finish))));
  await pool.end();
  await writeFile(reportPath,JSON.stringify(proof,null,2)+'\n');
}
