import type {Pool} from 'pg';
import {beforeEach,describe,expect,it} from 'vitest';
import type {MessageProvider,SendOutcome} from './message-providers';
import {messagingConfiguration} from './messaging-configuration';
import {createOutboundMessageWorker,type WorkerEvent} from './outbound-message-worker';

/** The queue is a list here. What the database decides itself is tested in outbound-message-worker.integration.ts. */
const settings=messagingConfiguration({BOOKING_LUMIN_MESSAGING:'1',BOOKING_LUMIN_MESSAGING_SIMULATED:'1'},{staging:true})!;
let refuses:(message:{body:string})=>boolean,queue:Record<'email'|'sms',{id:string;attempts:number}[]>,due:unknown[],settled:unknown[][],planned:[object,string|null][],events:WorkerEvent[],open:number,clock:number,fail:(call:string)=>boolean,erased:number;
const pool={connect:async()=>{
  open++;
  return {release:()=>{open--;},query:async(text:string,values:unknown[]=[])=>{
    const result=(value:unknown)=>({rows:[{result:value}]});
    if(fail(text))throw Object.assign(new Error('connection to 10.0.0.1 lost'),{code:'08006'});
    if(text.includes('next_outbound_message')){
      const message=queue[values[0] as 'email'].shift();
      return result(message&&{...message,address:'maria@guest.example',senderName:'Sunny',replyTo:null,subject:'Hi',body:'Text for Maria'});
    }
    if(text.includes('settle_outbound_message'))settled.push(values.filter((_value,index)=>index!==1));
    if(text.includes('due_automatic_messages'))return result(due.splice(0,200));
    if(text.includes('queue_automatic_message')){
      const message=JSON.parse(String(values[0]));
      if(refuses(message))throw Object.assign(new Error('Failing row contains (maria@guest.example)'),{code:'23514'});
      planned.push([message,values[1] as string|null]);
    }
    if(text.includes('erase_old_assistant_data')){erased++;return result(erased<3?200:0);}
    return result(true);
  }};
}} as unknown as Pool;
const answers=(...outcomes:SendOutcome[]):MessageProvider&{sent:string[]}=>{const sent:string[]=[];return {name:'test',sent,async send({id}){expect(open).toBe(0);sent.push(id);return outcomes.shift()??{outcome:'sent',providerMessageId:'p-'+id};}};};
const worker=(email:MessageProvider|null,sms:MessageProvider|null=null,over={})=>createOutboundMessageWorker(pool,settings,{log:event=>events.push(event),providers:{email,sms},now:()=>clock,rest:async()=>{},...over});
beforeEach(()=>{queue={email:[],sms:[]};due=[];settled=[];planned=[];events=[];open=0;clock=1000000;fail=()=>false;refuses=()=>false;erased=0;});

describe('sending',()=>{
  it('hands every outcome back at once, without a connection while the provider is asked',async()=>{
    queue.email=['a','b','c','d'].map(id=>({id,attempts:1}));queue.email.push({id:'e',attempts:3});
    const provider=answers({outcome:'sent',providerMessageId:'m1'},{outcome:'retry',seconds:7},{outcome:'failed',problem:'OPTED_OUT'},{outcome:'unknown'},{outcome:'retry',seconds:7});
    await worker(provider).tick();
    expect(settled).toEqual([['a','sent',null,'test','m1',null],['b','retry',null,'test',null,60],['c','failed','OPTED_OUT','test',null,null],['d','unconfirmed','UNKNOWN_OUTCOME','test',null,null],['e','retry',null,'test',null,960]]);
    expect(events.map(event=>JSON.stringify(event)).join()).not.toMatch(/maria|Text for|Sunny/i);
  });
  it('stops a channel whose account is refused, keeps its messages, and goes on with the other',async()=>{
    queue={email:[{id:'a',attempts:1},{id:'b',attempts:1}],sms:[{id:'c',attempts:1}]};
    const email=answers({outcome:'account',reason:'invalid_api_key'}),sms=answers(),run=worker(email,sms);
    await run.tick();await run.tick();
    expect([email.sent,sms.sent,settled]).toEqual([['a'],['c'],[['c','sent',null,'test','p-c',null],['a','retry',null,'test',null,600]].sort()]);
    expect(events.filter(event=>event.event==='outbound_channel_paused')).toEqual([{event:'outbound_channel_paused',channel:'email',reason:'invalid_api_key',minutes:10}]);
    clock+=600001;
    await run.tick();
    expect(email.sent).toEqual(['a','b']);
  });
  it('gives up with the reason when the account was never put right',async()=>{
    queue.email=[{id:'a',attempts:5}];
    await worker(answers({outcome:'account',reason:'invalid_api_key'})).tick();
    expect(settled).toEqual([['a','failed','SENDER_REJECTED','test',null,null]]);
  });
  it('does not lose an outcome when the database is away for a moment',async()=>{
    queue.sms=[{id:'a',attempts:1}];
    let failures=3;
    fail=call=>call.includes('settle')&&failures-->0;
    await worker(null,answers()).tick();
    expect(settled).toEqual([['a','sent',null,'test','p-a',null]]);
  });
  it('says so when a channel is not connected any more',async()=>{
    queue.sms=[{id:'a',attempts:1}];
    await worker(answers()).tick();
    expect(settled).toEqual([['a','failed','NOT_CONNECTED',null,null,null]]);
  });
  it('does nothing in front of the wrong database, and reports one failure once',async()=>{
    queue.email=[{id:'a',attempts:1}];
    await worker(answers(),null,{serving:()=>false}).tick();
    expect(queue.email).toHaveLength(1);
    fail=()=>true;
    const run=worker(answers());
    await run.tick();await run.tick();
    expect(events).toEqual(['automatic','email','sms','erase'].map(part=>({event:'outbound_worker_failed',part,error:'Error 08006'})));
  });
  it('finishes the message on its way before it stops, and begins no other',async()=>{
    queue.email=[{id:'a',attempts:1},{id:'b',attempts:1}];
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}),provider:MessageProvider={name:'test',send:async()=>{await gate;return {outcome:'sent',providerMessageId:null};}},run=worker(provider,null,{rest:undefined});
    const round=run.tick();
    await new Promise(resolve=>setTimeout(resolve,5));
    const stopped=run.stop();
    release();
    await Promise.all([round,stopped]);
    expect([settled.length,queue.email.length]).toEqual([1,1]);
  });
});

