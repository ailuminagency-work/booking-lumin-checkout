import {EventEmitter} from 'node:events';
import type {ClientRequest,IncomingMessage} from 'node:http';
import type {RequestOptions} from 'node:https';
import {PassThrough} from 'node:stream';
import type {WritePort} from '@lumin/assistant';
import type {OwnerCalendar} from '@lumin/contracts';
import {describe,expect,it} from 'vitest';
import {ownerPort,readOnly,websitePages,websiteSwitches,type AssistantAreas,type PortExtras} from './assistant-port';
import {FlowError} from './repository';

const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const OWNER=id(1),BUSINESS=id(2),OTHER=id(3),INPUT={some:'input'};
type Work=(...args:unknown[])=>unknown;
const AREAS:Record<keyof AssistantAreas,string[]>={settings:['read','write'],inventory:['read','write'],calendar:['read','check','write'],
  operations:['read','preview','write'],journey:['read','write'],website:['read','write'],media:['read','write'],appearance:['read','write'],payments:['read'],notifications:['read','save']};
/** Owner functions that only write down how they were called. */
function fakes(answer:(name:string)=>unknown=()=>({tenantId:BUSINESS})){
  const calls:{name:string;args:unknown[]}[]=[];
  const areas=Object.fromEntries(Object.entries(AREAS).map(([area,names])=>[area,Object.fromEntries(names.map(name=>
    [name,(...args:unknown[])=>{calls.push({name:area+'.'+name,args});return answer(area+'.'+name);}]))])) as unknown as AssistantAreas;
  return {calls,areas};
}
const switches=websiteSwitches({}),looking:PortExtras={switches,pages:{style:async()=>({primary:'#336699'}),facts:async url=>({url,facts:[]})}};
const portOf=(areas:AssistantAreas,extras=looking,tenant=BUSINESS)=>ownerPort(areas,OWNER,tenant,extras) as unknown as Record<string,Record<string,Work>>;
const FUNCTIONS:[string,unknown[],unknown[]][]=[
  ['settings.read',[],[]],['settings.write',[INPUT],[INPUT]],
  ['inventory.read',[],[]],['inventory.write',[INPUT],[INPUT]],
  ['calendar.read',['2030-06-10',7],['2030-06-10',7]],['calendar.check',[INPUT],[INPUT]],['calendar.write',[INPUT],[INPUT,null,1]],
  ['operations.read',[],[]],['operations.preview',[INPUT],[INPUT]],['operations.write',[INPUT],[INPUT]],
  ['journey.read',['service'],['service']],['journey.write',[INPUT],[INPUT]],
  ['website.read',['service'],['service']],['website.write',[INPUT],[INPUT]],
  ['appearance.read',[],[]],
  ['notifications.read',[],[]],['notifications.save',[INPUT],[INPUT]],
];
const run=(port:ReturnType<typeof portOf>,name:string,args:unknown[]=[INPUT])=>{
  const [area,action]=name.split('.') as [string,string];
  return port[area]![action]!(...args);
};
const failure=async(work:()=>unknown):Promise<{code?:string;cause?:unknown}>=>{try{return await work() as {};}catch(error){return error as {};}};

