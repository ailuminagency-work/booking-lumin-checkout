import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {automaticMessage,DueMessage,type AutomaticMessage} from '@lumin/assistant';
import {describe} from './assistant-approvals';
import {isTransient} from './assistant-store';
import {messageProviders,type MessageProvider,type ReadyMessage,type SendOutcome} from './message-providers';
import type {MessagingConfiguration} from './messaging-configuration';

/**
 * Sends what owners approved and what their rules make due. The database hands
 * out one message at a time, decides whether it may still be sent, and gets the
 * outcome at once. So a process that dies leaves at most one message of each
 * channel in doubt, and several processes can work side by side. No connection
 * is held while a provider is asked.
 */
type Channel='email'|'sms';
const CHANNELS:readonly Channel[]=['email','sms'];
/** Ids, codes and counts only. */
export type WorkerEvent=
  |{event:'outbound_message';id:string;channel:Channel;outcome:string;problem:string|null}
  |{event:'outbound_channel_paused';channel:Channel;reason:string;minutes:number}
  |{event:'outbound_worker_failed';part:string;error:string;bookingId?:string};
export interface OutboundMessageWorker {
  start():void;
  /** Ends after the message on its way. */
  stop():Promise<void>;
  /** One round: queue what is due, send everything that waits, erase what is old. */
  tick():Promise<void>;
}

const LEASE_SECONDS=60,INTERVAL=5000,PLAN_EVERY=60000,ERASE_EVERY=4*3600000,ROUND=60000,PAUSE=600000,LAST_ATTEMPT=5,QUIET=300000;
/** Between two messages, within what the providers allow a new account. */
const PACE:Record<Channel,number>={email:500,sms:1000};

