import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createBusinessApi} from '../apps/api/src/business';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createSimpleOfferCreator} from '../apps/api/src/owner-catalog';
import {createFlowRepository,createTenantProfileReader} from '../apps/api/src/repository';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin as identityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';

const [mode,playwright,reportPath,portText,database,databaseDirectory]=process.argv.slice(2);
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
const source=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
assert.equal(git('diff','HEAD','--','apps','packages',
  ':(exclude,glob)**/*.test.tsx'),'','Build from committed product files');
const baseline=source==='edebd507601cf24a25cd4bb08b113685c6d1862f';
const ownerOrigin='https://offer-owner.example.test',apiOrigin='https://offer-api.example.test';
const dist=resolve('apps/portal/dist'),marker=join(dist,'housekeeping-offer-build.json');
for(const name of ['.env','.env.local','.env.production','.env.production.local']){
 await lstat(resolve('apps/portal',name)).then(()=>{throw Error('Use a clean synthetic Portal environment');},error=>{if(error.code!=='ENOENT')throw error;});
}
async function fingerprint(folder=dist,hash=createHash('sha256')){
 for(const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
  const path=join(folder,entry.name);if(path===marker)continue;
  if(entry.isDirectory()){await fingerprint(path,hash);continue;}
  assert.ok(entry.isFile());
  hash.update(relative(dist,path).split(sep).join('/')).update('\0').update(createHash('sha256').update(await readFile(path)).digest());
 }
 return hash;
}
async function identity(){return {source,tree,portalSha256:(await fingerprint()).digest('hex')};}
if(mode==='build'){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
 Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,
  VITE_SUPABASE_URL:identityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_offer_fixture'});
 execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('apps/portal'),env,stdio:'inherit'});
 await writeFile(marker,JSON.stringify(await identity()));
 process.exit(0);
}
assert.equal(mode,'verify');
assert.equal(process.env.LOCAL_HOUSEKEEPING_OFFER_BROWSER,'1');
assert.ok(process.execArgv.some((arg,index)=>process.execArgv[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwright&&reportPath&&isAbsolute(reportPath)&&databaseDirectory);
assert.ok(relative(resolve('.'),reportPath).startsWith('..'+sep));
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']){
 assert.equal(process.env[key],undefined,'Unexpected database connection override');
}
assert.match(database,/^lumin_phase_a_offer_link_[a-z0-9_]{3,26}$/);
assert.match(portText,/^[1-9][0-9]{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const directory=await realpath(databaseDirectory);
assert.match(directory.split(sep).join('/'),/\/system100-owner-service-editor-postgres\/data$/);
const built=await identity();
assert.deepEqual(JSON.parse(await readFile(marker,'utf8')),built);
const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:5,connectionTimeoutMillis:5000,statement_timeout:10000});
const actor=randomUUID(),tenant=randomUUID(),initialService=randomUUID();
const owner={actor,tenant,ownerOrigin,email:'offer-owner@example.test',password:randomUUID(),token:randomUUID()};
const name='Apartment reset cleaning',description='Synthetic catalog setup';
const setupDestination='/settings/business-type#connected-business-setup';
const proof={...built,status:'INCOMPLETE',mode:baseline?'existing Settings path':'catalog link',
 scope:'Exact built staging Portal and current HTTP/SQL; disposable PostgreSQL and synthetic identity',
 checks:[],offerResponses:[],unexpectedAccess:[],pageErrors:[],screenshots:[],saved:null};
const servers=[];
let browser;
async function listen(server){
 servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');
 return 'http://127.0.0.1:'+server.address().port;
}
try{
 const meta=(await pool.query("select current_database() db,host(inet_server_addr()) host,inet_server_port() port,current_user db_role,current_setting('data_directory') directory")).rows[0];
 assert.deepEqual([meta.db,meta.host,meta.port,meta.db_role,await realpath(meta.directory)],[database,'127.0.0.1',port,'postgres',directory]);
 assert.deepEqual((await pool.query('select (select count(*)::int from public.tenants) tenants,(select count(*)::int from auth.users) users')).rows[0],{tenants:0,users:0});
 await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,owner.email]);
 await pool.query("select public.create_staging_business($1,$2,'Example Housekeeping','example-housekeeping','UTC','USD','HOUSEKEEPING','offer-link-fixture-0001')",[actor,tenant]);
 await pool.query("insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes,active) values($1,$2,'Standard cleaning','simple','USD',12500,60,true)",[initialService,tenant]);
 const rows=async()=> (await pool.query('select name,description,currency,base_price::int,duration_minutes,active from public.services where tenant_id=$1 order by name',[tenant])).rows;
 const initial=await rows();
 const apiOptions={repository:createFlowRepository(pool),authenticateOwner:async token=>token===owner.token?actor:null,
  ownerOrigins:[ownerOrigin],customerOrigins:[],businessOnboarding:true,businessProfile:createBusinessApi(pool).read,tenantProfile:createTenantProfileReader(pool)};
 const [frontend,identityServer,enabledApi,disabledApi]=await Promise.all([
  listen(await createFrontendServer('portal',dist)),listen(createDetailingFixtureIdentity(pool,owner)),
  listen(createFlowHttpServer({...apiOptions,catalogAuthoring:true,simpleOfferCreate:createSimpleOfferCreator(pool)})),
  listen(createFlowHttpServer(apiOptions)),
 ]);
 let catalogEnabled=true;
 const {chromium}=await import(pathToFileURL(resolve(playwright)).href);
 browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
 const context=await browser.newContext({viewport:{width:1440,height:900},locale:'en-US',serviceWorkers:'block'});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),method=request.method();
  const target=url.origin===ownerOrigin?frontend:url.origin===identityOrigin?identityServer:url.origin===apiOrigin?(catalogEnabled?enabledApi:disabledApi):undefined;
  const signIn=method==='POST'&&url.origin===identityOrigin&&url.pathname==='/auth/v1/token';
  const offer=method==='POST'&&url.origin===apiOrigin&&url.pathname==='/api/catalog/simple-offers';
  if(!target||(!signIn&&!offer&&!['GET','OPTIONS'].includes(method))){
   proof.unexpectedAccess.push(method);return route.abort();
  }
  const response=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:12000});
  if(offer){assert.equal(url.searchParams.get('tenantId'),tenant);proof.offerResponses.push(response.status());}
  return route.fulfill({response});
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);
 page.on('pageerror',error=>proof.pageErrors.push(error.name));
 async function signIn(){
  await page.getByLabel('Email',{exact:true}).fill(owner.email);
  await page.getByLabel('Password',{exact:true}).fill(owner.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Sign out',exact:true}).waitFor();
 }
 const setup=page.getByRole('link',{name:'Housekeeping service setup',exact:true});
 async function openSetup(){
  if(baseline){
   assert.equal(await setup.count(),0,'Baseline did not expose a direct Service catalog link');
   await page.getByRole('link',{name:'Settings',exact:true}).click();
   await page.getByRole('link',{name:'BUSINESS TYPE & TEMPLATE',exact:true}).click();
   await page.getByRole('link',{name:'Go to existing business setup controls'}).click();
  }else{
   assert.equal(await setup.getAttribute('href'),setupDestination);
   await setup.focus();await page.keyboard.press('Enter');
  }
  await page.waitForURL(ownerOrigin+setupDestination);
  assert.equal(await page.locator('#connected-business-setup').evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('Tab');
  const check=page.getByRole('button',{name:'Check current business type',exact:true});
  assert.equal(await check.evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('Enter');
  await page.getByRole('button',{name:'Verify owner and offer currency'}).click();
  await page.getByLabel('Offer name',{exact:true}).waitFor();
 }
 async function review(offerName){
  await page.getByLabel('Offer name',{exact:true}).fill(offerName);
  await page.getByRole('textbox',{name:/^Offer description/}).fill(description);
  await page.getByLabel('Offer price in minor units',{exact:true}).fill('9450');
  await page.getByLabel('Offer duration in minutes',{exact:true}).fill('75');
  await page.getByRole('checkbox',{name:'I have no unresolved earlier offer creation attempt'}).check();
  await page.getByRole('button',{name:'Review housekeeping offer price'}).click();
  const dialog=page.getByRole('dialog',{name:'Review authoritative offer price'});
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/9450 minor units USD; 75 minutes/);
  return dialog;
 }
 await page.goto(ownerOrigin+'/services');await signIn();
 await page.getByRole('heading',{name:'Standard cleaning',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/edit (service|price)/i}).count(),0);
 if(!baseline){
  await page.setViewportSize({width:390,height:840});
  await setup.waitFor();
  assert.equal(await setup.evaluate(link=>{
   const rect=link.getBoundingClientRect();
   return rect.left>=0&&rect.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth;
  }),true);
  await mkdir(dirname(reportPath),{recursive:true});
  const file='catalog-setup-390.png';
  await page.screenshot({path:join(dirname(reportPath),file),fullPage:true});
  proof.screenshots.push({file,sha256:createHash('sha256').update(await readFile(join(dirname(reportPath),file))).digest('hex')});
 }
 await openSetup();await review(name);
 const cancel=page.getByRole('button',{name:'Cancel offer creation'});
 assert.equal(await cancel.evaluate(el=>document.activeElement===el),true);
 await page.keyboard.press('Escape');
 const reviewButton=page.getByRole('button',{name:'Review housekeeping offer price'});
 assert.equal(await reviewButton.evaluate(el=>document.activeElement===el),true);
 assert.deepEqual(proof.offerResponses,[]);
 assert.deepEqual(await rows(),initial);
 proof.checks.push('Keyboard reaches verified existing setup; cancelling review restores focus and sends no offer write');
 const reviewed=await review(name);
 await reviewed.getByRole('button',{name:'Confirm create housekeeping offer'}).click();
 await page.getByText(/Server offer receipt verified/).waitFor();
 assert.deepEqual(proof.offerResponses,[200]);
 const saved=(await rows()).find(row=>row.name===name);
 assert.deepEqual(saved,{name,description,currency:'USD',base_price:9450,duration_minutes:75,active:true});
 assert.deepEqual((await rows()).filter(row=>row.name!==name),initial);
 proof.saved={name,amount:saved.base_price,currency:saved.currency,durationMinutes:saved.duration_minutes,active:saved.active};
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('link',{name:'Services & Pricing',exact:true}).click();
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 const row=page.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})});
 await row.waitFor();
 await page.reload();await signIn();await row.waitFor();
 assert.match(await row.innerText(),/\$94\.50 USD/);
 assert.match(await row.innerText(),/75\s+min/);
 proof.checks.push('One reviewed creation persisted exact name, price and duration in PostgreSQL and rendered after browser reload and fresh sign-in');
 if(!baseline){
  catalogEnabled=false;
  await openSetup();
  await (await review('Another synthetic offer')).getByRole('button',{name:'Confirm create housekeeping offer'}).click();
  await page.getByRole('alert').filter({hasText:'Offer authoring is unavailable.'}).waitFor();
  assert.equal(await page.getByText(/Server offer receipt verified/).count(),0);
  assert.deepEqual(proof.offerResponses,[200,422]);
  assert.deepEqual(await rows(),[saved,...initial]);
  proof.checks.push('Actual disabled server gate reports unavailable without persisting a duplicate or an unverified success');
 }
 assert.deepEqual(proof.unexpectedAccess,[]);assert.deepEqual(proof.pageErrors,[]);
 await mkdir(dirname(reportPath),{recursive:true});
 proof.status='PASS';
 await writeFile(reportPath,JSON.stringify(proof,null,2),{flag:'wx'});
}finally{
 await browser?.close();
 for(const server of servers){server.closeAllConnections();await new Promise(finish=>server.close(finish));}
 await pool.end();
}
