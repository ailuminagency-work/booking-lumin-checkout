import type {AssistantArea,AssistantMessagePreview,AssistantProposalKind,AssistantProposalStep,AssistantReceipt,AssistantRisk} from '@lumin/contracts';
import {ASSISTANT_LIMITS,AssistantProposalStep as StepSchema} from '@lumin/contracts';
import {mentions,replaceIds,same} from './changes';
import {kindOf,type Applied,type Kind,type Kinds,type Shown} from './kinds';
import {plannedView,realView,remembering,type BusinessView,type Known} from './state';
import {cleanResult} from './text';
import {CannotPropose,RefusedProposal,StaleProposal,type Json,type PlannedStep,type ProposalDraft,type StepDraft,type WaitingProposal,type WritePort} from './types';

/** A stored step: what is executed and the facts the owner's decision relies on. */
export interface StoredStep extends PlannedStep {facts:Json}
/** Everything the owner is shown. Covered by the digest together with the steps. */
export interface ProposalCard {
  area:AssistantArea;title:string;steps:AssistantProposalStep[];message:AssistantMessagePreview|null;
  consequences:string[];warnings:string[];risk:AssistantRisk;evidence:{readAt:string;items:string[]};
}
export interface PreparedProposal {
  card:ProposalCard;steps:StoredStep[];
  /** Temporary ids of what it will create. */
  creates:string[];
  /** Temporary ids it uses itself. Whatever creates them must be applied first. */
  needs:string[];
  /** Waiting proposals that only have to be decided first. */
  after:string[];
  expiresAt:string;
}

const DAY=86400000;
/** Never offer a decision about something that has passed. */
const latest=(draft:ProposalDraft,now:Date)=>{
  const limit=now.getTime()+7*DAY,asked=draft.expiresAt?Date.parse(draft.expiresAt):limit;
  return new Date(Math.min(limit,asked)).toISOString();
};

/**
 * Turns a tool's draft into a proposal: reads the facts each step relies on,
 * asks whether the server would refuse it, and generates the card from the
 * commands. Each step is checked against the business as the steps before it
 * will leave it. Throws CannotPropose with a reason the model can act on.
 */
export async function prepareProposal(draft:ProposalDraft,input:{
  real:BusinessView;waiting:readonly WaitingProposal[];kinds:Kinds;now:Date;newId:()=>string;
}):Promise<PreparedProposal>{
  const {kinds}=input,before=input.waiting.flatMap(proposal=>proposal.steps);
  if(!draft.steps.length||draft.steps.length>ASSISTANT_LIMITS.stepsPerProposal)
    throw new CannotPropose('One proposal can have 1 to '+ASSISTANT_LIMITS.stepsPerProposal+' steps. Split it.');
  if(!draft.consequences.length)throw new Error('PROPOSAL_WITHOUT_CONSEQUENCES');
  const steps:StoredStep[]=[],shown:AssistantProposalStep[]=[],creates:string[]=[],aside:string[]=[];
  let message:AssistantMessagePreview|null=null;
  for(const step of draft.steps){
    const kind=kindOf(kinds,step.kind),parsed=kind.command.safeParse(step.command);
    if(!parsed.success)throw new CannotPropose('Check these values: '+parsed.error.issues.slice(0,6).map(issue=>
      (issue.path.length?issue.path.map(String).join('.')+': ':'')+issue.message).join('; '));
    const command=cleanResult(parsed.data),view=plannedView(input.real,[...before,...steps],kinds);
    const refusal=await kind.refusal?.(view,command);
    if(refusal)throw new CannotPropose(refusal);
    const facts=await kind.facts(view,command),card=await kind.show(command,facts,view),id=step.id??input.newId();
    if(new Set(card.changes.map(change=>change.field)).size!==card.changes.length)throw new Error('AMBIGUOUS_CARD '+step.kind);
    steps.push({id,kind:step.kind,command,facts});
    if(kind.creates?.(command))(step.aside?aside:creates).push(id);
    shown.push(rowsOf(kind,card,shown));
    if(card.message){
      if(message)throw new Error('TWO_MESSAGES_IN_ONE_PROPOSAL');
      message=card.message;
    }
  }
  return {
    card:{area:draft.area,title:draft.title,steps:shown,message,consequences:[...draft.consequences],warnings:[...draft.warnings??[]],
      risk:draft.risk,evidence:{readAt:input.now.toISOString(),items:[...draft.evidence??[]]}},
    steps,creates:[...creates,...aside],...relations(steps,[...creates,...aside],input.waiting,kinds),expiresAt:latest(draft,input.now),
  };
}

