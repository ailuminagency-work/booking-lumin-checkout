// npm run assistant:demo, or with another port: PORT=8788 npm run assistant:demo
// The assistant for building a front end: no database, nothing stored, nothing sent.
// With ANTHROPIC_API_KEY and BOOKING_LUMIN_ASSISTANT_MODEL the answers come from the real AI, otherwise from a script.
import {createAssistantDemo} from '../apps/api/src/assistant-demo-server';
import {createClaudeModel} from '../packages/assistant/src/index';

const {ANTHROPIC_API_KEY:apiKey,BOOKING_LUMIN_ASSISTANT_MODEL:name,ASSISTANT_DEMO_ORIGIN:origin}=process.env,port=Number(process.env.PORT??8787);
if(!apiKey!==!name)throw new Error('Real answers need both ANTHROPIC_API_KEY and BOOKING_LUMIN_ASSISTANT_MODEL.');
const demo=await createAssistantDemo({
  ...(apiKey&&name?{model:createClaudeModel({apiKey,model:name,report:event=>console.log(JSON.stringify(event))})}:{}),
  ...(origin?{origins:[origin]}:{}),report:event=>console.log(JSON.stringify(event)),
});
demo.server.once('error',(error:NodeJS.ErrnoException)=>{
  console.error(error.code==='EADDRINUSE'?'Port '+port+' is taken. Choose another one: PORT='+(port+1)+' npm run assistant:demo':error.message);
  process.exit(1);
});
demo.server.listen(port,'127.0.0.1',()=>{
  console.log('\nThe assistant answers '+(apiKey?'with '+name:'by a script')+' on http://localhost:'+port+'. This address lists the token, the origins and what you can ask.\n');
  for(const business of demo.businesses)console.log('  '+business.tenantId+'  '+business.name+' ('+business.state+')');
  console.log('\nStop with Ctrl+C. Everything you did is gone then.');
});
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void demo.close().then(()=>process.exit(0));});