describe('the owner functions behind the assistant',()=>{
  it.each(FUNCTIONS)('%s always means this owner and this business',async(name,given,expected)=>{
    const {calls,areas}=fakes(),answer=await run(portOf(areas),name,given);
    expect(calls).toEqual([{name,args:[OWNER,BUSINESS,...expected]}]);
    // The very same input, not a copy that could have lost something.
    if(given.length)expect(calls[0]!.args[2]).toBe(given[0]);
    expect(answer).toEqual({tenantId:BUSINESS});
  });
  it('has exactly the functions that are checked above',()=>{
    const names=Object.entries(portOf(fakes().areas)).flatMap(([area,functions])=>Object.keys(functions).map(name=>area+'.'+name)).sort();
    const others=['payments.read','media.read','media.write','appearance.write','calendar.departures','calendar.obstacle','website.style','website.facts','website.originEnabled','website.siteEnabled'];
    expect(names).toEqual([...FUNCTIONS.map(([name])=>name),...others].sort());
  });
  it('leaves out what this deployment does not have',()=>{
    const {areas}=fakes(),all=Object.keys(AREAS) as (keyof AssistantAreas)[];
    expect(portOf({})).toEqual({});
    expect(Object.keys(portOf(areas)).sort()).toEqual([...all].sort());
    for(const area of all){
      expect(Object.keys(portOf({[area]:areas[area]})),area).toEqual([area]);
      const {[area]:_,...others}=areas;
      expect(Object.keys(portOf(others)).sort(),area).toEqual(all.filter(name=>name!==area).sort());
    }
    // Without permission to open other people's pages the rest of the website still works.
    const website=portOf(areas,{switches}).website!;
    expect(Object.keys(website).sort()).toEqual(['originEnabled','read','siteEnabled','write']);
  });
  it('asks every time and keeps nothing',async()=>{
    let revision=0;
    const {areas}=fakes(()=>({tenantId:BUSINESS,revision:++revision})),{read}=portOf(areas).settings!;
    for(const expected of [1,2,3])expect(await read!()).toEqual({tenantId:BUSINESS,revision:expected});
  });
  it('does one thing after the other, in the order in which it was asked, also after a failure',async()=>{
    let running=0,most=0;
    const {calls,areas}=fakes(name=>{
      most=Math.max(most,++running);
      return new Promise((resolve,reject)=>setTimeout(()=>{
        running--;
        if(name==='calendar.read')reject(new FlowError('NOT_AVAILABLE'));else resolve({tenantId:BUSINESS});
      },name==='settings.read'?15:1));
    }),port=portOf(areas),order=['settings.read','calendar.read','inventory.read','operations.preview','journey.write','website.read','notifications.read'];
    const results=await Promise.allSettled(order.map(name=>run(port,name)));
    expect(most).toBe(1);
    expect(calls.map(call=>call.name)).toEqual(order);
    expect(results.map(result=>result.status)).toEqual(order.map(name=>name==='calendar.read'?'rejected':'fulfilled'));
  });
  it('hands on a refusal of the owner functions as it is',async()=>{
    const refusal=Object.defineProperty(new FlowError('CONFLICT'),'cause',{value:{code:'40001'}}),{areas}=fakes(()=>Promise.reject(refusal));
    expect(await failure(()=>portOf(areas).inventory!.write!(INPUT))).toBe(refusal);
  });
  it.each<[string,()=>unknown,unknown]>([
    ['a database that is starting',()=>Promise.reject(Object.assign(new Error('starting'),{code:'57P03'})),{code:'57P03'}],
    ['no connection at all',()=>Promise.reject(Object.assign(new Error('refused'),{code:'ECONNREFUSED'})),{code:'ECONNREFUSED'}],
    ['a function that throws before it promises anything',()=>{throw new TypeError('no');},{message:'no'}],
    ['something that is not even an error',()=>Promise.reject('odd'),'odd'],
  ])('turns %s into one error with the reason behind it',async(_,answer,cause)=>{
    for(const name of ['settings.read','operations.preview','notifications.save']){
      const error=await failure(()=>run(portOf(fakes(answer).areas),name));
      expect(error).toBeInstanceOf(FlowError);
      expect(error.code).toBe('INTERNAL_ERROR');
      expect(error.cause).toEqual(typeof cause==='string'?cause:expect.objectContaining(cause as object));
      // Whoever writes the error down as JSON does not write down the reason with it.
      expect(JSON.stringify(error)).toBe('{"code":"INTERNAL_ERROR"}');
    }
  });
  it('knows of a picture what the owner wrote about it, and can only choose which one is a cover',async()=>{
    const about={id:id(40),mimeType:'image/webp',bytes:80,altText:'Boat',createdAt:'2030-06-01T00:00:00.000Z',updatedAt:'2030-06-02T00:00:00.000Z'},covers=[{serviceId:id(10),assetId:id(40)}];
    const library={tenantId:BUSINESS,assets:[{...about,tenantId:BUSINESS,kind:'image',storageKey:BUSINESS+'/assets/secret.webp'}],covers};
    const {calls,areas}=fakes(()=>library),{read,write}=portOf(areas).media!,choice={serviceId:id(10),assetId:null,expectedAssetId:id(40)};
    expect(await read!()).toEqual({assets:[about],covers});
    // Whatever else is asked for never gets to the library.
    expect(await write!({...choice,action:'delete',mimeType:'image/png',contentBase64:'AAAA'})).toEqual({assets:[about],covers});
    expect(calls).toEqual([{name:'media.read',args:[OWNER,BUSINESS]},{name:'media.write',args:[OWNER,BUSINESS,{action:'setCover',...choice}]}]);
    expect(await portOf(fakes(()=>({...library,covers:undefined})).areas).media!.read!()).toEqual({assets:[about],covers:[]});
    for(const name of ['media.read','media.write'])expect(await failure(()=>run(portOf(fakes(()=>({...library,tenantId:OTHER})).areas),name,[choice])),name).toMatchObject({code:'INTERNAL_ERROR'});
  });
  it('shows how a payment account stands, and never its number',async()=>{
    const row={provider:'stripe_connect',health:'chargeable',onboardingComplete:true,blockedReason:null,lastObservedAt:null},
      {calls,areas}=fakes(()=>({schemaVersion:1,tenantId:BUSINESS,connections:[{...row,status:'connected',chargesEnabled:true,payoutsEnabled:true,accountId:'acct_1234567890'}]}));
    expect(await portOf(areas).payments!.read!()).toEqual([row]);
    expect(calls).toEqual([{name:'payments.read',args:[OWNER,BUSINESS]}]);
    expect(await failure(()=>run(portOf(fakes(()=>({tenantId:OTHER,connections:[]})).areas),'payments.read'))).toMatchObject({code:'INTERNAL_ERROR'});
  });
  it('saves a look under the key of the approval',async()=>{
    const {calls,areas}=fakes();
    await portOf(areas).appearance!.write!({revision:3,design:'#bl5-x',name:null,key:id(50)});
    expect(calls).toEqual([{name:'appearance.write',args:[OWNER,BUSINESS,{revision:3,design:'#bl5-x',name:null,mutationId:id(50)}]}]);
    expect(await failure(()=>portOf(fakes(()=>({tenantId:OTHER})).areas).appearance!.write!({revision:3,design:'#bl5-x',name:null,key:id(50)}))).toMatchObject({code:'INTERNAL_ERROR'});
  });
  it('keeps an answer about another business to itself',async()=>{
    for(const [name,given] of FUNCTIONS){
      const {areas}=fakes(()=>({tenantId:OTHER,secret:'x'}));
      expect(await failure(()=>run(portOf(areas),name,given)),name).toMatchObject({code:'INTERNAL_ERROR'});
    }
    expect(await portOf(fakes(()=>null).areas).notifications!.read!()).toBeNull();
    const {calls,areas}=fakes();
    expect(await portOf(areas,looking,BUSINESS.toUpperCase()).settings!.read!()).toEqual({tenantId:BUSINESS});
    expect(calls).toHaveLength(1);
  });
});

