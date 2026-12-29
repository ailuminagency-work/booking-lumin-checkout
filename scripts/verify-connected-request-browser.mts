// Disposable browser/SQL proof for the connected legacy request form.
// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/verify-connected-request-browser.mts <playwright/index.mjs>
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,readdir,lstat,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {createFrontendServer} from './serve-frontend.mjs';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
assert.ok(!(await readdir('apps/checkout')).some(file=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(file)),'Refusing local .env overrides');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const tenant=randomUUID(),otherTenant=randomUUID(),service=randomUUID(),otherService=randomUUID();
const apiOrigin='https://request-proof.example.test';
const report=await mkdtemp(join(tmpdir(),'lumin-connected-request-proof-'));
const dist=join(report,'checkout');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_SUPABASE_URL:apiOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_browser_fixture',VITE_TENANT_ID:tenant});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','warn'],{cwd:resolve('apps/checkout'),env,stdio:'inherit'});
const digest=createHash('sha256');
for(const f of (await readdir(dist,{recursive:true})).sort())if((await lstat(join(dist,f))).isFile())digest.update(f.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,f))).digest());
const proof={status:'INCOMPLETE',scope:'Built Checkout, real Chromium, local HTTP bridge to actual public RPC as anon, disposable PostgreSQL, no live payments',checkoutSha256:digest.digest('hex'),checks:[],layouts:[],postgres:null,chromium:''};
const persist=()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
const pass=name=>{proof.checks.push(name);console.log('PASS',name)};
console.log('Evidence',report);
await withWaveOneDatabase(async(pool,postgres)=>{
 proof.postgres=postgres;
 for(const [id,sid,name] of [[tenant,service,'Synthetic home cleaning'],[otherTenant,otherService,'Other tenant private selection']]){
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,$2,$3,'UTC','USD')",[id,name,'test-'+id]);
  await pool.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price,duration_minutes) values($1,$2,'simple',$3,'USD',12000,60)",[sid,id,name]);
 }
 // This narrow bridge deliberately implements only the two existing REST
 // shapes used by the UI. PostgreSQL, not the fixture, supplies all outcomes.
 let writes=0;const bodies=[],serverErrors=[];
 const server=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  const client=await pool.connect();
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   await client.query('begin');await client.query('set local role anon');
   let rows;
   if(req.method==='GET'&&url.pathname==='/rest/v1/services'){
    assert.equal(url.searchParams.get('tenant_id'),'eq.'+tenant);assert.equal(url.searchParams.get('active'),'eq.true');assert.equal(url.searchParams.get('archetype'),'eq.simple');
    rows=(await client.query("select id,tenant_id,name,currency,base_price::int,duration_minutes,active from public.services where tenant_id=$1 and archetype='simple' and active order by name",[tenant])).rows;
   }else if(req.method==='POST'&&url.pathname==='/rest/v1/rpc/create_booking_draft'){
    let raw='';for await(const part of req){raw+=part;assert.ok(raw.length<8192);}
    const body=JSON.parse(raw);assert.equal(body.p_tenant_id,tenant);assert.equal(body.p_selection.serviceId,service);
    assert.equal(body.p_customer.email,'browser-proof@example.test');
    bodies.push(raw);writes++;
    rows=(await client.query('select * from public.create_booking_draft($1,$2,$3::jsonb,$4,$5,$6::jsonb)',[body.p_tenant_id,body.p_idempotency_key,JSON.stringify(body.p_selection),body.p_slot_start,body.p_slot_end,JSON.stringify(body.p_customer)])).rows;
   }else throw new Error('Unexpected test API request');
   await client.query('commit');res.writeHead(200).end(JSON.stringify(rows));
  }catch(error){await client.query('rollback');serverErrors.push(error.message);res.writeHead(500).end('{"error":"test failure"}')}
  finally{client.release()}
 });
 const hosting=await createFrontendServer('checkout',dist);
 const listen=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port};
 const local=await listen(server),origin=await listen(hosting);
 let browser;
 try{
  browser=await chromium.launch({headless:true,chromiumSandbox:true,...(process.platform==='linux'&&process.env.CI==='true'?{executablePath:'/usr/bin/google-chrome'}:{})});
  proof.chromium=browser.version();
  const context=await browser.newContext({viewport:{width:390,height:844},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.name));
  let blockCatalog=true,dropNext=true;
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),method=req.method();
   try{
    if(url.origin===origin&&method==='GET')return route.continue();
    assert.equal(url.origin,apiOrigin);
    const read=url.pathname==='/rest/v1/services'&&method==='GET',write=url.pathname==='/rest/v1/rpc/create_booking_draft'&&method==='POST';
    assert.ok(read||write,'Unexpected browser route or method');
    if(read&&blockCatalog)return route.abort();
    const reply=await route.fetch({url:local+url.pathname+url.search,maxRetries:0,maxRedirects:0});
    assert.equal(reply.status(),200);
    if(write&&dropNext){dropNext=false;return route.abort()}
    return route.fulfill({response:reply,headers:{...reply.headers(),'access-control-allow-origin':origin}});
   }catch(error){errors.push(error.message);return route.abort().catch(()=>{})}
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin);
  await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/could not be loaded/);
  assert.equal(await page.getByText(/No active simple services/).count(),0);assert.equal(writes,0);
  blockCatalog=false;await button('Retry loading services').click();
  try{await page.getByRole('combobox',{name:'Service',exact:true}).waitFor()}catch(error){console.error('Browser catalog diagnostic',await page.locator('main').innerText(),errors,serverErrors);throw error;}
  assert.equal(await page.locator('select option').count(),1);
  assert.match(await page.locator('select option').innerText(),/Synthetic home cleaning/);
  pass('catalog failure is not empty; read-only retry loads tenant-scoped catalog');
  const inspect=async state=>{
   for(const width of [320,390,768,1280,1920]){
    await page.setViewportSize({width,height:850});await page.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))});
    const overflow=await page.evaluate(()=>{const width=document.documentElement.clientWidth;return [...document.querySelectorAll('input,select,button,[role=alert]')].filter(el=>{const r=el.getBoundingClientRect();return r.width<1||r.left< -1||r.right>width+1}).map(e=>e.tagName).concat(document.documentElement.scrollWidth>width+1?['document']:[])});
    assert.deepEqual(overflow,[],state+' width '+width);proof.layouts.push({state,width,overflow});
   }
  };
  const fill=async()=>{
   await page.getByLabel(/Desired date and time/).fill('2035-01-01T12:00');
   await page.getByLabel('Your name').fill('Synthetic Browser');
   await page.getByLabel('Email',{exact:true}).fill('browser-proof@example.test');
  };
  const counts=async()=> (await pool.query("select (select count(*)::int from public.bookings where tenant_id=$1) bookings,(select count(*)::int from public.customers where tenant_id=$1) customers,(select count(*)::int from public.payments where tenant_id=$1) payments",[tenant])).rows[0];
  await inspect('form');await fill();await button('Save unconfirmed request').click();
  await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/Retry this same request/);
  assert.deepEqual(await counts(),{bookings:1,customers:1,payments:0});
  for(const label of ['Service','Your name','Email'])assert.equal(await page.getByLabel(label,{exact:true}).isDisabled(),true);
  assert.equal(await page.getByLabel(/Desired date and time/).isDisabled(),true);
  await inspect('uncertain');
  assert.deepEqual(await page.evaluate(()=>Object.values(sessionStorage)),['pending']);
  pass('actual committed draft with response lost freezes controls and stores no personal payload');
  await button('Retry same request').click();await page.getByRole('heading',{name:'Request saved — unconfirmed'}).waitFor();
  assert.equal(writes,2);assert.equal(bodies[0],bodies[1]);
  assert.deepEqual(await counts(),{bookings:1,customers:1,payments:0});
  const booking=(await pool.query('select reference,state from public.bookings where tenant_id=$1',[tenant])).rows[0];
  assert.equal(booking.state,'draft');await page.getByText(booking.reference,{exact:true}).waitFor();
  await inspect('receipt');pass('same-body recovery returns actual database reference and only one draft');
  await button('Start another request').click();await button('Save unconfirmed request').waitFor();
  assert.equal(await page.getByLabel('Email',{exact:true}).inputValue(),'');
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  dropNext=true;await fill();await button('Save unconfirmed request').click();await page.getByRole('alert').waitFor();
  assert.deepEqual(await counts(),{bookings:2,customers:1,payments:0});
  assert.notEqual(JSON.parse(bodies[0]).p_idempotency_key,JSON.parse(bodies[2]).p_idempotency_key);
  await page.reload();await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').innerText(),/A previous request may have been saved/);
  assert.equal(await button('Save unconfirmed request').count(),0);assert.equal(writes,3);
  await inspect('reloaded-fence');
  assert.deepEqual(await counts(),{bookings:2,customers:1,payments:0});
  pass('explicit new request uses new key; reload of uncertain request dispatches no new writes');
  assert.deepEqual(errors,[]);assert.deepEqual(serverErrors,[]);
  assert.equal((await pool.query('select count(*)::int n from public.bookings where tenant_id=$1',[otherTenant])).rows[0].n,0);
  pass('no cross-tenant writes, no payment, no unexpected browser requests or exceptions');
  await context.close();proof.status='PASS';
 }finally{await persist();await browser?.close();for(const s of [server,hosting]){s.closeAllConnections();s.close()}}
});
console.log('PASS connected request acceptance',proof.checks.length,'checks',proof.layouts.length,'layout observations',join(report,'result.json'));
