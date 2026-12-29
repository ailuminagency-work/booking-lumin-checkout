import {beforeEach,describe,expect,it} from 'vitest';
import {z} from 'zod';
import {modelTools,TURN_LIMITS} from './engine';
import {closing,echo,fromServer,recall,text,toolCalls,toolResult,type Block,type StoredMessage} from './history';
import {defineKind,type AreaModule} from './kinds';
import {ModelProblem,worstCase} from './model';
import {general} from './areas/general';
import {notes} from './areas/notes';
import {PracticeBusiness} from './testing/business';
import {call,PracticeConversation,scriptedModel,type Scripted} from './testing/conversation';
import {defineTool} from './types';

/** The rules the provider checks on every request. A history that breaks one can never be continued. */
export function valid(messages:readonly StoredMessage[],finished=true){
  expect(messages[0]!.role).toBe('user');
  messages.forEach((message,index)=>{
    const next=messages[index+1];
    if(message.role==='system'){
      expect(messages[index-1]!.role).toBe('user');
      if(next)expect(next.role).toBe('assistant');
    }
    if(message.role!=='assistant')return;
    expect(message.content.length).toBeGreaterThan(0);
    const calls=toolCalls(message.content).map(c=>c.id);
    if(!next){if(finished)expect(calls).toEqual([]);return;}
    expect(next.role).toBe('user');
    expect(next.content.filter(b=>b.type==='tool_result').map(b=>b.tool_use_id)).toEqual(calls);
    if(calls.length)expect(next.content.every(b=>b.type==='tool_result')).toBe(true);
  });
  if(finished)expect(messages.at(-1)!.role).toBe('assistant');
}

// Two small things that use each other, to test proposals that build on proposals.
const Thing=z.strictObject({id:z.guid().nullable(),name:z.string(),uses:z.guid().nullable()});
const thing=defineKind<z.output<typeof Thing>,null>({
  kind:'inventory.resource',area:'catalog',object:'unit',command:Thing,creates:command=>command.id===null,
  writes:command=>command.id?['thing:'+command.id]:[],facts:async()=>null,
  show:command=>({target:{id:command.id,name:command.name},changes:[{field:'Name',before:null,after:command.name},...(command.uses?[{field:'Uses',before:null,after:command.uses}]:[])]}),
  apply:async({command,key})=>({object:{type:'unit',id:key.replace('c0','e0'),name:command.name},lines:['Added '+command.name+(command.uses?' using '+command.uses:'')+'.']}),
});
const order:string[]=[];
const practice:AreaModule={kinds:[thing],tools:[
  defineTool({name:'look',description:'',input:z.strictObject({what:z.string().max(5).optional()}),access:'read',area:'catalog',available:()=>true,
    label:()=>'Looking up services',run:async input=>{order.push('look '+(input.what??''));return {kind:'result',data:{found:input.what??'all'}};}}),
  defineTool({name:'guests',description:'',input:z.strictObject({}),access:'read',area:'bookings',available:()=>true,
    label:()=>'Looking up bookings',run:async(_input,{guest,contact})=>({kind:'result',sources:['notes of customers'],
      data:{note:guest('Call 305 555 1234\u202e now'),email:contact('ana@guest.example')}})}),
  defineTool({name:'fail',description:'',input:z.strictObject({code:z.string()}),access:'read',area:'catalog',available:()=>true,
    label:()=>'Looking up services',run:async input=>{throw Object.assign(new Error('secret detail'),{code:input.code});}}),
  defineTool({name:'huge',description:'',input:z.strictObject({}),access:'read',area:'catalog',available:()=>true,
    label:()=>'Looking up services',run:async()=>({kind:'result',data:'x'.repeat(TURN_LIMITS.resultCharacters)})}),
  defineTool({name:'propose_thing',description:'',input:z.strictObject({name:z.string(),uses:z.guid().optional()}),access:'propose',area:'catalog',available:()=>true,
    label:()=>'Drafting a thing',run:async input=>({kind:'proposal',draft:{area:'catalog',title:'Add '+input.name,risk:'low',consequences:['It exists.'],
      steps:[{kind:'inventory.resource',command:{id:null,name:input.name,uses:input.uses??null}}]}})}),
  defineTool({name:'propose_crew_and_services',description:'',input:z.strictObject({names:z.array(z.string())}),access:'propose',area:'catalog',available:()=>true,
    label:()=>'Drafting services',run:async(input,context)=>{
      const crew=context.newId();
      return {kind:'proposal',draft:{area:'catalog',title:'Add '+input.names.length,risk:'low',consequences:['They exist.'],steps:[{id:crew,aside:true,kind:'inventory.resource',command:{id:null,name:'Our team',uses:null}},
        ...input.names.map(name=>({kind:'inventory.resource' as const,command:{id:null,name,uses:crew}}))]}};
    }}),
]};

