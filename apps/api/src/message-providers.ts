import type {MessagingConfiguration} from './messaging-configuration';

/**
 * One request to the provider per message, and what its answer means for the
 * message. Request formats and error names were checked against the providers'
 * own packages (resend 6.51, twilio 6.4), and nothing of a request or an answer
 * is ever logged.
 */
export interface ReadyMessage {id:string;address:string;senderName:string;replyTo:string|null;subject:string|null;body:string}
export type SendOutcome=
  /** The provider accepted it. That does not mean that somebody got it. */
  |{outcome:'sent';providerMessageId:string|null}
  /** Certainly not accepted, or safe to repeat. `lost`: the answer never came, so it may have been accepted all the same. */
  |{outcome:'retry';seconds:number;lost?:true}
  /** Our own account, sender or quota is the problem, so every other message would fail as well. */
  |{outcome:'account';reason:string}
  |{outcome:'failed';problem:'OPTED_OUT'|'INVALID_ADDRESS'|'NOT_ALLOWED'|'REFUSED'}
  /** Nobody can tell whether it was accepted, and repeating it could send it twice. */
  |{outcome:'unknown'};
export interface MessageProvider {readonly name:string;send(message:ReadyMessage):Promise<SendOutcome>}

const LONGEST=65536;
/** A reason for the operator's log: a code of the provider, never its sentence, which can quote an address. */
const code=(value:unknown)=>typeof value==='number'||typeof value==='string'&&/^[a-z0-9_]{1,60}$/i.test(value)?String(value):null;
type Answer={status:number;data:{[key:string]:unknown};wait:number|null};

/** Codes of errors that come up before a connection stands. */
const NO_CONNECTION=new Set(['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','EPROTO','CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT']);
type Failure={code?:unknown;syscall?:unknown;message?:unknown;errors?:readonly Failure[]};
const neverConnected=(error:Failure|null|undefined):boolean=>!!error&&(NO_CONNECTION.has(String(error.code))||error.syscall==='connect'||
  /before secure TLS connection/i.test(String(error.message??''))||!!error.errors?.length&&error.errors.every(neverConnected));
/** `unreachable` when it is certain that nothing left this server, `unknown` when the answer got lost. */
async function request(url:string,init:RequestInit,options:{fetch:typeof fetch;timeout:number}):Promise<Answer|'unreachable'|'unknown'>{
  try{
    const response=await options.fetch(url,{...init,redirect:'manual',signal:AbortSignal.timeout(options.timeout)}),reader=response.body?.getReader(),decoder=new TextDecoder();
    let text='';
    for(;reader&&text.length<LONGEST;){
      const {done,value}=await reader.read();
      if(done)break;
      text+=decoder.decode(value,{stream:true});
    }
    void reader?.cancel().catch(()=>undefined);
    let data:unknown;
    try{data=JSON.parse(text);}catch{data=null;}
    // Something on the way has answered instead of the provider.
    if(response.ok&&!data)return 'unknown';
    const after=Number(response.headers.get('retry-after')??NaN);
    return {status:response.status,data:data&&typeof data==='object'?data as Answer['data']:{},wait:Number.isFinite(after)&&after>0?Math.ceil(after):null};
  }catch(error){
    return neverConnected((error as {cause?:Failure}|null)?.cause)||neverConnected(error as Failure|null)?'unreachable':'unknown';
  }
}

