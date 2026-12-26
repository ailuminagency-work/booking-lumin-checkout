import {BookingCommand,BookingProblem,BookingRequest,BookingState} from '@lumin/workflow';
export type {BookingCommand,BookingState,BookingOption,BookingProblem,BookingQuote} from '@lumin/workflow';

export class BookingFailure extends Error{
  constructor(readonly code:BookingProblem,readonly field?:string){super(code);}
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
