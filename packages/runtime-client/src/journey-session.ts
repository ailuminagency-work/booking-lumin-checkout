import {JourneySession,JourneySessionRequest} from '@lumin/workflow';

export async function readJourneySession(apiOrigin:string,installationId:string,token:string|null,transport:typeof fetch=fetch){
  const input=JourneySessionRequest.parse({installationId,token});
  if(!apiOrigin||new URL(apiOrigin).origin!==apiOrigin)throw new Error('Unavailable');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
    const response=await transport(apiOrigin+'/api/journey-session',{
      method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',cache:'no-store',
      redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal,body:JSON.stringify(input),
    });
    if(response.status!==200)throw new Error('Unavailable');
    const body=await response.json();
    const session=JourneySession.parse(body?.data);
    if(controller.signal.aborted||body?.ok!==true||session.installationId!==input.installationId||
       (token!==null&&token!==session.token))throw new Error('Unavailable');
    return session;
  }finally{clearTimeout(timer);}
}