let talk:PracticeConversation;
beforeEach(()=>{order.length=0;talk=new PracticeConversation(new PracticeBusiness('HOUSEKEEPING'),[practice,notes,general]);});
const shown=()=>talk.updates.reduce((all,u)=>u.type==='text'?all+u.delta:u.type==='reply'?u.reply:all,'');
const ask=(...replies:Scripted[])=>talk.ask('What do I sell?',scriptedModel(...replies));
const say=(...words:string[]):Scripted=>({content:words.map(text)});
const answers=(step:number)=>talk.steps[step]!.messages[0]!.content.map(b=>({id:b.tool_use_id,failed:b.is_error??false,data:JSON.parse(String(b.content))}));

describe('a turn',()=>{
  it('answers and leaves a history that can be continued',async()=>{
    const outcome=await ask(say('You sell ','three services.'));
    expect(outcome).toEqual({status:'completed',problem:null,reply:'You sell three services.',question:false,activities:[],declined:false,overflow:false});
    expect(shown()).toBe(outcome.reply);
    valid(talk.messages);
  });
  it('stores what the model asked for before it runs, runs calls one by one and answers all of them together',async()=>{
    const outcome=await ask({content:[text('I will look.'),call('a','look',{what:'tours'}),call('b','look')]},say('Here it is.'));
    expect(answers(1)).toEqual([{id:'a',failed:false,data:{found:'tours'}},{id:'b',failed:false,data:{found:'all'}}]);
    expect(outcome.reply).toBe('I will look.\n\nHere it is.');
    expect(shown()).toBe(outcome.reply);
    expect(outcome.activities).toEqual([{id:'a',label:'Looking up services',state:'done'},{id:'b',label:'Looking up services',state:'done'}]);
    valid(talk.messages);
  });
  it('knows when the owner is asked something',async()=>{
    for(const [words,question] of [['Which day do you mean?',true],['¿Qué día? ',true],['It is open. Why?\n\nBecause.',false],['Done.',false]] as const)
      expect((await ask(say(words))).question).toBe(question);
  });
  it('never leaves the owner in front of an empty answer',async()=>{
    expect((await ask({content:[{type:'thinking',thinking:'',signature:'s'}]})).reply).toMatch(/could not find an answer/);
    expect((await ask({content:[call('a','propose_thing',{name:'Boat'})]},{content:[{type:'thinking',thinking:'',signature:'s'}]})).reply)
      .toBe('I have prepared a proposal for you to review. Nothing changes until you approve.');
  });
  it('defuses images, HTML and foreign links in the answer, but stores what the model wrote',async()=>{
    const outcome=await ask(say('See ![x](https://evil.example/?n=Ana) and <img src=x> or evil.com, not https://sunny.example/book ok'));
    expect(outcome.reply).toBe('See [x](link removed) and ‹img src=x> or (link removed), not (link removed) ok');
    expect(JSON.stringify(talk.messages.at(-1))).toContain('evil.example');
    const own=await talk.ask('Again',scriptedModel(say('Look at https://www.sunny.example/book now')),{linkOrigins:['https://sunny.example']});
    expect(own.reply).toBe('Look at https://www.sunny.example/book now');
  });
});

