import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createOwnerPaymentConnectionsReader} from '../apps/api/src/owner-payment-connections';
import {createFrontendServer} from './serve-frontend.mjs';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin as authOrigin} from './detailing-owner-portal-fixture.mts';

// Use the private local guarded PostgreSQL fixture and an installed Playwright module.
const [mode,playwright,evidence,portText,database,dataDirectory]=process.argv.slice(2);
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
const ownerOrigin='https://payment-owner.example.test',apiOrigin='https://payment-api.example.test';
const portal=resolve('apps/portal'),dist=join(portal,'dist'),manifest='owner-payment-connection-build.json';
for(const name of ['.env','.env.local','.env.production','.env.production.local']){
 await lstat(join(portal,name)).then(()=>{throw Error('A clean synthetic Portal environment is required.');},error=>{if(error.code!=='ENOENT')throw error;});
}
async function digest(dir:string,hash=createHash('sha256')){
 for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
  if(entry.name===manifest)continue;
  const path=join(dir,entry.name);
  if(entry.isDirectory())await digest(path,hash);
  else{assert.ok(entry.isFile());hash.update(relative(dist,path).split(sep).join('/')).update('\0').update(createHash('sha256').update(await readFile(path)).digest());}
 }
 return hash;
}
const identity=async()=>({head,tree,portalSha256:(await digest(dist)).digest('hex')});
if(mode==='build'){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
 Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_API_ORIGIN:apiOrigin,
  VITE_FLOW_API_URL:apiOrigin,VITE_SUPABASE_URL:authOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_payment_fixture'});
 execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:portal,env,stdio:'inherit'});
 await writeFile(join(dist,manifest),JSON.stringify(await identity()));
 process.exit(0);
}
assert.equal(mode,'verify');assert.equal(process.env.LOCAL_PAYMENT_CONNECTION_BROWSER,'1');
assert.ok(process.execArgv.some((value,index)=>process.execArgv[index-1]==='--import'&&resolve(value)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwright&&evidence&&isAbsolute(evidence)&&dataDirectory);
const reportPath=relative(resolve('.'),resolve(evidence));
assert.ok(reportPath.startsWith('..'+sep)||isAbsolute(reportPath));
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD'])assert.equal(process.env[key],undefined);
assert.match(database??'',/^lumin_phase_a_payment_settings_[a-z0-9_]{1,20}$/);
assert.match(portText??'',/^[1-9]\d{3,4}$/);const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const directory=await realpath(dataDirectory);
assert.match(directory.split(sep).join('/'),/\/system100-invoice-pg-[a-f0-9]{32}\/data$/);
const built=await identity();
assert.deepEqual(JSON.parse(await readFile(join(dist,manifest),'utf8')),built);
await mkdir(dirname(evidence),{recursive:true});
await writeFile(evidence,'{"status":"INCOMPLETE"}',{flag:'wx'});

const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:5,connectionTimeoutMillis:3000,statement_timeout:10000});
const actor=randomUUID(),tenant=randomUUID(),accountReference='acct_fixture_read_only_001';
const owner={actor,tenant,ownerOrigin,email:'payment-owner@example.test',password:randomUUID(),token:randomUUID()};
const servers=[];let browser,checkCount=0,visibility=true;
const errors:string[]=[],attemptedWrites:string[]=[],checks:string[]=[];
async function listen(server){servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;}
try{
 const meta=(await pool.query("select current_database() db, host(inet_server_addr()) host, inet_server_port() port,current_user actor,current_setting('data_directory') dir")).rows[0];
 assert.deepEqual([meta.db,meta.host,meta.port,meta.actor,await realpath(meta.dir)],[database,'127.0.0.1',port,'postgres',directory]);
 assert.equal((await pool.query('select (select count(*) from public.tenants)+(select count(*) from auth.users) n')).rows[0].n,'0');
 await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,owner.email]);
 await pool.query("select public.create_staging_business($1,$2,'Payment observation fixture','payment-observation-fixture','UTC','USD','HOUSEKEEPING','payment-settings-fixture-0001')",[actor,tenant]);
 const snapshot=async()=> (await pool.query("select jsonb_build_object('connections',(select jsonb_agg(to_jsonb(c) order by id) from public.payment_connections c),'payments',(select count(*) from public.payments),'bookings',(select count(*) from public.bookings),'refunds',(select count(*) from public.refunds)) facts")).rows[0].facts;
 const options={repository:createFlowRepository(pool),authenticateOwner:async(token:string)=>token===owner.token?actor:null,ownerOrigins:[ownerOrigin],customerOrigins:[]};
 const destinations=new Map([[ownerOrigin,await listen(await createFrontendServer('portal',dist))],
  [authOrigin,await listen(createDetailingFixtureIdentity(pool,owner))]]);
 const enabled=await listen(createFlowHttpServer({...options,ownerPaymentConnections:createOwnerPaymentConnectionsReader(pool)}));
 const disabled=await listen(createFlowHttpServer(options));
 const {chromium}=await import(pathToFileURL(resolve(playwright)).href);
 browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
 const context=await browser.newContext({viewport:{width:390,height:840},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),method=request.method();
  const login=method==='POST'&&url.origin===authOrigin&&url.pathname==='/auth/v1/token';
  const host=url.origin===apiOrigin?(visibility?enabled:disabled):destinations.get(url.origin);
  if(!host||(!login&&method!=='GET'&&method!=='OPTIONS')){attemptedWrites.push(method);return route.abort();}
  if(url.origin===apiOrigin&&url.pathname==='/api/payment-connections'&&method==='GET'){
   assert.deepEqual(Object.fromEntries(url.searchParams),{tenantId:tenant});
   checkCount++;
  }
  return route.fulfill({response:await route.fetch({url:host+url.pathname+url.search,maxRedirects:0,maxRetries:0})});
 });
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.name));
 const check=page.getByRole('button',{name:'Check recorded payment status'});
 const pane=page.getByRole('region',{name:'Payment connection evidence'});
 async function signIn(){
  await page.getByLabel('Email',{exact:true}).fill(owner.email);
  await page.getByLabel('Password',{exact:true}).fill(owner.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await pane.getByText('No check has been run in this view.').waitFor();
 }
 await page.goto(ownerOrigin+'/settings/payments');await signIn();assert.equal(checkCount,0);
 const noConnection=await snapshot();
 await check.click();await pane.getByText(/^Disconnected\. No payment connection/).waitFor();
 assert.deepEqual(await snapshot(),noConnection);checks.push('explicit owner read distinguishes empty records');

 const fixture=await pool.connect();
 try{
  await fixture.query('begin');await fixture.query('set local role service_role');
  await fixture.query("select public.begin_payment_connection($1,$2,'staging_mock','payment-visibility-fixture-001','mch_payment_settings_001',now()+interval '5 minutes')",[actor,tenant]);
  await fixture.query("select public.record_payment_connection($1,$2,'mch_payment_settings_001',$3,true,false,true,'payouts_disabled',now())",[actor,tenant,accountReference]);
  await fixture.query('commit');
 }catch(error){await fixture.query('rollback');throw error;}finally{fixture.release();}
 const simulated=await snapshot();
 await check.click();await pane.getByText('Needs attention in the last recorded status').waitFor();
 assert.equal(await pane.getByText(/Staging simulation/).count(),1);
 assert.equal(await pane.getByText('Payouts disabled.').count(),1);
 assert.equal(await pane.locator('time').count(),1);
 assert.ok(!(await pane.innerText()).includes(accountReference));
 assert.deepEqual(await snapshot(),simulated);checks.push('existing stored synthetic observation rendered without account reference');
 await page.reload();await signIn();assert.equal(checkCount,2);
 await check.click();await pane.getByText('Needs attention in the last recorded status').waitFor();
 visibility=false;await check.click();await pane.getByText('Payment connection evidence is unavailable for this workspace.').waitFor();
 assert.equal(await pane.getByText('Payouts disabled.').count(),0);
 assert.deepEqual(await snapshot(),simulated);checks.push('reload requests a fresh explicit read; disabled capability removes old status');
 assert.deepEqual([errors,attemptedWrites],[[],[]]);assert.equal(checkCount,4);
 assert.deepEqual([simulated.payments,simulated.bookings,simulated.refunds],[0,0,0]);
 await writeFile(evidence,JSON.stringify({...built,status:'PASS',scope:'Synthetic identity, exact Portal and existing read-only API on guarded private PostgreSQL',checkCount,checks,connectionRowsUnchangedByUI:true},null,2)+'\n');
}finally{
 await browser?.close();
 await Promise.all(servers.map(server=>new Promise<void>(finish=>server.close(finish))));
 await pool.end();
}