/** The name in front of the address. Characters with a meaning in a mail header are left out. */
const mailbox=(name:string,address:string)=>(name.replace(/[",;:<>()[\]\\@\p{Cc}]/gu,' ').replace(/ +/g,' ').trim()||'Booking')+' <'+address+'>';

function resend({apiKey,from}:{apiKey:string;from:string},options:{fetch:typeof fetch;timeout:number}):MessageProvider{
  // Errors with these names are about our account, not about the message.
  const ACCOUNT=['missing_api_key','restricted_api_key','invalid_api_key','suspended_api_key','invalid_permission','invalid_access','invalid_from_address','monthly_quota_exceeded','daily_quota_exceeded','security_error'];
  return {name:'resend',async send(message){
    const answer=await request('https://api.resend.com/emails',{method:'POST',
      // The same key is accepted only once, so an email whose answer got lost can be repeated.
      headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':message.id,'User-Agent':'booking-lumin-api'},
      body:JSON.stringify({from:mailbox(message.senderName,from),to:[message.address],subject:message.subject,text:message.body,...(message.replyTo?{reply_to:message.replyTo}:{})})},options);
    if(typeof answer==='string')return {outcome:'retry',seconds:60,...(answer==='unknown'?{lost:true as const}:{})};
    const {status,data,wait}=answer,name=code(data.name)??'';
    if(status>=200&&status<300)return {outcome:'sent',providerMessageId:typeof data.id==='string'&&data.id.slice(0,200)||null};
    if(name==='concurrent_idempotent_requests')return {outcome:'retry',seconds:10};
    if(name==='invalid_idempotent_request')return {outcome:'unknown'};
    if(ACCOUNT.includes(name)||status===401||status===403||status<400)return {outcome:'account',reason:name||String(status)};
    // 502 and 504: something in front of the provider got no answer from it.
    if(status===429||status>=500)return {outcome:'retry',seconds:wait??60,...(status===502||status===504?{lost:true as const}:{})};
    return {outcome:'failed',problem:'REFUSED'};
  }};
}

function twilio({accountSid,authToken,from}:{accountSid:string;authToken:string;from:string},options:{fetch:typeof fetch;timeout:number}):MessageProvider{
  const PROBLEMS:Record<string,'OPTED_OUT'|'INVALID_ADDRESS'|'NOT_ALLOWED'>={
    // They answered STOP. Not a number. Not a mobile number. A country that is not enabled in the account.
    21610:'OPTED_OUT',21211:'INVALID_ADDRESS',21614:'INVALID_ADDRESS',21408:'NOT_ALLOWED',
  };
  // Wrong credentials or a closed account, and a sender that is missing, invalid, or not ours.
  const ACCOUNT=['20003','20005','21212','21603','21606','21659','21660','21661'],TOO_FAST=['20429','21611'];
  return {name:'twilio',async send(message){
    const answer=await request('https://api.twilio.com/2010-04-01/Accounts/'+accountSid+'/Messages.json',{method:'POST',
      headers:{Authorization:'Basic '+Buffer.from(accountSid+':'+authToken).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({To:message.address,From:from,Body:message.body}).toString()},options);
    if(answer==='unreachable')return {outcome:'retry',seconds:60};
    // There is no key against repeating a text.
    if(answer==='unknown'||answer.status>=500)return {outcome:'unknown'};
    const {status,data,wait}=answer,reason=code(data.code)??'';
    if(status>=200&&status<300)return {outcome:'sent',providerMessageId:typeof data.sid==='string'&&data.sid.slice(0,200)||null};
    if(PROBLEMS[reason])return {outcome:'failed',problem:PROBLEMS[reason]};
    if(TOO_FAST.includes(reason)||status===429)return {outcome:'retry',seconds:wait??60};
    if(ACCOUNT.includes(reason)||status===401||status===403||status<400)return {outcome:'account',reason:reason||String(status)};
    return {outcome:'failed',problem:'REFUSED'};
  }};
}
/** For staging: says that everything was accepted and contacts nobody. */
const simulated:MessageProvider={name:'simulated',send:async message=>({outcome:'sent',providerMessageId:'simulated-'+message.id})};

export function messageProviders({email,sms}:Pick<MessagingConfiguration,'email'|'sms'>,over:{fetch?:typeof fetch;timeout?:number}={}):{email:MessageProvider|null;sms:MessageProvider|null}{
  // Longer than the ten seconds after which Node gives up a connection. Otherwise nobody could tell that nothing has left.
  const options={fetch:over.fetch??fetch,timeout:over.timeout??12000};
  return {
    email:!email?null:email.kind==='simulated'?simulated:resend(email,options),
    sms:!sms?null:sms.kind==='simulated'?simulated:twilio(sms,options),
  };
}
