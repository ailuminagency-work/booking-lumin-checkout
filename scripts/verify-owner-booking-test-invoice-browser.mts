import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,open,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createOwnerBookingTestInvoiceRepository} from '../apps/api/src/owner-booking-test-invoice';
import {createFlowRepository} from '../apps/api/src/repository';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';

// Synthetic owner only. Replay migrations in a new empty, verified loopback database.
// build with tsx, then verify with the same tree and apps/api/scripts/deny-external-network.mjs preloaded.
const [mode,playwrightPath,reportPath,portText,database,databaseDirectory]=process.argv.slice(2);
assert.ok(mode==='build'||mode==='verify');
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain','--untracked-files=all'),'','Need a clean exact fixture worktree');
const ownerOrigin='https://invoice-owner.example.test';
const apiOrigin='https://invoice-api.example.test';
const portalDist=resolve('apps/portal/dist');
const metadata='invoice-owner-build.json';
for(const filename of ['.env','.env.local','.env.production','.env.production.local']){
  await lstat(resolve('apps/portal',filename)).then(
    ()=>{throw Error('Remove local Portal env overrides from this fixture');},
    error=>{if(error.code!=='ENOENT')throw error;},
  );
}
async function hashPortal(folder:string,hash=createHash('sha256')){
  for(const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const filename=join(folder,entry.name);
    if(filename===join(portalDist,metadata))continue;
    if(entry.isDirectory()){await hashPortal(filename,hash);continue;}
    assert.ok(entry.isFile(),'Only real build files may be served');
    hash.update(relative(portalDist,filename).split(sep).join('/')).update('\0');
    hash.update(createHash('sha256').update(await readFile(filename)).digest());
  }
  return hash;
}
async function buildIdentity(){
  return {commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),portalSha256:(await hashPortal(portalDist)).digest('hex')};
}
if(mode==='build'){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
    VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,
    VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_invoice_fixture'});
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('apps/portal'),env,stdio:'inherit'});
  await writeFile(join(portalDist,metadata),JSON.stringify(await buildIdentity()));
  process.exit(0);
}
assert.equal(process.env.LOCAL_INVOICE_BROWSER,'1');
assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
assert.ok(playwrightPath&&reportPath&&isAbsolute(reportPath)&&databaseDirectory);
const reportRelative=relative(resolve('.'),resolve(reportPath));
assert.ok(reportRelative==='..'||reportRelative.startsWith('..'+sep)||isAbsolute(reportRelative),'Write report outside the source tree');
for(const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']){
  assert.equal(process.env[key],undefined,'Unexpected database configuration');
}
assert.match(database??'',/^lumin_phase_a_invoice_[a-z0-9_]{1,24}$/);
assert.match(portText??'',/^[1-9][0-9]{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024&&port<=65535);
const directory=await realpath(databaseDirectory);
assert.match(directory.split(sep).join('/'),/\/system100-invoice-pg-[a-f0-9]{32}\/data$/);
const build=await buildIdentity();
assert.deepEqual(JSON.parse(await readFile(join(portalDist,metadata),'utf8')),build);
const report=await open(reportPath,'wx');
await report.writeFile('{"status":"INCOMPLETE"}');
await report.close();

const fixedId=(value:number)=>'82000000-0000-4000-8000-'+String(value).padStart(12,'0');
const tenant=fixedId(4),actor=fixedId(1),bookingId=fixedId(10);
const identity={actor,tenant,ownerOrigin,email:'invoice-owner@example.test',password:randomUUID(),token:randomUUID()};
const invoiceRoute='/api/bookings/test-invoice';
const pool=new Pool({host:'127.0.0.1',port,user:'postgres',database,max:6,connectionTimeoutMillis:5000,statement_timeout:10000});
const {chromium}=await import(pathToFileURL(resolve(playwrightPath)).href);
const proof={...build,status:'INCOMPLETE',scope:'Built Portal, synthetic owner and real HTTP with disposable PostgreSQL',
  chrome:'',postgres:'',unexpectedWrites:[],blockedExternal:[],pageErrors:[],inspection:0,issuance:0,
  lostAcknowledgementRecovered:false,reloginReconciled:false,downloadBytes:0,downloadSha256:'',fits320:false,
  documentRows:0,financialAndBookingRowsUnchanged:false,invoiceUnauthorizedReads:0,expiredSessionRecovered:false,
  print:{nativeInvocations:0,pdfBytes:0,pdfSha256:'',pdfPages:0,unissuedHidden:false,missingHidden:false,
    openerCleared:false,focusVerified:false,printMediaVerified:false,closedOnNavigation:false,closedOnReload:false,
    rowsUnchanged:false,fits320:false}};
const servers=[];
let browser;
try{
  const meta=(await pool.query("select current_database() as db,host(inet_server_addr()) as host,inet_server_port() as port,current_user as role,current_setting('data_directory') as directory,current_setting('server_version') version")).rows[0];
  assert.deepEqual([meta.db,meta.host,meta.port,meta.role],[database,'127.0.0.1',port,'postgres']);
  assert.equal(await realpath(meta.directory),directory);
  proof.postgres=meta.version;
  const seed=await pool.connect();
  try{
    await seed.query('begin');
    assert.equal((await seed.query("select pg_try_advisory_xact_lock(hashtextextended('booking-lumin:test-invoice-browser',0)) locked")).rows[0].locked,true);
    assert.deepEqual((await seed.query('select (select count(*)::int from public.tenants) tenants,(select count(*)::int from auth.users) users')).rows[0],{tenants:0,users:0});
    const sql=await readFile(resolve('supabase/tests/owner_booking_test_invoice_tests.sql'),'utf8');
    const boundary='select pg_temp.invoice_seed(10);';
    assert.ok(sql.includes(boundary));
    const fixtures=sql.split(boundary)[0].replace(/^\\set.*\r?\n/m,'').replace(/^begin;\r?\n/m,'')+boundary;
    await seed.query(fixtures);
    await seed.query('commit');
  }catch(error){await seed.query('rollback');throw error;}
  finally{seed.release();}

  async function sourceSnapshot(){
    return (await pool.query("select jsonb_build_object('bookings',(select jsonb_agg(to_jsonb(b) order by id) from public.bookings b),'payments',(select jsonb_agg(to_jsonb(p) order by id) from public.payments p),'holds',(select jsonb_agg(to_jsonb(h) order by id) from public.capacity_holds h),'transitions',(select jsonb_agg(to_jsonb(t) order by id) from public.booking_state_history t),'refunds',(select jsonb_agg(to_jsonb(r) order by id) from public.refunds r),'outbox',(select jsonb_agg(to_jsonb(o) order by id) from public.durable_outbox o)) as snapshot")).rows[0].snapshot;
  }
  const before=await sourceSnapshot();
  let credentialExpires=Date.now()+90_000;
  // A booking refresh starts several owner API reads. The first 401 signs the
  // session out and aborts the others, so the invoice denial is recorded only
  // when that invoice read finishes first. Hold the other expired reads until
  // the denied invoice read has been observed.
  let releaseInvoiceDenial=()=>{};
  let invoiceDenial=Promise.resolve();
  const api=createFlowHttpServer({repository:createFlowRepository(pool),
    authenticateOwner:async token=>token===identity.token&&Date.now()<credentialExpires?actor:null,
    ownerOrigins:[ownerOrigin],customerOrigins:[],ownerBookingTestInvoice:createOwnerBookingTestInvoiceRepository(pool)});
  const frontend=await createFrontendServer('portal',portalDist);
  const auth=createDetailingFixtureIdentity(pool,identity);
  auth.prependListener('request',request=>{
    // The synthetic identity adapter performs the normal password check
    // before returning this new credential for each genuine login response.
    if(request.method==='POST'&&request.url?.startsWith('/auth/v1/token?')){
      identity.token=randomUUID();
      credentialExpires=Date.now()+90_000;
      releaseInvoiceDenial();
      invoiceDenial=Promise.resolve();
    }
  });
  async function listen(server){
    servers.push(server);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  }
  const [apiLocal,ownerLocal,authLocal]=await Promise.all([listen(api),listen(frontend),listen(auth)]);
  const destinations=new Map([[apiOrigin,apiLocal],[ownerOrigin,ownerLocal],[detailingFixtureIdentityOrigin,authLocal]]);
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
  proof.chrome=browser.version();
  const context=await browser.newContext({viewport:{width:320,height:900},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block',acceptDownloads:true});
  let originalInvoiceId='';
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),target=destinations.get(url.origin),method=request.method();
    if(!target){proof.blockedExternal.push(url.origin);return route.abort();}
    const login=method==='POST'&&url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token';
    const issue=method==='POST'&&url.origin===apiOrigin&&url.pathname===invoiceRoute;
    if(!login&&!issue&&method!=='GET'&&method!=='OPTIONS'){proof.unexpectedWrites.push(method);return route.abort();}
    if(Date.now()>=credentialExpires&&url.origin===apiOrigin&&method==='GET'&&url.pathname!==invoiceRoute){
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('The denied invoice read was not observed.')),10000);
        invoiceDenial.then(()=>{clearTimeout(timer);resolve();},reject);
      });
    }
    const response=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:12000});
    if(url.origin===apiOrigin&&url.pathname===invoiceRoute&&method==='GET'){
      proof.inspection++;
      if(response.status()===401){
        proof.invoiceUnauthorizedReads++;
        releaseInvoiceDenial();
      }
    }
    if(issue){
      proof.issuance++;
      const reply=await response.json();
      assert.deepEqual(JSON.parse(request.postData()??'null'),{});
      assert.equal(response.status(),200);
      assert.equal(reply.data.status,'issued');
      if(proof.issuance===1){
        originalInvoiceId=reply.data.invoice.invoiceId;
        return route.abort();
      }
    }
    return route.fulfill({response});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>proof.pageErrors.push(error.name));
  const region=page.getByRole('region',{name:'Booking test invoice'});
  const issue=region.getByRole('button',{name:'Issue test invoice',exact:true});
  const printLabel='Print or save as PDF';
  const print=region.getByRole('button',{name:printLabel,exact:true});
  async function signIn(){
    await page.getByLabel('Email',{exact:true}).fill(identity.email);
    await page.getByLabel('Password',{exact:true}).fill(identity.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
  }
  async function signInToBooking(){
    await signIn();
    await page.getByRole('heading',{name:'Booking INVTEST-10',exact:true}).waitFor();
  }
  await page.goto(ownerOrigin+'/bookings/'+bookingId);
  await signInToBooking();
  await issue.waitFor();
  assert.equal(await print.count(),0);
  proof.print.unissuedHidden=true;
  page.once('dialog',dialog=>dialog.dismiss());
  await issue.click();
  assert.equal(proof.issuance,0);
  page.once('dialog',dialog=>dialog.accept());
  await issue.click();
  const recover=region.getByRole('button',{name:'Check saved test invoice'});
  await recover.waitFor();
  assert.equal(proof.issuance,1);
  await recover.click();
  await region.getByText(originalInvoiceId,{exact:true}).waitFor();
  proof.lostAcknowledgementRecovered=true;
  assert.equal(await issue.count(),0);
  // Expire only the real synthetic API session. A fresh booking refresh
  // performs the usual scoped invoice read, which the route then denies.
  const previousCredential=identity.token;
  credentialExpires=Date.now()-1;
  invoiceDenial=new Promise(resolve=>{releaseInvoiceDenial=resolve;});
  await page.getByRole('button',{name:'Refresh booking',exact:true}).click();
  await page.getByRole('heading',{name:'Sign in to your business',exact:true}).waitFor();
  assert.equal(proof.invoiceUnauthorizedReads,1);
  assert.equal(await region.getByText(originalInvoiceId,{exact:true}).count(),0);
  await signInToBooking();
  assert.notEqual(identity.token,previousCredential);
  await region.getByText(originalInvoiceId,{exact:true}).waitFor();
  assert.equal(proof.issuance,1);
  proof.expiredSessionRecovered=true;

  const readLayout=await region.evaluate(element=>({scroll:element.scrollWidth,width:element.clientWidth}));
  proof.fits320=readLayout.scroll<=readLayout.width+1;
  assert.equal(proof.fits320,true);

  // Verify the existing native control independently of the OS print dialog.
  // Chromium emits the PDF from the real popup document in print media.
  const issuedRows=async()=> (await pool.query('select to_jsonb(i) invoice from lumin.booking_test_invoices i order by id')).rows;
  const invoiceBeforePrint=await issuedRows();
  const writesBeforePrint=proof.issuance;
  async function openInvoicePrintPopup(){
    assert.equal(await print.count(),1,'The issued test invoice must expose a print control');
    await print.focus();
    const [popup]=await Promise.all([page.waitForEvent('popup'),page.keyboard.press('Enter')]);
    return popup;
  }
  const popup=await openInvoicePrintPopup();
  popup.on('pageerror',error=>proof.pageErrors.push(error.name));
  await popup.setViewportSize({width:320,height:900});
  const nativePrint=popup.getByRole('button',{name:printLabel,exact:true});
  await nativePrint.waitFor();
  assert.equal(await popup.evaluate(()=>window.opener===null),true);
  proof.print.openerCleared=true;
  assert.equal(await nativePrint.evaluate(button=>document.activeElement===button),true);
  assert.ok((await nativePrint.boundingBox())!.height>=44);
  proof.print.focusVerified=true;
  const size=await popup.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.equal(size.width,320);
  assert.ok(size.scroll<=size.width+1);
  proof.print.fits320=true;
  await popup.screenshot({path:join(dirname(reportPath),'invoice-print-320.png'),fullPage:true});
  await popup.evaluate(()=>{
    const preview=window as Window&{invoicePrintCalls:number};
    preview.invoicePrintCalls=0;
    preview.print=()=>{preview.invoicePrintCalls++;};
  });
  await nativePrint.focus();
  await popup.keyboard.press('Enter');
  proof.print.nativeInvocations=await popup.evaluate(()=>(window as Window&{invoicePrintCalls:number}).invoicePrintCalls);
  assert.equal(proof.print.nativeInvocations,1);
  await popup.emulateMedia({media:'print'});
  await nativePrint.waitFor({state:'hidden'});
  await popup.getByText('STAGING / SIMULATED PAYMENT',{exact:true}).waitFor();
  await popup.getByText(originalInvoiceId,{exact:true}).waitFor();
  const printed=await popup.locator('body').innerText();
  assert.match(printed,/Recorded simulated payment at issuance\s*\$1\.25/);
  assert.match(printed,/INVTEST-10/);
  assert.match(printed,/Saved cleaning/);
  assert.doesNotMatch(printed,/example\.test|staging_mock:|Sign out|Download test invoice/);
  proof.print.printMediaVerified=true;
  const pdf=await popup.pdf({preferCSSPageSize:true,printBackground:true});
  const bytes=pdf.toString('latin1');
  assert.match(bytes,/^%PDF-\d\.\d/);
  assert.match(bytes,/%%EOF\s*$/);
  proof.print.pdfPages=(bytes.match(/\/Type\s*\/Page\b/g)??[]).length;
  assert.equal(proof.print.pdfPages,1);
  const pdfOut=await open(join(dirname(reportPath),'booking-test-invoice-print.pdf'),'wx');
  try{await pdfOut.writeFile(pdf);}finally{await pdfOut.close();}
  proof.print.pdfBytes=pdf.length;
  proof.print.pdfSha256=createHash('sha256').update(pdf).digest('hex');
  assert.equal(proof.issuance,writesBeforePrint);
  assert.deepEqual(await issuedRows(),invoiceBeforePrint);
  assert.deepEqual(await sourceSnapshot(),before);
  proof.print.rowsUnchanged=true;
  await Promise.all([popup.waitForEvent('close'),page.getByRole('link',{name:'Back to bookings',exact:true}).click()]);
  proof.print.closedOnNavigation=true;
  await page.goBack();
  await region.getByText(originalInvoiceId,{exact:true}).waitFor();

  async function download(){
    const waiting=page.waitForEvent('download');
    await region.getByRole('button',{name:'Download test invoice (.txt)',exact:true}).click();
    const result=await waiting;
    assert.equal(result.suggestedFilename(),'booking-test-invoice-'+originalInvoiceId+'.txt');
    return readFile(await result.path());
  }
  const first=await download();
  assert.match(first.toString('utf8'),/STAGING \/ SIMULATED PAYMENT/);
  assert.match(first.toString('utf8'),/Recorded simulated payment at issuance: \$1\.25/);
  assert.doesNotMatch(first.toString('utf8'),/example\.test|staging_mock:/);
  const beforeReload=await openInvoicePrintPopup();
  await beforeReload.getByRole('button',{name:printLabel,exact:true}).waitFor();
  await Promise.all([beforeReload.waitForEvent('close'),page.reload()]);
  proof.print.closedOnReload=true;
  await signInToBooking();
  await region.getByText(originalInvoiceId,{exact:true}).waitFor();
  assert.deepEqual(await download(),first);
  proof.reloginReconciled=true;
  proof.downloadBytes=first.length;
  proof.downloadSha256=createHash('sha256').update(first).digest('hex');
  await page.goto(ownerOrigin+'/bookings/'+fixedId(99));
  await signIn();
  await page.getByText('No booking is available for this business and reference.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:printLabel,exact:true}).count(),0);
  proof.print.missingHidden=true;
  assert.equal(proof.issuance,1);
  const saved=(await pool.query('select id from lumin.booking_test_invoices')).rows;
  assert.deepEqual(saved,[{id:originalInvoiceId}]);
  proof.documentRows=saved.length;
  assert.deepEqual(await sourceSnapshot(),before);
  proof.financialAndBookingRowsUnchanged=true;
  assert.deepEqual([proof.unexpectedWrites,proof.blockedExternal,proof.pageErrors],[[],[],[]]);
  proof.status='PASS';
}finally{
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise<void>(resolveClose=>server.close(resolveClose))));
  await pool.end();
  await writeFile(reportPath,JSON.stringify(proof,null,2)+'\n');
}
