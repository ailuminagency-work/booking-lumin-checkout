import {lookup} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
import type {ClientRequest,IncomingMessage} from 'node:http';
import type {RequestOptions} from 'node:https';
import {defaultTreeAdapter,parse} from 'parse5';
import {extractStyleProposal} from './website-style';
import {BusinessImportWebsiteUrl,CreateBusinessImportDraft,type CreateBusinessImportDraft as Draft} from '@lumin/contracts';
import {FlowError} from './repository';
import {extractOwnerSetupDiscovery} from './owner-setup-discovery';
export {extractOwnerSetupDiscovery} from './owner-setup-discovery';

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

function cleanText(value:string):string{
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').replace(/\s+/g,' ').trim();
}

function documentSections(html:string){
  const document=parse(html,{sourceCodeLocationInfo:true});
  const htmlElement=document.childNodes.filter(defaultTreeAdapter.isElementNode).find(element=>element.tagName==='html');
  return htmlElement?.childNodes.filter(defaultTreeAdapter.isElementNode)??[];
}

/** A page title or site-name is tentative evidence, never a catalog or price instruction. */
export function extractPendingWebsiteDraft(websiteUrl:string,html:string,observedAt:string):Draft{
  const canonical=BusinessImportWebsiteUrl.parse(websiteUrl);
  // Parse document structure without executing scripts or loading subresources.
  const head=documentSections(html).find(element=>element.tagName==='head');
  const metadata=head?.childNodes.filter(defaultTreeAdapter.isElementNode)??[];
  const siteNames=new Set<string>();
  for(const element of metadata){
    if(element.tagName!=='meta'||element.attrs.find(attr=>attr.name==='property')?.value.toLowerCase()!=='og:site_name')continue;
    const candidate=cleanText(element.attrs.find(attr=>attr.name==='content')?.value??'');
    if(candidate)siteNames.add(candidate);
    if(siteNames.size>1)throw new FlowError('NOT_AVAILABLE');
  }
  const [siteName]=siteNames;
  const title=metadata.find(element=>element.tagName==='title'&&element.sourceCodeLocation?.endTag)?.childNodes
    .filter(defaultTreeAdapter.isTextNode).map(node=>node.value).join('');
  const limited=(siteName??cleanText(title??'')).slice(0,400);
  const name=limited.replace(/[\ud800-\udbff]$/,'').trim();
  if(!name)throw new FlowError('NOT_AVAILABLE');
  return CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:canonical,candidates:[{
    id:'website-business-name',fieldKey:'business.name',kind:'business_name',value:name,
    source:{type:'website_page',url:canonical,observedAt,excerpt:name},
    confidence:siteName?0.55:0.3,
    validation:{state:'unverified',reason:'Page metadata needs owner verification'},decision:'pending',
  }]});
}

function downloadPinnedHtml(url:URL,address:string,request:Requester,timeoutMs:number,allowMetadataPrefix=false):Promise<string>{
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
        ||encoding!=='identity'||!Number.isSafeInteger(declaredLength)||declaredLength<0||(!allowMetadataPrefix&&declaredLength>MAX_HTML_BYTES)){
        fail();response.destroy();return;
      }
      const chunks:Buffer[]=[];let bytes=0;
      const finish=(prefixOnly:boolean,canAwaitEnd=false)=>{
        if(settled)return;
        try{
          // A cut through a multibyte character in the body does not invalidate a complete head.
          let html=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes),{stream:prefixOnly});
          if(prefixOnly){
            const sections=documentSections(html);
            const headEnd=sections.find(el=>el.tagName==='head')?.sourceCodeLocation?.endTag?.endOffset;
            const bodyStart=sections.find(el=>el.tagName==='body')?.sourceCodeLocation?.startTag?.startOffset;
            // The HTML parser can attach metadata between </head> and <body> to the head.
            if(headEnd===undefined || bodyStart===undefined || bodyStart<headEnd){
              if(!canAwaitEnd)fail();
              return;
            }
            html=html.slice(0,bodyStart);
          }
          settled=true;clearTimeout(deadline);resolve(html);
        }catch{fail();}
      };
      response.on('data',(chunk:Buffer)=>{
        if(settled)return;
        const count=Math.min(chunk.length,MAX_HTML_BYTES-bytes);
        if(count){chunks.push(chunk.subarray(0,count));bytes+=count;}
        if(allowMetadataPrefix && bytes===MAX_HTML_BYTES && declaredLength!==MAX_HTML_BYTES){
          finish(true,declaredLength===0 && count===chunk.length);
          if(settled)response.destroy();
        }else if(count<chunk.length){
          fail();response.destroy();
        }
      });
      response.on('error',fail);
      response.on('end',()=>{
        if(declaredLength>0 && bytes<declaredLength){fail();return;}
        finish(false);
      });
    });}catch{fail();return;}
    req.on('error',fail);
    req.on('timeout',()=>{fail();req.destroy();});
    req.end();
  });
}

type DiscoveryDependencies={resolve?:Resolver;request?:Requester;now?:()=>Date;timeoutMs?:number};
/** Both import paths read one HTTPS page, public IPv4 pinned through TLS, no redirects or credentials. */
function createPageReader(dependencies:DiscoveryDependencies,allowMetadataPrefix=false){
  const resolveAddress=dependencies.resolve??resolvePublicCandidates;
  const request=dependencies.request??httpsRequest;
  const now=dependencies.now??(()=>new Date());
  const timeoutMs=dependencies.timeoutMs??FETCH_TIMEOUT_MS;
  return async(websiteUrl:string)=>{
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
    const html=await downloadPinnedHtml(url,addresses[0]!,request,timeoutMs,allowMetadataPrefix);
    return {url:parsed.data,html,observedAt:now().toISOString()};
  };
}

export function createWebsiteDiscovery(dependencies:DiscoveryDependencies={}){
  // Only site-name discovery can operate on a complete head. Style/setup require the complete page.
  const read=createPageReader(dependencies,true);
  return async(websiteUrl:string):Promise<Draft>=>{
    const {url,html,observedAt}=await read(websiteUrl);
    return extractPendingWebsiteDraft(url,html,observedAt);
  };
}

export function createStyleDiscovery(dependencies:DiscoveryDependencies={}){
  const read=createPageReader(dependencies);
  return async(websiteUrl:string)=>extractStyleProposal((await read(websiteUrl)).html);
}

export function createOwnerSetupDiscovery(dependencies:DiscoveryDependencies={}){
  const read=createPageReader(dependencies);
  return async(websiteUrl:string)=>{
    const {url,html}=await read(websiteUrl);
    return extractOwnerSetupDiscovery(url,html);
  };
}

/** External network fetch stays staging-only until owner and failure recovery are certified. */
export function websiteDiscoveryEnabled(env:Record<string,string|undefined>):boolean{
  return env.BOOKING_LUMIN_ENV==='staging'
    && env.BOOKING_LUMIN_BUSINESS_IMPORT==='1'
    && env.BOOKING_LUMIN_WEBSITE_DISCOVERY==='1';
}
