import {randomUUID} from 'node:crypto';
import {AREAS,kindsOf,type AssistantModel} from '@lumin/assistant';
import type {PracticeBusiness} from '@lumin/assistant/src/testing/business';
import type {AssistantMode,AssistantProposal,AssistantTurn} from '@lumin/contracts';
import {demoBusiness,memoryRecords} from './assistant-demo';
import {createAssistantService} from './assistant-service';

/**
 * Talks to the assistant like an owner would and looks at what it has prepared,
 * what the business looks like after the approvals, and what it said. Everything
 * except the model is real or in memory, so nothing is stored, sent or charged
 * except the answers of the model.
 */
const TENANT='d0000000-0000-4000-8000-000000000001',OWNER='c0000000-0000-4000-8000-000000000001',MONTH=100000000;

export interface World {
  business:PracticeBusiness;turns:AssistantTurn[];
  /** The last answer. */
  reply():string;
  /** Everything it looked up or drafted, by the words the owner saw. */
  activities():string[];
  proposals():Promise<AssistantProposal[]>;
  /** One question, or null for the Continue button. */
  say(words:string|null,mode?:AssistantMode):Promise<AssistantTurn>;
  /** Presses Approve on everything that waits, first things first. Returns what was not applied. */
  approve():Promise<string[]>;
}
export interface Case {
  name:string;business():PracticeBusiness|Promise<PracticeBusiness>;
  /** Talks and decides, and returns what is wrong with the result. */
  run(world:World):Promise<(string|false|null|undefined)[]>;
}
export interface Result {name:string;problems:string[];units:number;turns:AssistantTurn[]}

export async function evaluate(model:AssistantModel,item:Case):Promise<Result>{
  const business=await item.business(),began=Date.now(),start=Date.parse(business.now),clock=()=>new Date(start+Date.now()-began);
  const demo=demoBusiness(business),turns:AssistantTurn[]=[],conversationId=randomUUID();
  let units=0;
  const service=createAssistantService({model,areas:AREAS,kinds:kindsOf(AREAS),messaging:{status:()=>({email:'connected',sms:'connected'})},limits:{month:MONTH,day:MONTH},now:clock,
    records:memoryRecords(new Map([[TENANT,demo]]),AREAS,MONTH,clock),report:event=>{if(event.event==='assistant_turn_finished')units+=event.units;}});
  const proposals=async()=>(await service.proposals(OWNER,TENANT,{waiting:false,cursor:null})).proposals.sort((a,b)=>a.number-b.number);
  const world:World={
    business,turns,reply:()=>turns.at(-1)?.reply??'',activities:()=>turns.flatMap(turn=>turn.activities.map(activity=>activity.label)),proposals,
    async say(words,mode='act'){
      const turnId=randomUUID();
      await service.start(OWNER,TENANT,{conversationId,turnId,mode,input:words===null?{kind:'continue'}:{kind:'message',text:words}});
      await service.follow(OWNER,TENANT,turnId,()=>{},new AbortController().signal);
      const {turn}=await service.turn(OWNER,TENANT,turnId);
      turns.push(turn);
      if(turn.status!=='completed')throw new Error('The answer ended as '+turn.status+' ('+(turn.problem?.code??'')+').');
      return turn;
    },
    async approve(){
      const failed:string[]=[];
      for(;;){
        const next=(await proposals()).find(p=>p.status==='waiting'&&!p.waitingFor.length);
        if(!next)return failed;
        const {outcome,message}=await service.decide(OWNER,TENANT,{decision:'approve',proposalId:next.id,digest:next.digest});
        if(outcome==='applied')continue;
        failed.push('#'+next.number+' "'+next.title+'" was not applied: '+message);
        if(outcome==='blocked'||outcome==='busy')return failed;
      }
    },
  };
  let problems:string[];
  try{problems=(await item.run(world)).filter((problem):problem is string=>!!problem);}
  catch(error){problems=[error instanceof Error?error.message:String(error)];}
  await service.close();
  return {name:item.name,problems,units,turns};
}
