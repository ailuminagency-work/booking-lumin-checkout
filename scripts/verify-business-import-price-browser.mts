import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,open,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {createBusinessImportDraftApi} from '../apps/api/src/business-import-drafts';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';

// Run build in a clean committed tree. Replay the migrations in a fresh isolated PostgreSQL fixture first.
// Verify: LOCAL_IMPORT_PRICE_BROWSER=1 node --import ./apps/api/scripts/deny-external-network.mjs --import tsx
// scripts/verify-business-import-price-browser.mts verify <playwright-index.mjs> <new-report.json> <port> <db> <pgdata>
const [mode,playwrightPath,reportPath,portText,database,databaseDirectory]=process.argv.slice(2);
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.ok(mode==='build'||mode==='verify');
assert.equal(git('status','--porcelain','--untracked-files=all'),'','Use a clean committed fixture worktree');
const ownerOrigin='https://import-owner.example.test';
const apiOrigin='https://import-api.example.test';
const checkoutOrigin='https://import-checkout.example.test';
const portalDist=resolve('apps/portal/dist');
const metadata='import-price-fixture-build.json';
for(const filename of ['.env','.env.local','.env.production','.env.production.local']){
  await lstat(resolve('apps/portal',filename)).then(
    ()=>{throw Error('Use an unconfigured Portal worktree for the synthetic build');},
    error=>{if(error.code!=='ENOENT')throw error;},
  );
}

async function portalDigest(folder:string,hash= createHash('sha256')){
  for(const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(folder,entry.name);
    if(path===join(portalDist,metadata))continue;
    if(entry.isDirectory()){await portalDigest(path,hash);continue;}
    assert.ok(entry.isFile(),'Unexpected Portal build device or symlink');
    hash.update(relative(portalDist,path).split(sep).join('/')).update('\0');
    hash.update(createHash('sha256').update(await readFile(path)).digest());
  }
  return hash;
}
const identity=async()=>({commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),
  portalSha256:(await portalDigest(portalDist)).digest('hex')});
if(mode==='build'){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
    VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
    VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_import_browser_fixture',
    VITE_BUSINESS_IMPORT_STAGING:'true'});
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('apps/portal'),env,stdio:'inherit'});
  await writeFile(join(portalDist,metadata),JSON.stringify(await identity()));
  process.exit(0);
}

assert.equal(process.env.LOCAL_IMPORT_PRICE_BROWSER,'1');
assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwrightPath&&reportPath&&isAbsolute(reportPath)&&databaseDirectory);
const relativeReport=relative(resolve('.'),resolve(reportPath));
assert.ok(relativeReport==='..'||relativeReport.startsWith('..'+sep)||isAbsolute(relativeReport),'Store evidence outside the worktree');
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']){
  assert.equal(process.env[key],undefined,'Remove alternate database configuration');
}
assert.match(database??'',/^lumin_import_browser_[a-z0-9_]{1,26}$/);
assert.match(portText??'',/^[1-9][0-9]{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const boundDirectory=await realpath(databaseDirectory);
const location=relative(await realpath(tmpdir()),boundDirectory).split(sep);
assert.ok(location.length===2&&/^booking-lumin-import-price-browser-[a-f0-9]{32}$/.test(location[0])&&location[1]==='pgdata',
  'Use a dedicated local import price PostgreSQL fixture');
const build=await identity();
assert.deepEqual(JSON.parse(await readFile(join(portalDist,metadata),'utf8')),build);
const report=await open(reportPath,'wx');
await report.writeFile('{"status":"INCOMPLETE"}');
await report.close();

const tenant=randomUUID(),actor=randomUUID(),service=randomUUID();
const owner={actor,tenant,ownerOrigin,email:'owner-'+actor+'@example.test',password:randomUUID(),token:randomUUID()};
const routePath='/api/business-import-drafts';
const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:5,connectionTimeoutMillis:5000,statement_timeout:15000});
const {chromium}=await import(pathToFileURL(resolve(playwrightPath)).href);
const servers=[];
const proof:any={...build,status:'INCOMPLETE',scope:'Synthetic owner; shipped Portal; ordinary HTTP; disposable loopback PostgreSQL',
  writes:[],blockedExternal:[],unexpectedWrites:[],pageErrors:[]};