/** One step the way the card shows it, below those that stand above it. */
function rowsOf(kind:Kind,card:Shown,above:readonly AssistantProposalStep[]):AssistantProposalStep{
  // Publishing what an earlier step saves shows the same rows. Once is enough. Two new things with one name are two things.
  const rows=card.target.id===null?[]:above.flatMap(other=>other.target.type===kind.object&&other.target.id===card.target.id&&other.target.name===card.target.name?other.changes:[]);
  return StepSchema.parse({kind:kind.kind,target:{type:kind.object,...card.target},changes:card.changes.filter(change=>!rows.some(row=>same(row,change)))});
}

function relations(steps:readonly StoredStep[],own:readonly string[],waiting:readonly WaitingProposal[],kinds:Kinds){
  const names=(list:readonly PlannedStep[],part:'writes'|'touches'|'reads')=>
    new Set(list.flatMap(step=>kindOf(kinds,step.kind)[part]?.(step.command)??[]));
  const meets=(a:ReadonlySet<string>,b:ReadonlySet<string>)=>[...a].some(name=>b.has(name));
  const promised=new Set(waiting.flatMap(proposal=>proposal.creates));
  const needs=mentions(steps.map(step=>[step.command,step.facts]),promised);
  own.forEach(id=>needs.delete(id));
  const writes=names(steps,'writes'),reads=names(steps,'reads');
  const after=waiting.filter(proposal=>{
    const earlier=names(proposal.steps,'writes');
    return proposal.creates.some(id=>needs.has(id))||meets(earlier,writes)||meets(earlier,reads)||
      meets(names(proposal.steps,'touches'),reads);
  }).map(proposal=>proposal.id);
  return {needs:[...needs],after};
}

/** A proposal of one conversation as the server stores it. */
export interface ProposalState {
  id:string;number:number;title:string;ref:string|null;createdAt:string;
  status:'waiting'|'applied'|'rejected'|'withdrawn'|'stale'|'failed'|'expired';
  steps:readonly StoredStep[];
  /** The steps as the owner sees them on the card. */
  shown:readonly AssistantProposalStep[];
  creates:readonly string[];needs:readonly string[];after:readonly string[];
  /** Real ids of what it created, by temporary id. */
  objects:Readonly<Record<string,string>>;
  problem:string|null;
}
export type Waiting=WaitingProposal&{steps:readonly StoredStep[];shown:readonly AssistantProposalStep[]};

/** Real ids of everything this conversation has created, by temporary id. */
export const createdObjects=(proposals:readonly ProposalState[])=>
  new Map(proposals.flatMap(proposal=>proposal.status==='applied'?Object.entries(proposal.objects):[]));

