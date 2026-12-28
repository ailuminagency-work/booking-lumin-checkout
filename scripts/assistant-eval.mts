// npm run assistant:check                 one short question: is the key right, and does the model work?
// npm run assistant:eval [-- part of a name]   all conversations of apps/api/src/assistant-cases.ts
// Needs ANTHROPIC_API_KEY and BOOKING_LUMIN_ASSISTANT_MODEL. The answers cost money, and everything else is made up:
// no database, no customer, and nothing is stored or sent.
import {CASES} from '../apps/api/src/assistant-cases';
import {evaluate,type Result} from '../apps/api/src/assistant-eval';
import {createClaudeModel,type ModelEvent} from '../packages/assistant/src/index';

const {ANTHROPIC_API_KEY:apiKey,BOOKING_LUMIN_ASSISTANT_MODEL:name}=process.env,words=process.argv.slice(2).join(' ');
if(!apiKey||!name){console.error('Set ANTHROPIC_API_KEY and BOOKING_LUMIN_ASSISTANT_MODEL first.');process.exit(2);}
const check=words==='--check',cases=CASES.filter(item=>item.name.includes(check?'knows who comes tomorrow':words));
if(!cases.length){console.error('No conversation has "'+words+'" in its name. These exist:\n'+CASES.map(item=>'  '+item.name).join('\n'));process.exit(2);}
const failures:ModelEvent[]=[],model=createClaudeModel({apiKey,model:name,report:event=>failures.push(event)}),results:Result[]=[],open=[...cases];
// First what costs nothing: does the provider take the key, and can the model do what is needed?
await model.check!();
const [looked]=failures.splice(0);
if(model.trouble!()){console.error(model.trouble!()+(looked?.requestId?' (request '+looked.requestId+')':'')+' Nothing was asked, so nothing was paid.');process.exit(1);}
if(looked?.retires)console.log('The provider will take this model away on '+looked.retires.slice(0,10)+'.');
console.log(cases.length+(cases.length===1?' conversation':' conversations')+' with '+name);
// Four at a time, so that the limits of a new account are not reached.
await Promise.all(Array.from({length:4},async()=>{
  for(let item=open.shift();item;item=open.shift()){
    const result=await evaluate(model,item);
    results.push(result);
    console.log((result.problems.length?'FAILED  ':'ok      ')+item.name+'  ('+result.units+' units)');
    for(const problem of result.problems)console.log('          '+problem);
    if(result.problems.length)for(const turn of result.turns)console.log('          > '+(turn.request??'(Continue)')+'\n          < '+turn.reply.replace(/\n+/g,'\n            '));
  }
}));
const failed=results.filter(result=>result.problems.length).length,units=results.reduce((sum,result)=>sum+result.units,0);
for(const {status,type,requestId} of failures)
  console.log(status===null?'No usable answer from the provider: '+type+'.':'The provider answered '+status+' '+type+(requestId?' (request '+requestId+')':'')+'.');
console.log('\n'+(results.length-failed)+' of '+results.length+' as expected. '+units+' units: that many word pieces of input is what it costs.');
process.exit(failed?1:0);
