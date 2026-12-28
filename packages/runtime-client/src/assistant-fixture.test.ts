import {describe,expect,it} from 'vitest';
import {ASSISTANT_SCENARIOS,createAssistantFixture,FIXTURE_TENANT as T,type AssistantFault} from './assistant-fixture';
import type {AssistantError,LiveTurn} from './assistant';
import {defaultJourney,assistedArrangement} from '@lumin/workflow';
import type {InventoryService} from '@lumin/contracts';

/** The client checks every answer against the contract, so whatever it returns here is what a server could send. */
const words=(text:string)=>({mode:'act' as const,input:{kind:'message' as const,text}});
const open=(name:typeof ASSISTANT_SCENARIOS[number],fault?:AssistantFault)=>createAssistantFixture(name,{pace:0,...(fault?{fault}:{})});

describe('the sample data',()=>{
  it.each(ASSISTANT_SCENARIOS)('"%s" can be loaded completely, asked and decided',async name=>{
    const assistant=open(name),overview=await assistant.overview(T);
    await Promise.all([assistant.setup(T),assistant.notes(T),assistant.outboundMessages(T)]);
    const {conversations}=await assistant.conversations(T);
    for(const {id} of conversations)expect((await assistant.conversation(T,id)).turns.length).toBeGreaterThan(0);
    const waiting=(await assistant.proposals(T,{waiting:true})).proposals;
    expect(overview.waitingProposals).toBe(waiting.length);
    for(const proposal of waiting.sort((a,b)=>a.number-b.number)){
      const {outcome}=await assistant.decide(T,await assistant.proposal(T,proposal.id),'approve');
      expect(outcome).toBe(name==='outdated'?'stale':'applied');
    }
    expect((await assistant.overview(T)).waitingProposals).toBe(0);
    if(overview.status!=='ready')return void await expect(assistant.send(T,words('Hi'))).rejects.toMatchObject({kind:'refused'});
    const {turn,proposals,conversation}=await assistant.send(T,words('Hi'));
    expect(turn).toMatchObject({status:'completed',request:'Hi'});
    expect(proposals.map(proposal=>proposal.id)).toEqual(turn.proposalIds);
    // Nobody stops after one question.
    for(const text of ['And now?','And then?'])expect(await assistant.send(T,{...words(text),conversationId:conversation.id})).toMatchObject({turn:{status:'completed'},conversation:{state:'idle'}});
    await assistant.deleteConversation(T,conversation.id);
  });
  it('shows an answer while it is written, and stops',async()=>{
    const assistant=createAssistantFixture('writing',{pace:2}),[chat]=(await assistant.conversations(T)).conversations,{turns}=await assistant.conversation(T,chat!.id);
    expect([chat!.state,turns.at(-1)!.status]).toEqual(['running','running']);
    const seen:LiveTurn[]=[],end=await assistant.watch(T,turns.at(-1)!.id,{onChange:state=>{
      seen.push(state);
      if(state.turn.reply.includes('sentence 9')&&!state.turn.stopRequested&&state.turn.status==='running')void assistant.stop(T,state.turn.id);
    }});
    expect(end.turn.status).toBe('stopped');
    expect(seen.length).toBeGreaterThan(5);
    expect((await assistant.conversation(T,chat!.id)).conversation.state).toBe('idle');
  });
  it('keeps the order of proposals that need each other',async()=>{
    const assistant=open('set-up'),{proposals}=await assistant.proposals(T,{waiting:true}),first=proposals.find(item=>item.number===1)!,last=proposals.find(item=>item.waitingFor.some(other=>other.id===first.id))!;
    expect(await assistant.decide(T,last,'approve')).toMatchObject({outcome:'blocked',proposal:{status:'waiting'}});
    expect((await assistant.decide(T,first,'reject')).outcome).toBe('rejected');
    // What was taken back waits for nothing any more, like on the server.
    expect(await assistant.proposal(T,last.id)).toMatchObject({status:'withdrawn',waitingFor:[]});
    // The list at the end of the guide names them.
    expect((await assistant.proposals(T)).proposals.map(({number,status})=>number+' '+status).sort()).toEqual(['1 rejected','2 withdrawn','3 withdrawn','4 waiting','5 withdrawn','6 withdrawn']);
  });
  it('says with a decision which other cards have changed, so that nothing has to be loaded again',async()=>{
    for(const decision of ['approve','reject'] as const){
      const assistant=open('set-up'),{proposals}=await assistant.proposals(T,{waiting:true}),cards=new Map(proposals.map(card=>[card.id,card]));
      const {proposal,others}=await assistant.decide(T,proposals.find(({number})=>number===1)!,decision);
      for(const card of [proposal,...others])cards.set(card.id,card);
      expect([...cards.values()]).toEqual((await assistant.proposals(T)).proposals);
    }
    const assistant=open('set-up'),{proposals}=await assistant.proposals(T,{waiting:true}),first=await assistant.decide(T,proposals.find(({number})=>number===1)!,'approve');
    expect((await assistant.approveAll(T,proposals.map(card=>[first.proposal,...first.others].find(({id})=>id===card.id)??card))).map(({outcome})=>outcome)).toEqual(Array(5).fill('applied'));
    expect((await assistant.setup(T)).steps.filter(({state})=>state==='done').length).toBeGreaterThan(5);
  });
  it('keeps a decision that is made while the answer is still being written',async()=>{
    const assistant=createAssistantFixture('conversation',{pace:1});
    let early:Promise<unknown>|undefined;
    const end=await assistant.send(T,words('$80, an hour and a half'),{onChange:({proposals})=>{if(proposals.length)early??=assistant.decide(T,proposals[0]!,'approve');}});
    await early;
    expect(end.proposals.map(({number,status,waitingFor})=>[number,status,waitingFor.map(first=>first.number)])).toEqual([[1,'applied',[]],[2,'waiting',[]],[3,'waiting',[2]]]);
  });
  it('lists the messages of an approved card, and they can be cancelled',async()=>{
    const assistant=open('many-texts'),[card]=(await assistant.proposals(T,{waiting:true})).proposals,seen:string[]=[];
    expect((await assistant.outboundMessages(T)).messages).toEqual([]);
    await assistant.decide(T,card!,'approve');
    for(let cursor:string|null|undefined;cursor!==null;){
      const {messages,nextCursor}=await assistant.outboundMessages(T,{cursor});
      seen.push(...messages.map(({id,status,proposalId})=>{expect([status,proposalId]).toEqual(['queued',card!.id]);return id;}));
      cursor=nextCursor;
    }
    expect(new Set(seen).size).toBe(25);
    expect((await assistant.cancelMessage(T,seen[0]!)).status).toBe('cancelled');
  });
  it('has everything that a business collects over the years',async()=>{
    const assistant=open('history'),{connections}=await assistant.overview(T),{steps}=await assistant.setup(T),{messages,nextCursor}=await assistant.outboundMessages(T);
    expect([connections.model,connections.email,connections.sms]).toEqual(['simulated','simulated','not_connected']);
    expect(new Set(steps.map(({state})=>state))).toEqual(new Set(['done','todo','attention','unavailable']));
    expect(new Set(messages.map(({status})=>status))).toEqual(new Set(['queued','sending','sent','failed','unconfirmed','expired','cancelled']));
    expect([messages.some(({automatic})=>automatic),messages[0]!.status,nextCursor]).toEqual([true,'queued',expect.any(String)]);
    expect((await assistant.outboundMessages(T,{cursor:nextCursor})).messages.some(({body})=>body===null)).toBe(true);
    const list=await assistant.conversations(T),rest=await assistant.conversations(T,list.nextCursor);
    expect([list.conversations.length,rest.nextCursor]).toEqual([10,null]);
    expect(new Set([...list.conversations,...rest.conversations].map(({id})=>id)).size).toBe(list.conversations.length+rest.conversations.length);
    const {turns,hasEarlier,proposals}=await assistant.conversation(T,list.conversations[0]!.id),earlier=await assistant.conversation(T,list.conversations[0]!.id,turns[0]!.number);
    expect([turns.length,hasEarlier,earlier.hasEarlier,earlier.turns.at(-1)!.number]).toEqual([20,true,false,turns[0]!.number-1]);
    expect([turns.some(({request})=>request===null),turns.some(({activities})=>activities.some(({state})=>state==='failed')),proposals.some(({status})=>status==='failed')]).toEqual([true,true,true]);
    const all=await assistant.proposals(T),more=await assistant.proposals(T,{cursor:all.nextCursor});
    // The words of an old message are erased, the card stays.
    expect([...all.proposals,...more.proposals].some(({message,steps})=>!message&&steps.some(({kind})=>kind==='messages.send'))).toBe(true);
    // The next page goes on where this one ended, also when its last row has been deleted since.
    await assistant.deleteConversation(T,list.conversations.at(-1)!.id);
    expect((await assistant.conversations(T,list.nextCursor)).conversations).toEqual(rest.conversations);
  });
  it('contains an answer that harms a screen which does not render it as text',async()=>{
    const {turns}=await open('strange-text').conversation(T,(await open('strange-text').conversations(T)).conversations[0]!.id);
    for(const part of ['<img src=x onerror=','<script>','](https://evil.example/','!['])expect(turns[0]!.reply).toContain(part);
  });
  it('has a card for every way a proposal can end',async()=>{
    const {proposals}=await open('decided').proposals(T);
    expect(new Set(proposals.map(item=>item.status))).toEqual(new Set(['applied','rejected','withdrawn','stale','expired']));
    expect(new Set(proposals.map(item=>item.receipt?.nextSteps.length))).toEqual(new Set([undefined,0,1,2]));
    const {turns}=await open('problems').conversation(T,(await open('problems').conversations(T)).conversations[0]!.id);
    expect(turns.map(turn=>turn.problem?.code??turn.status)).toEqual(['stopped','CUT_SHORT','DECLINED','MODEL_BUSY','INTERRUPTED']);
    expect((await open('many-texts').proposals(T)).proposals[0]!.message!.messages).toHaveLength(25);
  });
  it('can go wrong on purpose',async()=>{
    for(const [fault,kind] of [['offline','dependency'],['signed-out','session'],['forbidden','forbidden'],['off','off']] as const)await expect(open('conversation',fault).overview(T)).rejects.toMatchObject({kind});
    await expect(open('conversation','TOO_FAST').send(T,words('Hi'))).rejects.toMatchObject({kind:'refused',reason:'TOO_FAST'});
    await expect(open('conversation','NOTES_FULL').saveNote(T,{id:crypto.randomUUID(),revision:0,title:'a',body:'b'})).rejects.toMatchObject({kind:'refused',reason:'NOTES_FULL'});
    const lost=open('conversation','question-lost'),error=await lost.send(T,words('Hi')).then(()=>null,problem=>problem as AssistantError);
    expect(error).toMatchObject({kind:'unknown',question:{input:{text:'Hi'}}});
    expect((await lost.send(T,error!.question!)).turn).toMatchObject({id:error!.question!.turnId,status:'completed'});
    const busy=open('cancellation','checkout-running'),[proposal]=(await busy.proposals(T,{waiting:true})).proposals;
    expect(await busy.decide(T,proposal!,'approve')).toMatchObject({outcome:'busy',proposal:{status:'waiting'}});
  });
  it('loses the connection once and finds it again',async()=>{
    const links:string[]=[],end=await createAssistantFixture('conversation',{pace:1,fault:'connection-lost'}).send(T,words('$80, an hour and a half'),{onChange:({link})=>{if(links.at(-1)!==link)links.push(link);}});
    expect(links).toEqual(['sending','live','reconnecting','live']);
    expect(end.proposals).toHaveLength(3);
  });
  it('carries on only when there is something to carry on with, as the client says',async()=>{
    const assistant=open('outdated'),{id}=(await assistant.conversations(T)).conversations[0]!,look=async()=>{const {turns,proposals}=await assistant.conversation(T,id);return assistant.mayContinue(turns,proposals);};
    const on=()=>assistant.send(T,{mode:'act',conversationId:id,input:{kind:'continue'}});
    expect(await look()).toBe(false);
    await expect(on()).rejects.toMatchObject({reason:'NOTHING_TO_CONTINUE'});
    await assistant.decide(T,(await assistant.proposals(T)).proposals[0]!,'approve');
    expect(await look()).toBe(true);
    expect((await on()).turn).toMatchObject({request:null,status:'completed'});
    expect(await look()).toBe(false);
  });
  it('is switched on and off in its settings, and says the same as before when it is on again',async()=>{
    for(const name of ['switched-off','conversation','limit-reached','history'] as const){
      const assistant=open(name),before=await assistant.overview(T),set=async(enabled:boolean)=>{
        await assistant.saveSettings(T,{...(await assistant.overview(T)).settings,enabled});
        const {status,notice}=await assistant.overview(T);
        return {status,notice};
      };
      expect(await set(false)).toEqual({status:'disabled',notice:expect.stringContaining('switched off')});
      await expect(assistant.send(T,words('Hi'))).rejects.toMatchObject({reason:'DISABLED'});
      expect(await set(true)).toEqual(name==='switched-off'?{status:'ready',notice:null}:{status:before.status,notice:before.notice});
      if(name!=='limit-reached')expect((await assistant.send(T,words('Hi'))).turn.status).toBe('completed');
    }
  });
  it('names a conversation, keeps the author of a note and takes a repeated request like the server',async()=>{
    const assistant=open('conversation'),{conversation}=await assistant.send(T,words('This is a very long question that goes on and on, with a second line\nand here it is'));
    expect(conversation.title).toBe('This is a very long question that goes on and on, with a…');
    for(let time=0;time<2;time++)await assistant.deleteConversation(T,conversation.id);
    const its=(await assistant.notes(T)).notes.find(({source})=>source==='assistant')!;
    expect((await assistant.saveNote(T,{...its,body:'New'})).notes[0]).toMatchObject({id:its.id,body:'New',source:'assistant'});
    const own={id:crypto.randomUUID(),revision:0,title:'Pier',body:'We leave from pier 5.'},stored=({notes}:{notes:{id:string}[]})=>notes.filter(({id})=>id===own.id);
    for(let time=0;time<2;time++)expect(stored(await assistant.saveNote(T,own))).toMatchObject([{revision:1,source:'owner'}]);
    await expect(assistant.saveNote(T,{...own,body:'We leave from pier 6.'})).rejects.toMatchObject({reason:'STALE'});
    for(let time=0;time<2;time++)expect(stored(await assistant.deleteNote(T,{id:own.id,revision:1}))).toEqual([]);
    await expect(assistant.saveNote(T,{...own,revision:1})).rejects.toMatchObject({reason:'NOT_FOUND'});
  });
  it('remembers settings, notes, names and what was deleted',async()=>{
    const assistant=open('conversation'),{settings}=await assistant.overview(T),[chat,other]=(await assistant.conversations(T)).conversations,[note]=(await assistant.notes(T)).notes;
    expect(await assistant.saveSettings(T,{...settings,name:'Robin'})).toMatchObject({name:'Robin',revision:settings.revision+1});
    await expect(assistant.saveSettings(T,settings)).rejects.toMatchObject({reason:'STALE'});
    expect((await assistant.renameConversation(T,chat!.id,'Windows')).title).toBe('Windows');
    await assistant.send(T,{...words('Hi'),conversationId:other!.id});
    expect((await assistant.conversations(T)).conversations.map(({title})=>title)).toEqual([other!.title,'Windows']);
    await assistant.deleteConversation(T,chat!.id);
    await expect(assistant.conversation(T,chat!.id)).rejects.toMatchObject({reason:'NOT_FOUND'});
    // What was approved stays on record, and what still waited is taken back.
    const kept=open('set-up'),{proposals}=await kept.proposals(T,{waiting:true});
    await kept.decide(T,proposals.find(({number})=>number===1)!,'approve');
    await kept.deleteConversation(T,proposals[0]!.conversationId!);
    expect((await kept.proposals(T)).proposals.map(({number,status,conversationId})=>[number,status,conversationId]).sort()).toEqual(
      [[1,'applied',null],...[2,3,4,5,6].map(number=>[number,'withdrawn',null])]);
    expect(await kept.decide(T,proposals[0]!,'approve')).toMatchObject({outcome:'already_decided',others:[]});
    expect((await assistant.saveNote(T,{...note!,body:'New'})).notes[0]).toMatchObject({body:'New',revision:note!.revision+1});
    expect((await assistant.deleteNote(T,{id:note!.id,revision:note!.revision+1})).notes.some(item=>item.id===note!.id)).toBe(false);
  });
  it('answers how to arrange a booking form with something that the form allows',async()=>{
    const service:InventoryService={id:'b0000000-0000-4000-8000-00000000000a',name:'Deep clean',description:'',active:true,mode:'TIME_SLOT_SERVICE',price:12000,taxRateBp:0,capacity:1,durationMinutes:120,
      turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,addons:[],questions:[],rental:null,detailing:null};
    const scope={service,document:defaultJourney(service),revision:1,tenant:T,inventoryRevision:1,calendarRevision:1},request=assistedArrangement(scope,'In small steps');
    const [choice]=request.resolve(await open('new-business').arrange(T,request.question),scope);
    expect(choice!.document).toEqual({...scope.document,arrangement:{layout:'guided'}});
    await expect(open('new-business','LIMIT_REACHED').arrange(T,request.question)).rejects.toMatchObject({reason:'LIMIT_REACHED'});
  });
});
