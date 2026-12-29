import {ARRANGE_PROMPT,scriptedChoice} from './arrange';
import {CARRY_ON} from './prompt';
import type {StoredMessage} from './history';
import {ModelProblem,type AssistantModel,type ModelReply} from './model';
import {alike} from './names';
import {addDays} from './time';
import type {Json} from './types';

/**
 * Answers by a script, for staging and the demo without an AI key. The tools,
 * cards and approvals behind it are the real ones. It understands only the
 * sentences below; everything else gets the list of them.
 */
type Result=any;
interface Step {
  /** What it has done since the owner's message: how many replies, and what the tools answered, in order. */
  step:number;results:Result[];last:Result;
  /** The business's own date. */
  today:string;
}
type Call=[name:string,input:object];
type Answer={say:string;calls?:Call[];stop?:ModelReply['stop'];slow?:boolean};
type Script=(state:Step)=>Answer;

const problem=(result:Result)=>'That did not work: '+result.error;
/** Look something up, then talk about the result. */
const lookUp=(say:string,call:(today:string)=>Call,answer:(result:Result,today:string)=>string):Script=>({step,last,today})=>
  step===0?{say,calls:[call(today)]}:{say:last.error?problem(last):answer(last,today)};
/** Prepare something in one step. */
const prepare=(say:string,call:(today:string)=>Call):Script=>({step,last,today})=>step===0?{say,calls:[call(today)]}
  :{say:last.error?problem(last):last.waiting?last.note:'I have prepared this as **#'+last.proposal+'**. It waits for your approval.'};

type Plan=[ref:string,name:string,input:object];
const DAYS={monday:'09:00-17:00',tuesday:'09:00-17:00',wednesday:'09:00-17:00',thursday:'09:00-17:00',friday:'09:00-17:00'};
const PLACE:Plan=['place','propose_location',{name:'Main location',address:'1 Main Street',type:'shop'}];
const rental=(name:string,price:string,deposit:string):Plan=>['service','propose_new_services',{services:[
  {name,price,rental:{period:'day',minimum:1,maximum:14,deposit},category_id:'ref:kind',location_id:'ref:place',turnaround_minutes:60}]}];
