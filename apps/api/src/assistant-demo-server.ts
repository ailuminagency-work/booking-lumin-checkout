import {createServer,type Server} from 'node:http';
import {AREAS,createSimulatedModel,DEMO_QUESTIONS,kindsOf,type AssistantModel} from '@lumin/assistant';
import {BUSINESS_TYPES,newBusiness,sampleBusiness} from '@lumin/assistant/src/testing/samples';
import type {BusinessType} from '@lumin/contracts';
import {demoBusiness,memoryRecords,type DemoBusiness} from './assistant-demo';
import {createAssistantService,type AssistantReport} from './assistant-service';
import {createFlowHttpServer} from './http';
import type {FlowRepository} from './repository';

/**
 * The assistant for a front end that is being built: the real routes, engine,
 * tools, cards and approvals on made-up businesses. Nothing is stored or sent.
 * docs/ASSISTANT_FRONTEND.md describes it.
 */
export const DEMO_TOKEN='booking-lumin-demo';
const OWNER='c0000000-0000-4000-8000-000000000001',MONTH=5000000;
/** Where front ends usually run while they are being built. */
export const DEMO_ORIGINS=[3000,3001,4173,4200,5173,5174,8080].flatMap(port=>['http://localhost:'+port,'http://127.0.0.1:'+port]);
const tenantOf=(index:number,fresh:boolean)=>'d0000000-0000-4000-8000-0000000000'+(fresh?2:1)+(index+1);

export async function createAssistantDemo(options:{model?:AssistantModel;origins?:readonly string[];report?:(event:AssistantReport)=>void;
  /** For the limits per minute. */
  clock?:()=>number}={}){
  const model=options.model??createSimulatedModel(),origins=[...DEMO_ORIGINS,...options.origins??[]],businesses=new Map<string,DemoBusiness>();
  const list:{tenantId:string;name:string;type:BusinessType;state:string}[]=[];
  for(const fresh of [false,true])for(const [index,type] of BUSINESS_TYPES.entries()){
    const time=new Date().toISOString(),business=fresh?newBusiness(type,time):await sampleBusiness(type,time),tenantId=tenantOf(index,fresh);
    business.connection='simulated';
    businesses.set(tenantId,demoBusiness(business));
    list.push({tenantId,name:business.state.settings.name,type,state:fresh?'just signed up':'in business'});
  }
  const {connection}=[...businesses.values()][0]!.business;
  const service=createAssistantService({model,areas:AREAS,kinds:kindsOf(AREAS),messaging:{status:()=>({email:connection,sms:connection})},limits:{month:MONTH,day:MONTH*100},
    records:memoryRecords(businesses,AREAS,MONTH),...(options.report?{report:options.report}:{})});
  const flow=createFlowHttpServer({repository:{call:async()=>{throw new Error('NOT_IN_THE_DEMO');}} as unknown as FlowRepository,assistant:service,
    ownerOrigins:origins,customerOrigins:['https://checkout.invalid'],authenticateOwner:async token=>token===DEMO_TOKEN?OWNER:null,...(options.clock?{now:options.clock}:{})});
  const server:Server=createServer({maxHeaderSize:16384},(req,res)=>{
    if(req.url!=='/')return void flow.emit('request',req,res);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({assistant:model.kind==='simulated'?'answers by a script':'answers with '+model.version,token:DEMO_TOKEN,origins,businesses:list,
      ...(model.kind==='simulated'?{questions:DEMO_QUESTIONS}:{})},null,2));
  });
  return {server,service,businesses:list,async close(){await service.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
