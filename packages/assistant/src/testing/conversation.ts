import {runTurn,modelTools,TURN_LIMITS,type TurnHost,type TurnOutcome,type TurnStep,type TurnUpdate} from '../engine';
import {fromServer,text,type Block,type StoredMessage} from '../history';
import {kindsOf,type AreaModule} from '../kinds';
import type {AssistantModel,ModelReply,ModelRequest} from '../model';
import {applyProposal,blockersOf,BusyBusiness,createdObjects,dependentsOf,unfitWithout,type AppliedProposal,type PreparedProposal,type ProposalState} from '../plan';
import {realView} from '../state';
import {RefusedProposal,StaleProposal,type Json} from '../types';
import type {PracticeBusiness} from './business';

export type StoredProposal=ProposalState&Pick<PreparedProposal,'card'|'expiresAt'>&{receipt:AppliedProposal['receipt']|null};
export const call=(id:string,name:string,input:unknown={}):Block=>({type:'tool_use',id,name,input:input as Json});
export const USAGE={input:10,output:5,cacheRead:0,cacheWrite:0,units:35};

/** Answers in a fixed order. A function gets the request, so it can use what the tools returned. */
export type Scripted=Partial<ModelReply>|Error|((request:ModelRequest,signal:AbortSignal)=>Promise<Partial<ModelReply>>|Partial<ModelReply>);
export function scriptedModel(...replies:Scripted[]):AssistantModel&{requests:ModelRequest[]}{
  const requests:ModelRequest[]=[];
  return {kind:'simulated',version:'scripted',requests,async reply(request,listener,signal){
    requests.push(structuredClone(request));
    const next=replies.shift();
    if(!next)throw new Error('NO_REPLY_SCRIPTED');
    if(next instanceof Error)throw next;
    const reply=typeof next==='function'?await next(request,signal):next;
    for(const block of reply.content??[]){listener.block(block.type);if(block.type==='text')listener.text(String(block.text));}
    return {content:[],stop:reply.content?.some(block=>block.type==='tool_use')?'tools':'done',usage:USAGE,contextTokens:1000,...reply};
  }};
}

/**
 * One conversation in memory with the same rules as the server: proposals are
 * stored once, replaced, withdrawn with what needs them, and applied all or
 * nothing against the practice business.
 */
export class PracticeConversation {
  messages:StoredMessage[]=[];proposals:StoredProposal[]=[];steps:TurnStep[]=[];updates:TurnUpdate[]=[];
  spent=0;limit=Infinity;ownerText='';
  private ids=0;private reserved=0;
  readonly kinds;
  constructor(readonly business:PracticeBusiness,readonly areas:readonly AreaModule[]){this.kinds=kindsOf(areas);}
  newId=()=>'c0000000-0000-4000-8000-'+String(++this.ids).padStart(12,'0');
  private end(ids:Iterable<string>,status:'withdrawn'|'rejected',problem:string|null=null){
    const chosen=new Set(ids);
    this.proposals=this.proposals.map(p=>chosen.has(p.id)&&p.status==='waiting'?{...p,status,problem}:p);
    return this.proposals.filter(p=>chosen.has(p.id)).map(p=>p.number);
  }
  readonly host:TurnHost={
    reserve:async units=>{if(this.spent+units>this.limit)return 'USAGE_LIMIT';this.spent+=units;this.reserved+=units;return null;},
    record:async step=>{
      this.steps.push(structuredClone(step));
      this.messages.push(...structuredClone(step.messages) as StoredMessage[]);
      this.spent+=step.usage.units-this.reserved;
      this.reserved=0;
    },
    proposals:async()=>this.proposals,
    propose:async(_call,prepared,ref,replaces,outdated,basis)=>{
      if([...basis,...(replaces?[replaces]:[])].some(needed=>this.proposals.find(p=>p.id===needed)?.status!=='waiting'))return null;
      const old=replaces?this.proposals.find(p=>p.id===replaces):undefined,number=this.proposals.length+1,id=this.newId();
      const lost=this.proposals.flatMap(p=>p===old?p.creates.filter(created=>!prepared.creates.includes(created)):outdated.includes(p.id)?p.creates:[]);
      const withdrawn=this.end([...outdated,...dependentsOf(lost,this.proposals.filter(p=>p!==old))],'withdrawn','It was written for the version before #'+number+'.');
      if(old)this.end([old.id],'withdrawn','Replaced by #'+number+'.');
      this.proposals=[...this.proposals,{id,number,title:prepared.card.title,ref,createdAt:this.business.now,status:'waiting',steps:prepared.steps,shown:prepared.card.steps,
        creates:prepared.creates,needs:prepared.needs,after:prepared.after,objects:{},problem:null,card:prepared.card,expiresAt:prepared.expiresAt,receipt:null}];
      return {id,number,withdrawn};
    },
    withdraw:async number=>{
      const chosen=this.proposals.find(p=>p.number===number&&p.status==='waiting');
      if(!chosen)return null;
      const dependents=dependentsOf(chosen.creates,this.proposals);
      return [...this.end([chosen.id],'withdrawn'),...this.end(dependents,'withdrawn','It needs #'+number+', which was taken back.')].sort((a,b)=>a-b);
    },
    show:update=>{this.updates.push(update);},
  };

