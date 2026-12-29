// The connected Portal with its assistant on a disposable database, for scripts/assistant-acceptance.mts.
// Built Portal, real owner functions, real streaming. Only the sign-in, the answers of the AI and payments are synthetic.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {createServer,type Server} from 'node:http';
import {createServer as secure} from 'node:https';
import {createServer as listener} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {promisify} from 'node:util';
import type {Pool} from 'pg';
import {createSimulatedModel,type AssistantModel} from '@lumin/assistant';
import {call,scriptedModel,type Scripted} from '@lumin/assistant/src/testing/conversation';
import {ownerSetupQuestions,type BusinessType,type OwnerSetupDocument} from '@lumin/contracts';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {composeAssistant} from '../apps/api/src/assistant-composition';
import type {AssistantService} from '../apps/api/src/assistant-service';
import {createBusinessApi} from '../apps/api/src/business';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createFlowHttpServer} from '../apps/api/src/http';
import {CHECKOUT_ORIGIN,ownerAreas} from '../apps/api/src/owner-areas';
import {createOwnerBookingPeriodCountsReader} from '../apps/api/src/owner-booking-period-counts';
import {createOwnerBookingDetailReader} from '../apps/api/src/owner-bookings';
import {createOwnerPaymentConnectionsReader} from '../apps/api/src/owner-payment-connections';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createFlowRepository,createTenantProfileReader} from '../apps/api/src/repository';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createDetailingFixtureIdentity} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';

export interface Owner {actor:string;tenant:string;type:BusinessType;name:string;email:string;password:string;token:string}
export {call};
export const say=(text:string):Scripted=>({content:[{type:'text',text}]});
export const use=(name:string,input:unknown,before=''):Scripted=>({content:[...(before?[{type:'text',text:before}]:[]),call('call_'+randomUUID().replaceAll('-',''),name,input)]});