type Ordered=Pick<ProposalState,'id'|'number'|'ref'|'status'|'creates'|'needs'|'after'>;
/** Waiting proposals that have to be decided before this one. A corrected version takes the place of the one it replaced. */
export function blockersOf<T extends Ordered>(proposal:Ordered,all:readonly T[]):T[]{
  if(proposal.status!=='waiting')return [];
  const first=new Set(proposal.after),names=new Map(all.flatMap(other=>first.has(other.id)&&other.ref&&other.status==='withdrawn'?[[other.ref,other.number] as const]:[]));
  return all.filter(other=>other.id!==proposal.id&&other.status==='waiting'&&(first.has(other.id)||other.creates.some(id=>proposal.needs.includes(id))||
    other.ref!==null&&(names.get(other.ref)??Infinity)<other.number));
}
/** Every waiting proposal that was written on top of this one, directly or not. */
export function followersOf(id:string,proposals:readonly ProposalState[]):Set<string>{
  const found=new Set([id]);
  for(let size=0;size<found.size;){
    size=found.size;
    for(const proposal of proposals)if(blockersOf(proposal,proposals).some(first=>found.has(first.id)))found.add(proposal.id);
  }
  found.delete(id);
  return found;
}
/**
 * The waiting proposals that can still be applied, with the ids of things that
 * exist by now filled in, each after everything that has to be decided before
 * it. One that needs a rejected or outdated proposal is left out.
 */
export function waitingOf(proposals:readonly ProposalState[]):Waiting[]{
  const ids=createdObjects(proposals),known=new Set(ids.keys()),ready:Waiting[]=[];
  let open=proposals.filter(proposal=>proposal.status==='waiting').sort((a,b)=>a.number-b.number);
  for(let found=true;found;){
    found=false;
    const left=[...open];
    for(const proposal of open){
      if(proposal.needs.some(id=>!known.has(id))||blockersOf(proposal,proposals).some(first=>left.some(other=>other.id===first.id)))continue;
      found=true;
      left.splice(left.indexOf(proposal),1);
      proposal.creates.forEach(id=>known.add(id));
      ready.push({id:proposal.id,number:proposal.number,title:proposal.title,ref:proposal.ref,createdAt:proposal.createdAt,creates:proposal.creates,
        steps:proposal.steps.map(step=>({...step,command:replaceIds(step.command,ids),facts:replaceIds(step.facts,ids)})),shown:replaceIds(proposal.shown as unknown as Json,ids) as unknown as AssistantProposalStep[]});
    }
    open=left;
  }
  return ready;
}
/**
 * Which of these proposals no longer fit, now that the steps before them have changed. They would fail, or their card
 * says something else than what it would say now, such as the old name of a service.
 */
export async function outdatedAfter(before:readonly PlannedStep[],proposals:readonly Waiting[],real:BusinessView,kinds:Kinds):Promise<string[]>{
  const planned=[...before],outdated:string[]=[];
  for(const proposal of proposals){
    const steps:PlannedStep[]=[],rows:AssistantProposalStep[]=[];
    try{
      for(const step of proposal.steps){
        const kind=kindOf(kinds,step.kind),view=plannedView(real,[...planned,...steps],kinds);
        if(!same(await kind.facts(view,step.command),step.facts)||await kind.refusal?.(view,step.command))break;
        rows.push(rowsOf(kind,await kind.show(step.command,step.facts,view),rows));
        if(!same(rows.at(-1),proposal.shown[rows.length-1]))break;
        steps.push(step);
      }
    }catch(error){
      // What it is about does not exist any more.
      if(!(error instanceof CannotPropose)&&!(error as {code?:unknown}|null)?.code)throw error;
    }
    if(steps.length===proposal.steps.length)planned.push(...steps);else outdated.push(proposal.id);
  }
  return outdated;
}
/**
 * Waiting proposals that were written on top of this one and no longer fit when it is not applied. Those that use
 * something it would have created are not among them, see `dependentsOf`. `proposals` are as they were while it waited.
 */