describe('cost',()=>{
  it('reserves for compressed image input even when the previous conversation is cached',async()=>{
    talk.limit=worstCase(4000);
    const model=scriptedModel(say('x'));
    const outcome=await talk.ask('Menu',model,{contextTokens:100,history:[
      {role:'user',content:[{type:'image',source:{type:'base64',media_type:'image/jpeg',data:'/9j/2Q=='}},text('Menu')]},fromServer('Review')
    ]});
    expect(outcome).toMatchObject({status:'failed',problem:'USAGE_LIMIT'});
    expect(model.requests).toHaveLength(0);
    expect(talk.spent).toBe(0);
  });
  it('reserves the worst case before each request and gives back what was not used',async()=>{
    await ask({content:[call('a','look')]},say('Done.'));
    expect(talk.spent).toBe(70);
    expect(talk.steps.map(s=>[s.modelCalls,s.usage.units])).toEqual([[1,35],[0,0],[1,35],[0,0]]);
  });
  it('asks nothing once the limit is reached',async()=>{
    talk.limit=worstCase(0)-1;
    const model=scriptedModel(say('x'));
    const outcome=await talk.ask('Hi',model);
    expect(outcome).toMatchObject({status:'failed',problem:'USAGE_LIMIT'});
    expect(model.requests).toHaveLength(0);
    valid(talk.messages);
  });
});

describe('tool calls',()=>{
  const once=async(...calls:Block[])=>{const at=talk.steps.length;await ask({content:calls},say('Done.'));valid(talk.messages);return answers(at+1);};
  it('tells the model what was wrong with its input and runs nothing',async()=>{
    expect(await once(call('a','look',{what:'too long'}),call('b','unknown'),call('c','propose_thing',{name:'x',uses:'ref:boat'}),call('d','propose_thing',null))).toEqual([
      {id:'a',failed:true,data:{error:expect.stringMatching(/^Check these values: what/)}},
      {id:'b',failed:true,data:{error:'There is no tool with this name.'}},
      {id:'c',failed:true,data:{error:expect.stringMatching(/Nothing here is called ref:boat/)}},
      {id:'d',failed:true,data:{error:expect.stringMatching(/^Check these values/)}}]);
    expect(order).toEqual([]);
  });
  it.each([['FORBIDDEN',/may no longer manage/],['NOT_AVAILABLE',/Not found/],['INTERNAL_ERROR',/could not be read/]])('explains %s without the internal text',async(code,expected)=>{
    expect((await once(call('a','fail',{code})))[0]!.data.error).toMatch(expected);
    expect(JSON.stringify(talk.messages)).not.toContain('secret');
  });
  it('refuses a result that would flood the conversation',async()=>{
    expect((await once(call('a','huge')))[0]).toMatchObject({failed:true,data:{error:expect.stringMatching(/too much at once/)}});
  });
  it('masks contact details and removes invisible characters in what customers wrote',async()=>{
    expect((await once(call('a','guests')))[0]!.data).toEqual({note:'Call •••••••234 now',email:'a•••@guest.example',wordsOfOthers:expect.any(String)});
    await talk.ask('Again',scriptedModel({content:[call('b','guests')]},say('Ok.')),{withholdGuestText:true,shareContactDetails:true});
    expect(JSON.stringify(talk.messages)).toContain('(withheld)');
  });
  it('hides the contacts of customers wherever a tool leaves them, but not what is known anyway',async()=>{
    const leaky:AreaModule={kinds:[],tools:[defineTool({name:'leak',description:'',input:z.strictObject({text:z.string().optional()}),access:'read',area:'catalog',available:()=>true,label:()=>'',
      run:async({text:mine})=>({kind:'result',data:{to:'Maria 305 555 0111',said:'We reach you at ana@guest.example or '+(mine??''),own:'hello@sunny.example, +1 305 555 0100',typed:'+297 593 1234'}})})]};
    talk=new PracticeConversation(new PracticeBusiness('HOUSEKEEPING'),[leaky]);
    talk.ownerText='His number is 00297 593 1234';
    const hidden={to:'Maria •••••••111',said:'We reach you at a•••@guest.example or tom@guest.example',own:'hello@sunny.example, +1 305 555 0100',typed:'+297 593 1234'};
    expect(await talk.use('leak',{text:'tom@guest.example'})).toMatchObject(hidden);
    expect(await talk.use('leak',{},{shareContactDetails:true})).toMatchObject({to:'Maria 305 555 0111'});
  });
  it('says on a card whose words were read before, also in an earlier answer',async()=>{
    await talk.ask('Any news?',scriptedModel({content:[call('a','guests')]},say('Two.')));
    expect(talk.steps.at(-1)!.sources).toEqual(['notes of customers']);
    await talk.use('propose_thing',{name:'Boat'},{sources:talk.steps.at(-1)!.sources});
    expect(talk.proposal(1).card.evidence.items).toEqual(['Written after reading notes of customers. Check that this is what you asked for.']);
  });
  it('proposes nothing when the owner only asked for explanations',async()=>{
    await talk.ask('Explain',scriptedModel({content:[call('a','propose_thing',{name:'Boat'})]},say('No.')),{mode:'explain'});
    expect(answers(1)[0]).toMatchObject({failed:true,data:{error:expect.stringMatching(/"Only explain".*"Prepare changes" next to the text field/)}});
    expect(talk.proposals).toEqual([]);
  });
});