describe('what is due by a rule',()=>{
  const money={amount:12000,currency:'USD'},item={tenantId:'b0000000-0000-4000-8000-000000000001',business:{name:'Sunny Side',timezone:'America/New_York',email:'hello@sunny.example',phone:'+13055550100'},
    config:{tenantId:'b0000000-0000-4000-8000-000000000001',locale:'en-US',timezone:'America/New_York',sender:{},events:[{event:'booking.confirmed',channels:['email']}],reminders:[],
      templates:[{trigger:'booking.confirmed',channel:'email',locale:'en-US',subject:'Booked',body:'Hello {{customerName}}, see you on {{slotDate}}.'}]},
    automatic:'confirmation',channel:'email',bookingId:'b0000000-0000-4000-8000-000000000002',reference:'LMN-1',state:'confirmed',start:'2027-03-03T14:00:00Z',end:'2027-03-03T16:00:00Z',
    pricing:{lines:[{code:'base',label:'Clean',amount:money,quantity:1}],subtotal:money,tax:{...money,amount:0},deposit:{...money,amount:0},total:money},serviceName:'Clean',customer:{name:'Maria',email:'maria@guest.example',phone:null}};
  it('is written once a minute, and recorded with the reason when it cannot be sent',async()=>{
    due=[item,{...item,customer:{name:null,email:null,phone:null}},{...item,config:{}}];
    const run=worker(answers());
    await run.tick();
    expect(planned.map(([message,problem])=>[(message as {address:string|null}).address,(message as {subject:string}).subject,problem])).toEqual([['maria@guest.example','Booked',null],[null,'Booked','INVALID_ADDRESS'],[null,'-','REFUSED']]);
    expect(planned[0]![0]).toMatchObject({recipientName:'Maria',senderName:'Sunny Side via Booking Lumin',replyTo:'hello@sunny.example',addressHint:'m•••@guest.example',addressHash:expect.stringMatching(/^[a-f0-9]{64}$/),body:expect.stringMatching(/^Hello Maria, see you on /)});
    due=[item];
    await run.tick();
    expect(planned).toHaveLength(3);
    clock+=60000;
    await run.tick();
    expect(planned).toHaveLength(4);
  });
  it('is not held up by one that the database refuses',async()=>{
    due=[item,{...item,bookingId:'b0000000-0000-4000-8000-000000000003',customer:{...item.customer,name:'Tom'}}];
    refuses=message=>message.body.includes('Maria');
    await worker(answers()).tick();
    expect(planned.map(([message,problem])=>[(message as {bookingId:string}).bookingId.at(-1),(message as {recipientName:string}).recipientName,(message as {body:string}).body.slice(0,9),problem]))
      .toEqual([['2','Customer','-','REFUSED'],['3','Tom','Hello Tom',null]]);
    expect(events).toEqual([{event:'outbound_worker_failed',part:'automatic',bookingId:item.bookingId,error:'Error 23514'}]);
  });
  it('erases what is old also when nothing may be sent',async()=>{
    const run=createOutboundMessageWorker(pool,null,{log:event=>events.push(event),now:()=>clock});
    await run.tick();await run.tick();
    expect([erased,events]).toEqual([3,[]]);
  });
});
