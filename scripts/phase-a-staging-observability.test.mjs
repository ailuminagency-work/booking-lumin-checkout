import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {activeMigrationHead} from './phase-a-hosted-readiness.mjs';

const target='https://booking-lumin-api-staging.onrender.com';
const owner='https://booking-lumin-portal-staging.netlify.app';
const migrationHead=await activeMigrationHead(fileURLToPath(new URL('../',import.meta.url)));
const sha='0123456789abcdef0123456789abcdef01234567';
const config=()=>({optIn:true,environment:'staging',target,expectedReleaseSha:sha});
const identifier=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture(mutate){
 let count=0;
 const calls=[];
 const bodies=[
  {status:'ok'},
  {status:'ready'},
  {schemaVersion:1,service:'booking-lumin-api',environment:'staging',releaseSha:sha,migrationHead},
  {ok:false,code:'UNAUTHENTICATED'},
  {ok:false,code:'FORBIDDEN'},
 ];
 return {calls,fetchImpl:async(url,options)=>{
  calls.push({url,options});
  const index=count++;
  const body=bodies[index];
  const status=index<3?200:index===3?401:403;
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','x-request-id':identifier(index+1),...(index===3?{'access-control-allow-origin':owner,vary:'Origin'}:{})};
  const response=new Response(JSON.stringify(body),{status,headers});
  return mutate?mutate({index,response,body,status,headers}):response;
 }};
}
const rejected=async(task,code,check)=>{await assert.rejects(task,error=>{assert.equal(error.code,code);if(check)assert.equal(error.check,check);assert.equal(error.message,'Staging observability probe failed.');assert(!JSON.stringify(error).includes('PRIVATE'));return true;});};
export async function runSelfTest(module){const {runObservabilityProbe,parseObservabilityArgs}=module??await import('./phase-a-staging-observability.mjs');let checks=0;
 const f=fixture(),result=await runObservabilityProbe(config(),{fetchImpl:f.fetchImpl});checks++;
 assert.equal(f.calls.length,5);assert.deepEqual(result.checks.map(x=>[x.check,x.status]),[['health',200],['ready',200],['version',200],['anonymous_owner_history',401],['foreign_owner_history',403]]);assert.equal(new Set(result.checks.map(x=>x.requestId)).size,5);assert.deepEqual(result.checks.map(x=>x.requestId),[1,2,3,4,5].map(identifier));assert.equal(result.authenticatedOwnerAcceptance,false);assert.equal(result.providerDeliveryProof,false);assert(Object.isFrozen(result)&&Object.isFrozen(result.checks)&&result.checks.every(Object.isFrozen));
 for(const call of f.calls){assert.equal(call.options.method,'GET');assert.equal(call.options.credentials,'omit');assert.equal(call.options.cache,'no-store');assert.equal(call.options.redirect,'error');assert.equal(call.options.referrerPolicy,'no-referrer');assert(!('body' in call.options));assert(!Object.keys(call.options.headers).some(key=>/authorization|cookie/i.test(key)));assert(call.url.startsWith(target+'/'));}
 assert.equal(f.calls[3].options.headers.Origin,owner);assert.equal(f.calls[4].options.headers.Origin,'https://observability-foreign.example.test');assert(f.calls[3].url.includes('lumin_observability_query_canary'));assert.equal(f.calls[3].options.headers['X-Observability-Canary'],'lumin_observability_header_canary');assert.equal(f.calls[3].options.headers['X-Request-Id'],'00000000-0000-4000-8000-000000000001');assert(!/canary|https:|query|headers|00000000-0000-4000-8000-000000000001/.test(JSON.stringify(result)));
 for(const wrongHead of [undefined,null,140,`${migrationHead}_drift`,'PRIVATE',`${migrationHead}\n`]){
  const x=fixture(({index,response,body,headers})=>index===2
   ?new Response(JSON.stringify({...body,migrationHead:wrongHead}),{headers})
   :response);
  await rejected(()=>runObservabilityProbe(config(),{fetchImpl:x.fetchImpl}),'RESPONSE','version');
  assert.equal(x.calls.length,3);
  checks++;
 }
 // Even while Railway accepts old callbacks, a response for that host cannot satisfy a Netlify request.
 const mismatchedOrigin=fixture(({index,response,body,headers,status})=>index===3
  ?new Response(JSON.stringify(body),{status,headers:{...headers,'access-control-allow-origin':'https://booking-lumin-portal-staging-staging.up.railway.app'}})
  :response);
 await rejected(()=>runObservabilityProbe(config(),{fetchImpl:mismatchedOrigin.fetchImpl}),'RESPONSE','anonymous_owner_history');
 assert.equal(mismatchedOrigin.calls.length,4);
 checks++;
 const invalid=[null,{}, {...config(),optIn:false},{...config(),optIn:'true'},...['production','demo','STAGING',' staging','staging\n'].map(environment=>({...config(),environment})),...['https://leadgate.example.test','https://booking-lumin-api.onrender.com',target+'/',target+'/version',target+'?query=PRIVATE',target+'#PRIVATE',target+':443','http://booking-lumin-api-staging.onrender.com','https://PRIVATE@booking-lumin-api-staging.onrender.com','https://booking-lumin-api-staging.onrender.com.evil.test','https://BOOKING-LUMIN-API-STAGING.onrender.com'].map(value=>({...config(),target:value})),...['',sha.toUpperCase(),sha.slice(1),'PRIVATE',sha+'\n',sha+'0'].map(expectedReleaseSha=>({...config(),expectedReleaseSha})),...['token','authorization','headers','path','query','tenantId','bookingId','retry','mutations'].map(key=>({...config(),[key]:'PRIVATE'}))];
 for(const bad of invalid){let requested=false;await rejected(()=>runObservabilityProbe(bad,{fetchImpl:async()=>{requested=true;throw Error('PRIVATE');}}),'CONFIGURATION','configuration');assert(!requested);checks++;}
 for(const options of [null,[],{timeoutMs:0},{timeoutMs:10001},{timeoutMs:NaN},{fetchImpl:'PRIVATE'},{headers:{authorization:'PRIVATE'}},{target:'https://leadgate.example.test'},{retry:1}]){await rejected(()=>runObservabilityProbe(config(),options),'CONFIGURATION','configuration');checks++;}
 for(const field of ['target','expectedReleaseSha']){const bad=config();Object.defineProperty(bad,field,{get(){throw Error('PRIVATE_ACCESSOR');}});let called=false;await rejected(()=>runObservabilityProbe(bad,{fetchImpl:async()=>{called=true;throw Error('PRIVATE');}}),'CONFIGURATION');assert(!called);checks++;}
 const accessorOptions={};Object.defineProperty(accessorOptions,'timeoutMs',{enumerable:true,get(){throw Error('PRIVATE_OPTIONS');}});await rejected(()=>runObservabilityProbe(config(),accessorOptions),'CONFIGURATION');checks++;
 for(const vary of ['Origin, Accept-Encoding','origin, accept-encoding','Accept-Encoding,Origin',' ACCEPT-ENCODING\t,\tORIGIN ','ORIGIN',' origin ']){const x=fixture(value=>value.index===3?new Response(JSON.stringify(value.body),{status:value.status,headers:{...value.headers,vary}}):value.response);const evidence=await runObservabilityProbe(config(),{fetchImpl:x.fetchImpl});assert.equal(evidence.result,'PASS');assert.equal(evidence.checks.length,5);assert.equal(x.calls.length,5);assert(!JSON.stringify(evidence).includes('Accept-Encoding'));checks++;}
 for(const vary of [null,'','Accept-Encoding','*','Origin,*','Origin, origin','Origin, Accept-Encoding, ACCEPT-ENCODING','Origin,,Accept-Encoding',',Origin','Origin,','Origin; Accept-Encoding','Origin Accept-Encoding','Origin, PRIVATE','Origin, "Accept-Encoding"']){const x=fixture(value=>{if(value.index!==3)return value.response;const headers={...value.headers};if(vary===null)delete headers.vary;else headers.vary=vary;return new Response(JSON.stringify(value.body),{status:value.status,headers});});await rejected(()=>runObservabilityProbe(config(),{fetchImpl:x.fetchImpl}),'RESPONSE','anonymous_owner_history');assert.equal(x.calls.length,4);checks++;}
 const faults=[['status',0,({body,headers})=>new Response(JSON.stringify(body),{status:503,headers})],['extra health',0,({headers})=>new Response(JSON.stringify({status:'ok',PII:'PRIVATE'}),{headers})],['wrong readiness',1,({headers})=>new Response(JSON.stringify({status:'not-ready'}),{headers})],['SHA mismatch',2,({body,headers})=>new Response(JSON.stringify({...body,releaseSha:'a'.repeat(40)}),{headers})],['nonstaging release',2,({body,headers})=>new Response(JSON.stringify({...body,environment:'production'}),{headers})],['widened version',2,({body,headers})=>new Response(JSON.stringify({...body,env:'PRIVATE'}),{headers})],['version type',2,({body,headers})=>new Response(JSON.stringify({...body,schemaVersion:2}),{headers})],['bad denial',3,({headers,status})=>new Response(JSON.stringify({ok:true,data:{recipient:'PRIVATE'}}),{headers,status})],['foreign CORS',4,({body,headers,status})=>new Response(JSON.stringify(body),{headers:{...headers,'access-control-allow-origin':owner},status})],['owner missing CORS',3,({body,headers,status})=>{delete headers['access-control-allow-origin'];return new Response(JSON.stringify(body),{headers,status});}],['wrong owner CORS',3,({body,headers,status})=>new Response(JSON.stringify(body),{headers:{...headers,'access-control-allow-origin':'https://PRIVATE.example.test'},status})],['cookies',0,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'set-cookie':'PRIVATE'}})],['credentials CORS',0,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'access-control-allow-credentials':'true'}})],['cache',0,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'cache-control':'public'}})],['contenttype',0,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'content-type':'text/html'}})],['request ID',0,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'x-request-id':'PRIVATE'}})],['spoofed ID',3,({body,headers,status})=>new Response(JSON.stringify(body),{headers:{...headers,'x-request-id':'00000000-0000-4000-8000-000000000001'},status})],['duplicate ID',1,({body,headers})=>new Response(JSON.stringify(body),{headers:{...headers,'x-request-id':identifier(1)}})],['malformed JSON',0,({headers})=>new Response('PRIVATE not JSON',{headers})],['oversized body',0,({headers})=>new Response('PRIVATE'.repeat(1000),{headers})],['redirect status',0,({headers})=>new Response('PRIVATE',{status:302,headers})],['followed redirect',0,({response})=>{Object.defineProperty(response,'redirected',{value:true});return response;}],['echoed canary',3,({body,headers,status})=>new Response(JSON.stringify({...body,canary:'lumin_observability_query_canary'}),{headers,status})],['missing nosniff',0,({body,headers})=>{delete headers['x-content-type-options'];return new Response(JSON.stringify(body),{headers});}],['wrong owner vary',3,({body,headers,status})=>new Response(JSON.stringify(body),{headers:{...headers,vary:'PRIVATE'},status})],['foreign response URL',0,({response})=>{Object.defineProperty(response,'url',{value:'https://PRIVATE.example.test/'});return response;}]];
 for(const [_label,index,mutate] of faults){const x=fixture(value=>value.index===index?mutate(value):value.response);await rejected(()=>runObservabilityProbe(config(),{fetchImpl:x.fetchImpl}),'RESPONSE');assert.equal(x.calls.length,index+1,'no retry');checks++;}
 let requests=0;await rejected(()=>runObservabilityProbe(config(),{fetchImpl:async()=>{requests++;throw Error('PRIVATE_NETWORK_TOKEN');}}),'NETWORK','health');assert.equal(requests,1);checks++;
 let signal;await rejected(()=>runObservabilityProbe(config(),{fetchImpl:async(_url,options)=>{signal=options.signal;return new Promise(()=>{});},timeoutMs:10}),'NETWORK','health');assert(signal.aborted);checks++;
 const input=config(),mutation=fixture(value=>{input.expectedReleaseSha='PRIVATE_MUTATED_ENV';return value.response;});assert.equal((await runObservabilityProbe(input,{fetchImpl:mutation.fetchImpl})).releaseSha,sha);checks++;
 assert.deepEqual(parseObservabilityArgs(['--staging-read-only','--expected-release-sha',sha]),config());for(const args of [[],['--production'],['--staging-read-only','--target','https://leadgate.example.test'],['--staging-read-only','--expected-release-sha',sha,'--token','PRIVATE']]){assert.throws(()=>parseObservabilityArgs(args),error=>error.code==='CONFIGURATION'&&!error.message.includes('PRIVATE'));checks++;}
 const script=fileURLToPath(new URL('./phase-a-staging-observability.mjs',import.meta.url));const cli=spawnSync(process.execPath,[script,'--staging-read-only','--target','https://PRIVATE.example.test'],{encoding:'utf8',timeout:5000});assert.equal(cli.status,1);assert.deepEqual(JSON.parse(cli.stderr.trim()),{schemaVersion:1,result:'FAIL',code:'CONFIGURATION',check:'configuration',readOnly:true});assert(!cli.stderr.includes('PRIVATE'));checks++;
 const imported=spawnSync(process.execPath,['--input-type=module','-e',`globalThis.fetch=()=>{throw Error('NETWORK_ON_IMPORT');};await import(${JSON.stringify(pathToFileURL(script).href)});console.log('IMPORT_SAFE');`],{encoding:'utf8',timeout:5000});assert.equal(imported.status,0);assert.equal(imported.stdout.trim(),'IMPORT_SAFE');checks++;
 return {result:'PASS',scope:'mock observability verifier',checks,hostedRequests:0,readOnly:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await runSelfTest()));