const websiteUrl='https://synthetic-import.example.test/';
function draft(quotedText:string,proposedMinorUnits:number,clarification?:string,currency='USD'){
  return CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl,candidates:[{
    id:'housekeeping-price',fieldKey:'price.cleaning',kind:'price',
    value:{subjectKey:'service.cleaning',quotedText,proposedMinorUnits,currency},
    source:{type:'website_page',url:websiteUrl+'services',observedAt:'2026-12-03T00:00:00Z',excerpt:'Synthetic service price evidence'},
    confidence:0.7,validation:clarification?{state:'needs_clarification',reason:clarification}:{state:'unverified'},
    decision:'pending',
  }]});
}
let browser;
let stage='Fixture identity';
try{
  const db=(await pool.query("select current_database() name, current_setting('data_directory') directory, current_setting('server_version') version, host(inet_server_addr()) host, inet_server_port() port, current_user actor")).rows[0];
  assert.equal(db.name,database);
  assert.equal(await realpath(db.directory),boundDirectory);
  assert.equal(db.actor,'postgres');
  assert.equal(db.host,'127.0.0.1');
  assert.equal(db.port,port);
  proof.postgres=db.version;
  const seed=await pool.connect();
  try{
    await seed.query('begin');
    assert.equal((await seed.query("select pg_try_advisory_xact_lock(hashtextextended('booking-lumin:import-price-browser',0)) locked")).rows[0].locked,true);
    assert.deepEqual((await seed.query('select (select count(*)::int from public.tenants) tenants,(select count(*)::int from auth.users) users')).rows[0],{tenants:0,users:0});
    await seed.query('insert into auth.users(id,email) values($1,$2)',[actor,owner.email]);
    await seed.query("select public.create_staging_business($1,$2,'Synthetic Housekeeping',$3,'UTC','USD','HOUSEKEEPING',$4)",
      [actor,tenant,'import-'+tenant,'import-fixture-'+tenant]);
    await seed.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price,duration_minutes) values($1,$2,'simple','Authoritative cleaning','USD',17300,60)",[service,tenant]);
    await seed.query('commit');
  }catch(error){await seed.query('rollback');throw error;}
  finally{seed.release();}

  async function catalogSnapshot(){
    return (await pool.query("select id,tenant_id,name,description,active,currency,base_price::text,duration_minutes,tax_rate_bp from public.services order by id")).rows;
  }
  async function counters(){
    return (await pool.query(
      'select (select count(*)::int from public.services) services,(select count(*)::int from public.bookings) bookings,'+
      '(select count(*)::int from public.service_items) items,(select count(*)::int from public.service_addons) addons,'+
      '(select count(*)::int from public.service_questions) questions,(select count(*)::int from public.flow_versions) form_versions,'+
      '(select count(*)::int from public.capacity_holds) holds,(select count(*)::int from public.payments) payments,'+
      '(select count(*)::int from public.payment_attempt_requests) payment_attempts,'+
      '(select count(*)::int from public.refunds) refunds,(select count(*)::int from public.business_import_drafts) drafts',
    )).rows[0];
  }
  const beforeCatalog=await catalogSnapshot();
  const before=await counters();
  assert.deepEqual(before,{services:1,bookings:0,items:0,addons:0,questions:0,form_versions:0,
    holds:0,payments:0,payment_attempts:0,refunds:0,drafts:0});
  const api=createFlowHttpServer({repository:createFlowRepository(pool),authenticateOwner:async token=>token===owner.token?actor:null,
    ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessImportDrafts:createBusinessImportDraftApi(pool)});
  const frontend=await createFrontendServer('portal',portalDist);
  const identityServer=createDetailingFixtureIdentity(pool,owner);
  const listen=async server=>{
    servers.push(server);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  };
  const [apiLocal,frontendLocal,identityLocal]=await Promise.all([listen(api),listen(frontend),listen(identityServer)]);
  const destinations=new Map([[apiOrigin,apiLocal],[ownerOrigin,frontendLocal],[detailingFixtureIdentityOrigin,identityLocal]]);
  const endpoint=apiLocal+routePath+'?tenantId='+tenant;
  const headers={Origin:ownerOrigin,Authorization:'Bearer '+owner.token,'Content-Type':'application/json'};
  const post=async(payload:unknown)=>fetch(endpoint,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error'});

  stage='Authorized prior draft';
  const prior={idempotencyKey:'older-synthetic-quote-'+randomUUID(),draft:draft('USD 125.00',20_000)};
  const priorReply=await post(prior);
  assert.equal(priorReply.status,200);
  const oldReceipt=(await priorReply.json()).data;
  assert.equal(oldReceipt.status,'pending');
  assert.equal(oldReceipt.tenantId,tenant);
  const priorReplay=await post(prior);
  assert.equal(priorReplay.status,200);
  assert.deepEqual((await priorReplay.json()).data,oldReceipt);
  const priorRead=await fetch(endpoint+'&draftId='+oldReceipt.draftId,{headers,redirect:'error'});
  assert.equal(priorRead.status,200);
  assert.deepEqual((await priorRead.json()).data.draft,prior.draft);
  const unsupportedDecision={...prior,idempotencyKey:'approval-synthetic-'+randomUUID(),
    draft:{...prior.draft,candidates:prior.draft.candidates.map(item=>({...item,decision:'accepted'}))}};
  const decision=await post(unsupportedDecision);
  assert.equal(decision.status,400);
  await decision.arrayBuffer();
  assert.deepEqual(await counters(),{...before,drafts:1});
  proof.priorPendingDraft={created:true,exactReplay:true,originalQuotePreserved:true,approvalInIntakeRejected:true};

  stage='Built Portal sign-in';
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
  proof.chrome=browser.version();
  const context=await browser.newContext({viewport:{width:1280,height:920},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  const attempts:Array<{digest:string;receiptId:string;status:number}>=[];
  let loseFirstAcknowledgement=true;
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),target=destinations.get(url.origin),method=request.method();
    if(!target){proof.blockedExternal.push(url.origin);return route.abort();}
    const login=method==='POST'&&url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token';
    const pendingSave=method==='POST'&&url.origin===apiOrigin&&url.pathname===routePath;
    if(!login&&!pendingSave&&method!=='GET'&&method!=='OPTIONS'){proof.unexpectedWrites.push(method);return route.abort();}
    const reply=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:12000});
    if(pendingSave){
      const result=await reply.json();
      assert.equal(reply.status(),200);
      assert.equal(result.data.status,'pending');
      attempts.push({digest:createHash('sha256').update(request.postData()??'').digest('hex'),receiptId:result.data.draftId,status:reply.status()});
      if(loseFirstAcknowledgement){loseFirstAcknowledgement=false;return route.abort();}
    }
    return route.fulfill({response:reply});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>proof.pageErrors.push(error.name));
  const portal=page.getByRole('region',{name:'Pending website import drafts'});
  const review=page.getByRole('region',{name:'Reviewed pending website facts'});
  const saved=page.getByRole('region',{name:'Saved pending website facts'});
  const control=(name:string)=>portal.getByRole('button',{name,exact:true});
  const input=()=>portal.getByRole('textbox',{name:'Structured website draft JSON',exact:true});
  const show=async data=>{
    await input().fill(JSON.stringify(data));
    await control('Review pending website facts').click();
    await review.waitFor();
  };
  async function signIn(){
    await page.getByLabel('Email',{exact:true}).fill(owner.email);
    await page.getByLabel('Password',{exact:true}).fill(owner.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await portal.waitFor();
    await page.getByText(/Authoritative cleaning\s*-\s*Active/).waitFor();
  }
  await page.goto(ownerOrigin+'/services');
  await signIn();
  stage='Definite mismatch and exact replay';
  await show(draft('USD 125.00',20_000));
  await review.getByText('USD 125.00',{exact:true}).waitFor();
  await review.getByText('$200.00 USD',{exact:true}).waitFor();
  assert.match(await review.getByRole('alert').innerText(),/differs from the supplied quote/);
  assert.equal(await control('Save pending import draft').isDisabled(),true);
  assert.equal(attempts.length,0);
  await control('Edit structured draft').click();
  const corrected=draft('125.00 USD',12_500);
  await show(corrected);
  assert.equal(await control('Save pending import draft').isEnabled(),true);
  await control('Save pending import draft').click();
  await control('Retry exact pending draft attempt').waitFor();
  assert.equal(attempts.length,1);
  assert.deepEqual(await counters(),{...before,drafts:2});
  await page.reload();
  await signIn();
  await control('Retry exact pending draft attempt').click();
  await saved.getByText('125.00 USD',{exact:true}).waitFor();
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.deepEqual(await counters(),{...before,drafts:2});
  const correctedId=attempts[1].receiptId;
  await control('Finish verified import and start another').click();
  proof.browserMismatch={firstSaveBlocked:true,explicitCorrectedSave:true,committedResponseLost:true,reauthenticatedExactReplay:true,onePendingRecord:true};

  stage='Hourly quote needs clarification';
  await show(draft('USD 125 per hour',12_500));
  assert.match(await review.getByRole('alert').innerText(),/needs clarification before saving/);
  assert.equal(await control('Save pending import draft').isDisabled(),true);
  assert.equal(attempts.length,2);
  await control('Edit structured draft').click();
  const hourly=draft('USD 125 per hour',12_500,'Confirm the hourly billing basis');
  await show(hourly);
  await review.getByText('needs_clarification: Confirm the hourly billing basis',{exact:true}).waitFor();
  await control('Save pending import draft').click();
  await saved.getByText('needs_clarification: Confirm the hourly billing basis',{exact:true}).waitFor();
  assert.equal(attempts.length,3);
  const hourlyId=attempts[2].receiptId;
  await control('Finish verified import and start another').click();
  proof.ambiguousQuote={firstSaveBlocked:true,sourceTextPreserved:true,explicitPendingClarification:true};

  stage='Grouping-shaped price needs locale clarification';
  await show(draft('EUR 1.250',125,undefined,'EUR'));
  await review.getByText('EUR 1.250',{exact:true}).waitFor();
  assert.match(await review.getByRole('alert').innerText(),/needs clarification before saving/);
  assert.equal(await control('Save pending import draft').isDisabled(),true);
  assert.equal(attempts.length,3);
  await control('Edit structured draft').click();
  const grouped=draft('EUR 1.250',125,'Verify the decimal separator','EUR');
  await show(grouped);
  await control('Save pending import draft').click();
  await saved.getByText('needs_clarification: Verify the decimal separator',{exact:true}).waitFor();
  assert.equal(attempts.length,4);
  const groupedId=attempts[3].receiptId;
  await control('Finish verified import and start another').click();
  proof.groupingShapedQuote={firstSaveBlocked:true,originalEurQuotePreserved:true,explicitPendingClarification:true};

  stage='Prior owner evidence after fresh sign-in';
  await page.reload();
  await signIn();
  await portal.getByLabel('Read saved pending draft ID',{exact:true}).fill(oldReceipt.draftId);
  await control('Read saved pending draft').click();
  await saved.getByText('USD 125.00',{exact:true}).waitFor();
  await saved.getByText('$200.00 USD',{exact:true}).waitFor();
  await saved.getByText('The proposed amount or currency differs from the supplied quote.',{exact:true}).waitFor();
  assert.equal(await control('Save pending import draft').count(),0);
  await page.setViewportSize({width:320,height:920});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  proof.priorPendingDraft.readByOwnerAfterReload=true;
  proof.priorPendingDraft.viewport320=true;

  stage='Independent PostgreSQL reconciliation';
  const stored=await pool.query('select draft_id,tenant_id,actor_id,status,draft from public.business_import_drafts order by draft_id');
  assert.equal(stored.rowCount,4);
  const expected=new Map([[oldReceipt.draftId,prior.draft],[correctedId,corrected],[hourlyId,hourly],[groupedId,grouped]]);
  for(const row of stored.rows){
    assert.deepEqual(row.draft,expected.get(row.draft_id));
    assert.equal(row.tenant_id,tenant);
    assert.equal(row.actor_id,actor);
    assert.equal(row.status,'pending');
    assert.ok(row.draft.candidates.every(candidate=>candidate.decision==='pending'));
  }
  assert.deepEqual(await catalogSnapshot(),beforeCatalog);
  const after=await counters();
  assert.deepEqual(after,{...before,drafts:4});
  assert.deepEqual(proof.blockedExternal,[]);
  assert.deepEqual(proof.unexpectedWrites,[]);
  assert.deepEqual(proof.pageErrors,[]);
  proof.writes=attempts.map(({status})=>status);
  proof.persistence={exactDrafts:4,catalogUnchanged:true,authoritativeServicePriceMinor:17300,authority:'pending-only',before,after};
  proof.status='PASS';
}finally{
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));
  await pool.end();
  await writeFile(reportPath,JSON.stringify(proof.status==='PASS'?proof:{...proof,status:'FAIL',stage},null,2));
}
