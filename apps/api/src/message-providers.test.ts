import {describe,expect,it} from 'vitest';
import {messageProviders,type SendOutcome} from './message-providers';

const SID='AC'+'0a'.repeat(16),keys={email:{kind:'resend' as const,apiKey:'re_secret_value',from:'bookings@platform.example'},sms:{kind:'twilio' as const,accountSid:SID,authToken:'secret_token_value',from:'+13055550199'}};
const email={id:'a0000000-0000-4000-8000-000000000001',address:'maria@guest.example',senderName:'Dig & "Lift", Inc. <x@y.example>\r\nBcc: all via Booking Lumin',replyTo:'hello@sunny.example',subject:'Your booking',body:'Hello <b>Maria</b>'};
const text={...email,address:'+13055550111',senderName:'Sunny Side',replyTo:null,subject:null,body:'See you & bye +1'};
/** Answers one request, and remembers it. */
function server(status:number,body:unknown,headers:Record<string,string>={}){
  const seen:{url:string;init:RequestInit}[]=[];
  const providers=messageProviders(keys,{fetch:(async(url:string,init:RequestInit)=>{seen.push({url,init});return new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers});}) as unknown as typeof fetch});
  return {seen,email:()=>providers.email!.send(email),sms:()=>providers.sms!.send(text)};
}
const broken=(error:unknown)=>messageProviders(keys,{fetch:(async()=>{throw error;}) as unknown as typeof fetch});
const failure=(reason:string)=>Object.assign(new TypeError('fetch failed'),{cause:{code:reason}});

describe('email',()=>{
  it('is sent as plain text, with the message as key against sending it twice',async()=>{
    const api=server(200,{id:'mail_1'});
    expect(await api.email()).toEqual({outcome:'sent',providerMessageId:'mail_1'});
    const {url,init}=api.seen[0]!,headers=init.headers as Record<string,string>;
    expect([url,init.method,headers.Authorization,headers['Idempotency-Key'],init.redirect]).toEqual(['https://api.resend.com/emails','POST','Bearer re_secret_value',email.id,'manual']);
    expect(JSON.parse(String(init.body))).toEqual({from:'Dig & Lift Inc. x y.example Bcc all via Booking Lumin <bookings@platform.example>',to:['maria@guest.example'],subject:'Your booking',text:'Hello <b>Maria</b>',reply_to:'hello@sunny.example'});
  });
  it.each<[number,unknown,SendOutcome]>([
    [401,{name:'missing_api_key'},{outcome:'account',reason:'missing_api_key'}],[403,{name:'validation_error',message:'maria@guest.example is not verified'},{outcome:'account',reason:'validation_error'}],
    [422,{name:'invalid_from_address'},{outcome:'account',reason:'invalid_from_address'}],[429,{name:'daily_quota_exceeded'},{outcome:'account',reason:'daily_quota_exceeded'}],
    [429,{name:'rate_limit_exceeded'},{outcome:'retry',seconds:60}],[409,{name:'concurrent_idempotent_requests'},{outcome:'retry',seconds:10}],[409,{name:'invalid_idempotent_request'},{outcome:'unknown'}],
    [500,'<html>',{outcome:'retry',seconds:60}],[503,{name:'service_unavailable'},{outcome:'retry',seconds:60}],[422,{name:'validation_error'},{outcome:'failed',problem:'REFUSED'}],
    [302,'',{outcome:'account',reason:'302'}],[403,{name:'a sentence with maria@guest.example'},{outcome:'account',reason:'403'}],
  ])('answer %i %j',async(status,body,outcome)=>{expect(await server(status,body).email()).toEqual(outcome);});
  it('waits as long as the provider asks, and repeats when the answer got lost',async()=>{
    expect(await server(429,{name:'rate_limit_exceeded'},{'retry-after':'7'}).email()).toEqual({outcome:'retry',seconds:7});
    expect(await broken(failure('ECONNREFUSED')).email!.send(email)).toEqual({outcome:'retry',seconds:60});
    // Safe to repeat with the same key, but nobody knows whether it arrived.
    for(const error of [failure('ECONNRESET'),new DOMException('late','TimeoutError')])expect(await broken(error).email!.send(email)).toEqual({outcome:'retry',seconds:60,lost:true});
    for(const [status,body] of [[504,''],[200,'<html>a proxy</html>']] as const)expect(await server(status,body).email()).toEqual({outcome:'retry',seconds:60,lost:true});
    expect(await server(200,{id:''}).email()).toEqual({outcome:'sent',providerMessageId:null});
  });
});

