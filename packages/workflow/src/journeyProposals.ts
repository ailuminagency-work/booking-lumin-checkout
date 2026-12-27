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
const suggestion=z.strictObject({
  requestId:z.guid(),serviceId:z.guid(),revision:z.number().int().nonnegative(),
  layouts:z.array(z.enum(['single','guided','compact'])).min(1).max(3),
});

function options(text:string,scope:ArrangementScope,base?:JourneyArrangement){
  const input=text.trim().toLowerCase();
  if(!input||input.length>800||/[<>{}]/.test(input))throw Error('Describe the booking steps in plain text, up to 800 characters.');
  const {steps}=scope.document;
  const hasExtras=steps.some(s=>s.kind==='addons'&&!s.required);
  const hide=/\b(no|without|hide|remove|exclude|skip|omit|drop|don’t want|don't want) (optional |the |any )?(add[ -]?ons?|extras?|upgrades?)\b/.test(input);
  const include=!hide&&/\b(with|include|add|show|offer|keep|restore) (optional |the |an? |service )*(add[ -]?ons?|extras?|upgrades?)\b/.test(input);
  const single=/\b(one|single|1)[ -](card|screen|page|step|form)\b|all[ -]in[ -]one|everything together/.test(input);
  const guided=/\bguided\b|step[ -]by[ -]step|multiple (steps|screens)|multi[ -]?step/.test(input);
  const compact=/\b(two|2) (parts?|steps?|screens?)\b|compact/.test(input);
  const checkout=/\b(split|separate) (the )?(checkout|payment)|(?:checkout|payment).{0,20}(own|separate) (step|screen)/.test(input);
  const separate=/\b(split|separate) (the |custom )*questions/.test(input);
  const together=/\b(combine|group|merge|keep|put) (the |custom )*questions (with|and|in|together)/.test(input);
  if(/pre[ -]?select|website|external|skip (the )?(package|service)/.test(input))
    throw Error('This journey has no verified website selection. Keep the service in the booking flow.');
  if(/(calendar|dates?|time|schedule|payment|checkout|contact|details|questions?|add[ -]?ons?) (goes? |comes? |at the )?(first|before|up front)|start (with|at) (the )?(calendar|date|time|payment|contact)|reorder|\bmove\b/.test(input))
    throw Error('The service fixes the order of required steps. Use the map to move custom questions and notes before review.');
  if(/\b(inquiry|enquiry|lead|discount|coupon|promotion|deposit|tax|price|charge|refund|publish|confirm now|bypass|waiver|ignore|guarantee|free|pay later|pay offline|no online|quote request|pay on|pay in person|cash)\b/.test(input)
    ||/\b(skip|remove|hide|omit|disable|drop|without|exclude|no)\b(?! (optional |the |any )?(add[ -]?ons?|extras?|upgrades?)\b)/.test(input))
    throw Error('This tool only groups existing components. Prices, outcomes and required steps stay under the service rules.');
  if(include&&!hasExtras)throw Error('This service has no optional add-ons in its journey. Configure them in Services first.');
  if((separate||together)&&!steps.some(s=>s.kind==='question'||s.kind==='note'))
    throw Error('There are no custom questions or notes to group. Add them in the map. Service questions stay with selection.');
  if(Number(single)+Number(guided)+Number(compact)>1||single&&(checkout||separate)||separate&&together)
    throw Error('Choose one layout for this request, or ask to compare arrangements.');
  const compare=/\b(compare|alternatives|suggest|options|arrangements|recommend|simplify)\b/.test(input);
  if(!single&&!guided&&!compact&&!checkout&&!hide&&!include&&!separate&&!together&&!compare)
    throw Error('Would you like one card, guided steps or a comparison? You can also ask to hide optional add-ons.');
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

// A provider may rank eligible groupings only. The entire patch is constructed
// here from trusted instances. No provider gets a save or publication callback.
export function arrangementRequest(scope:ArrangementScope,text:string,previous=scope.document.arrangement){
  const doc=JourneyDocument.safeParse(scope.document);
  if(!doc.success)throw Error('Check labels and conditions in the journey map before arranging.');
  const [issue]=journeyStructureIssues(scope.service,doc.data);
  if(issue)throw Error(issue);
  const key=stamp(scope);
  const choices=options(text,scope,previous);
  const {serviceId,steps}=doc.data;
  const context={requestId:crypto.randomUUID(),serviceId,revision:scope.revision,
    components:steps.map(({id,kind,required})=>({id,kind,required})),layouts:choices.map(a=>a.layout)};
  function resolve(value:unknown,current:ArrangementScope){
    if(stamp(current)!==key)throw Error('The service or draft changed. Ask again to compare the current steps.');
    const result=suggestion.safeParse(value);
    if(!result.success||result.data.requestId!==context.requestId||result.data.serviceId!==serviceId||
       result.data.revision!==scope.revision||new Set(result.data.layouts).size!==result.data.layouts.length)
      throw Error('Could not verify the suggestions. Try again or edit the map manually.');
    const seen=new Set<string>();
    return result.data.layouts.flatMap(layout=>{
      const arrangement=choices.find(c=>c.layout===layout);
      if(!arrangement)throw Error('This layout conflicts with the requested grouping.');
      const candidate={...current.document,arrangement};
      const groups=journeyScreens(steps,arrangement);
      const signature=JSON.stringify(groups.map(group=>group.map(step=>step.id)));
      if(seen.has(signature))return [];
      seen.add(signature);
      return [{document:candidate,groups,unchanged:!!current.document.arrangement&&
        signature===JSON.stringify(journeyScreens(steps,current.document.arrangement).map(g=>g.map(s=>s.id)))}];
    });
  }
  return {context,resolve,local:{requestId:context.requestId,serviceId,revision:scope.revision,layouts:[...context.layouts]}};
}
