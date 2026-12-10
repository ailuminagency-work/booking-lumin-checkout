import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdir,readdir,readFile,realpath,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFrontendServer} from '../../scripts/serve-frontend.mjs';

const [mode,playwright,evidence,portText,database,databaseDirectory]=process.argv.slice(2);
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
const source={head:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
const origin='https://command-center.example.test',demoOrigin='https://command-demo.example.test';
const authOrigin='https://command-auth.example.test';
const app=resolve('apps/command-center'),dist=join(app,'dist');
const aggregates=['platform_business_stats','platform_booking_stats','platform_economics','platform_integration_health'];
for(const name of ['.env','.env.local','.env.production','.env.production.local']){
 await lstat(join(app,name)).then(()=>{throw Error('Use a clean synthetic environment.');},error=>{if(error.code!=='ENOENT')throw error;});
}
async function aggregateDigest(dir:string,hash=createHash('sha256')){
 for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
  if(entry.name==='audit-source.json')continue;
  const path=join(dir,entry.name);
  if(entry.isDirectory())await aggregateDigest(path,hash);
  else{assert.ok(entry.isFile());hash.update(relative(dist,path).split(sep).join('/')).update('\0').update(createHash('sha256').update(await readFile(path)).digest());}
 }
 return hash;
}
const buildFacts=async()=>({...source,assetSha256:(await aggregateDigest(dist)).digest('hex')});
if(mode==='build'){
 const base=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
 for(const [label,environment,runtime] of [['connected','staging','supabase'],['demo','demo','demo']]){
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',join(dist,label)],{
   cwd:app,stdio:'inherit',env:{...base,VITE_RUNTIME_ENV:environment,VITE_RUNTIME_MODE:runtime,VITE_BASE_PATH:'/',
    VITE_SUPABASE_URL:authOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_command_fixture'},
  });
 }
 await writeFile(join(dist,'audit-source.json'),JSON.stringify(await buildFacts()));
 process.exit(0);
}
assert.ok(mode==='inspect'||mode==='verify');assert.equal(process.env.LOCAL_COMMAND_BROWSER,'1');
assert.ok(process.execArgv.some((value,index)=>process.execArgv[index-1]==='--import'&&resolve(value)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwright&&evidence&&isAbsolute(evidence)&&databaseDirectory);
assert.ok(relative(resolve('.'),evidence).startsWith('..'+sep));
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD'])assert.equal(process.env[key],undefined);
assert.match(database??'',/^lumin_phase_a_cc_[a-z0-9_]{1,26}$/);
assert.match(portText??'',/^[1-9]\d{3,4}$/);const port=Number(portText);assert.ok(port>=1024&&port<=65535);
const directory=await realpath(databaseDirectory);
assert.match(directory.split(sep).join('/'),/\/system100-invoice-pg-[a-f0-9]{32}\/data$/);
const built=await buildFacts();assert.deepEqual(JSON.parse(await readFile(join(dist,'audit-source.json'),'utf8')),built);
await mkdir(dirname(evidence),{recursive:true});await writeFile(evidence,'{"status":"INCOMPLETE"}',{flag:'wx'});

const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:12,connectionTimeoutMillis:3000,statement_timeout:10000});
const makeIdentity=(role:string)=>({id:randomUUID(),email:role+'@example.test',password:randomUUID(),token:randomUUID()});
const administrator=makeIdentity('synthetic-administrator'),member=makeIdentity('synthetic-member'),tenant=randomUUID(),service=randomUUID(),booking=randomUUID(),payment=randomUUID();
const people=[administrator,member],servers=[];
let browser,reads=0,outage=false;const browserErrors:string[]=[],checks:string[]=[],screenshots=[];
async function listen(server){servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;}
const proof={...built,status:'INCOMPLETE',scope:'Synthetic platform identity and exact PostgreSQL RLS reporting views',checks,screenshots,reads:0,layout:[],connectionsLayout:[],economics:[],demo:[]};
try{
 const meta=(await pool.query("select current_database() db, host(inet_server_addr()) host, inet_server_port() port,current_user actor,current_setting('data_directory') dir")).rows[0];
 assert.deepEqual([meta.db,meta.host,meta.port,meta.actor,await realpath(meta.dir)],[database,'127.0.0.1',port,'postgres',directory]);
 assert.equal((await pool.query('select (select count(*) from public.tenants)+(select count(*) from auth.users) n')).rows[0].n,'0');
 for(const person of people)await pool.query('insert into auth.users(id,email) values($1,$2)',[person.id,person.email]);
 await pool.query('insert into public.platform_admins(user_id) values($1)',[administrator.id]);
 await pool.query("select public.create_staging_business($1,$2,'Private fixture business','command-fixture-business','UTC','USD','HOUSEKEEPING','command-center-fixture-0001')",[member.id,tenant]);
 await pool.query("insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes,active) values($1,$2,'Synthetic fixture service','simple','USD',12500,60,true)",[service,tenant]);
 const price=JSON.stringify({total:{amount:12500,currency:'USD'},deposit:{amount:0,currency:'USD'}});
 await pool.query("insert into public.bookings(id,tenant_id,reference,idempotency_key,selection,pricing,slot_start,slot_end) values($1,$2,'PRIVATE-FIXTURE-REFERENCE',($1::uuid)::text,jsonb_build_object('serviceId',$3::text),$4::jsonb,now()+interval '1 hour',now()+interval '2 hours')",[booking,tenant,service,price]);
 await pool.query("insert into public.capacity_holds(tenant_id,service_id,booking_id,slot_start,slot_end,hold_key,status,expires_at) select tenant_id,$2,id,slot_start,slot_end,id::text,'active',now()+interval '5 minutes' from public.bookings where id=$1",[booking,service]);
 await pool.query("insert into public.payments(id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency) values($1,$2,$3,'staging_mock',($1::uuid)::text,'succeeded',12500,'USD')",[payment,tenant,booking]);
 await pool.query('select public.confirm_succeeded_payment($1)',[payment]);
 const fixture=await pool.connect();
 try{
  await fixture.query('begin');await fixture.query('set local role service_role');
  await fixture.query("select public.begin_payment_connection($1,$2,'staging_mock','cmd-connection-fixture-001','mch_command_center_001',now()+interval '5 minutes')",[member.id,tenant]);
  await fixture.query("select public.record_payment_connection($1,$2,'mch_command_center_001','acct_command_fixture_0001',true,true,true,null,now())",[member.id,tenant]);
  await fixture.query('commit');
 }catch(error){await fixture.query('rollback');throw error;}finally{fixture.release();}
 const identity=createServer(async(req,res)=>{
  const send=(status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  if(req.headers.origin!==origin)return send(403,{});
  res.setHeader('Access-Control-Allow-Origin',origin);
  if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'authorization, apikey, content-type'}).end();return;}
  const url=new URL(req.url??'/','http://127.0.0.1');
  if(req.method==='POST'&&url.pathname==='/auth/v1/token'){
   try{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024)return send(400,{});}
    const input=JSON.parse(raw),person=people.find(person=>person.email===input.email&&person.password===input.password);
    return person?send(200,{access_token:person.token}):send(401,{});
   }catch{return send(400,{});}
  }
  const person=people.find(person=>req.headers.authorization==='Bearer '+person.token);
  if(req.method!=='GET'||!person)return send(401,{});
  if(url.pathname==='/auth/v1/user')return send(200,{id:person.id});
  const table=url.pathname.slice('/rest/v1/'.length);
  const adminRead=table==='platform_admins'&&url.searchParams.get('user_id')==='eq.'+person.id&&url.searchParams.get('select')==='user_id';
  const aggregate=aggregates.find(name=>name===table);
  if(!adminRead&&(!aggregate||url.search!=='?limit=1000'))return send(404,{});
  if(aggregate){reads++;if(outage)return send(503,{});}
  const client=await pool.connect();
  try{
   await client.query('begin read only');await client.query('set local role authenticated');
   await client.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:person.id,role:'authenticated'})]);
   const result=adminRead?(await client.query('select user_id from public.platform_admins where user_id=$1',[person.id])).rows:
    (await client.query('select coalesce(json_agg(view_rows), \'[]\') data from (select * from public.'+aggregate+' limit 1000) view_rows')).rows[0].data;
   await client.query('commit');return send(200,result);
  }catch{await client.query('rollback').catch(()=>{});return send(500,{});}finally{client.release();}
 });
 const destinations=new Map([[origin,await listen(await createFrontendServer('command-center',join(dist,'connected')))],
  [demoOrigin,await listen(await createFrontendServer('command-center',join(dist,'demo')))],[authOrigin,await listen(identity)]]);
 const {chromium}=await import(pathToFileURL(resolve(playwright)).href);browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
 const context=await browser.newContext({viewport:{width:1440,height:950},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),host=destinations.get(url.origin),method=request.method();
  const authPost=url.origin===authOrigin&&url.pathname==='/auth/v1/token'&&method==='POST';
  if(!host||(!authPost&&method!=='GET'&&method!=='OPTIONS')){browserErrors.push('unexpected request');return route.abort();}
  return route.fulfill({response:await route.fetch({url:host+url.pathname+url.search,maxRedirects:0,maxRetries:0})});
 });
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>browserErrors.push(error.name));
 const signedIn=page.getByRole('button',{name:'Sign out',exact:true});
 async function signIn(person:typeof administrator){
  await page.getByLabel('Email',{exact:true}).fill(person.email);
  await page.getByLabel('Password',{exact:true}).fill(person.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
 }
 async function capture(file:string){const path=join(dirname(evidence),file);await page.screenshot({path,fullPage:true});screenshots.push({file,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});}
 await page.goto(origin+'/');await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();assert.equal(reads,0);
 await signIn(member);await page.getByText('Platform administrator access is required.').waitFor();assert.equal(reads,0);
 checks.push('ordinary business owner is denied with no aggregate calls');
 await signIn(administrator);
 for(const heading of ['Business growth','Requests by state','Economics by currency','Connection records'])await page.getByRole('heading',{name:heading,exact:true}).waitFor();
 assert.equal(reads,4);assert.equal(await page.getByRole('link').count(),0);
 assert.ok(!(await page.locator('main').innerText()).includes('PRIVATE-FIXTURE-REFERENCE'));
 assert.ok(!(await page.locator('main').innerText()).includes('Private fixture business'));
 assert.ok((await page.locator('main').innerText()).includes('12500'));
 checks.push('platform admin can read four database aggregates; no raw business/contact records');
 const economics=page.getByRole('heading',{name:'Economics by currency'}).locator('..');
 proof.economics=await economics.getByRole('table').getByRole('row').allTextContents();
 await capture('connected-1440.png');
 await page.setViewportSize({width:320,height:780});await capture('connected-320.png');
 proof.layout.push(await economics.evaluate(el=>({viewport:document.documentElement.clientWidth,client:el.clientWidth,scroll:el.scrollWidth,tabIndex:el.tabIndex})));
 if(mode==='verify'){
  assert.equal(await economics.getByText('Platform revenue is unavailable in this view.',{exact:false}).count(),1);
  assert.equal(await economics.getByRole('columnheader',{name:/subscription revenue|transaction revenue/i}).count(),0);
  assert.equal(await economics.getByRole('cell',{name:'0',exact:true}).count(),1);
  assert.equal(await economics.getByRole('cell',{name:'12500',exact:true}).count(),1);
  assert.ok(proof.layout[0].scroll<=proof.layout[0].client+1);

  const connections=page.getByRole('region',{name:'Connection records'});
  const connectionHeaders=connections.getByRole('columnheader');
  const economicsHeaders=economics.getByRole('columnheader');
  assert.ok((await economics.innerText()).includes('Refunds reflect recorded amounts. Amounts use each currency’s minor units.'));
  for(const width of [320,390,1440]){
   await page.setViewportSize({width,height:950});
   assert.deepEqual(await connectionHeaders.allTextContents(),['kind','provider','status','Count']);
   assert.deepEqual(await connections.getByRole('cell').allTextContents(),['payment','staging_mock','connected','1']);
   assert.deepEqual(await economicsHeaders.allTextContents(),['month','currency','Booked value','Refunds']);
   assert.ok(await economicsHeaders.evaluateAll(headers=>headers.every(header=>{
    const text=header.firstChild;
    if(!text||text.nodeType!==Node.TEXT_NODE)return false;
    const range=document.createRange(),box=header.getBoundingClientRect();
    return [...(text.textContent??'').matchAll(/\S+/g)].every(word=>{
     range.setStart(text,word.index!);range.setEnd(text,word.index!+word[0].length);
     const pieces=range.getClientRects();
     return pieces.length===1&&pieces[0].right<=box.right+1;
    });
   })), 'Economics headings preserve whole readable words at '+width+'px');
   const geometry=await connections.evaluate(region=>{
    const viewport=document.documentElement.clientWidth;
    const bounds=region.getBoundingClientRect(),right=bounds.left+region.clientWidth;
    const allCellsVisible=[...region.querySelectorAll('th,td')].every(cell=>{
     const box=cell.getBoundingClientRect();
     return box.left>=bounds.left-1&&box.right<=right+1;
    });
    return {viewport,page:document.documentElement.scrollWidth,client:region.clientWidth,scroll:region.scrollWidth,allCellsVisible};
   });
   assert.equal(geometry.viewport,width);
   assert.ok(geometry.page<=width+1&&geometry.scroll<=geometry.client+1&&geometry.allCellsVisible,
    'All Connection records cells fit for standard data at '+width+'px');
   proof.connectionsLayout.push(geometry);
   if(width===390)await capture('connected-390.png');
  }
  checks.push('Connection records columns and whole Economics heading words fit at 320, 390 and 1440px');

  const longProvider='calendar_fixture_'+'extended_label_'.repeat(8);
  await pool.query("insert into public.calendar_connections(tenant_id,provider,status) values($1,$2,'not_connected')",[tenant,longProvider]);
  await page.setViewportSize({width:320,height:780});
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  await refresh.click();
  await connections.getByRole('cell',{name:longProvider,exact:true}).waitFor();
  assert.deepEqual(await connectionHeaders.allTextContents(),['kind','provider','status','Count']);
  const overflow=await connections.evaluate(region=>({viewport:document.documentElement.clientWidth,
   page:document.documentElement.scrollWidth,client:region.clientWidth,scroll:region.scrollWidth}));
  assert.ok(overflow.page<=overflow.viewport+1&&overflow.scroll>overflow.client);
  await refresh.focus();
  await page.keyboard.press('Tab');
  assert.equal(await connections.evaluate(region=>document.activeElement===region),true);
  for(let i=0;i<Math.ceil(overflow.scroll/30);i++)await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>{
   const element=document.querySelector('.connected-connections-scroll');
   return element&&element.scrollLeft>=element.scrollWidth-element.clientWidth-1;
  });
  const lastColumn=connectionHeaders.last();
  assert.ok(await lastColumn.evaluate(cell=>{
   const region=cell.closest('.connected-connections-scroll')!;
   return cell.getBoundingClientRect().right<=region.getBoundingClientRect().right+1;
  }));
  proof.connectionsLayout.push({...overflow,keyboardReachedFinalColumn:true});
  checks.push('a long recorded provider scrolls within the table and the last column is reachable from the keyboard');
 }
 outage=true;await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByText(/Unable to load aggregates/).waitFor();
 assert.equal(await page.getByRole('heading',{name:'Business growth'}).count(),0);
 outage=false;await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('heading',{name:'Business growth'}).waitFor();
 checks.push('Refresh withholds stale data on outage and restores it after a successful read');
 await signedIn.click();await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();assert.equal(await page.getByRole('table').count(),0);
 checks.push('sign-out clears all aggregate UI');
 await page.goto(demoOrigin+'/');await page.getByText(/SAMPLE DATA.*not connected/).waitFor();
 for(const label of ['Overview','Businesses','Bookings','Economics','Health']){
  await page.getByRole('link',{name:label,exact:true}).click();
  assert.equal(await page.getByRole('link',{name:label,exact:true}).getAttribute('aria-current'),'page');
  proof.demo.push({label,path:new URL(page.url()).pathname});
  if(label==='Businesses'){
   const rows=page.getByRole('table').getByRole('row');
   await page.getByRole('button',{name:'Active',exact:true}).click();
   assert.ok((await rows.all()).length>1);
   assert.ok((await page.locator('tbody tr td:nth-child(2)').allTextContents()).every(status=>status.trim()==='active'));
   await page.getByRole('button',{name:'Inactive',exact:true}).click();
   assert.ok((await rows.all()).length>1);
   assert.ok((await page.locator('tbody tr td:nth-child(2)').allTextContents()).every(status=>status.trim()==='inactive'));
   await page.getByRole('button',{name:'All',exact:true}).click();
   for(const column of [/^Business/,/^Status/,/^Bookings/,/^GMV/,/^Joined/]){
    const control=page.getByRole('columnheader').getByRole('button',{name:column});
    await control.click();
    const parent=control.locator('..'),current=await parent.getAttribute('aria-sort');
    assert.ok(current==='ascending'||current==='descending');
    const firstOrder=await page.locator('tbody .tenant-name').allTextContents();
    await control.click();
    assert.equal(await parent.getAttribute('aria-sort'),current==='ascending'?'descending':'ascending');
    assert.notDeepEqual(await page.locator('tbody .tenant-name').allTextContents(),firstOrder);
   }
   checks.push('sample-only Businesses filters and all five sortable columns respond');
  }
 }
 await page.setViewportSize({width:1440,height:950});await capture('demo-health-1440.png');
 assert.deepEqual(browserErrors,[]);proof.status=mode==='verify'?'PASS':'BASELINE_CAPTURED';proof.reads=reads;
}finally{
 await browser?.close();await Promise.all(servers.map(server=>new Promise<void>(done=>server.close(done))));await pool.end();
 await writeFile(evidence,JSON.stringify(proof,null,2)+'\n');
}