export async function unfitWithout(id:string,proposals:readonly ProposalState[],real:BusinessView,kinds:Kinds):Promise<string[]>{
  const lost=dependentsOf(proposals.find(proposal=>proposal.id===id)?.creates??[],proposals),later=followersOf(id,proposals);
  if([...later].every(other=>lost.has(other)))return [];
  const open=waitingOf(proposals.filter(proposal=>proposal.id!==id&&!lost.has(proposal.id)));
  return outdatedAfter(open.filter(proposal=>!later.has(proposal.id)).flatMap(proposal=>proposal.steps),open.filter(proposal=>later.has(proposal.id)),real,kinds);
}
/**
 * Waiting messages that would say something untrue once this is applied, such as "see you on Friday" about a visit
 * that it cancels. Other proposals about the same thing have an order.
 */
export async function untrueMessages(prepared:PreparedProposal,waiting:readonly Waiting[],real:BusinessView,kinds:Kinds):Promise<number[]>{
  const isMessage=(proposal:Waiting)=>proposal.steps.some(step=>step.kind==='messages.send'),untrue:number[]=[];
  const others=waiting.filter(proposal=>!isMessage(proposal)).flatMap(proposal=>proposal.steps);
  for(const message of waiting.filter(isMessage)){
    if(prepared.after.includes(message.id)||!(await outdatedAfter([...others,...prepared.steps],[message],real,kinds)).length)continue;
    if(!(await outdatedAfter(others,[message],real,kinds)).length)untrue.push(message.number);
  }
  return untrue;
}
/** What the owner calls something new, with the plate of a car. */
function calledIn(command:Json):string{
  const {value,...own}=command as {value?:{name?:string;vehicle?:{plate?:string}|null};name?:string;title?:string;label?:string};
  return [value?.name??own.name??own.title??own.label,value?.vehicle?.plate].filter(Boolean).join(' ').toLowerCase();
}
/**
 * The temporary ids of an earlier version for the same things in its correction: those with the same name. What is left
 * can only have been renamed while there are as many as before. Everything else is new, and what was built on the old one goes.
 */
export function sameThings<T extends StepDraft>(old:Waiting,steps:readonly T[],kinds:Kinds):Map<T,string>{
  const ids=new Map<T,string>(),left=old.steps.filter(step=>old.creates.includes(step.id)),made=steps.filter(step=>kinds.get(step.kind)?.creates?.(step.command));
  for(const step of made){
    const at=left.findIndex(earlier=>earlier.kind===step.kind&&calledIn(earlier.command)===calledIn(step.command));
    if(at>=0)ids.set(step,left.splice(at,1)[0]!.id);
  }
  for(const kind of new Set(made.map(step=>step.kind))){
    const before=left.filter(step=>step.kind===kind),now=made.filter(step=>step.kind===kind&&!ids.has(step));
    if(before.length===now.length)now.forEach((step,index)=>ids.set(step,before[index]!.id));
  }
  return ids;
}
/** Every waiting proposal that cannot be applied once `lost` will never exist. */
export function dependentsOf(lost:Iterable<string>,proposals:readonly Pick<ProposalState,'id'|'status'|'creates'|'needs'>[]):Set<string>{
  const gone=new Set(lost),result=new Set<string>();
  for(let found=true;found;){
    found=false;
    for(const proposal of proposals){
      if(proposal.status!=='waiting'||result.has(proposal.id)||!proposal.needs.some(id=>gone.has(id)))continue;
      found=true;
      result.add(proposal.id);
      proposal.creates.forEach(id=>gone.add(id));
    }
  }
  return result;
}
/**
 * What the assistant's own names stand for: `ref:catamaran` is what the proposal
 * with that name creates, `ref:cars.3` the third thing it creates.
 */
export function references(proposals:readonly ProposalState[]):Map<string,string>{
  const ids=createdObjects(proposals),names=new Map<string,string>();
  for(const proposal of [...proposals].sort((a,b)=>a.number-b.number)){
    if(!proposal.ref||proposal.status!=='waiting'&&proposal.status!=='applied')continue;
    proposal.creates.forEach((id,index)=>{
      if(!index)names.set('ref:'+proposal.ref,ids.get(id)??id);
      names.set('ref:'+proposal.ref+'.'+(index+1),ids.get(id)??id);
    });
  }
  return names;
}

