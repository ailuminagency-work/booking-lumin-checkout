import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import type {
  AssistantArea,AssistantCapability,AssistantConversation,AssistantConversationChanged,AssistantConversations,AssistantDecision,AssistantEvent,AssistantNotes,
  AssistantOverview,AssistantProposals,AssistantProposalView,AssistantSettings,AssistantSetup,AssistantTranscript,AssistantTurnState,ChangeAssistantConversation,
  ChangeAssistantNote,DecideAssistantProposal,OutboundMessage,OutboundMessages,SaveAssistantSettings,StartAssistantTurn,
} from '@lumin/contracts';
import {
  BUSINESS_WORDS,instantLabel,kindsOf,localDate,modelTools,realView,runTurn,setupSteps,SYSTEM_PROMPT,TURN_LIMITS,
  type AreaModule,type AssistantModel,type TurnInterruption,type TurnOutcome,
} from '@lumin/assistant';
import {completePort,createApprovals,describe,type ApprovalEvent,type Messaging,type OwnerPort} from './assistant-approvals';
import {
  AssistantRefused,cancelOutbound,changeNote,countWaiting,deleteConversation,failTurn,finishTurn,LeaseLost,listConversations,listNotes,listOutbound,listProposals,
  proposalRows,readConversation,readProfile,readProposal,readTranscript,readTurn,readUsage,recordStep,renameConversation,renewLease,requestStop,reserveUsage,
  saveSettings,scoped,startTurn,stateOf,storeProposal,withdrawProposal,type Scope,type TurnRun,type TurnView,type UsageLimits,
} from './assistant-store';

/** One process answers at most this many questions at a time, so that it never takes everything from checkout. */
const RUNNING_HERE=20;
const HEARTBEAT=10000,LEASE_IN_DOUBT=45000,OTHER_PROCESS=2000;

/** What an operator may see: ids, codes and counts, never a question, an answer or a customer. */
export type AssistantReport=ApprovalEvent
  |{event:'assistant_turn_finished';turnId:string;status:string;problem:string|null;modelCalls:number;units:number;milliseconds:number}
  |{event:'assistant_turn_broken';turnId:string;error:string};

/** The live state of a turn that runs in this process, and everybody who watches it. */
class Feed {
  private readonly listeners=new Set<(event:AssistantEvent|null)=>void>();
  constructor(private view:TurnView){}
  /** Begins with everything known so far. `null` means that this process cannot go on with it. */
  watch(listener:(event:AssistantEvent|null)=>void):()=>void{
    listener({type:'turn',...structuredClone(this.view)});
    this.listeners.add(listener);
    return ()=>this.listeners.delete(listener);
  }
  private send(event:AssistantEvent|null){for(const listener of [...this.listeners])listener(event);}
  text(delta:string){this.view.turn.reply+=delta;this.send({type:'text',turnId:this.view.turn.id,delta});}
  reply(reply:string){this.view.turn.reply=reply;this.send({type:'reply',turnId:this.view.turn.id,reply});}
  activity(activity:AssistantEvent&{type:'activity'} extends {activity:infer A}?A:never){
    const {activities}=this.view.turn,index=activities.findIndex(item=>item.id===activity.id);
    if(index<0)activities.push(activity);else activities[index]=activity;
    this.send({type:'activity',turnId:this.view.turn.id,activity});
  }
  proposals(proposals:TurnView['proposals']){
    for(const proposal of proposals){
      const index=this.view.proposals.findIndex(item=>item.id===proposal.id);
      if(index>=0&&JSON.stringify(this.view.proposals[index])===JSON.stringify(proposal))continue;
      if(index<0)this.view.proposals.push(proposal);else this.view.proposals[index]=proposal;
      if(proposal.turnId===this.view.turn.id&&!this.view.turn.proposalIds.includes(proposal.id))this.view.turn.proposalIds.push(proposal.id);
      this.send({type:'proposal',turnId:this.view.turn.id,proposal});
    }
  }
  end(view:TurnView|null){
    this.send(view&&{type:'done',...view});
    this.listeners.clear();
  }
}
interface Live {controller:AbortController;feed:Feed;finished:Promise<void>}

const AREAS:Record<AssistantArea,string>={
  business:'Business details and locations',catalog:'Services, prices and units',schedule:'Opening hours and closures',bookings:'Bookings',leads:'Enquiries',
  booking_form:'Booking form',website:'Website',messages:'Emails and texts',payments:'Sales figures',notes:'Notes',
};

export interface AssistantServiceOptions {
  /** Its own small pool, so that look-ups never use up the connections of checkout. */
  pool:Pool;
  model:AssistantModel|null;messaging:Messaging|null;areas:readonly AreaModule[];
  owner(db:Pool,actor:string,tenant:string):OwnerPort;
  limits:UsageLimits;
  /** Addresses of Booking Lumin itself that may appear in an answer. */
  platformSites?:readonly string[];
  report?:(event:AssistantReport)=>void;
  now?:()=>Date;
}
const NOBODY='00000000-0000-4000-8000-000000000000';

