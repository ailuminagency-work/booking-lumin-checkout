import {lookup} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
import type {ClientRequest,IncomingMessage} from 'node:http';
import type {RequestOptions} from 'node:https';
import {BusinessImportWebsiteUrl,CreateBusinessImportDraft,type CreateBusinessImportDraft as Draft} from '@lumin/contracts';
import {FlowError} from './repository';

const MAX_HTML_BYTES=256*1024;
const FETCH_TIMEOUT_MS=5000;
type Resolver=(hostname:string)=>Promise<string[]>;
type Requester=(url:URL,options:RequestOptions,onResponse:(response:IncomingMessage)=>void)=>ClientRequest;
const resolvePublicCandidates:Resolver=async hostname=>(await lookup(hostname,{family:4,all:true})).map(result=>result.address);

function publicIPv4(address:string):boolean{
  const parts=address.split('.').map(Number);
  if(parts.length!==4||parts.some(part=>!Number.isInteger(part)||part<0||part>255))return false;
  const [a,b,c]=parts as [number,number,number,number];
  return !(a===0||a===10||a===127||a>=224
    ||(a===100&&b>=64&&b<=127)
    ||(a===169&&b===254)
    ||(a===172&&b>=16&&b<=31)
    ||(a===192&&(b===0||b===168||b===88&&c===99))
    ||(a===198&&(b===18||b===19||b===51&&c===100))
    ||(a===203&&b===0&&c===113));
}

function decodeEntities(value:string):string{
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|amp|lt|gt|quot|apos|nbsp);/gi,(_,entity:string)=>{
    const key=entity.toLowerCase();
    if(key[0]==='#'){
      const code=key[1]==='x'?Number.parseInt(key.slice(2),16):Number.parseInt(key.slice(1),10);
      return Number.isInteger(code)&&code>0&&code<=0x10ffff&&!((code>=0xd800&&code<=0xdfff))?String.fromCodePoint(code):' ';
    }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '} as Record<string,string>)[key]??' ';
  });
}

function cleanText(value:string,max=400):string{
  const text=decodeEntities(value.replace(/<[^>]*>/g,' ')).replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').replace(/\s+/g,' ').trim();
  const limited=text.slice(0,max);
  return /[\ud800-\udbff]$/.test(limited)?limited.slice(0,-1).trim():limited.trim();
}

function metaAttribute(tag:string,name:string):string|undefined{
  const match=tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,'i'));
  return match?.[1]??match?.[2];
}

/** A page title or site-name is tentative evidence, never a catalog or price instruction. */
export function extractPendingWebsiteDraft(websiteUrl:string,html:string,observedAt:string):Draft{
  const canonical=BusinessImportWebsiteUrl.parse(websiteUrl);
  const siteName=[...html.matchAll(/<meta\b[^>]*>/gi)]
    .find(tag=>metaAttribute(tag[0],'property')?.toLowerCase()==='og:site_name');
  const title=html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const name=cleanText(siteName?metaAttribute(siteName[0],'content')??'':title??'',400);
  if(!name)throw new FlowError('NOT_AVAILABLE');
  return CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:canonical,candidates:[{
    id:'website-business-name',fieldKey:'business.name',kind:'business_name',value:name,
    source:{type:'website_page',url:canonical,observedAt,excerpt:name},
    confidence:siteName?0.55:0.3,
    validation:{state:'unverified',reason:'Page metadata needs owner verification'},decision:'pending',
  }]});
}

function downloadPinnedHtml(url:URL,address:string,request:Requester,timeoutMs:number):Promise<string>{
  return new Promise((resolve,reject)=>{
    let settled=false;
    let req:ClientRequest|undefined;
    const fail=()=>{if(!settled){settled=true;clearTimeout(deadline);reject(new FlowError('NOT_AVAILABLE'));}};
    // A socket idle timeout alone permits an arbitrarily long drip response.
    const deadline=setTimeout(()=>{fail();req?.destroy();},timeoutMs);
    try{req=request(url,{
      method:'GET',agent:false,timeout:timeoutMs,family:4,rejectUnauthorized:true,
      lookup:(_hostname,options,callback)=>{
        if(typeof options==='object'&&options.all)callback(null,[{address,family:4}]);
        else callback(null,address,4);
      },
      headers:{Accept:'text/html','Accept-Encoding':'identity','User-Agent':'BookingLumin-Staging-Discovery/1.0'},
    },response=>{
      const contentType=String(response.headers['content-type']??'').toLowerCase();
      const encoding=String(response.headers['content-encoding']??'identity').toLowerCase();
      const declaredLength=Number(response.headers['content-length']??0);
      if(response.statusCode!==200||!/^text\/html(?:\s*;|$)/.test(contentType)
        ||(/charset\s*=/.test(contentType)&&!/charset\s*=\s*['"]?utf-8(?:['"]|\s|;|$)/.test(contentType))
        ||encoding!=='identity'||!Number.isFinite(declaredLength)||declaredLength>MAX_HTML_BYTES){
        fail();response.destroy();return;
      }
      const chunks:Buffer[]=[];let bytes=0;
      response.on('data',(chunk:Buffer)=>{
        bytes+=chunk.length;
        if(bytes>MAX_HTML_BYTES){fail();response.destroy();return;}
        chunks.push(chunk);
      });
      response.on('error',fail);
      response.on('end',()=>{
        if(settled)return;
        try{const html=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));settled=true;clearTimeout(deadline);resolve(html);}
        catch{fail();}
      });
    });}catch{fail();return;}
    req.on('error',fail);
    req.on('timeout',()=>{fail();req.destroy();});
    req.end();
  });
}

/** One HTTPS page, public IPv4 pinned through TLS, no redirects or credentials. */
export function createWebsiteDiscovery(dependencies:{resolve?:Resolver;request?:Requester;now?:()=>Date;timeoutMs?:number}={}){
  const resolveAddress=dependencies.resolve??resolvePublicCandidates;
  const request=dependencies.request??httpsRequest;
  const now=dependencies.now??(()=>new Date());
  const timeoutMs=dependencies.timeoutMs??FETCH_TIMEOUT_MS;
  return async(websiteUrl:string):Promise<Draft>=>{
    const parsed=BusinessImportWebsiteUrl.safeParse(websiteUrl);
    if(!parsed.success)throw new FlowError('INVALID_REQUEST');
    const url=new URL(parsed.data);
    if(url.port||url.search)throw new FlowError('INVALID_REQUEST');
    let addresses:string[];
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      addresses=await Promise.race([resolveAddress(url.hostname),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('DNS timeout')),timeoutMs);})]);
    }catch{throw new FlowError('NOT_AVAILABLE');}
    finally{if(timer)clearTimeout(timer);}
    if(!addresses.length||addresses.some(address=>!publicIPv4(address)))throw new FlowError('NOT_AVAILABLE');
    const html=await downloadPinnedHtml(url,addresses[0]!,request,timeoutMs);
    return extractPendingWebsiteDraft(parsed.data,html,now().toISOString());
  };
}

/** External network fetch stays staging-only until owner and failure recovery are certified. */
export function websiteDiscoveryEnabled(env:Record<string,string|undefined>):boolean{
  return env.BOOKING_LUMIN_ENV==='staging'
    && env.BOOKING_LUMIN_BUSINESS_IMPORT==='1'
    && env.BOOKING_LUMIN_WEBSITE_DISCOVERY==='1';
}