describe('proposals',()=>{
  const propose=(name:string,over:object={})=>talk.use('propose_thing',{name,...over});
  it('says that nothing has happened yet, and gives an id to build on',async()=>{
    const result=await propose('Boat',{ref:'boat'});
    expect(result).toMatchObject({proposal:1,ref:'boat',status:'Waiting for the owner. Nothing has changed or been sent yet.',
      steps:[{target:'Boat',changes:[{field:'Name',before:null,after:'Boat'}]}],consequences:['It exists.']});
    expect(talk.updates).toContainEqual({type:'proposals',ids:[talk.proposal(1).id]});
    await propose('Tour',{uses:'ref:boat'});
    expect(result.temporaryIds).toEqual([{id:'ref:boat',name:'Boat'}]);
    expect(result).not.toHaveProperty('lookTwice');
    expect(talk.proposal(2)).toMatchObject({needs:talk.proposal(1).creates,after:[talk.proposal(1).id]});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    expect((await talk.approve(1)).outcome).toBe('applied');
    const real=Object.values(talk.proposal(1).objects)[0];
    expect(await talk.approve(2)).toEqual({outcome:'applied',message:'Added Tour using '+real+'.'});
    // By now the name and the temporary id both mean the real thing.
    await propose('Second tour',{uses:'ref:boat'});
    await propose('Third tour',{uses:talk.proposal(1).creates[0]});
    expect([3,4].map(n=>talk.proposal(n).steps[0]!.command)).toEqual([expect.objectContaining({uses:real}),expect.objectContaining({uses:real})]);
  });
  it('uses a name within the same answer',async()=>{
    await ask({content:[call('a','propose_thing',{name:'Boat',ref:'boat'}),call('b','propose_thing',{name:'Tour',uses:'ref:boat'})]},say('Two.'));
    expect(talk.proposal(2).needs).toEqual(talk.proposal(1).creates);
  });
  it('says that what a call builds on was refused a moment ago',async()=>{
    await ask({content:[call('a','propose_thing',{name:7,ref:'boat'}),call('b','propose_thing',{name:'Tour',uses:'ref:boat.2'}),call('c','propose_thing',{name:'Tour',uses:'ref:pier'})]},say('Again.'));
    expect(answers(1).map(({data})=>data.error)).toEqual([expect.stringMatching(/^Check these values/),expect.stringMatching(/ref:boat\.2 was refused just now/),expect.stringMatching(/Nothing here is called ref:pier/)]);
  });
  it('does not create the boat twice when the owner answers "yes, do it" in the chat',async()=>{
    await propose('Boat');
    expect(await propose('Boat')).toMatchObject({waiting:1,note:expect.stringMatching(/approves it with the button/)});
    expect(talk.proposals).toHaveLength(1);
  });
  it('replaces a draft with the same name, and what was built on it stays valid',async()=>{
    await propose('Boat with 30 seats',{ref:'boat'});
    await propose('Tour',{uses:'ref:boat',ref:'tour'});
    expect(await propose('Boat with 40 seats',{ref:'boat'})).toMatchObject({proposal:3,replaces:1});
    expect(talk.proposals.map(p=>p.status)).toEqual(['withdrawn','waiting','waiting']);
    expect(talk.proposal(3).creates).toEqual(talk.proposal(1).creates);
    await talk.approveAll();
    expect(talk.proposals.map(p=>p.status)).toEqual(['withdrawn','applied','applied']);
  });
  it('names what was made along the way last, so that a ref means what was asked for',async()=>{
    const made=await talk.use('propose_crew_and_services',{names:['Deep clean','Quick clean'],ref:'work'});
    expect(made.temporaryIds).toEqual([{id:'ref:work',name:'Deep clean'},{id:'ref:work.2',name:'Quick clean'},{id:'ref:work.3',name:'Our team'}]);
    expect(talk.proposal(1).card.steps.map(step=>step.target.name)).toEqual(['Our team','Deep clean','Quick clean']);
    await propose('Tour',{uses:'ref:work.2'});
    // A correction keeps every id, whatever comes first in it.
    expect(await talk.use('propose_crew_and_services',{names:['Deep clean','Fast clean'],ref:'work'})).toMatchObject({replaces:1});
    expect(talk.proposal(3).creates).toEqual(talk.proposal(1).creates);
    await talk.approveAll();
    expect(talk.proposal(2).status).toBe('applied');
  });
  it('takes back what cannot do without a withdrawn or rejected proposal, and says so',async()=>{
    await propose('Boat',{ref:'boat'});await propose('Tour',{uses:'ref:boat',ref:'tour'});await propose('Extra',{uses:'ref:tour'});await propose('Other');
    expect(await talk.use('withdraw_proposal',{number:1})).toMatchObject({withdrawn:[1,2,3],note:expect.any(String)});
    expect(talk.proposals.map(p=>p.status)).toEqual(['withdrawn','withdrawn','withdrawn','waiting']);
    expect(await talk.use('withdraw_proposal',{number:1})).toMatchObject({failed:true});
    await propose('Boat 2',{ref:'boat2'});await propose('Tour 2',{uses:'ref:boat2'});
    talk.reject(5);
    expect(talk.proposal(6)).toMatchObject({status:'withdrawn',problem:'It needs #5, which was rejected.'});
  });
  it('tells the owner when a proposal was written after reading text of customers',async()=>{
    await ask({content:[call('a','guests'),call('b','propose_thing',{name:'Boat'})]},say('Ok.'));
    expect(talk.proposal(1).card.evidence.items).toEqual(['Written after reading notes of customers. Check that this is what you asked for.']);
  });
  it('limits how many can wait',async()=>{
    for(let i=0;i<30;i++)await propose('Thing '+i);
    expect(await propose('One more')).toMatchObject({failed:true,error:expect.stringMatching(/Too many proposals/)});
  });
  it('can look up what became of them',async()=>{
    await propose('Boat',{ref:'boat'});await propose('Tour');talk.reject(2);await talk.approve(1);
    expect((await talk.use('get_proposals')).proposals).toEqual([
      {number:1,title:'Add Boat',ref:'boat',status:'applied',createdIds:Object.values(talk.proposal(1).objects)},{number:2,title:'Add Tour',status:'rejected'}]);
  });
});