  async ask(words:string,model:AssistantModel,over:Partial<Parameters<typeof runTurn>[0]>={}):Promise<TurnOutcome>{
    const port=this.business.port(),tools=this.areas.flatMap(area=>area.tools).filter(tool=>tool.available(port)),now=()=>new Date(this.business.now);
    this.ownerText+=(this.ownerText?'\n':'')+words;
    this.messages.push({role:'user',content:[text(words)]},fromServer('Now: '+this.business.now));
    return runTurn({
      model,system:'You are the assistant.',tools,schemas:modelTools(tools),kinds:this.kinds,history:this.messages,contextTokens:0,port,host:this.host,
      mode:'act',label:'practice',ownerText:this.ownerText,shareContactDetails:false,withholdGuestText:false,sources:[],linkOrigins:[],
      now,newId:this.newId,deadline:now().getTime()+TURN_LIMITS.milliseconds,signal:new AbortController().signal,...over,
    });
  }
  /** Uses one tool the way the model would and returns what the model gets back. */
  async use(name:string,input:unknown={},over:Partial<Parameters<typeof runTurn>[0]>={}):Promise<any>{
    const at=this.messages.length;
    await this.ask('(practice)',scriptedModel({content:[call('call_'+at,name,input)]},{content:[text('Done.')]}),over);
    const result=this.messages.slice(at).flatMap(message=>message.content).find(block=>block.type==='tool_result')!;
    return {...JSON.parse(String(result.content)),failed:result.is_error===true};
  }
  proposal(number:number):StoredProposal{return this.proposals.find(p=>p.number===number)??(()=>{throw new Error('NO_PROPOSAL '+number);})();}
  /** Approves like the owner. Returns what happened, as the decision endpoint does. */
  async approve(number:number):Promise<{outcome:'applied'|'blocked'|'busy'|'stale'|'failed';message:string}>{
    const proposal=this.proposal(number);
    if(proposal.status!=='waiting')throw new Error('NOT_WAITING '+proposal.status);
    const known=createdObjects(this.proposals);
    if(proposal.needs.some(id=>!known.has(id))||blockersOf(proposal,this.proposals).length)
      return {outcome:'blocked',message:'Another proposal has to be decided first.'};
    const set=(change:Partial<StoredProposal>)=>{this.proposals=this.proposals.map(p=>p.id===proposal.id?{...p,...change}:p);};
    try{
      this.business.approving=proposal.id;
      const applied=await this.business.transaction(port=>applyProposal(port,proposal.steps,known,this.kinds,async()=>this.business.conflicts.has('checkout')));
      set({status:'applied',objects:applied.objects,receipt:applied.receipt});
      return {outcome:'applied',message:applied.receipt.lines.join(' ')};
    }catch(error){
      if(error instanceof BusyBusiness)return {outcome:'busy',message:'A customer is booking this right now.'};
      const stale=error instanceof StaleProposal;
      if(!stale&&!(error instanceof RefusedProposal)&&!(error as {code?:string}).code)throw error;
      const message=(error as Error).message,before=this.proposals;
      set({status:stale?'stale':'failed',problem:message});
      await this.takeBack(proposal,before,'#'+number+', which could not be applied.');
      return {outcome:stale?'stale':'failed',message};
    }
  }
  async reject(number:number){
    const proposal=this.proposal(number),before=this.proposals;
    this.end([proposal.id],'rejected');
    await this.takeBack(proposal,before,'#'+number+', which was rejected.');
  }
  /** What needs a proposal that is not applied, and what was written while it counted and says something else without it. */
  private async takeBack(proposal:StoredProposal,before:readonly StoredProposal[],what:string){
    this.end(dependentsOf(proposal.creates,this.proposals),'withdrawn','It needs '+what);
    const unfit=await unfitWithout(proposal.id,before,realView(this.business.port()),this.kinds);
    this.end([...unfit,...dependentsOf(before.filter(other=>unfit.includes(other.id)).flatMap(other=>other.creates),before)],'withdrawn','It no longer fits without '+what);
  }
  /** Approves everything that waits, whatever has to come first first. Throws at the first one that is not applied. */
  async approveAll(){
    for(;;){
      const next=this.proposals.find(p=>p.status==='waiting'&&!blockersOf(p,this.proposals).length);
      if(!next)return;
      const {outcome,message}=await this.approve(next.number);
      if(outcome!=='applied')throw new Error('#'+next.number+' '+next.title+': '+outcome+': '+message);
    }
  }
}
