import {describe,expect,it} from 'vitest';
import {ASSISTANT_SCENARIOS,createAssistantFixture,FIXTURE_TENANT as T,type AssistantFault} from './assistant-fixture';
import type {LiveTurn} from './assistant';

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
    const {turn,proposals}=await assistant.send(T,words('Hi'));
    expect(turn).toMatchObject({status:'completed',request:'Hi'});
    expect(proposals.map(proposal=>proposal.id)).toEqual(turn.proposalIds);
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
    expect((await assistant.proposal(T,last.id)).status).toBe('withdrawn');
  });
  it('has a card for every way a proposal can end',async()=>{
    const {proposals}=await open('decided').proposals(T);
    expect(new Set(proposals.map(item=>item.status))).toEqual(new Set(['applied','rejected','withdrawn','stale','expired']));
    expect(proposals.some(item=>item.receipt?.nextStep)).toBe(true);
    const {turns}=await open('problems').conversation(T,(await open('problems').conversations(T)).conversations[0]!.id);
    expect(turns.map(turn=>turn.problem?.code??turn.status)).toEqual(['stopped','CUT_SHORT','DECLINED','MODEL_BUSY','INTERRUPTED']);
    expect((await open('many-texts').proposals(T)).proposals[0]!.message!.messages).toHaveLength(25);
  });
  it('can go wrong on purpose',async()=>{
    for(const [fault,kind] of [['offline','dependency'],['signed-out','session'],['forbidden','forbidden'],['off','off']] as const)await expect(open('conversation',fault).overview(T)).rejects.toMatchObject({kind});
    await expect(open('conversation','TOO_FAST').send(T,words('Hi'))).rejects.toMatchObject({kind:'refused',reason:'TOO_FAST'});
    await expect(open('conversation','NOTES_FULL').saveNote(T,{title:'a',body:'b'})).rejects.toMatchObject({kind:'refused',reason:'NOTES_FULL'});
    const busy=open('cancellation','checkout-running'),[proposal]=(await busy.proposals(T,{waiting:true})).proposals;
    expect(await busy.decide(T,proposal!,'approve')).toMatchObject({outcome:'busy',proposal:{status:'waiting'}});
  });
  it('loses the connection once and finds it again',async()=>{
    const links:string[]=[],end=await createAssistantFixture('conversation',{pace:1,fault:'connection-lost'}).send(T,words('$80, an hour and a half'),{onChange:({link})=>{if(links.at(-1)!==link)links.push(link);}});
    expect(links).toEqual(['live','reconnecting','live']);
    expect(end.proposals).toHaveLength(3);
  });
  it('remembers settings, notes, names and what was deleted',async()=>{
    const assistant=open('conversation'),{settings}=await assistant.overview(T),[chat]=(await assistant.conversations(T)).conversations,[note]=(await assistant.notes(T)).notes;
    expect(await assistant.saveSettings(T,{...settings,name:'Robin'})).toMatchObject({name:'Robin',revision:settings.revision+1});
    await expect(assistant.saveSettings(T,settings)).rejects.toMatchObject({reason:'STALE'});
    expect((await assistant.renameConversation(T,chat!.id,'Windows')).title).toBe('Windows');
    await assistant.deleteConversation(T,chat!.id);
    await expect(assistant.conversation(T,chat!.id)).rejects.toMatchObject({reason:'NOT_FOUND'});
    expect((await assistant.saveNote(T,{...note!,body:'New'})).notes[0]).toMatchObject({body:'New',revision:note!.revision+1});
    expect((await assistant.deleteNote(T,{id:note!.id,revision:note!.revision+1})).notes.some(item=>item.id===note!.id)).toBe(false);
  });
});