/** What a new business of each kind needs first, the services at the end. The steps after that are the same for all of them. */
const SETUPS:Record<string,Plan[]>={
  'house cleaning':[['service','propose_new_services',{services:[{name:'Standard clean',price:'120',duration_minutes:120,extras:[{name:'Inside the oven',price:'25'}]},
    {name:'Deep clean',price:'220',duration_minutes:240}],jobs_at_the_same_time:2}]],
  'junk removal':[['service','propose_new_services',{services:[{name:'Single item',price:'90',duration_minutes:60},{name:'Full truckload',price:'450',duration_minutes:180}],jobs_at_the_same_time:1}]],
  'car detailing':[PLACE,['service','propose_new_services',{services:[{name:'Express wash',price:'45',duration_minutes:45,location_id:'ref:place'}],jobs_at_the_same_time:2}]],
  'vehicle rental':[PLACE,['kind','propose_category',{name:'Compact cars'}],['cars','propose_new_units',{units:[
    {name:'Kia Picanto',make:'Kia',model:'Picanto',year:2024,plate:'DEMO-1',odometer:12000,category_id:'ref:kind',location_id:'ref:place'},
    {name:'Hyundai i10',make:'Hyundai',model:'i10',year:2023,plate:'DEMO-2',odometer:21000,category_id:'ref:kind',location_id:'ref:place'}]}],rental('Compact car','55','200')],
  'tours and experiences':[PLACE,['boat','propose_new_units',{units:[{name:'Catamaran',type:'boat',shared:true,capacity:12,location_id:'ref:place'}]}],
    ['service','propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:'ref:boat',location_id:'ref:place'}]}]],
  'equipment rental':[PLACE,['kind','propose_category',{name:'Mini excavators'}],['units','propose_new_units',{units:[{name:'Mini excavator',count:2,category_id:'ref:kind',location_id:'ref:place'}]}],rental('Mini excavator','240','500')],
  'event rental':[PLACE,['kind','propose_category',{name:'Tents'}],['units','propose_new_units',{units:[{name:'Party tent',count:3,category_id:'ref:kind',location_id:'ref:place'}]}],rental('Party tent','320','150')],
};
const LAST:Plan[]=[
  ['hours','propose_hours',{for:'business',days:DAYS}],
  ['rules','propose_hours',{for:'services',notice:'2 hours',book_ahead_days:60,start_every_minutes:60}],
  ['form','propose_booking_form',{publish:true}],
];

const SCRIPTS:Record<string,Script>={
  'What is on tomorrow?':lookUp('Let me look.',today=>['list_bookings',{from:addDays(today,1),to:addDays(today,1),status:'all'}],result=>{
    const rows:Result[]=result.bookings??[];
    return rows.length?'You have **'+rows.length+'** '+(rows.length===1?'booking':'bookings')+' tomorrow:\n\n'+rows.map(row=>'- '+[String(row.start).slice(11,16),row.customer,row.service].filter(Boolean).join(', ')).join('\n')
      :'Nothing is booked for tomorrow.';
  }),
  'What is left to set up?':lookUp('I will go through your setup.',()=>['get_setup_checklist',{}],result=>{
    const open=(result.steps as Result[]).filter(step=>step.state!=='done');
    return open.length?'This is still open:\n\n'+open.map(step=>'- **'+step.label+'**: '+step.detail).join('\n'):'Everything is set up.';
  }),
  'Set up my business':({step,results,last})=>{
    if(step===0)return {say:'I will prepare everything with example values. You can change each of them.',calls:[['get_business',{}],['get_catalog',{}]]};
    const failed=results.find(result=>result.error),waits=results.find(result=>result.waiting);
    if(failed)return {say:problem(failed)};
    if(waits)return {say:waits.note};
    // What is there already is not added again.
    const [business,catalog,...done]=results,plan=SETUPS[String(business.kind)]??SETUPS['house cleaning']!,[ref,tool,offer]=plan.at(-1)!,wanted=(offer as {services:{name:string}[]}).services;
    const services=wanted.filter(({name})=>!((catalog.services??[]) as {name:string}[]).some(item=>alike(item.name,name))),first=[...plan.slice(0,-1),[ref,tool,{...offer,services}] as Plan];
    if(!services.length)return {say:'You already have '+wanted.map(({name})=>'"'+name+'"').join(' and ')+', and more than that this test script cannot set up. Ask "What is left to set up?" to see what is missing.'};
    const next=[...first,...LAST][step-1];
    if(!next)return {say:'Your business is ready to be set up: proposals **#'+done[0]!.proposal+'** to **#'+last.proposal+'**. Approve them from top to bottom, or all at once.'};
    // A crew or a category can be created along with the services.
    const created=(done[first.length-1]?.temporaryIds??[]) as {id:string;name:string}[];
    const input=step>first.length&&next[0]!=='hours'?{...next[2],service_ids:services.map(({name})=>created.find(item=>item.name===name)!.id)}:next[2];
    return {say:step===1?'First what you offer, then the hours and the booking form.':'',calls:[[next[1],{...input,ref:next[0]}]]};
  },
  'Close the day after tomorrow':prepare('I will prepare a closure.',today=>['propose_closure',{what:'business',from:addDays(today,2),label:'Closed',vehicles_may_stay_out:false}]),
  'Text everybody who comes tomorrow':prepare('I will write one text for everybody.',today=>
    ['propose_message',{channel:'sms',language:'en',text:'See you on {{slotDate}} at {{slotTime}}!',bookings_on:{date:addDays(today,1)}}]),
  'Cancel the next booking and tell the customer':({step,last})=>step===0?{say:'Let me find it.',calls:[['list_bookings',{status:'upcoming'}]]}
    :step===1?last.bookings?.length?{say:'The next one is '+last.bookings[0].reference+'.',calls:[['propose_booking_action',{booking:last.bookings[0].reference,action:'cancel',
      tell_customer:{channel:'email',language:'en',subject:'Your booking is cancelled',text:'Hello {{customerName}}, we are sorry, but we have to cancel your booking on {{slotDate}}.'}}]]}
      :{say:last.error?problem(last):'There is no upcoming booking.'}
    :{say:last.error?problem(last):'I have prepared the cancellation and the email together as **#'+last.proposal+'**. Neither happens before you approve.'},
  'Turn on confirmations':prepare('I will prepare a confirmation by email and a reminder the day before.',()=>['propose_automatic_messages',{confirmation_email:'on',reminders:[{before:'1 day',email:'on'}]}]),
  'Remember that parking is behind the shop':prepare('I will note that.',()=>['propose_note',{title:'Parking',text:'Parking is behind the shop.'}]),
  'Look up something that is not there':lookUp('I will look for it.',()=>['get_booking',{booking:'LMN-DOESNOTEXIST'}],()=>'Found.'),
  'Ask me something':()=>({say:'I can add the service for you. What should it cost?'}),
  'Answer slowly':()=>({slow:true,say:Array.from({length:24},(_,n)=>'This is sentence '+(n+1)+' of a long answer, so that you can press Stop.').join(' ')}),
  'Break off the answer':()=>({say:'This answer becomes far too long and will be cut',stop:'cut_short'}),
  'Decline the question':()=>({say:'The beginning of an answer that nobody may see',stop:'declined'}),
  'Be too busy':()=>{throw new ModelProblem('busy');},
  'Fill up the conversation':()=>({say:'This is the last answer that fits.',stop:'full'}),
};
/** What the demo understands, for buttons above an empty chat. */
export const DEMO_QUESTIONS:readonly string[]=Object.keys(SCRIPTS);
const plain=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu,'').replace(/\s+/g,' ').trim();
const byWords=new Map(Object.entries(SCRIPTS).map(([words,script])=>[plain(words),script]));
const OTHER:Script=()=>({say:'I am a test script, not the real AI. Try one of these:\n\n'+DEMO_QUESTIONS.map(words=>'- '+words).join('\n')});
const GO_ON:Script=()=>({say:'Everything I can do on my own is prepared. Tell me what is next.'});

function stateOf(messages:readonly StoredMessage[]):{words:string;state:Step}{
  const at=messages.map(message=>message.role==='user'&&message.content.some(block=>block.type==='text')).lastIndexOf(true),after=messages.slice(at+1);
  const results=after.flatMap(message=>message.role!=='user'?[]:message.content.flatMap(block=>block.type==='tool_result'?[JSON.parse(String(block.content))]:[]));
  const context=messages.filter(message=>message.role==='system').map(message=>String(message.content[0]?.text)).filter(text=>/It is .*\(\d{4}-/.test(text)).at(-1)??'';
  return {words:String(messages[at]?.content.find(block=>block.type==='text')?.text??''),
    state:{step:after.filter(message=>message.role==='assistant').length,results,last:results.at(-1),today:/\((\d{4}-\d{2}-\d{2})\)/.exec(context)?.[1]??new Date().toISOString().slice(0,10)}};
}

export function createSimulatedModel(options:{/** Milliseconds between two words. */pace?:number}={}):AssistantModel{
  const pace=options.pace??25,usage={input:1000,output:100,cacheRead:0,cacheWrite:0,units:1500};
  const pause=(ms:number,signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms),stop=()=>{clearTimeout(timer);reject(signal.reason);};
    signal.addEventListener('abort',stop,{once:true});
  });
  return {
    kind:'simulated',version:'script-1',
    async reply(request,listener,signal){
      if(request.system===ARRANGE_PROMPT){
        if(pace)await pause(pace*20,signal);
        const choice=scriptedChoice(JSON.parse(String(request.messages.at(-1)?.content[0]?.text)));
        return {stop:'done',usage:{...usage,input:600,units:1100},contextTokens:700,content:[{type:'text',text:JSON.stringify(choice)}]};
      }
      const {words,state}=stateOf(request.messages),script=words===CARRY_ON?GO_ON:byWords.get(plain(words))??OTHER;
      const answer=script(state),calls=request.final?[]:answer.calls??[];
      if(answer.say){
        listener.block('text');
        for(const word of answer.say.split(/(?<=\s)/)){
          if(pace)await pause(answer.slow?pace*6:pace,signal);
          signal.throwIfAborted();
          listener.text(word);
        }
      }
      return {stop:answer.stop??(calls.length?'tools':'done'),usage,contextTokens:2000+Math.ceil(JSON.stringify(request.messages).length/4),content:[
        ...(answer.say?[{type:'text',text:answer.say}]:[]),
        ...calls.map(([name,input],index)=>{listener.block('tool_use');return {type:'tool_use',id:'demo_'+request.messages.length+'_'+index,name,input:input as Json};})]};
    },
  };
}
