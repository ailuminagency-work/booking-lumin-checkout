import {z} from 'zod';
import {CannotPropose,type ToolContext} from './types';

/** Shared shapes of look-up answers. */

/** Waiting proposals with a step of these kinds (`inventory.`, `calendar.block`), so that the model does not draft the same thing twice. */
export function waitingFor(context:Pick<ToolContext,'waiting'>,...kinds:string[]):{waitingForApproval?:{number:number;title:string}[]}{
  const found=context.waiting.filter(proposal=>proposal.steps.some(step=>kinds.some(kind=>step.kind.startsWith(kind))));
  return found.length?{waitingForApproval:found.map(({number,title})=>({number,title}))}:{};
}

export const CURSOR=z.string().regex(/^\d{1,6}$/).optional().describe('The `next` value of the previous answer, to read on.');
/** One answer's worth of rows, cut at a whole row so that nothing is ever half told. */
export function pageOf<T>(rows:readonly T[],options:{cursor?:string|undefined;size?:number;characters?:number}={}):{rows:T[];shown:number;total:number;next?:string}{
  const start=Number(options.cursor??0),size=options.size??25,budget=options.characters??18000,page:T[]=[];
  if(start>0&&start>=rows.length)throw new CannotPropose('There is nothing after that. Start again without a cursor.');
  for(let used=0;start+page.length<rows.length&&page.length<size;){
    const row=rows[start+page.length]!;
    used+=JSON.stringify(row).length+1;
    if(page.length&&used>budget)break;
    page.push(row);
  }
  const next=start+page.length;
  return {rows:page,shown:page.length,total:rows.length,...(next<rows.length?{next:String(next)}:{})};
}
