// Program A only. Real Portal assets and authenticated Postgres policies, loopback test identity.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFrontendServer} from './serve-frontend.mjs';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin as authOrigin} from './detailing-owner-portal-fixture.mts';

const [mode,playwright,report,portText,database,dataPath]=process.argv.slice(2);
const portal=resolve('apps/portal'),ownerOrigin='https://catalog-owner.example.test',apiOrigin='https://catalog-api.example.test';
const output=resolve(portal,'dist'),marker=resolve(output,'catalog-build.json');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const source=git('rev-parse','HEAD');assert.equal(git('status','--porcelain'),'');
async function fingerprint(folder=output,hash=createHash('sha256')){
 for(const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
  const path=resolve(folder,entry.name);if(path===marker)continue;
  if(entry.isDirectory()){await fingerprint(path,hash);continue;}
  assert.ok(entry.isFile());hash.update(relative(output,path).split(sep).join('/')+'\0');hash.update(createHash('sha256').update(await readFile(path)).digest());
 }return hash;
}
for(const name of ['.env','.env.local','.env.production','.env.production.local']){
 await lstat(resolve(portal,name)).then(()=>{throw Error('Use a clean synthetic Portal environment');},e=>{if(e.code!=='ENOENT')throw e;});
}
if(mode==='build'){
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('VITE_')));
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_SUPABASE_URL:authOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_catalog_fixture'});
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:portal,env,stdio:'inherit'});await writeFile(marker,JSON.stringify({source,portalSha256:(await fingerprint()).digest('hex')}));process.exit(0);
}
assert.equal(mode,'verify');assert.equal(process.env.LOCAL_CATALOG_BROWSER,'1');
assert.ok(process.execArgv.some((x,i,a)=>a[i-1]==='--import'&&resolve(x)===resolve('apps/api/scripts/deny-external-network.mjs')));
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD'])assert.equal(process.env[key],undefined);
assert.match(database,/^lumin_catalog_[a-f0-9]{24}$/);assert.match(portText,/^[1-9]\d{3,4}$/);const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const directory=await realpath(dataPath);assert.match(directory.split(sep).join('/'),/\/booking-lumin-catalog-[0-9a-f]{32}\/pgdata$/);
const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:4,connectionTimeoutMillis:5000,statement_timeout:10000});
const portalSha256=(await fingerprint()).digest('hex');assert.deepEqual(JSON.parse(await readFile(marker,'utf8')),{source,portalSha256});
const actor=randomUUID(),tenant=randomUUID(),selected=randomUUID(),sample=randomUUID();
const identity={actor,tenant,ownerOrigin,email:'catalog-owner@example.test',password:randomUUID(),token:randomUUID()};
const servers=[];let browser;let mutations=0,failRead=false,dropUpdate=false;const widths=[320,375,390,430,768,1024,1280,1440,1920];
async function listen(server){servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;}
try{
 const meta=(await pool.query("select current_database() db,host(inet_server_addr()) host,inet_server_port() port,current_user actor,current_setting('data_directory') directory")).rows[0];
 assert.deepEqual([meta.db,meta.host,meta.port,meta.actor,await realpath(meta.directory)],[database,'127.0.0.1',port,'postgres',directory]);
 assert.equal((await pool.query('select (select count(*) from public.tenants)+(select count(*) from auth.users) n')).rows[0].n,'0');
 await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,identity.email]);
 await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Cedar House Cleaning','cedar-house','America/Los_Angeles','USD')",[tenant]);
 await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[tenant,actor]);
 await pool.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price,duration_minutes,active) values ($1,$2,'simple','Standard cleaning','USD',12500,75,true),($3,$2,'simple','Deep cleaning','USD',21000,120,false),(gen_random_uuid(),$2,'simple','Linen care','USD',3800,30,true)",[selected,tenant,sample]);
 const original=createDetailingFixtureIdentity(pool,identity);
 const delegate=original.listeners('request')[0];
 const auth=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname!=='/rest/v1/services')return delegate.call(original,req,res);
  if(req.headers.origin!==ownerOrigin){res.writeHead(403).end();return;}
  const headers={'Access-Control-Allow-Origin':ownerOrigin,'Cache-Control':'no-store'};
  if(req.method==='OPTIONS'){res.writeHead(204,{...headers,'Access-Control-Allow-Methods':'GET,PATCH','Access-Control-Allow-Headers':'Authorization,apikey,Content-Type,Prefer'}).end();return;}
  if(req.method==='GET'&&!failRead)return delegate.call(original,req,res);
  if(req.method==='GET'){res.writeHead(503,headers).end();return;}
  if(req.method!=='PATCH'||req.headers.authorization!=='Bearer '+identity.token||url.searchParams.get('tenant_id')!=='eq.'+tenant||url.searchParams.get('id')!=='eq.'+selected){res.writeHead(403,headers).end();return;}
  let db;
  try{let body='';for await(const data of req)body+=data;const change=JSON.parse(body);
   assert.deepEqual(Object.keys(change),['active']);assert.equal(typeof change.active,'boolean');db=await pool.connect();
   await db.query('begin');await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor,role:'authenticated'})]);
   if(dropUpdate){await db.query('rollback');res.writeHead(204,headers).end();return;}
   const result=await db.query('update public.services set active=$1 where tenant_id=$2 and id=$3',[change.active,tenant,selected]);assert.equal(result.rowCount,1);await db.query('commit');mutations++;res.writeHead(204,headers).end();
  }catch{if(db)await db.query('rollback');res.writeHead(500,headers).end();}finally{db?.release();}
 });
 const frontend=await createFrontendServer('portal',resolve(portal,'dist'));const map=new Map([[ownerOrigin,await listen(frontend)],[authOrigin,await listen(auth)]]);
 const {chromium}=await import(pathToFileURL(resolve(playwright)).href);browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
 const context=await browser.newContext({locale:'en-US',viewport:{width:1440,height:960},serviceWorkers:'block'});const page=await context.newPage();const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
 await context.route('**/*',async route=>{const url=new URL(route.request().url()),local=map.get(url.origin);
  if(url.origin===apiOrigin)return route.fulfill({status:503,headers:{'Access-Control-Allow-Origin':ownerOrigin},contentType:'application/json',body:'{}'});
  if(!local)return route.abort();
  return route.fulfill({response:await route.fetch({url:local+url.pathname+url.search,maxRetries:0,maxRedirects:0})});});
 const signIn=async()=>{await page.getByLabel('Email',{exact:true}).fill(identity.email);await page.getByLabel('Password',{exact:true}).fill(identity.password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Service catalog',exact:true}).waitFor();};
 await page.goto(ownerOrigin+'/services');await signIn();const row=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Standard cleaning'})});
 await row.getByRole('button',{name:'Deactivate'}).waitFor();assert.match(await row.innerText(),/\$125\.00/);assert.match(await row.innerText(),/75\s+min/);
 await page.getByLabel('Find a service').fill('Standard');assert.equal(await page.locator('.catalog-row').count(),1);
 await page.getByLabel('Status',{exact:true}).selectOption('inactive');const clear=page.getByRole('button',{name:'Clear filters'});await clear.focus();await page.keyboard.press('Enter');assert.equal(await page.getByLabel('Find a service').evaluate(el=>document.activeElement===el),true);await page.keyboard.press('Tab');assert.equal(await page.getByLabel('Status',{exact:true}).evaluate(el=>document.activeElement===el),true);assert.equal(await page.locator('.catalog-row').count(),3);
 const out=dirname(report);await mkdir(out,{recursive:true});
 for(const width of widths){await page.setViewportSize({width,height:960});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const fit=await page.locator('.owner-catalog').evaluate(el=>{const v=document.documentElement.clientWidth;return [...el.querySelectorAll('input,select,button,h3,dd')].every(node=>{const r=node.getBoundingClientRect();return r.left>=-1&&r.right<=v+1})});assert.ok(fit,'catalog overflow at '+width);
  if(width===390||width===1440)await page.screenshot({path:resolve(out,'service-catalog-'+width+'.png'),fullPage:true});}
 await row.getByRole('button',{name:'Deactivate'}).click();await row.getByRole('button',{name:'Activate',exact:true}).waitFor();
 const stored=async()=> (await pool.query('select active,base_price::int,duration_minutes from public.services where tenant_id=$1 and id=$2',[tenant,selected])).rows[0];
 assert.deepEqual(await stored(),{active:false,base_price:12500,duration_minutes:75});await page.reload();await signIn();await row.getByRole('button',{name:'Activate',exact:true}).waitFor();
 await row.getByRole('button',{name:'Activate',exact:true}).click();await row.getByRole('button',{name:'Deactivate',exact:true}).waitFor();
 assert.deepEqual(await stored(),{active:true,base_price:12500,duration_minutes:75});
 failRead=true;await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('button',{name:'Retry service catalog'}).waitFor();
 assert.equal(await page.locator('.catalog-row').count(),0);failRead=false;await page.getByRole('button',{name:'Retry service catalog'}).click();await row.getByRole('button',{name:'Deactivate'}).waitFor();
 dropUpdate=true;await row.getByRole('button',{name:'Deactivate'}).click();await page.getByText(/requested service status was not verified/).waitFor();await row.getByRole('button',{name:'Deactivate'}).waitFor();assert.equal((await stored()).active,true);
 await page.goto(ownerOrigin+'/settings');await page.getByLabel('Email',{exact:true}).fill(identity.email);
 await page.getByLabel('Password',{exact:true}).fill(identity.password);await page.getByRole('button',{name:'Sign in',exact:true}).click();
 const directoryNav=page.getByRole('navigation',{name:'Settings sections'});await directoryNav.waitFor();
 for(const [label,slug] of [['BUSINESS','business'],['BUSINESS TYPE & TEMPLATE','business-type'],['AVAILABILITY','availability'],['PAYMENTS','payments'],['NOTIFICATIONS','notifications']]){
  const link=directoryNav.getByRole('link',{name:label,exact:true});await link.focus();await page.keyboard.press('Enter');await page.waitForURL(ownerOrigin+'/settings/'+slug);
  await page.getByRole('heading',{name:label,level:2,exact:true}).waitFor();assert.equal(await link.getAttribute('aria-current'),'page');
 }
 await directoryNav.getByRole('link',{name:'BUSINESS',exact:true}).click();
 const disclosure=directoryNav.locator('summary');await disclosure.focus();await page.keyboard.press('Enter');assert.equal(await directoryNav.locator('details').getAttribute('open'),'');
 assert.equal(await directoryNav.locator('details li').count(),8);assert.equal(await directoryNav.locator('details a,details button').count(),0);
 await page.keyboard.press('Enter');assert.equal(await directoryNav.locator('details').getAttribute('open'),null);
 for(const width of widths){await page.setViewportSize({width,height:960});const fit=await directoryNav.evaluate(el=>[...el.querySelectorAll('summary,a')].every(node=>{const r=node.getBoundingClientRect();return r.left>=-1&&r.right<=document.documentElement.clientWidth+1}));
  assert.ok(fit,'Settings controls overflow at '+width);if(width===390||width===1440)await page.screenshot({path:resolve(out,'owner-settings-'+width+'.png'),fullPage:true});
 }
 assert.equal(mutations,2);assert.deepEqual(pageErrors,[]);await writeFile(report,JSON.stringify({source,portalSha256,status:'PASS',scope:'Synthetic identity and PostgREST-compatible adapter exercising real Postgres policies, real built Portal; supplemental API unavailable',chrome:browser.version(),widths,mutations,unchangedWriteDetected:true,focusRestored:true,settingsDirectoryVerified:true,readbackAfterReload:true,failedReadRecovered:true,pageErrors},null,2),{flag:'wx'});
}finally{await browser?.close();for(const s of servers){s.closeAllConnections();await new Promise(r=>s.close(r));}await pool.end();}
