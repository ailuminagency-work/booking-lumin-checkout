import {z} from 'zod';
import type {AreaModule} from '../kinds';
import {blockersOf} from '../plan';
import {defineTool} from '../types';

/** The assistant's own proposals: what became of them, and taking one back. */
export const general:AreaModule={
  kinds:[],
  tools:[
    defineTool({
      name:'get_proposals',area:'notes',access:'read',available:()=>true,
      description:'Lists your proposals in this conversation: which wait, which were applied or rejected, and why one was refused or became outdated. '+
        'Use it when the owner asks about a proposal, before you repeat one, and when you need the id of something you proposed earlier.',
      input:z.strictObject({numbers:z.array(z.number().int().min(1)).max(20).optional().describe('Only these numbers. Leave out for the latest 30.')}),
      label:()=>'Checking the proposals',
      async run(input,{proposals,waiting}){
        const chosen=input.numbers?proposals.filter(p=>input.numbers!.includes(p.number)):proposals.slice(-30);
        return {kind:'result',data:{proposals:chosen.map(p=>({p,first:blockersOf(p,proposals).map(other=>other.number)})).map(({p,first})=>({
          number:p.number,title:p.title,...(p.ref?{ref:p.ref}:{}),
          status:p.status==='waiting'?waiting.some(w=>w.id===p.id)?'waiting for the owner':'waiting for something that no longer exists':p.status,
          ...(first.length?{decidedAfter:first}:{}),...(p.problem?{reason:p.problem}:{}),...(p.status==='waiting'&&p.creates.length?{temporaryIds:p.creates.map((id,index)=>p.ref?'ref:'+p.ref+(index?'.'+(index+1):''):id)}:{}),
          ...(Object.keys(p.objects).length?{createdIds:Object.values(p.objects)}:{}),
        })),...(input.numbers||proposals.length<=30?{}:{earlier:proposals.length-30})}};
      },
    }),
    defineTool({
      name:'withdraw_proposal',area:'notes',access:'propose',available:()=>true,
      description:'Takes back one of your own proposals that is still waiting, when it is wrong or the owner no longer wants it. Proposals that need it are taken back too. '+
        'To correct a proposal, propose it again with the same ref instead. This cannot undo anything that was already applied.',
      input:z.strictObject({number:z.number().int().min(1).describe('The number of the proposal, e.g. 3 for #3.')}),
      label:()=>'Taking back a proposal',
      run:async input=>({kind:'withdraw',number:input.number}),
    }),
  ],
};