/** Whether a new draft says exactly the same as one that already waits. "Yes, do it" must not create the boat twice. */
export function alreadyWaiting(prepared:PreparedProposal,waiting:readonly Waiting[]):number|null{
  const words=(steps:readonly StoredStep[])=>{
    // Temporary ids differ every time, so they are replaced by their position.
    const ids=new Map(steps.map((step,index)=>[step.id,'step '+index]));
    return steps.map(step=>[step.kind,replaceIds(step.command,ids),replaceIds(step.facts,ids)]);
  };
  return waiting.find(proposal=>same(words(proposal.steps),words(prepared.steps)))?.number??null;
}

export interface AppliedProposal {
  receipt:Omit<AssistantReceipt,'at'>;
  /** Real ids by temporary id. */
  objects:Record<string,string>;
}
/** A checkout holds what this step needs. Nothing is wrong with the proposal. */
export class BusyBusiness extends Error {
  constructor(){super('CHECKOUT_RUNNING');this.name='BusyBusiness';}
}
/**
 * Applies an approved proposal, step by step, inside one transaction that the
 * caller owns. Before each step the facts are read again and must be exactly
 * what the owner was shown. Any throw means that nothing may be kept.
 */
export async function applyProposal(port:WritePort,steps:readonly StoredStep[],created:ReadonlyMap<string,string>,kinds:Kinds,
  checkoutRunning:(serviceId:string|null,resourceId:string|null)=>Promise<boolean>):Promise<AppliedProposal>{
  const ids=new Map(created),objects:Record<string,string>={};
  const receipt:Omit<AssistantReceipt,'at'>={lines:[],objects:[],nextSteps:[]};
  let known:Known=new Map();
  for(const step of steps){
    const kind=kindOf(kinds,step.kind),command=kind.command.parse(replaceIds(step.command,ids)),facts=replaceIds(step.facts,ids);
    const view=realView(port,known),change=remembering(port);
    if(!same(await kind.facts(view,command),facts))throw new StaleProposal(OUTDATED[step.kind]??'This has changed since the proposal was written.');
    let applied:Applied|null=await kind.already?.(view,command)??null;
    if(!applied){
      const refusal=await kind.refusal?.(view,command);
      if(refusal)throw new RefusedProposal(refusal);
      try{applied=await kind.apply({port:change.port,view,command,key:step.id});}
      catch(error){
        const held=kind.contended?.(command);
        if(held&&(error as {code?:string})?.code==='CONFLICT'&&await checkoutRunning(held.serviceId,held.resourceId))throw new BusyBusiness();
        throw error;
      }
      known=change.after()??known;
    }
    if(!applied.lines.length)throw new Error('EMPTY_RECEIPT '+step.kind);
    if(applied.object&&!receipt.objects.some(object=>object.type===applied.object!.type&&object.id===applied.object!.id))receipt.objects.push(applied.object);
    if(kind.creates?.(command)){
      const real=applied.created??applied.object?.id;
      if(!real)throw new Error('NOTHING_CREATED '+step.kind);
      ids.set(step.id,real);objects[step.id]=real;
    }
    // What holds for two steps is said once, for example what support has to do for the address of both.
    receipt.lines.push(...applied.lines.filter(line=>!receipt.lines.includes(line)));
    if(applied.nextStep)receipt.nextSteps.push(applied.nextStep);
  }
  return {receipt,objects};
}
const OUTDATED:Partial<Record<AssistantProposalKind,string>>={
  'bookings.action':'This booking has changed since the proposal was written.',
  'leads.action':'This enquiry has changed since the proposal was written.',
  'journey.publish':'The booking form was edited after the proposal was written. Review it again before publishing.',
  'messages.send':'The booking, the enquiry or the business details in this message have changed since it was written.',
  'messages.automatic':'The automatic messages, or the business details in them, have changed since the proposal was written.',
};
