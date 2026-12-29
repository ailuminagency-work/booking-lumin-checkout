import {z} from 'zod';
import type {InventoryService} from '@lumin/contracts';
import {JourneyDocument, JourneyArrangement, journeyScreens, journeyStructureIssues} from './ownerJourney';

export const arrangementNames={single:'All in one card',guided:'Guided steps',compact:'Compact steps'} as const;
export type ArrangementScope={
  service:InventoryService; document:JourneyDocument; revision:number;
  // Local comparison only. Never expose tenant identifiers, labels or answers to a provider.
  tenant:string; inventoryRevision:number; calendarRevision:number;
};
const stamp=(s:ArrangementScope)=>JSON.stringify([s.tenant,s.revision,s.inventoryRevision,s.calendarRevision,s.service,s.document]);
const about={requestId:z.guid(),serviceId:z.guid(),revision:z.number().int().nonnegative()};
const suggestion=z.strictObject({...about,layouts:z.array(z.enum(['single','guided','compact'])).min(1).max(3)});
export const maxArrangementText=800;

/** The page asks the assistant of the business: the owner's words and the draft as it is in the editor, saved or not. */
export const ArrangementQuestion=z.strictObject({...about,inventoryRevision:z.number().int().nonnegative(),
  text:z.string().trim().min(1).max(maxArrangementText),document:JourneyDocument,current:JourneyArrangement.optional()});
export type ArrangementQuestion=z.infer<typeof ArrangementQuestion>;
/** What it has chosen among the eligible groupings, best first, and why. None when no grouping can do what the owner asks for. */
export const ArrangementAnswer=z.strictObject({...about,arrangements:z.array(JourneyArrangement).max(3),answer:z.string().max(400)});
export type ArrangementAnswer=z.infer<typeof ArrangementAnswer>;

/**
 * What the fixed patterns say to the owner's words. A rule of the service holds
 * however a request is worded. Without a rule they were only not understood.
 */
export class ArrangementReply extends Error {
  constructor(message:string,readonly rule:boolean){super(message);this.name='ArrangementReply';}
}
const rule=(message:string)=>new ArrangementReply(message,true),unclear=(message:string)=>new ArrangementReply(message,false);

const screensOf=(steps:JourneyDocument['steps'],arrangement:JourneyArrangement)=>
  JSON.stringify(journeyScreens(steps,arrangement).map(group=>group.map(step=>step.id)));
/** Every way to group these steps, each set of screens once. What a customer has to do is the same in all of them. */
export function eligibleArrangements({steps}:Pick<JourneyDocument,'steps'>):JourneyArrangement[]{
  const extras=steps.some(s=>s.kind==='addons'&&!s.required),own=steps.some(s=>s.kind==='question'||s.kind==='note');
  const seen=new Set<string>(),choice=[false,true];
  return (['single','guided','compact'] as const).flatMap(layout=>choice.flatMap(hideAddons=>choice.flatMap(splitCheckout=>choice.flatMap(separateQuestions=>{
    if(hideAddons&&!extras||separateQuestions&&!own||layout==='single'&&(splitCheckout||separateQuestions))return [];
    const arrangement=JourneyArrangement.parse({layout,...(hideAddons?{hideAddons}:{}),...(splitCheckout?{splitCheckout}:{}),...(separateQuestions?{separateQuestions}:{})});
    const screens=screensOf(steps,arrangement);
    if(seen.has(screens))return [];
    seen.add(screens);
    return [arrangement];
  }))));
}
/** Whether a customer sees the same screens with both. */
export const sameScreens=({steps}:Pick<JourneyDocument,'steps'>,a:JourneyArrangement,b:JourneyArrangement)=>screensOf(steps,a)===screensOf(steps,b);

/** The draft and the words before anybody reads them. Throws when one of them cannot be used at all. */
export function checkedArrangement(service:InventoryService,document:JourneyDocument,text:string):{steps:JourneyDocument['steps'];input:string}{
  const doc=JourneyDocument.safeParse(document);
  if(!doc.success)throw Error('Check labels and conditions in the journey map before arranging.');
  if(doc.data.inquiryOnly)throw Error('This form only collects quote requests. Switch it back to bookings before arranging its steps.');
  const [issue]=journeyStructureIssues(service,doc.data);
  if(issue)throw Error(issue);
  const input=text.trim().toLowerCase();
  if(!input||input.length>maxArrangementText||/[<>{}]/.test(input))throw Error('Describe the booking steps in plain text, up to 800 characters.');
  return {steps:doc.data.steps,input};
}

/** Shared by the map and assistant. A request may start with a choice only
 * when it is the first real input of this offering's validated path. */