async function freePort(){
  const probe=listener();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const {port}=probe.address() as {port:number};
  await new Promise(done=>probe.close(done));
  return port;
}
/** One application as it goes online, with these settings and no others. */
async function build(app:'portal'|'checkout',dist:string,settings:Record<string,string>){
  const cwd=resolve('apps',app);
  assert.ok(!(await readdir(cwd)).some(file=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(file)),'Refusing local .env overrides');
  const env={...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_'))),...settings};
  await promisify(execFile)(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],{cwd,env,windowsHide:true});
}
/** The addresses are part of the build, so they are chosen before it. The Portal takes only https for its server and its sign-in. */
export async function buildPortal(){
  const portal='http://127.0.0.1:'+await freePort(),api='https://127.0.0.1:'+await freePort(),identity='https://127.0.0.1:'+await freePort();
  const report=await mkdtemp(join(tmpdir(),'lumin-assistant-proof-')),dist=join(report,'portal'),env:Record<string,string>={};
  for(const name of ['OWNER_SETUP','OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_JOURNEY','WEBSITE_ADAPTATION','OWNER_OPERATIONS','OWNER_MEDIA'])env['VITE_'+name+'_STAGING']='true';
  Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_API_ORIGIN:api,VITE_FLOW_API_URL:api,VITE_CHECKOUT_ORIGIN:CHECKOUT_ORIGIN,
    VITE_SUPABASE_URL:identity,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_assistant_fixture'});
  await build('portal',dist,env);
  return {report,dist,portal,api,identity};
}
export type Built=Awaited<ReturnType<typeof buildPortal>>;
/** What a website loads for its customers, on an address of this machine. Only this website may load it. */
export async function serveCheckout(built:Built,website:string){
  const dist=join(built.report,'checkout');
  await build('checkout',dist,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',VITE_API_ORIGIN:built.api,VITE_FLOW_API_URL:built.api,VITE_CHECKOUT_ORIGIN:CHECKOUT_ORIGIN,
    VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true',VITE_CUSTOMER_RUNTIME_STAGING:'true'});
  const server:Server=await createFrontendServer('checkout',dist,{embedOrigins:[website]});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {origin:'http://127.0.0.1:'+(server.address() as {port:number}).port,close(){server.closeAllConnections();server.close();}};
}

/** Everything behind the Portal. `script` holds the next answers of the AI: whatever it says goes through the real engine, tools and approval. */
export async function serveWorkspace(pool:Pool,built:Built){
  const servers:Server[]=[],owners:Owner[]=[],script:Scripted[]=[],requests:string[]=[],reports:object[]=[],siteIds:string[]=[];
  const run=promisify(execFile),[key,cert]=[join(built.report,'key.pem'),join(built.report,'cert.pem')];
  // Good for this run only: the browser is told not to ask who signed it.
  await run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-keyout',key,'-out',cert]);
  const certificate={key:await readFile(key),cert:await readFile(cert)};
  await Promise.all([rm(key),rm(cert)]);
  const listen=async(server:Server,origin:string)=>{
    const url=new URL(origin),door=url.protocol==='https:'?secure(certificate,(request,response)=>{server.emit('request',request,response);}):server;
    servers.push(door as Server);
    door.listen(Number(url.port),'127.0.0.1');
    await once(door,'listening');
    return door as Server;
  };
  const flags:Record<string,string>={BOOKING_LUMIN_ENV:'staging'};
  for(const name of ['OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_OPERATIONS','OWNER_JOURNEY','WEBSITE_ADAPTATION','NOTIFICATION_AUTHORING','OWNER_MEDIA',
    'ASSISTANT','ASSISTANT_SIMULATED','MESSAGING','MESSAGING_SIMULATED'])flags['BOOKING_LUMIN_'+name]='1';
  /** `claude` only where a story is about files, which a script on staging must never read. */
  const demo=createSimulatedModel({pace:0});
  const model:AssistantModel&{kind:'simulated'|'claude';/** Answers by the script of the demo, which sets up a whole business. */demo:boolean}={kind:'simulated',version:'acceptance',demo:false,async reply(request,listener,signal){
    requests.push(JSON.stringify(request.messages));
    // The small question of the booking form editor has its own script in test mode.
    if(model.demo||request.answer&&!script.length)return demo.reply(request,listener,signal);
    return scriptedModel(script.shift()??say('That is all for now.')).reply(request,listener,signal);
  }};
  const {user,password,database,port}=pool.options as {user:string;password:string;database:string;port:number};
  const start=()=>composeAssistant(flags,{connectionString:`postgres://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`,ownerOrigins:[built.portal],
    customerOrigins:[CHECKOUT_ORIGIN],testBookingSiteIds:siteIds,serving:()=>true,log:event=>reports.push(event),model})!;
  let runtime=start();
  runtime.start();
  /** Whichever process of the assistant answers now. */
  const service=new Proxy({} as AssistantService,{get:(_,name)=>Reflect.get(runtime.service!,name)});
  const areas=ownerAreas(flags,pool,{customerOrigins:[CHECKOUT_ORIGIN],testBookingSiteIds:siteIds}),business=createBusinessApi(pool),setup=createOwnerSetupApi(pool);
  /** The server takes test bookings from the websites it was started with. Here it learns of a new one at once. */
  const booking={execute:(origin:string,input:unknown)=>createRuntimeApi(pool,CHECKOUT_ORIGIN,{siteIds}).execute(origin,input)};
  const website=new Proxy({} as ReturnType<typeof createWebsiteApi>,{get:(_,name)=>Reflect.get(createWebsiteApi(pool,CHECKOUT_ORIGIN,{testBookingSiteIds:siteIds}),name)});
  // Several browsers at once ask from one address. For the limits of the server two seconds pass between any two requests, however fast this machine is.
  let instant=Date.now();
  const api=createFlowHttpServer({now:()=>instant+=2000,repository:createFlowRepository(pool),authenticateOwner:async(token:string)=>owners.find(owner=>owner.token===token)?.actor??null,
    ownerOrigins:[built.portal],customerOrigins:[CHECKOUT_ORIGIN],businessOnboarding:true,businessCreate:business.create,businessProfile:business.read,ownerSetup:setup,
    ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),tenantProfile:createTenantProfileReader(pool),notificationAuthoring:true,notificationPlannerConfig:areas.notifications!,
    operatingSettings:areas.settings,ownerInventory:areas.inventory,ownerCalendar:areas.calendar,ownerJourney:areas.journey,ownerOperations:areas.operations,website,
    ownerMedia:areas.media!,ownerPaymentConnections:createOwnerPaymentConnectionsReader(pool),ownerBookingDetail:createOwnerBookingDetailReader(pool),booking,assistant:service});
  const identities=new Map<string,Server>();
  /** One address for the sign-in of all owners. Each has the fixture of the other browser runs behind it. */
  const identity=createServer((request,response)=>{
    const parts:Buffer[]=[];
    request.on('data',part=>parts.push(part));
    request.on('end',()=>void (async()=>{
      const body=Buffer.concat(parts).toString(),token=request.headers.authorization?.replace(/^Bearer /,''),url=new URL(request.url!,built.identity);
      const owner=owners.find(item=>item.token===token||body.includes('"'+item.email+'"'))??owners[0]!;
      if(url.pathname==='/rest/v1/rpc/booking_appearance'&&request.method==='POST'){
        const reply=await appearance(owner,JSON.parse(body)).then(data=>[200,data] as const,()=>[409,{message:'refused'}] as const);
        response.writeHead(reply[0],{'Content-Type':'application/json','Access-Control-Allow-Origin':built.portal}).end(JSON.stringify(reply[1]));
        return;
      }
      const target=identities.get(owner.token)!.address() as {port:number};
      const answer=await fetch('http://127.0.0.1:'+target.port+request.url,{method:request.method,headers:Object.fromEntries(['origin','authorization','content-type','apikey'].flatMap(name=>{
        const value=request.headers[name];return typeof value==='string'?[[name,value]]:[];})),...(body?{body}:{})});
      response.writeHead(answer.status,Object.fromEntries([...answer.headers].filter(([name])=>!['content-length','transfer-encoding','connection'].includes(name)))).end(Buffer.from(await answer.arrayBuffer()));
    })().catch(()=>{if(!response.headersSent)response.writeHead(500);response.end();}));
  });
  /** What the hosted database does for the Booking Form page: the same function, as this owner. */
  async function appearance(owner:Owner,input:Record<string,unknown>){
    const db=await pool.connect();
    try{
      await db.query('begin');
      await db.query('set local role authenticated');
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:owner.actor,role:'authenticated'})]);
      const {rows:[row]}=await db.query('select public.booking_appearance($1,$2,$3,$4,$5) as value',[input.p_tenant,input.p_expected_revision,input.p_design,input.p_name,input.p_mutation]);
      await db.query('commit');
      return row.value;
    }catch(error){await db.query('rollback').catch(()=>undefined);throw error;}finally{db.release();}
  }
  await listen(await createFrontendServer('portal',built.dist),built.portal);
  const door=await listen(api,built.api);
  await listen(identity,built.identity);

  /** A business as it is right after the sign-up. */
  async function signUp(type:BusinessType,name:string,answers:Record<string,string>={}):Promise<Owner>{
    const actor=randomUUID(),email=name.toLowerCase().replace(/\W+/g,'-')+'@example.test',given:Record<string,string>={allocation:'Both',schedule:'Scheduled departures',maxGuests:'12',
      paymentPolicy:'Full payment',ageRule:'No',serviceMode:'Shop',crewCapacity:'2',durationMinutes:'120',...answers};
    const wanted=():Record<string,string>=>Object.fromEntries(ownerSetupQuestions(type,given).map(q=>[q.key,given[q.key]??=q.options?.[0]??(q.range?String(Math.max(q.range[0],60)):'Miami')]));
    wanted();
    await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,email]);
    const document:OwnerSetupDocument={step:'review',source:'manual',websiteUrl:'',businessType:type,timezone:'America/Aruba',name,slug:email.split('@')[0]!,currency:'USD',facts:[],answers:wanted()};
    await setup.write(actor,{revision:0,action:'save',document});
    const {profile}=await setup.write(actor,{revision:1,action:'create',document});
    return enter({actor,tenant:profile!.tenantId,type,name,email});
  }
  /** Somebody who works for a business and signs in with an account of their own. */
  async function employ({tenant,type,name}:Owner):Promise<Owner>{
    const actor=randomUUID(),email='staff-'+actor.slice(0,8)+'@example.test';
    await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,email]);
    await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,actor]);
    return enter({actor,tenant,type,name,email});
  }
  /** Can sign in from now on. */
  async function enter(person:Omit<Owner,'password'|'token'>):Promise<Owner>{
    const owner:Owner={...person,password:'Fixture-'+randomUUID(),token:randomUUID()};
    owners.push(owner);
    const own=createDetailingFixtureIdentity(pool,{...owner,ownerOrigin:built.portal});
    own.listen(0,'127.0.0.1');
    await once(own,'listening');
    servers.push(own);
    identities.set(owner.token,own);
    return owner;
  }
  /** Somebody new who opens the form of a service on the website of the business, and sends what the form there sends. */
  async function visitor({tenant}:Owner,serviceId:string){
    const {rows:[site]}=await pool.query("select i.id,a.profile->>'origin' as origin from public.website_installations i join public.website_adaptations a on a.tenant_id=i.tenant_id and a.service_id=i.service_id where i.tenant_id=$1 and i.service_id=$2 and i.active",[tenant,serviceId]);
    if(!siteIds.includes(site.id))siteIds.push(site.id);
    const sessionKey=randomUUID();
    return async(command:unknown)=>BookingState.parse(await booking.execute(site.origin,BookingRequest.parse({siteId:site.id,sessionKey,command})));
  }
  return {pool,script,requests,reports,siteIds,model,areas,service,signUp,employ,visitor,
    /** Every connection to the server breaks at this moment, also those with an answer that is being written. */
    cut(){door.closeAllConnections();},
    /** A new version goes online: what is being answered ends as interrupted, and another process goes on. */
    async restart(){await runtime.stop();runtime=start();runtime.start();},
    /** The harness asks faster than any person. */
    rest:(owner:Owner)=>pool.query(`update lumin.assistant_turns set started_at=started_at-interval '2 minutes' where tenant_id=$1`,[owner.tenant]),
    async close(){
      await runtime.stop();
      for(const server of servers){server.closeAllConnections();server.close();}
    }};
}
export type Workspace=Awaited<ReturnType<typeof serveWorkspace>>;