describe('texts',()=>{
  it('are sent as a form with our number',async()=>{
    const api=server(201,{sid:'SM1',status:'queued'});
    expect(await api.sms()).toEqual({outcome:'sent',providerMessageId:'SM1'});
    const {url,init}=api.seen[0]!;
    expect([url,init.method,(init.headers as Record<string,string>).Authorization]).toEqual(['https://api.twilio.com/2010-04-01/Accounts/'+SID+'/Messages.json','POST','Basic '+btoa(SID+':secret_token_value')]);
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({To:'+13055550111',From:'+13055550199',Body:'See you & bye +1'});
  });
  it.each<[number,unknown,SendOutcome]>([
    [400,{code:21610},{outcome:'failed',problem:'OPTED_OUT'}],[400,{code:21211},{outcome:'failed',problem:'INVALID_ADDRESS'}],[400,{code:21614},{outcome:'failed',problem:'INVALID_ADDRESS'}],
    [400,{code:21408},{outcome:'failed',problem:'NOT_ALLOWED'}],[400,{code:21606},{outcome:'account',reason:'21606'}],[400,{code:21659},{outcome:'account',reason:'21659'}],[401,{code:20003},{outcome:'account',reason:'20003'}],
    [429,{code:20429},{outcome:'retry',seconds:60}],[400,{code:21611},{outcome:'retry',seconds:60}],[400,{code:21617},{outcome:'failed',problem:'REFUSED'}],[400,'no json',{outcome:'failed',problem:'REFUSED'}],
    [500,{},{outcome:'unknown'}],[503,'',{outcome:'unknown'}],
  ])('answer %i %j',async(status,body,outcome)=>{expect(await server(status,body).sms()).toEqual(outcome);});
  it('are repeated only when it is certain that nothing left',async()=>{
    const early=[...['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT','CERT_HAS_EXPIRED'].map(failure),
      Object.assign(new TypeError('fetch failed'),{cause:Object.assign(new AggregateError([Object.assign(new Error('x'),{code:'ETIMEDOUT',syscall:'connect'})]),{code:'ETIMEDOUT'})}),
      Object.assign(new TypeError('fetch failed'),{cause:Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'),{code:'ECONNRESET'})})];
    for(const error of early)expect(await broken(error).sms!.send(text)).toEqual({outcome:'retry',seconds:60});
    expect(await server(200,'<html>a proxy</html>').sms()).toEqual({outcome:'unknown'});
    for(const error of [failure('ECONNRESET'),failure('UND_ERR_SOCKET'),new DOMException('late','TimeoutError'),new Error('?')])expect(await broken(error).sms!.send(text)).toEqual({outcome:'unknown'});
  });
});

it('gives up after a few seconds, and does not read an endless answer',async()=>{
  const never=messageProviders(keys,{timeout:20,fetch:((_url:string,init:RequestInit)=>new Promise((_resolve,reject)=>{init.signal!.addEventListener('abort',()=>reject(init.signal!.reason));})) as unknown as typeof fetch});
  expect(await never.sms!.send(text)).toEqual({outcome:'unknown'});
  let sent=0;
  const endless=messageProviders(keys,{fetch:(async()=>new Response(new ReadableStream({pull(stream){sent++;stream.enqueue(new TextEncoder().encode('x'.repeat(16384)));}}),{status:400})) as unknown as typeof fetch});
  expect(await endless.sms!.send(text)).toEqual({outcome:'failed',problem:'REFUSED'});
  expect(sent).toBeLessThan(10);
});
it('contacts nobody on staging',async()=>{
  const test=messageProviders({email:{kind:'simulated',from:'test@booking-lumin.invalid'},sms:{kind:'simulated',from:'+15005550006'}},{fetch:(async()=>{throw new Error('NO');}) as unknown as typeof fetch});
  expect([await test.email!.send(email),await test.sms!.send(text)]).toEqual([{outcome:'sent',providerMessageId:'simulated-'+email.id},{outcome:'sent',providerMessageId:'simulated-'+text.id}]);
});