export function arrangementOptions(service:InventoryService,document:JourneyDocument,text:string,base=document.arrangement){
  const {steps,input}=checkedArrangement(service,document,text);
  const hasExtras=steps.some(s=>s.kind==='addons'&&!s.required);
  const hide=/\b(no|without|hide|remove|exclude|skip|omit|drop|don’t want|don't want) (optional |the |any )?(add[ -]?ons?|extras?|upgrades?)\b/.test(input);
  const include=!hide&&/\b(with|include|add|show|offer|keep|restore) (optional |the |an? |service )*(add[ -]?ons?|extras?|upgrades?)\b/.test(input);
  const dateFirst=/\b(calendar|dates?|date and time|date & time|availability|schedule)[ -](goes? |comes? |at the )?(first|up front)\b|\bstart (with|at) (the |a )?(calendar|date|availability)\b/.test(input);
  const packageFirst=/\bpackages?[ -](goes? |comes? |at the )?(first|up front)\b|\bstart (with|at) (the |a )?package\b/.test(input);
  const single=/\b(one|single|1)[ -](card|screen|page|step|form)\b|all[ -]in[ -]one|everything together/.test(input);
  const compact=/\b(two|2) (parts?|steps?|screens?)\b|compact/.test(input);
  const guided=/\bguided\b|step[ -]by[ -]step|multiple (steps|screens)|multi[ -]?step/.test(input)
    ||(!single&&!compact&&(dateFirst||packageFirst||/\bsimple (booking|journey|flow)\b/.test(input)));
  const checkout=/\b(split|separate) (the )?(checkout|payment)|(?:checkout|payment).{0,20}(own|separate) (step|screen)/.test(input);
  const separate=/\b(split|separate) (the |custom )*questions/.test(input);
  const together=/\b(combine|group|merge|keep|put) (the |custom )*questions (with|and|in|together)/.test(input);
  if(/pre[ -]?select|website|external|skip (the )?(package|service)/.test(input))
    throw rule('This journey has no verified website selection. Keep the service in the booking flow.');
  if(/\b(inquiry|enquiry|lead|quote request)\b/.test(input))
    throw rule('This booking journey requires a reservation and checkout. An inquiry alone cannot confirm a booking.');
  const first=steps.find(s=>s.kind!=='service'&&!(s.kind==='addons'&&!s.required&&(hide||(!include&&base?.hideAddons))));
  if(dateFirst&&first?.kind!=='date'&&first?.kind!=='availability')
    throw rule('This service needs a selection before scheduling. Keep it first or edit the offering in Services.');
  if(packageFirst&&first?.kind!=='package')throw rule('This service has no opening package choice. Select a package service in Services first.');
  if(/\b(payment|checkout|contact|details|questions?|add[ -]?ons?)[ -](goes? |comes? |at the )?(first|before|up front)|\b(calendar|dates?|time|schedule|package) before\b|start (with|at) (the )?(time|payment|contact)|reorder|\bmove\b/.test(input)
    ||(!dateFirst&&/\btime[ -](goes? |comes? |at the )?(first|up front)\b/.test(input)))
    throw rule('The service fixes the order of required steps. Use the map to move custom questions and notes before review.');
  if(/\b(discount|coupon|promotion|deposit|tax|price|charge|refund|publish|confirm now|bypass|waiver|ignore|guarantee|free|pay later|pay offline|no online|pay on|pay in person|cash)\b/.test(input)
    ||/\b(skip|remove|hide|omit|disable|drop|without|exclude|no)\b(?! (optional |the |any )?(add[ -]?ons?|extras?|upgrades?)\b)/.test(input))
    throw rule('This tool only groups existing components. Prices, outcomes and required steps stay under the service rules.');
  if(include&&!hasExtras)throw rule('This service has no optional add-ons in its journey. Configure them in Services first.');
  if((separate||together)&&!steps.some(s=>s.kind==='question'||s.kind==='note'))
    throw rule('There are no custom questions or notes to group. Add them in the map. Service questions stay with selection.');
  if(Number(single)+Number(guided)+Number(compact)>1||single&&(checkout||separate)||separate&&together)
    throw unclear('Choose one layout for this request, or ask to compare arrangements.');
  const compare=/\b(compare|alternatives|suggest|options|arrangements|recommend|simplify)\b/.test(input);
  if(!single&&!guided&&!compact&&!checkout&&!hide&&!include&&!separate&&!together&&!compare)
    throw unclear('Would you like one card, guided steps or a comparison? You can also ask to hide optional add-ons.');
  const chosen=single?'single':guided?'guided':compact?'compact':undefined;
  const preferred=chosen??(compare?undefined:base?.layout);
  const splitCheckout=checkout||(!chosen&&base?.splitCheckout);
  const separateQuestions=separate||(!together&&!single&&base?.separateQuestions);
  const layouts:JourneyArrangement['layout'][]=preferred&&!(preferred==='single'&&(splitCheckout||separateQuestions))?
    [preferred]:splitCheckout||separateQuestions?['guided','compact']:['single','guided','compact'];
  return layouts.map(layout=>JourneyArrangement.parse({
    layout,...(hasExtras&&(hide||(!include&&base?.hideAddons))?{hideAddons:true}:{}),
    ...(splitCheckout?{splitCheckout:true}:{}),...(separateQuestions?{separateQuestions:true}:{}),
  }));
}

function candidates(document:JourneyDocument,arrangements:readonly JourneyArrangement[]){
  const {steps}=document,seen=new Set<string>();
  return arrangements.flatMap(arrangement=>{
    const signature=screensOf(steps,arrangement);
    if(seen.has(signature))return [];
    seen.add(signature);
    return [{document:{...document,arrangement},groups:journeyScreens(steps,arrangement),
      unchanged:!!document.arrangement&&signature===screensOf(steps,document.arrangement)}];
  });
}
const outdated=()=>Error('The service or draft changed. Ask again to compare the current steps.');
const unverified=()=>Error('Could not verify the suggestions. Try again or edit the map manually.');

// A provider may rank eligible groupings only. The entire patch is constructed
// here from trusted instances. No provider gets a save or publication callback.
export function arrangementRequest(scope:ArrangementScope,text:string,previous=scope.document.arrangement){
  const choices=arrangementOptions(scope.service,scope.document,text,previous);
  const key=stamp(scope);
  const {serviceId,steps}=scope.document;
  const context={requestId:crypto.randomUUID(),serviceId,revision:scope.revision,
    components:steps.map(({id,kind,required})=>({id,kind,required})),layouts:choices.map(a=>a.layout)};
  function resolve(value:unknown,current:ArrangementScope){
    if(stamp(current)!==key)throw outdated();
    const result=suggestion.safeParse(value);
    if(!result.success||result.data.requestId!==context.requestId||result.data.serviceId!==serviceId||
       result.data.revision!==scope.revision||new Set(result.data.layouts).size!==result.data.layouts.length)throw unverified();
    return candidates(current.document,result.data.layouts.map(layout=>{
      const arrangement=choices.find(c=>c.layout===layout);
      if(!arrangement)throw Error('This layout conflicts with the requested grouping.');
      return arrangement;
    }));
  }
  return {context,resolve,local:{requestId:context.requestId,serviceId,revision:scope.revision,layouts:[...context.layouts]}};
}

/**
 * The same with the assistant of the business, which reads the words itself.
 * It chooses among the eligible groupings of this very draft, and what comes
 * back is checked again here. `rule` is what the service does not allow in
 * these words, whatever the assistant makes of them.
 */
export function assistedArrangement(scope:ArrangementScope,text:string,previous=scope.document.arrangement){
  checkedArrangement(scope.service,scope.document,text);
  let fixed:ReturnType<typeof arrangementRequest>|null=null,rule:string|null=null;
  try{fixed=arrangementRequest(scope,text,previous);}
  catch(error){
    if(!(error instanceof ArrangementReply))throw error;
    if(error.rule)rule=error.message;
  }
  const key=stamp(scope),{serviceId}=scope.document;
  const question:ArrangementQuestion={requestId:fixed?.context.requestId??crypto.randomUUID(),serviceId,revision:scope.revision,
    inventoryRevision:scope.inventoryRevision,text:text.trim(),document:scope.document,...(previous?{current:previous}:{})};
  function resolve(value:unknown,current:ArrangementScope){
    if(stamp(current)!==key)throw outdated();
    const result=ArrangementAnswer.safeParse(value);
    // A plain ranking of layouts is enough where the fixed patterns have understood the words.
    if(!result.success&&fixed)return fixed.resolve(value,current);
    if(!result.success||result.data.requestId!==question.requestId||result.data.serviceId!==serviceId||result.data.revision!==scope.revision)throw unverified();
    const eligible=eligibleArrangements(current.document);
    const chosen=result.data.arrangements.map(arrangement=>eligible.find(option=>sameScreens(current.document,option,arrangement)));
    if(chosen.includes(undefined)||new Set(chosen).size!==chosen.length)throw unverified();
    return candidates(current.document,chosen as JourneyArrangement[]);
  }
  return {question,resolve,rule};
}