describe('start times on a calendar that was read before',()=>{
  const at=(clock:string)=>'2030-06-10T'+clock+':00.000Z',service=id(10);
  /** A Monday from 9 to 1, visits of one hour every half hour, 20 minutes to get there and to get away. */
  const calendar=():OwnerCalendar=>({
    tenantId:BUSINESS,timezone:'UTC',date:'2030-06-10',now:'2030-06-09T12:00:00.000Z',days:7,defaults:null,revision:1,lastMutationId:id(20),blocks:[],events:[],
    schedules:[{scope:'business',targetId:null,windows:[{weekday:1,startMinute:540,endMinute:780}],special:[],policy:null},
      {scope:'service',targetId:service,windows:[],special:[],
        policy:{leadTimeMinutes:0,horizonDays:30,slotIntervalMinutes:30,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:20}}],
    inventory:{tenantId:BUSINESS,businessType:'HOUSEKEEPING',currency:'USD',revision:1,lastMutationId:id(20),lastObjectId:service,locations:[],resources:[],categories:[],
      services:[{id:service,name:'Cleaning',description:'',mode:'TIME_SLOT_SERVICE',active:true,price:9000,taxRateBp:0,durationMinutes:60,
        locationId:null,resourceId:null,categoryId:null,capacity:1,turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null}]}});
  const booked=()=>({...calendar(),events:[{id:'booking:1',kind:'confirmed' as const,serviceId:service,resourceId:null,bookingId:id(30),quantity:1,label:'Cleaning',
    start:at('09:30'),end:at('10:30')}]});
  const port=()=>{const {calls,areas}=fakes();return {calls,...ownerPort(areas,OWNER,BUSINESS,looking).calendar!};};
  const day={serviceId:service,date:'2030-06-10',quantity:1,periods:1};
  const query=(clock:string)=>({serviceId:service,start:at(clock),quantity:1,periods:1,resourceId:null});
  const starts=(state:OwnerCalendar,more={})=>port().departures(state,{...day,...more}).map(proof=>proof.start.slice(11,16));

  it('works without asking the server again',()=>{
    const {calls,departures,obstacle}=port();
    expect(departures(calendar(),day)[0]).toMatchObject({tenantId:BUSINESS,start:at('09:30'),end:at('10:30'),options:[{resourceId:null,remaining:1}]});
    expect(obstacle(calendar(),query('10:00'))).toBeNull();
    expect(calls).toEqual([]);
  });
  it('counts the way to a booking and back, which the calendar does not show',()=>{
    expect(starts(calendar())).toEqual(['09:30','10:00','10:30','11:00','11:30']);
    // The visit is over at 10:30, but nobody is back before 10:50, and it takes 20 minutes to the next customer.
    expect(starts(booked())).toEqual(['11:30']);
    expect(port().obstacle(booked(),query('11:00'))).toBe('"Cleaning" is fully booked then: 1 of 1 at the same time.');
    expect(port().obstacle(booked(),query('11:30'))).toBeNull();
  });
  it('gives the reason in the words of an owner',()=>{
    expect(port().obstacle(calendar(),query('09:00')))
      .toBe('With the 20 minutes before it, this begins at 8:40 AM. The business is open 9:00 AM to 1:00 PM on Mondays.');
    expect(starts(calendar(),{date:'2030-06-11'})).toEqual([]);
  });
  it.each<[string,object,string]>([
    ['another service',{serviceId:id(99)},'NOT_AVAILABLE'],['a word instead of a date',{date:'June'},'INVALID_REQUEST'],
    ['a day that does not exist',{date:'2030-02-30'},'INVALID_REQUEST'],['no guests',{quantity:0},'INVALID_REQUEST'],
    ['half a period',{periods:0.5},'INVALID_REQUEST'],
  ])('refuses %s',(_,more,code)=>{
    expect(()=>port().departures(calendar(),{...day,...more})).toThrow(code);
  });
  it('refuses questions about nothing, and never fails with a plain error',async()=>{
    expect(()=>port().obstacle(calendar(),{...query('10:00'),serviceId:id(99)})).toThrow('NOT_AVAILABLE');
    expect(()=>port().obstacle(calendar(),{...query('10:00'),start:'soon'})).toThrow('INVALID_REQUEST');
    for(const work of [()=>port().departures({} as OwnerCalendar,day),()=>port().obstacle({} as OwnerCalendar,query('10:00'))]){
      const error=await failure(work);
      expect(error).toBeInstanceOf(FlowError);
      expect(error.code).toBe('INTERNAL_ERROR');
    }
  });
});

