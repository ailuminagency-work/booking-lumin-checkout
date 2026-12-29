// Actual aggregate views + synthetic identity bridge in a disposable DB.
// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/verify-command-economics-browser.mts <playwright/index.mjs>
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
assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(process.argv[2]);
assert.ok(!(await readdir('apps/command-center')).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)));
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const api='https://command-proof.example.test',actor='c1800000-0000-4000-8000-000000000002',email='platform-only@example.test',password=randomUUID(),token=randomUUID();
const report=await mkdtemp(join(tmpdir(),'lumin-command-economics-proof-')),dist=join(report,'command');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_SUPABASE_URL:api,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_command_fixture'});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','warn'],{cwd:resolve('apps/command-center'),env,stdio:'inherit'});
const digest=createHash('sha256');for(const f of (await readdir(dist,{recursive:true})).sort())if((await lstat(join(dist,f))).isFile())digest.update(f.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,f))).digest());
const proof={status:'INCOMPLETE',scope:'Built Command Center, actual authorized PostgreSQL aggregate views, synthetic test identity, real Chromium',commandSha256:digest.digest('hex'),checks:[],layouts:[],postgres:null,chromium:''};
const pass=name=>{proof.checks.push(name);console.log('PASS',name)};
await withWaveOneDatabase(async(pool,postgres)=>{
 proof.postgres=postgres;
 // Reuse the real repository's reviewed isolation and financial fixture, never
 // a response fixture. No payment provider is contacted; all records local.
 const sql=await readFile('supabase/tests/platform_financial_minimization_tests.sql','utf8');
 await pool.query(sql.slice(sql.indexOf('insert into public.tenants'),sql.indexOf('create function pg_temp.assert')));
 const permitted=new Set(['platform_business_stats','platform_booking_stats','platform_economics','platform_integration_health']);
 let reads=0,auths=0;const errors=[];
 const bridge=createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data))};
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method==='POST'&&url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password'){
   let raw='';for await(const part of req){raw+=part;assert.ok(raw.length<1024)}
   const login=JSON.parse(raw);if(login.email!==email||login.password!==password)return send(401,{error:'credentials'});
   auths++;return send(200,{access_token:token});
  }
  if(req.method!=='GET'||req.headers.authorization!=='Bearer '+token)return send(401,{error:'identity'});
  if(url.pathname==='/auth/v1/user')return send(200,{id:actor});
  const db=await pool.connect();
  try{
   await db.query('begin read only');await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor,role:'authenticated'})]);
   let rows;
   if(url.pathname==='/rest/v1/platform_admins'){
    assert.equal(url.searchParams.get('user_id'),'eq.'+actor);rows=(await db.query('select user_id from public.platform_admins where user_id=$1',[actor])).rows;
   }else{
    const view=url.pathname.split('/').at(-1);assert.ok(permitted.has(view));assert.equal(url.searchParams.get('limit'),'1000');reads++;
    rows=(await db.query('select * from public.'+view+' limit 1000')).rows;
    for(const row of rows)if(row.month instanceof Date)row.month=row.month.toISOString().slice(0,10);
   }
   await db.query('commit');return send(200,rows);
  }catch(e){await db.query('rollback');errors.push(e.message);return send(500,{error:'fixture read'})}
  finally{db.release()}
 });
 const host=await createFrontendServer('command-center',dist);
 const listen=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port};
 const local=await listen(bridge),origin=await listen(host);
 let browser;
 try{
  browser=await chromium.launch({headless:true,chromiumSandbox:true,...(process.platform==='linux'&&process.env.CI==='true'?{executablePath:'/usr/bin/google-chrome'}:{})});proof.chromium=browser.version();
  const ctx=await browser.newContext({viewport:{width:390,height:850},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});const page=await ctx.newPage();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.name));
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),method=req.method();
   try{if(url.origin===origin&&method==='GET')return route.continue();
    assert.equal(url.origin,api);
    assert.ok(method==='GET'||(method==='POST'&&url.pathname==='/auth/v1/token'));
    const reply=await route.fetch({url:local+url.pathname+url.search,maxRetries:0,maxRedirects:0});return route.fulfill({response:reply,headers:{...reply.headers(),'access-control-allow-origin':origin}});
   }catch(e){errors.push(e.message);return route.abort().catch(()=>{})}
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin);await button('Sign in').waitFor();assert.equal(reads,0);pass('no aggregate request before administrator sign-in');
  await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await button('Sign in').click();
  await button('Economics by currency').waitFor();await button('Economics by currency').click();
  const table=page.getByRole('table',{name:'Economics by currency aggregate rows'});await table.waitFor();
  for(const text of [/USD\s+10\.00/,/USD\s+2\.00/,/EUR\s+20\.00/,/EUR\s+3\.00/])await table.getByText(text,{exact:true}).waitFor();
  assert.equal(await table.getByRole('columnheader',{name:'Subscription revenue'}).count(),0);
  assert.equal(await table.getByRole('columnheader',{name:'Transaction revenue'}).count(),0);
  assert.match(await page.locator('main').innerText(),/Platform subscription and transaction revenue are not connected/);
  assert.ok(!(await page.locator('main').innerText()).includes('PRIVATE-'));
  pass('real USD/EUR aggregate totals and refunds use exact major-unit formatting; no fake revenue or private booking details');
  for(const width of [320,390,768,1280,1920]){
   await page.setViewportSize({width,height:850});await page.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))});
   const layout=await page.evaluate(()=>({outside:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,controls:[...document.querySelectorAll('button,select,input')].filter(e=>{const r=e.getBoundingClientRect();return r.width<1||r.left< -1||r.right>document.documentElement.clientWidth+1}).map(e=>e.tagName)}));
   assert.deepEqual(layout,{outside:false,controls:[]},'width '+width);proof.layouts.push({width,...layout});
  }
  await page.getByRole('combobox',{name:'Currency',exact:true}).selectOption('EUR');assert.equal(await table.getByText(/USD\s+10\.00/).count(),0);await table.getByText(/EUR\s+20\.00/).waitFor();
  await button('Clear filters').click();await table.getByText(/USD\s+10\.00/).waitFor();assert.equal(reads,4);
  pass('currency filter and clear act on genuine loaded rows without additional writes/reads');
  await pool.query('delete from public.platform_admins where user_id=$1',[actor]);await button('Refresh').click();
  await button('Sign in').waitFor();assert.equal(await page.getByRole('table').count(),0);assert.equal(reads,4);assert.equal(auths,1);
  pass('actual role revocation clears connected aggregate data and prevents additional aggregate reads');
  assert.deepEqual(errors,[]);pass('no unexpected external requests or browser exceptions');proof.status='PASS';await ctx.close();
 }finally{await writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));await browser?.close();for(const s of [bridge,host]){s.closeAllConnections();s.close()}}
});
console.log('PASS command economics browser',proof.checks.length,'checks',proof.layouts.length,'layout observations',join(report,'result.json'));