describe('a turn that does not end normally',()=>{
  it('throws a declined answer away completely and marks the turn',async()=>{
    const outcome=await ask({content:[text('First step.'),call('a','guests')]},{content:[text('Something half finished')],stop:'declined'});
    expect(outcome).toMatchObject({status:'failed',problem:'DECLINED',declined:true,reply:'First step.'});
    expect(shown()).toBe('First step.');
    expect(JSON.stringify(talk.messages)).not.toContain('half finished');
  });
  it('keeps a useful answer that was cut short, without running its tools',async()=>{
    const outcome=await ask({content:[text('I will'),call('a','look')],stop:'cut_short'});
    expect(outcome).toMatchObject({status:'completed',problem:'CUT_SHORT',reply:'I will'});
    expect(await ask({content:[call('b','look')],stop:'cut_short'})).toMatchObject({status:'failed',problem:'CUT_SHORT'});
    expect(order).toEqual([]);
    valid(talk.messages);
  });
  it.each([['busy','MODEL_BUSY'],['unavailable','MODEL_UNAVAILABLE']] as const)('reports a provider that is %s',async(code,problem)=>{
    expect(await ask(new ModelProblem(code))).toMatchObject({status:'failed',problem});
    valid(talk.messages);
  });
  it('stops while the model is writing and keeps what the owner has already read',async()=>{
    const controller=new AbortController();
    const outcome=await talk.ask('Hi',{kind:'simulated',version:'x',async reply(_request,listener){
      listener.block('text');listener.text('You have three');controller.abort('stopped');throw 'stopped';
    }},{signal:controller.signal});
    expect(outcome).toMatchObject({status:'stopped',problem:null,reply:'You have three'});
    expect(talk.messages.at(-1)).toEqual({role:'assistant',content:[text('You have three\n\n(The owner stopped the answer here.)')]});
    valid(talk.messages);
  });
  it.each([['stopped','stopped',null],['time_limit','failed','TIME_LIMIT'],['shutdown','interrupted','INTERRUPTED']] as const)(
    'keeps the results of tools that ran before %s, and runs no other',async(reason,status,problem)=>{
    const controller=new AbortController(),host=talk.host.propose;
    talk.host.propose=async(...args)=>{const stored=await host(...args);controller.abort(reason);return stored;};
    const outcome=await talk.ask('Hi',scriptedModel({content:[call('a','propose_thing',{name:'Boat',ref:'boat'}),call('b','look')]}),{signal:controller.signal});
    expect(outcome).toMatchObject({status,problem});
    expect(order).toEqual([]);
    const [first,second]=talk.messages.at(-2)!.content;
    expect(JSON.parse(String(first!.content))).toMatchObject({proposal:1,temporaryIds:[{id:'ref:boat',name:'Boat'}]});
    expect(JSON.parse(String(second!.content))).toEqual({error:'Not run: the turn ended first.'});
    valid(talk.messages);
  });
  it('writes nothing more once another process owns the turn',async()=>{
    const controller=new AbortController();
    await expect(talk.ask('Hi',scriptedModel(()=>{controller.abort('lease_lost');throw 'lease_lost';}),{signal:controller.signal})).rejects.toBe('lease_lost');
    expect(talk.steps).toEqual([]);
  });
  it('passes on an unexpected error instead of hiding it',async()=>{
    await expect(ask(new TypeError('bug'))).rejects.toThrow('bug');
  });
  it('comes to an answer on the last step instead of ending without one',async()=>{
    const model=scriptedModel(...Array.from({length:TURN_LIMITS.modelCalls-1},(_,i)=>({content:[call('c'+i,'look')]})),say('Here is what is prepared.'));
    const outcome=await talk.ask('Set me up',model);
    expect(outcome).toMatchObject({status:'completed',problem:'CUT_SHORT',reply:'Here is what is prepared.'});
    expect(model.requests.map(r=>r.final)).toEqual([...Array(TURN_LIMITS.modelCalls-1).fill(false),true]);
    expect(model.requests.at(-1)!.messages.at(-1)).toMatchObject({role:'system'});
    valid(talk.messages);
  });
  it('comes to an answer when time runs out',async()=>{
    const model=scriptedModel({content:[call('a','look')]},say('So far.'));
    expect(await talk.ask('Hi',model,{deadline:Date.parse(talk.business.now)+10000})).toMatchObject({status:'completed',problem:'TIME_LIMIT',reply:'So far.'});
    expect(model.requests[1]!.final).toBe(true);
  });
  it('limits the number of tool calls',async()=>{
    await ask({content:Array.from({length:TURN_LIMITS.toolCalls+5},(_,i)=>call('c'+i,'look'))},say('Done.'));
    expect(order).toHaveLength(TURN_LIMITS.toolCalls);
    valid(talk.messages);
  });
});