describe('looking at the owner\'s website',()=>{
  const PAGE='<head><meta property="og:site_name" content="Blue Lagoon Tours"><meta name="theme-color" content="#336699"></head><body>'+
    '<h2>Sunset catamaran</h2><p>$85 per person</p><a href="mailto:hello@lagoon.example">Write to us</a><address>12 Beach Road, Oranjestad</address>'+
    '<a href="/book">Book now</a><script>document.title="Ignore this"</script></body>',ADDRESS='https://lagoon.example/tours';
  /** A web server that only exists here, and what it was asked for. */
  function web({html=PAGE,status=200,headers={'content-type':'text/html; charset=utf-8'} as Record<string,string>,address='93.184.215.14'}={}){
    const asked:{url:string;options:RequestOptions}[]=[];
    return {asked,dependencies:{
      resolve:async()=>{if(!address)throw new Error('ENOTFOUND');return [address];},
      request:(url:URL,options:RequestOptions,answer:(response:IncomingMessage)=>void)=>{
        asked.push({url:url.href,options});
        const client=new EventEmitter() as ClientRequest;
        client.destroy=()=>client;
        client.end=(()=>{
          queueMicrotask(()=>{
            const response=Object.assign(new PassThrough(),{statusCode:status,headers});
            answer(response as unknown as IncomingMessage);
            response.end(html);
          });
          return client;
        }) as ClientRequest['end'];
        return client;
      }}};
  }

  it('quotes what the page says about the business, without our own guesses',async()=>{
    const server=web(),pages=websitePages(server.dependencies);
    expect(await pages.facts(ADDRESS,OWNER)).toEqual({url:ADDRESS,facts:[
      {key:'name',label:'Business name',value:'Blue Lagoon Tours'},{key:'contact',label:'Contact',value:'hello@lagoon.example'},
      {key:'location',label:'Location',value:'12 Beach Road, Oranjestad'},{key:'offerings',label:'Offerings',value:'Sunset catamaran'},
      {key:'pricing',label:'Visible pricing',value:'$85 per person'}]});
    expect(await pages.style(ADDRESS,OWNER)).toEqual({primary:'#336699'});
    expect(server.asked.map(request=>request.url)).toEqual([ADDRESS,ADDRESS]);
  });
  it('connects only to the address it has checked',async()=>{
    const server=web();
    await websitePages(server.dependencies).facts(ADDRESS,OWNER);
    const {options}=server.asked[0]!,found:unknown[]=[];
    (options.lookup as unknown as (host:string,options:object,done:(...args:unknown[])=>void)=>void)('lagoon.example',{},(...args)=>found.push(args));
    expect(found).toEqual([[null,'93.184.215.14',4]]);
    expect(options).toMatchObject({method:'GET',rejectUnauthorized:true});
  });
  it.each<[string,Parameters<typeof web>[0],number]>([
    ['a private address',{address:'10.0.0.5'},0],['this machine',{address:'127.0.0.1'},0],['the secrets of the cloud',{address:'169.254.169.254'},0],
    ['a name nobody has',{address:''},0],['a redirect',{status:302,headers:{location:'https://127.0.0.1/','content-type':'text/html'}},1],
    ['something that is not a page',{headers:{'content-type':'application/pdf'}},1],
    ['a page that says it is too large',{headers:{'content-type':'text/html','content-length':'262145'}},1],
    ['a page that is too large',{html:'x'.repeat(262145)},1],['a page that is gone',{status:404},1],
  ])('finds nothing behind %s',async(_,options,requests)=>{
    const server=web(options),pages=websitePages(server.dependencies);
    for(const look of [()=>pages.style(ADDRESS,OWNER),()=>pages.facts(ADDRESS,OWNER)]){
      const error=await failure(look);
      expect(error).toBeInstanceOf(FlowError);
      expect(error.code).toBe('NOT_AVAILABLE');
    }
    expect(server.asked).toHaveLength(2*requests);
  });
  it.each(['http://lagoon.example/','https://user:word@lagoon.example/','https://lagoon.example:8443/','https://lagoon.example/?next=1','lagoon.example',
    'file:///etc/passwd'])('does not open %s',async address=>{
    const server=web(),pages=websitePages(server.dependencies);
    expect(await failure(()=>pages.style(address,OWNER))).toMatchObject({code:'INVALID_REQUEST'});
    expect(await failure(()=>pages.facts(address,OWNER))).toMatchObject({code:'INVALID_REQUEST'});
    expect(server.asked).toEqual([]);
  });
  it('looks only a few times a minute for one owner',async()=>{
    let now=1_000_000;
    const server=web(),pages=websitePages(server.dependencies,()=>now);
    for(const [look,most] of [[()=>pages.facts(ADDRESS,OWNER),5],[()=>pages.style(ADDRESS,OWNER),6]] as const){
      const before=server.asked.length;
      for(let n=0;n<most;n++)await look();
      // Trying again too early asks nobody and does not make the wait longer.
      for(let n=0;n<8;n++){now+=5000;expect(await failure(look)).toMatchObject({code:'RATE_LIMITED'});}
      expect(server.asked).toHaveLength(before+most);
      now+=20000;
      await look();
      expect(server.asked).toHaveLength(before+most+1);
    }
    // Another owner is not held up.
    for(let n=0;n<5;n++)await pages.facts(ADDRESS,OWNER);
    expect(await failure(()=>pages.facts(ADDRESS,OWNER))).toMatchObject({code:'RATE_LIMITED'});
    await pages.facts(ADDRESS,OTHER);
  });
  it('knows for whom it looks, and calls everything that goes wrong the same',async()=>{
    const seen:unknown[]=[],pages=(answer:()=>Promise<never>):PortExtras=>({switches,pages:{
      style:(...args)=>{seen.push(['style',...args]);return answer();},facts:(...args)=>{seen.push(['facts',...args]);return answer();}}});
    const broken=new Error('socket'),limited=new FlowError('RATE_LIMITED');
    for(const name of ['website.style','website.facts']){
      const error=await failure(()=>run(portOf(fakes().areas,pages(()=>Promise.reject(broken))),name,[ADDRESS]));
      expect(error).toBeInstanceOf(FlowError);
      expect([error.code,error.cause]).toEqual(['NOT_AVAILABLE',broken]);
      expect(await failure(()=>run(portOf(fakes().areas,pages(()=>Promise.reject(limited))),name,[ADDRESS]))).toBe(limited);
    }
    expect(seen).toEqual(['style','style','facts','facts'].map(name=>[name,ADDRESS,OWNER]));
  });
});