export function createAssistantService(options:AssistantServiceOptions){
  const {pool,model,messaging,limits}=options,now=options.now??(()=>new Date()),report=options.report??(()=>{});
  const kinds=kindsOf(options.areas),live=new Map<string,Live>();
  // The same for every business of this deployment, so the first part of each request is the same and cached.
  const probe=completePort(options.owner(pool,NOBODY,NOBODY),async()=>{throw new Error('PROBE');},messaging);
  const tools=options.areas.flatMap(area=>area.tools).filter(tool=>tool.available(probe)),schemas=modelTools(tools);
  const promptVersion=createHash('sha256').update(SYSTEM_PROMPT+JSON.stringify(schemas)+(model?.version??'')).digest('hex').slice(0,16);
  const hasBusiness=!!(probe.settings||probe.inventory||probe.calendar||probe.operations);
  const approvals=createApprovals({pool,kinds,messaging,owner:options.owner,report});
  let open=true;

  const portFor=(actor:string,tenant:string)=>completePort(options.owner(pool,actor,tenant),work=>scoped(pool,actor,tenant,work),messaging);
  const capabilities=():AssistantCapability[]=>(Object.keys(AREAS) as AssistantArea[]).map(area=>{
    const own=tools.filter(tool=>tool.area===area),read=own.some(tool=>tool.access==='read'),change=own.some(tool=>tool.access==='propose');
    return {area,label:AREAS[area],read,change,note:!own.length?'Not switched on yet.':area==='payments'?'Refunds are made at your payment provider, never here.'
      :area==='messages'&&messaging&&Object.values(messaging.status()).includes('simulated')?'Test connection. Nothing really leaves.':null};
  });

  async function drive(actor:string,tenant:string,run:TurnRun,feed:Feed,controller:AbortController,mode:StartAssistantTurn['mode'],business:Scope['business']):Promise<void>{
    const own=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,actor,tenant,work),{signal}=controller,started=now().getTime();
    const stop=(reason:TurnInterruption)=>{if(!signal.aborted)controller.abort(reason);};
    let reply='',activities:TurnOutcome['activities']=[],alive=Date.now(),units=0,modelCalls=0,beating=false;
    const deadline=setTimeout(()=>stop('time_limit'),TURN_LIMITS.milliseconds);
    const heartbeat=setInterval(()=>{
      if(beating)return;
      beating=true;
      own(scope=>renewLease(scope,run,{reply,activities})).then(({stop:pressed})=>{alive=Date.now();if(pressed)stop('stopped');},error=>{
        // Nobody else may take over while this process still writes, so it gives up before the lease runs out.
        if(error instanceof LeaseLost||Date.now()-alive>LEASE_IN_DOUBT)stop('lease_lost');
      }).finally(()=>{beating=false;});
    },HEARTBEAT);
    const showProposals=async()=>feed.proposals((await own(scope=>readTurn(scope,run.turnId))).proposals);
    try{
      let outcome:TurnOutcome;
      try{
        outcome=await runTurn({
          model:model!,system:SYSTEM_PROMPT,tools,schemas,kinds,history:run.history,contextTokens:run.contextTokens,port:portFor(actor,tenant),
          mode,label:run.profile.label,ownerText:run.ownerText,shareContactDetails:run.profile.settings.shareContactDetails,withholdGuestText:run.withholdGuestText,
          linkOrigins:[...business.sites,...options.platformSites??[]],now,newId:()=>crypto.randomUUID(),deadline:started+TURN_LIMITS.milliseconds,signal,
          host:{
            reserve:async amount=>{
              const period=await own(scope=>reserveUsage(scope,amount,limits));
              if(period)run.period=period;
              return period!==null;
            },
            record:async step=>{
              ({reply,activities}=step);units+=step.usage.units;modelCalls+=step.modelCalls;
              await own(scope=>recordStep(scope,run,step));
              alive=Date.now();
            },
            proposals:()=>own(async scope=>(await proposalRows(scope,run.conversationId)).map(stateOf)),
            propose:async(call,prepared,ref,replaces)=>{
              const stored=await own(scope=>storeProposal(scope,run,call,prepared,ref,replaces));
              await showProposals();
              return stored;
            },
            withdraw:async number=>{
              const withdrawn=await own(scope=>withdrawProposal(scope,run,number));
              await showProposals();
              return withdrawn;
            },
            show:update=>{
              if(update.type==='text'){reply+=update.delta;feed.text(update.delta);}
              else if(update.type==='reply'){reply=update.reply;feed.reply(update.reply);}
              else if(update.type==='activity'){
                activities=[...activities.filter(item=>item.id!==update.activity.id),update.activity];
                feed.activity(update.activity);
              }
            },
          },
        });
      }catch(error){
        if(error instanceof LeaseLost||signal.reason==='lease_lost'){feed.end(null);return;}
        report({event:'assistant_turn_broken',turnId:run.turnId,error:describe(error)});
        feed.end(await own(scope=>failTurn(scope,run)));
        return;
      }
      clearInterval(heartbeat);
      const view=await own(scope=>finishTurn(scope,run,outcome));
      report({event:'assistant_turn_finished',turnId:run.turnId,status:view.turn.status,problem:view.turn.problem?.code??null,modelCalls,units,milliseconds:now().getTime()-started});
      feed.end(view);
    }catch(error){
      // The database could not be reached. The lease runs out, and whoever looks next closes the turn.
      report({event:'assistant_turn_broken',turnId:run.turnId,error:describe(error)});
      feed.end(null);
    }finally{clearTimeout(deadline);clearInterval(heartbeat);}
  }

  return {
    async overview(actor:string,tenant:string):Promise<AssistantOverview>{
      const {business,profile,usage,waiting}=await scoped(pool,actor,tenant,async scope=>
        ({business:scope.business,profile:await readProfile(scope),usage:await readUsage(scope,limits.month),waiting:await countWaiting(scope)}));
      const [status,notice]:[AssistantOverview['status'],string|null]=!profile.settings.enabled?['disabled','Your assistant is switched off. You can switch it on in its settings.']
        :!model?['not_connected','The AI connection is not set up yet.']
        :!hasBusiness?['not_connected','Your assistant is not connected to services, hours and bookings yet.']
        :usage.used>=usage.limit?['limit_reached','The limit for this month has been reached. It starts again on '+instantLabel(usage.resetsAt,'UTC').replace(/, \d+:.*$/,'')+'.']
        :['ready',model.kind==='simulated'?'Test mode: the answers are written by a script, not by the AI.':null];
      return {
        tenantId:tenant,status,notice,now:now().toISOString(),role:'BUSINESS_OWNER',
        business:{name:business.name,type:business.type,timezone:business.timezone,currency:business.currency},
        settings:profile.settings,capabilities:capabilities(),usage,waitingProposals:waiting,
        connections:{model:!model?'not_connected':model.kind==='simulated'?'simulated':'connected',...(messaging?.status()??{email:'not_connected',sms:'not_connected'})},
      };
    },
    async setup(actor:string,tenant:string):Promise<AssistantSetup>{
      const port=portFor(actor,tenant);
      return {tenantId:tenant,checkedAt:now().toISOString(),steps:await setupSteps(realView(port),{
        originEnabled:origin=>port.website?.originEnabled(origin)??null,siteEnabled:siteId=>port.website?.siteEnabled(siteId)??null})};
    },
    saveSettings:(actor:string,tenant:string,input:SaveAssistantSettings):Promise<AssistantSettings>=>scoped(pool,actor,tenant,scope=>saveSettings(scope,input)),

    conversations:(actor:string,tenant:string,cursor:string|null):Promise<AssistantConversations>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,...await listConversations(scope,cursor)})),
    conversation:(actor:string,tenant:string,id:string,before:number|null):Promise<AssistantTranscript>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,...await readTranscript(scope,id,before)})),
    changeConversation:(actor:string,tenant:string,input:ChangeAssistantConversation):Promise<AssistantConversationChanged>=>
      scoped(pool,actor,tenant,async scope=>{
        let conversation:AssistantConversation|null=null;
        if(input.action==='delete')await deleteConversation(scope,input.conversationId);
        else conversation=await renameConversation(scope,input.conversationId,input.title);
        return {tenantId:tenant,conversation};
      }),

    /** Stores the question and answers it in the background. The answer goes on when the browser leaves. */
    async start(actor:string,tenant:string,input:StartAssistantTurn):Promise<AssistantTurnState>{
      if(!model||!hasBusiness)throw new AssistantRefused('NOT_CONNECTED');
      if(!open||live.size>=RUNNING_HERE)throw new AssistantRefused('BUSINESS_BUSY');
      let business!:Scope['business'];
      const {view,run}=await scoped(pool,actor,tenant,scope=>{
        ({business}=scope);
        const time=now(),{name,timezone,currency,type}=scope.business;
        return startTurn(scope,input,{limits,promptVersion,context:({profile:{settings}})=>({
          now:instantLabel(time,timezone),date:localDate(time,timezone),mode:input.mode,
          business:{name,timezone,currency,kind:type&&BUSINESS_WORDS[type]},
          assistant:{name:settings.name,tone:settings.tone,instructions:settings.instructions,shareContactDetails:settings.shareContactDetails},
        })});
      });
      if(run){
        const feed=new Feed(structuredClone(view)),controller=new AbortController(),key=tenant+run.turnId;
        const finished=drive(actor,tenant,run,feed,controller,input.mode,business).finally(()=>live.delete(key));
        live.set(key,{controller,feed,finished});
      }
      return {tenantId:tenant,...view};
    },
    turn:(actor:string,tenant:string,turnId:string):Promise<AssistantTurnState>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,...await readTurn(scope,turnId)})),
    /** Follows a turn until it ends, wherever it runs. Checks the owner before the first word. */
    async follow(actor:string,tenant:string,turnId:string,listener:(event:AssistantEvent)=>void,signal:AbortSignal):Promise<void>{
      let last=await scoped(pool,actor,tenant,scope=>readTurn(scope,turnId));
      const here=live.get(tenant+turnId);
      if(here&&last.turn.status==='running'){
        await new Promise<void>(resolve=>{
          const leave=here.feed.watch(event=>{
            if(event)listener(event);
            if(!event||event.type==='done')resolve();
          });
          signal.addEventListener('abort',()=>{leave();resolve();},{once:true});
        });
        return;
      }
      listener({type:'turn',...last});
      // Another process writes this answer. It stores its progress, so looking there every two seconds is enough.
      while(last.turn.status==='running'&&!signal.aborted){
        await new Promise<void>(resolve=>{const timer=setTimeout(resolve,OTHER_PROCESS);signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
        if(signal.aborted)return;
        const next=await scoped(pool,actor,tenant,scope=>readTurn(scope,turnId));
        if(next.turn.reply!==last.turn.reply)listener(next.turn.reply.startsWith(last.turn.reply)
          ?{type:'text',turnId,delta:next.turn.reply.slice(last.turn.reply.length)}:{type:'reply',turnId,reply:next.turn.reply});
        for(const activity of next.turn.activities)if(!last.turn.activities.some(item=>item.id===activity.id&&item.state===activity.state))listener({type:'activity',turnId,activity});
        for(const proposal of next.proposals)if(!last.proposals.some(item=>JSON.stringify(item)===JSON.stringify(proposal)))listener({type:'proposal',turnId,proposal});
        last=next;
      }
      if(last.turn.status!=='running')listener({type:'done',...last});
    },
    async stop(actor:string,tenant:string,turnId:string):Promise<AssistantTurnState>{
      const view=await scoped(pool,actor,tenant,scope=>requestStop(scope,turnId)),here=live.get(tenant+turnId);
      if(here&&view.turn.status==='running'&&!here.controller.signal.aborted)here.controller.abort('stopped' satisfies TurnInterruption);
      return {tenantId:tenant,...view};
    },

    proposals:(actor:string,tenant:string,filter:{waiting:boolean;cursor:string|null}):Promise<AssistantProposals>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,...await listProposals(scope,filter)})),
    proposal:(actor:string,tenant:string,id:string):Promise<AssistantProposalView>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,proposal:await readProposal(scope,id)})),
    decide:async(actor:string,tenant:string,input:DecideAssistantProposal):Promise<AssistantDecision>=>({tenantId:tenant,...await approvals.decide(actor,tenant,input)}),

    notes:(actor:string,tenant:string):Promise<AssistantNotes>=>scoped(pool,actor,tenant,async scope=>({tenantId:tenant,notes:await listNotes(scope)})),
    changeNote:(actor:string,tenant:string,input:ChangeAssistantNote):Promise<AssistantNotes>=>scoped(pool,actor,tenant,async scope=>{
      await changeNote(scope,input);
      return {tenantId:tenant,notes:await listNotes(scope)};
    }),
    messages:(actor:string,tenant:string,filter:{bookingId?:string|undefined;cursor:string|null}):Promise<OutboundMessages>=>
      scoped(pool,actor,tenant,async scope=>({tenantId:tenant,...await listOutbound(scope,filter)})),
    cancelMessage:(actor:string,tenant:string,id:string):Promise<OutboundMessage>=>scoped(pool,actor,tenant,scope=>cancelOutbound(scope,id)),

    /** Before a restart: no new questions, and every running answer is stored as interrupted, so the owner can carry on. */
    async close():Promise<void>{
      open=false;
      const running=[...live.values()];
      running.forEach(({controller})=>{if(!controller.signal.aborted)controller.abort('shutdown' satisfies TurnInterruption);});
      await Promise.race([Promise.allSettled(running.map(({finished})=>finished)),new Promise(resolve=>setTimeout(resolve,7000).unref())]);
    },
    get running(){return live.size;},
  };
}
export type AssistantService=ReturnType<typeof createAssistantService>;