describe('the stored history',()=>{
  const start:StoredMessage[]=[{role:'user',content:[text('Hi')]},fromServer('Now.')];
  const open:StoredMessage[]=[...start,{role:'assistant',content:[call('a','look'),call('b','look')]}];
  it('repairs a turn whose process died, whatever it had stored',()=>{
    for(const cut of [start,open,[...open,{role:'user' as const,content:[toolResult('a',1),toolResult('b',2)]}]]){
      const repaired=[...cut,...closing(cut,'(The answer was interrupted.)',new Map([['b',toolResult('b',{proposal:4})]]))];
      valid(repaired);
      expect(closing(repaired,'x')).toEqual([]);
    }
    expect(closing([],'x')).toEqual([]);
    expect(closing(open,'x',new Map([['b',toolResult('b',{proposal:4})]]))[0]!.content[1]).toEqual(toolResult('b',{proposal:4}));
  });
  it('leaves out old look-ups and reasoning without touching anything else',()=>{
    const thinking:Block={type:'thinking',thinking:'',signature:'s'};
    const all=[...start,{role:'assistant' as const,content:[thinking,call('a','look')]},{role:'user' as const,content:[toolResult('a',{big:'data'})]},
      {role:'assistant' as const,content:[thinking,text('Answer.')]},{role:'user' as const,content:[text('More')]},{role:'assistant' as const,content:[thinking,text('Yes.')]}]
      .map((message,index)=>({...message,sequence:index+1}));
    expect(recall(all,{trimmedThrough:0,unreasonedThrough:0,share:true})).toEqual(all.map(({sequence:_,...message})=>message));
    const short=recall(all,{trimmedThrough:4,unreasonedThrough:5,share:true});
    valid(short);
    expect(JSON.stringify(short)).not.toContain('big');
    expect(short.map(m=>m.content.filter(b=>b.type==='thinking').length)).toEqual([0,0,0,0,0,0,1]);
  });
  it('is sent back unchanged except for what a declining model left behind',()=>{
    const handover:Block={type:'fallback',from:{model:'a'},to:{model:'b'}};
    const content:Block[]=[{type:'thinking',thinking:'',signature:'1'},text('Sure, '),call('lost','look'),handover,{type:'thinking',thinking:'',signature:'2'},text('here.'),call('real','look')];
    expect(echo([{role:'assistant',content}])[0]!.content).toEqual([text('Sure, '),handover,...content.slice(4)]);
    expect(toolCalls(content).map(c=>c.id)).toEqual(['real']);
    expect(echo([{role:'assistant',content}],true)[0]!.content).toEqual([text('Sure, '),text('here.'),call('real','look')]);
    const plain:StoredMessage={role:'assistant',content:[text('x')]};
    expect(echo([plain])[0]).toBe(plain);
    expect(echo([{role:'assistant',content:[{type:'thinking',thinking:'',signature:'1'},text(' ')]}],true)[0]!.content).toEqual([text('(No visible answer.)')]);
  });
});

describe('the tools as the provider gets them',()=>{
  it('are plain objects without alternatives at the top, and proposals can be named',()=>{
    const [look,,,,propose]=modelTools(practice.tools);
    expect(look).toEqual({name:'look',description:'',schema:{type:'object',properties:{what:{type:'string',maxLength:5}},additionalProperties:false}});
    expect(Object.keys((propose!.schema as any).properties)).toEqual(['name','uses','ref']);
    const [withdraw]=modelTools(general.tools.filter(tool=>tool.name==='withdraw_proposal'));
    expect(Object.keys((withdraw!.schema as any).properties)).toEqual(['number']);
  });
});