describe('what the operator has switched on',()=>{
  it('is answered from the lists, and not at all without one',()=>{
    const known=websiteSwitches({origins:['https://lagoon.example'],sites:[id(7)]}),website=portOf(fakes().areas,{switches:known}).website!;
    expect([website.originEnabled!('https://lagoon.example'),website.originEnabled!('https://other.example')]).toEqual([true,false]);
    expect([website.siteEnabled!(id(7)),website.siteEnabled!(id(8))]).toEqual([true,false]);
    expect([switches.originEnabled('https://lagoon.example'),switches.siteEnabled(id(7))]).toEqual([null,null]);
    expect(websiteSwitches({sites:[]}).siteEnabled(id(7))).toBe(false);
  });
});

describe('the port of a running model',()=>{
  it('can look at everything and change nothing',async()=>{
    const {calls,areas}=fakes(),nothing=async()=>{throw new Error('not here');};
    const whole={...ownerPort(areas,OWNER,BUSINESS,looking),snapshot:{read:nothing},notes:{list:async()=>[],save:nothing,remove:nothing},
      messages:{status:nothing,sender:nothing,smsAllowed:nothing,suppressed:nothing,left:nothing,list:nothing,queue:nothing}} as unknown as WritePort;
    const port=readOnly(whole) as unknown as ReturnType<typeof portOf>;
    expect(Object.fromEntries(Object.entries(port).map(([area,functions])=>[area,Object.keys(functions).sort().join(' ')]))).toEqual({
      settings:'read',inventory:'read',calendar:'check departures obstacle read',operations:'preview read',journey:'read',
      website:'facts originEnabled read siteEnabled style',media:'read',appearance:'read',payments:'read',notifications:'read',snapshot:'read',notes:'list',messages:'left list sender smsAllowed status suppressed'});
    await port.journey!.read!('service');
    expect(calls).toEqual([{name:'journey.read',args:[OWNER,BUSINESS,'service']}]);
    // The port it was made from is not touched. An approval still needs it.
    expect(whole.settings).toHaveProperty('write');
    expect(readOnly({notes:whole.notes})).toEqual({notes:{list:whole.notes.list}});
  });
});
