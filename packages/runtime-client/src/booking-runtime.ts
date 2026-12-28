import {BookingCommand,BookingProblem,BookingRequest,BookingState} from '@lumin/workflow';
export type {BookingCommand,BookingState,BookingOption,BookingProblem,BookingQuote} from '@lumin/workflow';

export class BookingFailure extends Error{
  constructor(readonly code:BookingProblem,readonly field?:string){super(code);}
}

// Only a test PaymentIntent secret, scoped to this specific quote. Do not
// persist it with the resumable Journey or include it in a callback URL.
export async function stripeIntent(api:string,input:{siteId:string;sessionKey:string;quoteId:string;authentication?:true},
  transport:typeof fetch=fetch):Promise<{intentId:string;clientToken:string}>{
  const {siteId,sessionKey,quoteId}=input;
  const valid=BookingRequest.safeParse({siteId,sessionKey,command:{action:'status'}});
  if(!valid.success||!quoteId||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(quoteId))
    throw new BookingFailure('INVALID_CONFIGURATION');
  if(!URL.canParse(api)||new URL(api).origin!==api||!api.startsWith('https://'))
    throw new BookingFailure('INTEGRATION_UNAVAILABLE');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await transport(api+'/api/journey-stripe/intent',{
      method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',cache:'no-store',
      redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal,body:JSON.stringify({siteId,sessionKey,quoteId}),
    });
    const body=await response.json();
    const data=body?.data;
    if(controller.signal.aborted||response.status!==200||body?.ok!==true||data?.livemode!==false||
       data.quoteId!==quoteId||data.state!==(input.authentication?'requires_action':'requires_payment')||typeof data.intentId!=='string'||
       !/^pi_[A-Za-z0-9]+$/.test(data.intentId)||typeof data.clientToken!=='string'||
       !data.clientToken.startsWith(data.intentId+'_secret_')||!/^pi_[A-Za-z0-9]+_secret_[A-Za-z0-9]+$/.test(data.clientToken))
      throw new Error();
    return {intentId:data.intentId,clientToken:data.clientToken};
  }catch{throw new BookingFailure('PAYMENT_UNKNOWN');}
  finally{clearTimeout(timer);}
}

export async function runBooking(api:string,siteId:string,sessionKey:string,command:BookingCommand,
  transport:typeof fetch=fetch):Promise<BookingState>{
  const data=BookingRequest.safeParse({siteId,sessionKey,command});
  if(!data.success)throw new BookingFailure('INVALID_CONFIGURATION');
  if(!URL.canParse(api)||new URL(api).origin!==api||!api.startsWith('https://'))
    throw new BookingFailure('INTEGRATION_UNAVAILABLE');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await transport(api+'/api/website-booking',{
      method:'POST',headers:{'Content-Type':'text/plain'},credentials:'omit',cache:'no-store',
      redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal,body:JSON.stringify(data.data),
    });
    const body=await response.json();
    if(response.status!==200||body?.ok!==true){
      const problem=BookingProblem.safeParse(body?.error?.code);
      if(problem.success)throw new BookingFailure(problem.data,typeof body.error.field==='string'?body.error.field:undefined);
      throw new Error();
    }
    const state=BookingState.parse(body.data);
    if(controller.signal.aborted||state.website.siteId!==siteId||
       (typeof window!=='undefined'&&state.website.profile.origin!==window.location.origin))throw new Error();
    if('quoteId' in command&&command.action!=='restart'&&state.quote?.id!==command.quoteId)
      throw new BookingFailure('BOOKING_CONFLICT');
    if(command.action==='inquire'&&(state.website.versionId!==command.versionId||!state.inquiryReceipt))
      throw new BookingFailure('BOOKING_CONFLICT');
    if(command.action==='pay'&&(state.phase==='REVIEW'||state.phase==='ACTION_REQUIRED')){
      const wallet=command.testInstrument==='paypal_sandbox'||command.testInstrument==='paypal_capture';
      if(wallet!==(state.processor==='paypal_sandbox'))throw new BookingFailure('PAYMENT_UNKNOWN');
    }
    return state;
  }catch(e){
    if(e instanceof BookingFailure)throw e;
    throw new BookingFailure(command.action==='pay'?'PAYMENT_UNKNOWN':'TEMPORARY_FAILURE');
  }finally{clearTimeout(timer);}
}