export function createOutboundMessageWorker(pool:Pick<Pool,'connect'>,messaging:MessagingConfiguration|null,options:{
  /** False when this process must not act at all. */
  serving?:()=>boolean;log:(event:WorkerEvent)=>void;
  providers?:Record<Channel,MessageProvider|null>;now?:()=>number;rest?:(ms:number)=>Promise<void>;
}):OutboundMessageWorker{
  const {log}=options,serving=options.serving??(()=>true),now=options.now??Date.now,providers=options.providers??(messaging?messageProviders(messaging):{email:null,sms:null});
  const paused:Record<Channel,number>={email:0,sms:0},reported=new Map<string,number>();
  let stopping=false,nextPlan=0,nextErase=0,timer:ReturnType<typeof setTimeout>|undefined,running:Promise<void>|null=null;
  const pauses=new Set<()=>void>();
  const rest=options.rest??(ms=>new Promise<void>(resolve=>{
    const end=()=>{clearTimeout(over);pauses.delete(end);resolve();},over=setTimeout(end,ms);
    pauses.add(end);
  }));

  async function database<T>(call:string,values:readonly unknown[]):Promise<T>{
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query('begin');
      await client.query('set local role service_role');
      const {rows}=await client.query('select '+call+' as result',[...values]);
      await client.query('commit');
      return rows[0].result as T;
    }catch(error){
      await client.query('rollback').catch(()=>{broken=true;});
      throw error;
    }finally{client.release(broken);}
  }

  async function settle(message:{id:string;attempts:number},channel:Channel,lease:string,result:SendOutcome|{outcome:'failed';problem:'NOT_CONNECTED'},provider:string|null){
    // A provider that is down for an hour must not cost anybody a message: 1, 4, 16 and 60 minutes.
    const later=(seconds:number)=>Math.min(3600,Math.max(seconds,60*4**(message.attempts-1)));
    const [outcome,problem,seconds]:[string,string|null,number|null]=result.outcome==='sent'?['sent',null,null]
      :result.outcome==='retry'?['retry',result.lost?'UNKNOWN_OUTCOME':null,later(result.seconds)]
      :result.outcome==='account'?message.attempts<LAST_ATTEMPT?['retry',null,later(PAUSE/1000)]:['failed','SENDER_REJECTED',null]
      :result.outcome==='unknown'?['unconfirmed','UNKNOWN_OUTCOME',null]:['failed',result.problem,null];
    // Losing the outcome of a text would leave it in doubt forever, so a short failure of the database is waited for.
    for(let attempt=1;;attempt++){
      try{
        await database('lumin.settle_outbound_message($1,$2,$3,$4,$5,$6,$7)',[message.id,lease,outcome,problem,provider,result.outcome==='sent'?result.providerMessageId:null,seconds]);
        break;
      }catch(error){
        if(attempt===6)throw error;
        await rest(200*2**attempt);
      }
    }
    log({event:'outbound_message',id:message.id,channel,outcome,problem});
  }
  async function sendNext(channel:Channel):Promise<boolean>{
    const lease=randomUUID(),{perAddress,perBusiness,platform}=messaging!.limits,provider=providers[channel];
    const message=await database<(ReadyMessage&{attempts:number})|null>('lumin.next_outbound_message($1,$2,$3,$4,$5,$6)',[channel,lease,LEASE_SECONDS,perAddress,perBusiness,platform]);
    if(!message)return false;
    const {id,address,senderName,replyTo,subject,body}=message;
    const result=provider?await provider.send({id,address,senderName,replyTo,subject,body}).catch(():SendOutcome=>({outcome:'unknown'})):{outcome:'failed' as const,problem:'NOT_CONNECTED' as const};
    if(result.outcome==='account'){
      // Every other message would fail for the same reason. Waiting keeps them, and gives somebody the time to put it right.
      paused[channel]=now()+PAUSE;
      log({event:'outbound_channel_paused',channel,reason:result.reason,minutes:PAUSE/60000});
    }
    await settle(message,channel,lease,result,provider?.name??null);
    return true;
  }
  async function drain(channel:Channel){
    for(const end=now()+ROUND;!stopping&&serving()&&now()<end&&now()>=paused[channel];){
      if(!await sendNext(channel))return;
      if(providers[channel])await rest(PACE[channel]);
    }
  }

  const WITHOUT_WORDS={recipientName:'Customer',address:null,senderName:'Booking Lumin',replyTo:null,body:'-'};
  /** The finished words of a message that a rule makes due. One that cannot be sent is recorded with the reason, so the owner sees it. */
  function finished(item:unknown):[message:object,problem:string|null]{
    const {tenantId,bookingId,start,automatic,channel}=item as Pick<DueMessage,'tenantId'|'bookingId'|'start'|'automatic'|'channel'>,due=DueMessage.safeParse(item);
    let message:AutomaticMessage={...WITHOUT_WORDS,subject:channel==='email'?'-':null},problem:string|null='REFUSED';
    if(due.success)try{({message,problem}=automaticMessage(due.data,{sender:messaging!.sender(),smsAllowed:messaging!.smsAllowed}));}catch{/* The saved words cannot be used. */}
    const {address,...words}=message;
    return [{id:randomUUID(),tenantId,bookingId,start,automatic,channel,...words,address,addressHint:address?messaging!.hint(address):'•••',addressHash:messaging!.hash(channel,address??'')},
      problem??(messaging![channel]?null:'NOT_CONNECTED')];
  }
  async function queueDue(){
    const due=await database<unknown[]>('lumin.due_automatic_messages($1)',[200]);
    // More than that waits for the next round instead of the next minute.
    nextPlan=due.length<200?now()+PLAN_EVERY:0;
    for(const item of due){
      if(stopping)return;
      const [message,problem]=finished(item),queue=(words:object,why:string|null)=>database('lumin.queue_automatic_message($1::jsonb,$2)',[JSON.stringify(words),why]);
      try{await queue(message,problem);}
      catch(error){
        const {bookingId}=item as DueMessage,code=(error as {code?:unknown}).code;
        // A business that is locked right now gets its turn in a minute. The others do not wait for it.
        if(isTransient(code)&&!/^(?:08|57P)/.test(String(code)))continue;
        if(!/^2[23]/.test(String(code)))throw error;
        // One message that cannot be stored must never hold up everybody else's. It is recorded without its words.
        log({event:'outbound_worker_failed',part:'automatic',bookingId,error:describe(error)});
        await queue({...message,...WITHOUT_WORDS,subject:(item as DueMessage).channel==='email'?'-':null},'REFUSED');
      }
    }
  }
  async function eraseOld(){
    for(let batch=0;batch<50&&!stopping;batch++)if(await database<number>('lumin.erase_old_assistant_data($1)',[200])===0)break;
    nextErase=now()+ERASE_EVERY;
  }
  /** One part that fails only waits for the next round. The same failure is reported every five minutes at most. */
  async function attempt(part:string,work:()=>Promise<void>){
    try{await work();reported.delete(part);}
    catch(error){
      if((reported.get(part)??-QUIET)+QUIET>now())return;
      reported.set(part,now());
      log({event:'outbound_worker_failed',part,error:describe(error)});
    }
  }
  async function tick(){
    if(!serving())return;
    if(messaging){
      if(now()>=nextPlan)await attempt('automatic',queueDue);
      await Promise.all(CHANNELS.map(channel=>attempt(channel,()=>drain(channel))));
    }
    if(!stopping&&now()>=nextErase)await attempt('erase',eraseOld);
  }
  const again=()=>{
    timer=setTimeout(()=>{running=tick().finally(()=>{running=null;if(!stopping)again();});},INTERVAL);
    timer.unref();
  };
  return {
    tick,
    start(){if(!timer&&!stopping)again();},
    async stop(){stopping=true;clearTimeout(timer);for(const end of [...pauses])end();await running;},
  };
}
