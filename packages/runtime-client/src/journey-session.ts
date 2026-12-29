import {JourneySession,JourneySessionRequest} from '@lumin/workflow';
import {WebsiteSession} from '@lumin/workflow';

// The public staging preview may have to wait for the API process to start.
// This budget applies only to that single presentation read.
export const WEBSITE_PREVIEW_TIMEOUT_MS = 60_000;

/** Public presentation only. No secrets, owner session, payment or booking methods. */
export async function readWebsiteSession(apiOrigin:string,siteId:string,transport:typeof fetch=fetch){
  const key=WebsiteSession.shape.siteId.parse(siteId);
  if(!URL.canParse(apiOrigin)||new URL(apiOrigin).origin!==apiOrigin||
     (!apiOrigin.startsWith('https://')&&!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(apiOrigin)))
    throw new Error('Unavailable');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),WEBSITE_PREVIEW_TIMEOUT_MS);
  try{
    const response=await transport(apiOrigin+'/api/website-session',{
      method:'POST',headers:{'Content-Type':'text/plain'},credentials:'omit',cache:'no-store',
      redirect:'error',referrerPolicy:'origin',signal:controller.signal,body:JSON.stringify({siteId:key}),
    });
    if(response.status!==200)throw new Error('Unavailable');
    const body=await response.json();
    const session=WebsiteSession.parse(body?.data);
    if(controller.signal.aborted||body?.ok!==true||session.siteId!==key)throw new Error('Unavailable');
    return session;
  }finally{clearTimeout(timer);}
}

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
