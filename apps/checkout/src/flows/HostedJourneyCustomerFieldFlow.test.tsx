import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PaidJourneyCustomerFieldPaymentError,type PublicRuntimeConfig,type PaidJourneyCustomerFieldSession} from '@lumin/runtime-client';
import {HostedJourneyCustomerFieldFlow} from './HostedJourneyCustomerFieldFlow';
import {paymentRecoveryKey} from './paymentRecoveryStorage';
const recoveryToken='v9r_'+'B'.repeat(42)+'A';
const prepareRecovery=vi.hoisted(()=>vi.fn<(session:PaidJourneyCustomerFieldSession, options:{origin:string;signal?:AbortSignal})=>Promise<unknown>>());
const readRecovery=vi.hoisted(()=>vi.fn<(installationId:string, options:{token:string;origin:string;expiresAt:string;signal?:AbortSignal})=>Promise<unknown>>());
vi.mock('@lumin/runtime-client',async importOriginal=>{
 const runtime=await importOriginal<typeof import('@lumin/runtime-client')>();
 return {...runtime,createRuntimeClient:(...args:Parameters<typeof runtime.createRuntimeClient>)=>({
  ...runtime.createRuntimeClient(...args),preparePaidJourneyCustomerFieldPaymentRecovery:prepareRecovery,readPaidJourneyCustomerFieldPaymentRecovery:readRecovery,
 })};
});
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const config:PublicRuntimeConfig={mode:'supabase',environment:'staging',apiOrigin:'https://api.example',flowApiOrigin:'https://api.example',supabaseUrl:'https://child.supabase.co',supabasePublishableKey:'sb_publishable_stagingpublic',tenantId:id};
function snapshot(name='Published cleaning') {return {versionId:id,renderSchemaVersion:9,submissionMode:'paid_journey_customer_field_request',paymentMode:'staging_mock',simulated:true,service:{id,name:'Home cleaning',durationMinutes:60,price:{amount:12500,currency:'USD'}},form:{name,presentation:{accentColor:'#0f766e',layout:'compact'},journey:{schemaVersion:1,stages:[{id:'service',kind:'service',label:'Service',enabled:true},{id:'options',kind:'options',label:'Disabled options',enabled:false},{id:'information',kind:'information',label:'Information',enabled:true},{id:'informational_access',kind:'informational',label:'Access details',enabled:true},{id:'schedule',kind:'schedule',label:'Schedule',enabled:true},{id:'review_payment',kind:'review_payment',label:'Payment',enabled:true},{id:'confirmation',kind:'confirmation',label:'Confirmation',enabled:true}]},customerFields:[{id:'custom_access',kind:'text',label:'Needs access?',required:true,maxLength:20},{id:'custom_note',kind:'text',label:'Access note',required:true,maxLength:40,when:{fieldId:'custom_access',equals:'yes'}}],fieldBindings:[{fieldId:'custom_access',stageId:'information'},{fieldId:'custom_note',stageId:'informational_access'}]}};}
const response=(data:unknown)=>new Response(JSON.stringify({ok:true,data}),{status:200});
function start(fetcher=vi.fn<typeof fetch>(async()=>response(snapshot()))){vi.stubGlobal('location',{protocol:'https:',origin:'https://checkout.example'});vi.stubGlobal('fetch',fetcher);return {view:render(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>),fetcher};}
async function ready(){await screen.findByRole('heading',{name:'Published cleaning'});}
const next=()=>fireEvent.click(screen.getByRole('button',{name:'Next preview step'}));
const previous=()=>fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));
it('completes the published Schedule, Information and Review order without backward navigation',async()=>{
 const published=snapshot();
 const stages=published.form.journey.stages;
 const [scheduleStep]=stages.splice(stages.findIndex(step=>step.kind==='schedule'),1);
 stages.splice(stages.findIndex(step=>step.kind==='information'),0,scheduleStep!);
 const transport=paymentTransport();
 const fetcher=vi.fn<typeof fetch>(async(url,init)=>{
  const path=new URL(String(url)).pathname;
  if(path.endsWith('/render'))return response(published);
  if(path.endsWith('/sessions'))return response({...sessionReceipt(),render:published});
  return transport(url,init);
 });
 start(fetcher);await ready();next();
 expect(screen.getByRole('heading',{name:'Schedule'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Request draft reservation'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Check available times'}));
 fireEvent.click(await screen.findByRole('radio'));
 next();
 fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'yes'}});
 next();
 fireEvent.change(screen.getByLabelText(/Access note/),{target:{value:'Use the side entrance'}});
 next();
 expect(screen.getByRole('heading',{name:'Payment'})).toBeVisible();
 expect(screen.getByText(/Selected time.*UTC/)).toBeVisible();
 expect(holdCalls(fetcher)).toHaveLength(0);
 expect(paymentCalls(fetcher)).toHaveLength(0);
 fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});
 fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'customer@example.test'}});
 expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();
 submitHold();
 await screen.findByText('Draft - not confirmed');
 expect(holdCalls(fetcher)).toHaveLength(1);
 expect(JSON.parse(String(holdCalls(fetcher)[0]![1]?.body)).answers).toEqual({custom_access:'yes',custom_note:'Use the side entrance'});
 fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
 await screen.findByText('Confirmed TEST / SIMULATED');
 expect(paymentCalls(fetcher)).toHaveLength(1);
 next();
 expect(screen.getByRole('heading',{name:'Confirmation'})).toBeVisible();
});
beforeEach(()=>{prepareRecovery.mockImplementation(async session=>({token:recoveryToken,installationId:session.installationId,expiresAt:new Date(session.expiresAt).toISOString()}));});
afterEach(()=>{cleanup();prepareRecovery.mockReset();readRecovery.mockReset();vi.unstubAllGlobals();vi.useRealTimers();vi.restoreAllMocks();sessionStorage.clear();});
it('loads only the exact public V9 origin endpoint, displays pinned price and never writes or stores answers',async()=>{const storage=vi.spyOn(Storage.prototype,'setItem'),{fetcher}=start();await ready();expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0]![0]).toBe('https://api.example/api/public/paid-journey-customer-field-installations/'+id+'/render');expect(fetcher.mock.calls[0]![1]?.headers).toEqual({Origin:'https://checkout.example'});expect(screen.getByText('$125.00')).toBeVisible();expect(screen.getByText(/60 minutes/)).toBeVisible();expect(screen.queryByText('Disabled options')).toBeNull();expect(screen.queryByRole('button',{name:'Booking submission not connected yet'})).toBeNull();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'yes'}});expect(storage).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(1);});
it('honors stage bindings, conditional visibility and forgets hidden answers across navigation',async()=>{start();await ready();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'yes'}});expect(screen.queryByLabelText(/Access note/)).toBeNull();next();fireEvent.change(screen.getByLabelText(/Access note/),{target:{value:'Private gate note'}});fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'no'}});next();expect(screen.queryByLabelText(/Access note/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'yes'}});next();expect(screen.getByLabelText(/Access note/)).toHaveValue('');});
it('has associated labels, explicit submission help, ordered navigation and truthful unavailable stages',async()=>{start();await ready();expect(screen.getByRole('button',{name:'Previous preview step'})).toBeDisabled();next();expect(screen.getByLabelText(/Needs access/)).toHaveAccessibleDescription('Sent only when you request a draft reservation');next();next();expect(screen.getByText(/No availability or reservation is claimed/)).toBeVisible();next();expect(screen.getByText(/No payment has been requested or received/)).toBeVisible();next();expect(screen.getByText(/No booking has been created or confirmed/)).toBeVisible();expect(screen.getByRole('button',{name:'Next preview step'})).toBeDisabled();});
it('moves keyboard focus to each stage heading',async()=>{start();await ready();next();await waitFor(()=>expect(screen.getByRole('heading',{name:'Information'})).toHaveFocus());});
it.each(['v8','money','binding','control'])('rejects malformed %s publication without trusted display or fallback',async kind=>{const value:any=snapshot();if(kind==='v8')value.renderSchemaVersion=8;if(kind==='money')value.service.price.amount=-1;if(kind==='binding')value.form.fieldBindings[0].stageId='schedule';if(kind==='control')value.form.name='Bad\u0000name';const {fetcher}=start(vi.fn(async()=>response(value)));await screen.findByRole('alert');expect(screen.queryByText('Home cleaning')).toBeNull();expect(fetcher).toHaveBeenCalledTimes(1);});
it('aborts unmount and ignores its late read',async()=>{let finish!:(r:Response)=>void;const {view,fetcher}=start(vi.fn(()=>new Promise(resolve=>finish=resolve)));view.unmount();expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);await act(async()=>finish(response(snapshot('Late private form'))));expect(screen.queryByText('Late private form')).toBeNull();});
it('suppresses A-B-A stale reads and clears local answers on context replacement',async()=>{const pending:Array<(r:Response)=>void>=[];const {view,fetcher}=start(vi.fn(()=>new Promise(resolve=>pending.push(resolve))));view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await act(async()=>{pending[0]!(response(snapshot('Old A')));pending[1]!(response(snapshot('Old B')));pending[2]!(response(snapshot()));});await ready();expect(screen.queryByText('Old A')).toBeNull();expect(screen.queryByText('Old B')).toBeNull();expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'private'}});view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);expect(screen.queryByDisplayValue('private')).toBeNull();});
it('bounds stalled reads, reports failure safely and does not auto retry',async()=>{vi.useFakeTimers();const {fetcher}=start(vi.fn(()=>new Promise(()=>{})));await act(async()=>vi.advanceTimersByTimeAsync(30000));expect(screen.getByRole('alert')).toHaveTextContent('No booking or payment was made');expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(fetcher).toHaveBeenCalledTimes(1);});
it.each([320,375,390,430,768,1280])('uses wrapping bounded controls at %ipx without fixed viewport dimensions',async width=>{vi.stubGlobal('innerWidth',width);start();await ready();next();const input=screen.getByLabelText(/Needs access/);expect(input).toHaveStyle({width:'100%',minWidth:'0',maxWidth:'100%',boxSizing:'border-box'});expect(screen.getByRole('navigation',{name:'Preview steps'})).toHaveStyle({flexWrap:'wrap'});expect(screen.getByRole('region',{name:'Published booking form preview'})).toHaveStyle({overflowWrap:'anywhere'});});
it('does not fetch outside connected HTTPS staging or for noncanonical installations',async()=>{vi.stubGlobal('location',{protocol:'https:',origin:'https://checkout.example'});const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);const view=render(<HostedJourneyCustomerFieldFlow installationId={id} config={{...config,environment:'production'}}/>);await screen.findByRole('alert');expect(fetcher).not.toHaveBeenCalled();view.rerender(<HostedJourneyCustomerFieldFlow installationId="not-a-uuid" config={config}/>);await screen.findByRole('alert');expect(fetcher).not.toHaveBeenCalled();});
it('delayed response-body A-B-A cannot revive old form metadata',async()=>{let finish!:(body:unknown)=>void;let count=0;const fetcher=vi.fn<typeof fetch>(async()=>++count===1?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:response(snapshot()));const {view}=start(fetcher);await waitFor(()=>expect(finish).toBeTypeOf('function'));view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await ready();await act(async()=>finish({ok:true,data:snapshot('Stale body A')}));expect(screen.queryByText('Stale body A')).toBeNull();});
it('rejects local control text and preserves Unicode text without transmitting it',async()=>{const {fetcher}=start();await ready();next();const input=screen.getByLabelText(/Needs access/);fireEvent.change(input,{target:{value:'Cafe ??'}});expect(input).toHaveValue('Cafe ??');fireEvent.change(input,{target:{value:'Bad\u0001'}});expect(input).toHaveValue('Cafe ??');expect(fetcher).toHaveBeenCalledTimes(1);});
it('uses currency minor-unit contract for zero-decimal server prices',async()=>{const value=snapshot();value.service.price.currency='JPY';value.service.price.amount=12500;start(vi.fn(async()=>response(value)));await ready();expect(screen.getByText('\u00a512,500')).toBeVisible();});
it('isolates accessible question identifiers across simultaneous previews',async()=>{start();await ready();render(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await waitFor(()=>expect(screen.getAllByRole('heading',{name:'Published cleaning'})).toHaveLength(2));for(const button of screen.getAllByRole('button',{name:'Next preview step'}))fireEvent.click(button);const inputs=screen.getAllByLabelText(/Needs access/);expect(inputs[0]!.id).not.toBe(inputs[1]!.id);});

const sessionReceipt=(expiresAt=new Date(Date.now()+900000).toISOString())=>({schemaVersion:2,installationId:id,sessionToken:'A'.repeat(43),expiresAt,render:snapshot()});
function schedulingTransport(options:{lostIssue?:boolean;lostRead?:boolean;empty?:boolean;malformed?:boolean;expiresAt?:string}={}){
 let issueCount=0,readCount=0;
 return vi.fn<typeof fetch>(async(url,init)=>{
  if(init?.method==='POST'){issueCount++;if(options.lostIssue)throw Error('private provider');return response(sessionReceipt(options.expiresAt));}
  const target=new URL(String(url));if(target.pathname.endsWith('/availability')){readCount++;if(options.lostRead&&readCount===1)throw Error('private provider');const from=Date.parse(target.searchParams.get('from')!),start=new Date(from+9*3600000).toISOString(),end=new Date(from+10*3600000).toISOString();return response({schemaVersion:2,installationId:id,versionId:options.malformed?other:id,serviceId:id,durationMinutes:60,slots:options.empty?[]:[{start,end,remainingCapacity:1}]});}
  return response(snapshot());
 });
}
async function schedule(){await ready();next();next();next();expect(screen.getByRole('heading',{name:'Schedule'})).toBeVisible();}
it('explicit check uses one session POST then scoped availability GET and local selection without financial writes',async()=>{const storage=vi.spyOn(Storage.prototype,'setItem'),fetcher=schedulingTransport();start(fetcher);await schedule();expect(fetcher).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'Check available times'}));const radio=await screen.findByRole('radio');expect(fetcher).toHaveBeenCalledTimes(3);const issue=fetcher.mock.calls[1]!,read=fetcher.mock.calls[2]!;expect(issue[1]?.method).toBe('POST');expect(issue[1]?.body).toBe('{}');expect(issue[1]?.headers).toEqual({Origin:'https://checkout.example','Content-Type':'application/json'});expect(String(read[0])).toContain('/api/public/paid-journey-customer-field-flow-sessions/availability?from=');expect(read[1]?.headers).toEqual({Origin:'https://checkout.example',Authorization:'Bearer '+'A'.repeat(43)});fireEvent.click(radio);expect(screen.getByText(/Selected locally/)).toBeVisible();expect(fetcher).toHaveBeenCalledTimes(3);expect(storage).not.toHaveBeenCalled();expect(document.body.textContent).not.toContain('A'.repeat(43));expect(screen.queryByRole('button',{name:'Booking submission not connected yet'})).toBeNull();await waitFor(()=>expect(screen.getByLabelText('Scheduling results')).toHaveFocus());});
it('explicit recheck and date change reuse only GET, clear old selection and preserve local answers',async()=>{const fetcher=schedulingTransport();start(fetcher);await ready();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'yes'}});next();fireEvent.change(screen.getByLabelText(/Access note/),{target:{value:'Private local note'}});next();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));fireEvent.click(await screen.findByRole('radio'));const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);fireEvent.change(screen.getByLabelText('Date to check (UTC)'),{target:{value:day}});expect(screen.queryByRole('radio')).toBeNull();expect(screen.queryByText(/Selected locally/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Check available times again'}));await screen.findByRole('radio');expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));expect(screen.getByLabelText(/Access note/)).toHaveValue('Private local note');});
it('lost issuance is fenced through preview reload and never auto-retried or replaced',async()=>{const fetcher=schedulingTransport({lostIssue:true});start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await screen.findByText(/Session creation could not be verified/);expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Reload published preview'}));await schedule();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);expect(fetcher).toHaveBeenCalledTimes(3);});
it('availability failure permits only explicit GET retry on the same session',async()=>{const fetcher=schedulingTransport({lostRead:true});start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await screen.findByText(/Available times could not be verified/);expect(fetcher).toHaveBeenCalledTimes(3);fireEvent.click(screen.getByRole('button',{name:'Check available times again'}));await screen.findByRole('radio');expect(fetcher).toHaveBeenCalledTimes(4);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);});
it.each(['empty','malformed'])('displays truthful %s availability without invented slots',async mode=>{const fetcher=schedulingTransport({empty:mode==='empty',malformed:mode==='malformed'});start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await screen.findByText(mode==='empty'?/No available times were returned/:/Available times could not be verified/);expect(screen.queryByRole('radio')).toBeNull();expect(screen.getByText('$125.00')).toBeVisible();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);});
it('double click while session body is pending sends once and late A-B-A response cannot revive capability',async()=>{let finish!:(value:unknown)=>void;const ordinary=schedulingTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>init?.method==='POST'?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:ordinary(url,init));const {view}=start(fetcher);await schedule();const button=screen.getByRole('button',{name:'Check available times'});fireEvent.click(button);fireEvent.click(button);await waitFor(()=>expect(finish).toBeTypeOf('function'));expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await schedule();await act(async()=>finish({ok:true,data:sessionReceipt()}));expect(screen.queryByRole('radio')).toBeNull();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher.mock.calls.some(([url])=>String(url).includes('/availability?'))).toBe(false);});
it('aborts stalled issuance at deadline and never issues again after delayed completion',async()=>{let finish!:(value:unknown)=>void;const fetcher=vi.fn<typeof fetch>(async(_url,init)=>init?.method==='POST'?({status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)}) as Response:response(snapshot()));start(fetcher);await schedule();vi.useFakeTimers();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await act(async()=>{await Promise.resolve();await vi.advanceTimersByTimeAsync(30000);});expect(screen.getByText(/Session creation could not be verified/)).toBeVisible();await act(async()=>finish({ok:true,data:sessionReceipt()}));expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher).toHaveBeenCalledTimes(2);});
it('session expiry clears displayed slots and local schedule without renewal or financial calls',async()=>{const expiry=new Date(Date.now()+60000).toISOString(),fetcher=schedulingTransport({expiresAt:expiry});start(fetcher);await schedule();vi.useFakeTimers();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await vi.advanceTimersByTimeAsync(0);});fireEvent.click(screen.getByRole('radio'));await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(screen.queryByRole('radio')).toBeNull();expect(screen.queryByText(/Selected locally/)).toBeNull();expect(screen.getByText(/This scheduling session expired/)).toBeVisible();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher).toHaveBeenCalledTimes(3);});

it('issued version or price mismatch never reads availability or retries issuance',async()=>{const ordinary=schedulingTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>{if(init?.method==='POST'){const r=sessionReceipt();r.render.service.price.amount=1;return response(r);}return ordinary(url,init);});start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await screen.findByText(/Session creation could not be verified/);expect(screen.queryByRole('radio')).toBeNull();expect(screen.getByText('$125.00')).toBeVisible();expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls.some(([url])=>String(url).includes('/availability?'))).toBe(false);expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();});
it('late availability body cannot revive old selection after context A-B-A',async()=>{let finish!:(value:unknown)=>void;const ordinary=schedulingTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>String(url).includes('/availability?')?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:ordinary(url,init));const {view}=start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));const request=fetcher.mock.calls.find(([url])=>String(url).includes('/availability?'))!,from=Date.parse(new URL(String(request[0])).searchParams.get('from')!);view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await schedule();await act(async()=>finish({ok:true,data:{schemaVersion:2,installationId:id,versionId:id,serviceId:id,durationMinutes:60,slots:[{start:new Date(from+9*3600000).toISOString(),end:new Date(from+10*3600000).toISOString(),remainingCapacity:1}]}}));expect(request[1]?.signal?.aborted).toBe(true);expect(screen.queryByRole('radio')).toBeNull();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);});

function holdTransport(options:{lost?:boolean;conflict?:boolean;forged?:boolean;expiry?:string;sessionExpiry?:string}={}){const ordinary=schedulingTransport({expiresAt:options.sessionExpiry});return vi.fn<typeof fetch>(async(url,init)=>{if(new URL(String(url)).pathname.endsWith('/hold')){if(options.lost)throw Error('private');if(options.conflict)return new Response(JSON.stringify({ok:false,code:'CONFLICT'}),{status:409});const input=JSON.parse(String(init?.body)),bookingId=other,holdId='33333333-3333-4333-8333-333333333333';return response({schemaVersion:2,installationId:id,versionId:id,serviceId:id,bookingId,reference:'LMN-'+bookingId.replaceAll('-','').toUpperCase(),state:'draft',confirmed:options.forged??false,paymentMode:'unavailable',slot:{start:input.requestedStart,end:new Date(Date.parse(input.requestedStart)+3600000).toISOString()},holdId,status:'active',expiresAt:options.expiry??new Date(Date.now()+300000).toISOString(),replayed:false});}return ordinary(url,init);});}
async function prepareHold(){await ready();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'no'}});next();next();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));fireEvent.click(await screen.findByRole('radio'));next();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'customer@example.test'}});}
const submitHold=()=>fireEvent.submit(screen.getByRole('form',{name:'Draft reservation details'}));
const holdCalls=(fetcher:ReturnType<typeof holdTransport>)=>fetcher.mock.calls.filter(([url])=>new URL(String(url)).pathname.endsWith('/hold'));
it('holds original SDK-provenance slot once, sends validated visible answers and displays only draft/unavailable receipt',async()=>{const storage=vi.spyOn(Storage.prototype,'setItem'),fetcher=holdTransport();start(fetcher);await prepareHold();submitHold();await screen.findByText('Draft - not confirmed');expect(holdCalls(fetcher)).toHaveLength(1);const request=holdCalls(fetcher)[0]!,body=JSON.parse(String(request[1]?.body));expect(body.schemaVersion).toBe(2);expect(body.idempotencyKey).toMatch(/^v9_checkout_[0-9a-f-]{36}$/);expect(body.customer).toEqual({name:'Staging Customer',email:'customer@example.test'});expect(body.answers).toEqual({custom_access:'no'});expect(body).not.toHaveProperty('price');expect(request[1]?.headers).toEqual({Origin:'https://checkout.example',Authorization:'Bearer '+'A'.repeat(43),'Content-Type':'application/json'});expect(screen.getByLabelText('Customer name')).toHaveValue('');expect(screen.getByLabelText('Customer name')).toBeDisabled();expect(screen.getByRole('button',{name:'Reload published preview'})).toBeDisabled();expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();expect(storage).not.toHaveBeenCalled();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);await waitFor(()=>expect(screen.getByLabelText('Draft reservation result')).toHaveFocus());previous();expect(screen.getByRole('radio')).toBeDisabled();});
it.each(['lost','conflict','forged'])('clears private data and never retries or shows success after %s hold outcome',async mode=>{const fetcher=holdTransport({lost:mode==='lost',conflict:mode==='conflict',forged:mode==='forged'});start(fetcher);await prepareHold();submitHold();await screen.findByText(mode==='conflict'?/reservation request was rejected/:/Reservation response is unverified/);expect(screen.queryByText('Draft - not confirmed')).toBeNull();expect(screen.queryByDisplayValue('Staging Customer')).toBeNull();expect(screen.queryByDisplayValue('customer@example.test')).toBeNull();expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Reload published preview'}));await schedule();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();next();submitHold();expect(holdCalls(fetcher)).toHaveLength(1);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});
it('rejects incomplete customer or required published answers before any hold dispatch',async()=>{const fetcher=holdTransport();start(fetcher);await schedule();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));fireEvent.click(await screen.findByRole('radio'));next();submitHold();expect(screen.getByText(/Enter a name and valid email/)).toBeVisible();expect(holdCalls(fetcher)).toHaveLength(0);fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'customer@example.test'}});submitHold();expect(screen.getByText(/Complete the required published questions/)).toBeVisible();expect(holdCalls(fetcher)).toHaveLength(0);expect(screen.getByRole('button',{name:'Request draft reservation'})).not.toBeDisabled();});
it('duplicate submission is fenced immediately and late A-B-A hold response cannot revive receipt or private input',async()=>{let finish!:(value:unknown)=>void;const ordinary=holdTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>new URL(String(url)).pathname.endsWith('/hold')?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:ordinary(url,init));const {view}=start(fetcher);await prepareHold();submitHold();submitHold();await waitFor(()=>expect(finish).toBeTypeOf('function'));expect(holdCalls(fetcher)).toHaveLength(1);expect(screen.getByRole('button',{name:'Requesting draft reservation'})).toBeDisabled();view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);expect(screen.queryByDisplayValue('Staging Customer')).toBeNull();view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await schedule();const request=holdCalls(fetcher)[0]!,r=await ordinary(request[0],request[1]);await act(async()=>finish(await r.json()));expect(request[1]?.signal?.aborted).toBe(true);expect(screen.queryByText('Draft - not confirmed')).toBeNull();next();expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();expect(screen.getByText(/earlier reservation attempt remains blocked/)).toBeVisible();});
it('unmount aborts a held request and drops late private receipt',async()=>{let finish!:(value:unknown)=>void;const ordinary=holdTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>new URL(String(url)).pathname.endsWith('/hold')?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:ordinary(url,init));const {view}=start(fetcher);await prepareHold();submitHold();await waitFor(()=>expect(finish).toBeTypeOf('function'));const request=holdCalls(fetcher)[0]!;view.unmount();expect(request[1]?.signal?.aborted).toBe(true);await act(async()=>finish({ok:true,data:{reference:'private late receipt'}}));expect(screen.queryByText('private late receipt')).toBeNull();expect(holdCalls(fetcher)).toHaveLength(1);});
it('unknown deadline clears customer and answers, with no repeated hold or session issuance',async()=>{let finish!:(value:unknown)=>void;const ordinary=holdTransport(),fetcher=vi.fn<typeof fetch>(async(url,init)=>new URL(String(url)).pathname.endsWith('/hold')?{status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response:ordinary(url,init));start(fetcher);await prepareHold();vi.useFakeTimers();submitHold();await act(async()=>{await Promise.resolve();await vi.advanceTimersByTimeAsync(30000);});expect(screen.getByText(/Reservation response is unverified/)).toBeVisible();expect(screen.getByLabelText('Customer name')).toHaveValue('');expect(screen.queryByDisplayValue('customer@example.test')).toBeNull();await act(async()=>finish({ok:true,data:{}}));submitHold();expect(holdCalls(fetcher)).toHaveLength(1);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});
it('hold expiry removes authoritative receipt and never reports payment or confirmation or reissues',async()=>{const expiry=new Date(Date.now()+60000).toISOString(),fetcher=holdTransport({expiry});start(fetcher);await prepareHold();vi.useFakeTimers();await act(async()=>{submitHold();await vi.advanceTimersByTimeAsync(0);});expect(screen.getByText('Draft - not confirmed')).toBeVisible();await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(screen.queryByText('Draft - not confirmed')).toBeNull();expect(screen.getByText(/hold receipt expired/)).toBeVisible();expect(screen.getByLabelText('Customer name')).toHaveValue('');expect(screen.getByLabelText('Customer email')).toHaveValue('');expect(screen.getByLabelText('Customer name')).toBeDisabled();expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();expect(holdCalls(fetcher)).toHaveLength(1);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});

it.each([' bad name ', 'Bad\u0001name'])('rejects malformed customer text before any hold attempt or private writer fence',async name=>{const fetcher=holdTransport();start(fetcher);await prepareHold();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:name}});submitHold();expect(screen.getByText(/Enter a name and valid email/)).toBeVisible();expect(holdCalls(fetcher)).toHaveLength(0);expect(screen.getByRole('button',{name:'Request draft reservation'})).not.toBeDisabled();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Corrected Customer'}});submitHold();await screen.findByText('Draft - not confirmed');expect(holdCalls(fetcher)).toHaveLength(1);});

it('confirmation view truthfully acknowledges a draft may exist without claiming a completed booking',async()=>{const fetcher=holdTransport();start(fetcher);await prepareHold();submitHold();await screen.findByText('Draft - not confirmed');next();expect(screen.getByText(/A draft reservation may exist/)).toBeVisible();expect(screen.queryByText('No booking has been created or confirmed by this preview.')).toBeNull();expect(screen.getByText(/Real payments are unavailable/)).toBeVisible();expect(holdCalls(fetcher)).toHaveLength(1);});

it('session expiry after a verified hold retains honest draft uncertainty and no renewal',async()=>{const ordinary=schedulingTransport({expiresAt:new Date(Date.now()+60000).toISOString()}),held=holdTransport();const fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/hold')?held(url,init):ordinary(url,init));start(fetcher);await ready();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'no'}});next();next();vi.useFakeTimers();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await vi.advanceTimersByTimeAsync(0);});fireEvent.click(screen.getByRole('radio'));next();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'staging@example.test'}});await act(async()=>{submitHold();await vi.advanceTimersByTimeAsync(0);});expect(screen.getByText('Draft - not confirmed')).toBeVisible();await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(screen.queryByText('Draft - not confirmed')).toBeNull();expect(screen.getByLabelText('Draft reservation result')).toHaveTextContent(/A draft may exist/);expect(screen.getByLabelText('Customer name')).toHaveValue('');expect(screen.getByLabelText('Customer email')).toHaveValue('');expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();previous();expect(screen.getByText(/An earlier draft reservation may exist/)).toBeVisible();expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});
it('failed public reload after unknown hold never claims no booking and never repeats writes',async()=>{const ordinary=holdTransport({lost:true});let renders=0;const fetcher=vi.fn<typeof fetch>((url,init)=>{if(new URL(String(url)).pathname.endsWith('/render')&&++renders>1)return Promise.resolve(new Response(JSON.stringify({ok:false,code:'NOT_AVAILABLE'}),{status:404}));return ordinary(url,init);});start(fetcher);await prepareHold();submitHold();await screen.findByText(/Reservation response is unverified/);fireEvent.click(screen.getByRole('button',{name:'Reload published preview'}));await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('An earlier draft reservation may exist');expect(screen.getByRole('alert')).not.toHaveTextContent('No booking or payment was made');expect(screen.queryByDisplayValue('Staging Customer')).toBeNull();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});
it('verified 409 permits only deliberate fresh same-session availability and a new explicit slot/key',async()=>{const ordinary=holdTransport();let holds=0,reads=0;const fetcher=vi.fn<typeof fetch>(async(url,init)=>{const path=new URL(String(url)).pathname;if(path.endsWith('/hold')&&++holds===1)return new Response(JSON.stringify({ok:false,code:'CONFLICT'}),{status:409});const result=await ordinary(url,init);if(path.endsWith('/availability')&&++reads===2){const value=await result.json();value.data.slots[0].start=new Date(Date.parse(value.data.slots[0].start)+3600000).toISOString();value.data.slots[0].end=new Date(Date.parse(value.data.slots[0].end)+3600000).toISOString();return new Response(JSON.stringify(value),{status:200});}return result;});start(fetcher);await prepareHold();submitHold();await screen.findByText(/reservation request was rejected/);expect(screen.getByLabelText('Customer name')).toHaveValue('');expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();expect(screen.queryByRole('radio')).toBeNull();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);fireEvent.click(screen.getByRole('button',{name:'Check other available times'}));const radio=await screen.findByRole('radio');expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);fireEvent.click(radio);fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));fireEvent.click(screen.getByRole('button',{name:'Previous preview step'}));fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'no'}});next();next();next();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'staging@example.test'}});submitHold();await screen.findByText('Draft - not confirmed');const calls=holdCalls(fetcher);expect(calls).toHaveLength(2);const first=JSON.parse(String(calls[0]![1]?.body)),second=JSON.parse(String(calls[1]![1]?.body));expect(second.idempotencyKey).not.toBe(first.idempotencyKey);expect(second.requestedStart).not.toBe(first.requestedStart);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});
it('unknown hold never exposes deterministic rejection recovery or another POST',async()=>{const fetcher=holdTransport({lost:true});start(fetcher);await prepareHold();submitHold();await screen.findByText(/Reservation response is unverified/);expect(screen.queryByRole('button',{name:'Check other available times'})).toBeNull();expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();previous();fireEvent.click(screen.getByRole('button',{name:'Check available times'}));next();submitHold();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});

const paidReceipt=()=>({schemaVersion:2,installationId:id,versionId:id,serviceId:id,bookingId:other,paymentId:'44444444-4444-4444-8444-444444444444',reference:'LMN-'+other.replaceAll('-','').toUpperCase(),state:'confirmed',replayed:false,provider:'staging_mock',simulated:true,realPayment:false,productionMoney:false,amount:12500,currency:'USD'});
function paymentTransport(options:{lost?:boolean;forged?:'amount'|'production'|'alias';rejectFirst?:boolean;holdExpiry?:string;sessionExpiry?:string}={}){const ordinary=holdTransport({expiry:options.holdExpiry,sessionExpiry:options.sessionExpiry});let paid=0;return vi.fn<typeof fetch>(async(url,init)=>{if(new URL(String(url)).pathname.endsWith('/mock-payment')){paid++;if(options.lost)throw Error('private test payment diagnostic');if(options.rejectFirst&&paid===1)return new Response(JSON.stringify({ok:false,code:'CONFLICT'}),{status:409});const data=paidReceipt();if(options.forged==='amount')data.amount=1;if(options.forged==='production')(data as any).productionMoney=true;if(options.forged==='alias')data.bookingId=id;return response(data);}return ordinary(url,init);});}
const paymentCalls=(fetcher:ReturnType<typeof paymentTransport>)=>fetcher.mock.calls.filter(([url])=>new URL(String(url)).pathname.endsWith('/mock-payment'));
async function prepareTestPayment(){await prepareHold();submitHold();await screen.findByText('Draft - not confirmed');}
it('explicit TEST payment uses original verified hold once and shows only server simulated confirmation',async()=>{const fetcher=paymentTransport(),storage=vi.spyOn(Storage.prototype,'setItem');start(fetcher);await prepareTestPayment();expect(paymentCalls(fetcher)).toHaveLength(0);fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await screen.findByText('Confirmed TEST / SIMULATED');expect(paymentCalls(fetcher)).toHaveLength(1);const call=paymentCalls(fetcher)[0]!;expect(call[1]?.body).toBe('{}');expect(call[1]?.headers).toEqual({Origin:'https://checkout.example',Authorization:'Bearer '+'A'.repeat(43),'Content-Type':'application/json'});expect(screen.getByText('$125.00 USD')).toBeVisible();expect(screen.getByText(other)).toBeVisible();expect(screen.queryByText('Draft - not confirmed')).toBeNull();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();await waitFor(()=>expect(screen.getByLabelText('TEST payment result')).toHaveFocus());next();expect(screen.getByText('The server confirmed this TEST booking with a SIMULATED payment. No real money moved.')).toBeVisible();expect(storage).toHaveBeenCalledExactlyOnceWith(paymentRecoveryKey('https://api.example','https://checkout.example',id),expect.stringContaining(recoveryToken));expect(document.body.textContent).not.toContain('A'.repeat(43));expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});
it('test payment is disabled without a verified current draft hold and never falls back',async()=>{const fetcher=paymentTransport();start(fetcher);await schedule();next();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0);});
it('returns an owner-published checkout with no selected time to the scheduling step without a write',async()=>{
 const fetcher=paymentTransport();
 start(fetcher);await schedule();next();
 expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Return to scheduling'}));
 await waitFor(()=>expect(screen.getByRole('heading',{name:'Schedule'})).toHaveFocus());
 expect(screen.getByRole('button',{name:'Check available times'})).toBeEnabled();
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0);
});
it.each(['amount','production','alias'] as const)('forged %s payment receipt never confirms and retains no-repeat uncertainty',async forged=>{const fetcher=paymentTransport({forged});start(fetcher);await prepareTestPayment();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await screen.findByText(/TEST payment response is unverified/);expect(screen.queryByText('Confirmed TEST \/ SIMULATED')).toBeNull();expect(screen.queryByText('Draft - not confirmed')).toBeNull();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));expect(paymentCalls(fetcher)).toHaveLength(1);next();expect(screen.getByText(/A TEST payment or confirmation may exist/)).toBeVisible();});
it('lost payment plus failed context replacement stays honest and cannot reissue or retry',async()=>{const ordinary=paymentTransport({lost:true});let reads=0;const fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/render')&&++reads>1?Promise.resolve(new Response(JSON.stringify({ok:false,code:'NOT_AVAILABLE'}),{status:404})):ordinary(url,init));const {view}=start(fetcher);await prepareTestPayment();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await screen.findByText(/TEST payment response is unverified/);expect(screen.getByRole('button',{name:'Reload published preview'})).toBeDisabled();view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('An earlier test payment or confirmation may exist');expect(screen.getByRole('alert')).not.toHaveTextContent('No booking or payment was made');expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});
it('known deterministic payment rejection permits only another explicit same-hold action',async()=>{const fetcher=paymentTransport({rejectFirst:true});start(fetcher);await prepareTestPayment();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await screen.findByText(/TEST payment was rejected/);expect(paymentCalls(fetcher)).toHaveLength(1);expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeEnabled();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await screen.findByText('Confirmed TEST / SIMULATED');expect(paymentCalls(fetcher)).toHaveLength(2);expect(paymentCalls(fetcher).map(call=>call[1]?.body)).toEqual(['{}','{}']);expect(holdCalls(fetcher)).toHaveLength(1);});
it('duplicate test-payment clicks dispatch once and context A-B-A cannot revive a late confirmation',async()=>{let finish!:(value:unknown)=>void;const ordinary=paymentTransport(),fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/mock-payment')?Promise.resolve({status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response):ordinary(url,init));const {view}=start(fetcher);await prepareTestPayment();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));fireEvent.click(screen.getByRole('button',{name:'Preparing test payment'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));expect(paymentCalls(fetcher)).toHaveLength(1);view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);await schedule();next();await act(async()=>finish({ok:true,data:paidReceipt()}));expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();expect(screen.getByText(/An earlier TEST payment may have confirmed/)).toBeVisible();expect(paymentCalls(fetcher)[0]![1]?.signal?.aborted).toBe(true);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});
it('unmount aborts a pending test payment and never accepts its late confirmation',async()=>{let finish!:(value:unknown)=>void;const ordinary=paymentTransport(),fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/mock-payment')?Promise.resolve({status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response):ordinary(url,init));const {view}=start(fetcher);await prepareTestPayment();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));view.unmount();expect(paymentCalls(fetcher)[0]![1]?.signal?.aborted).toBe(true);await act(async()=>finish({ok:true,data:paidReceipt()}));expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();expect(paymentCalls(fetcher)).toHaveLength(1);});
async function prepareTimedPayment(){await ready();next();fireEvent.change(screen.getByLabelText(/Needs access/),{target:{value:'no'}});next();next();vi.useFakeTimers();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Check available times'}));await vi.advanceTimersByTimeAsync(0);});fireEvent.click(screen.getByRole('radio'));next();fireEvent.change(screen.getByLabelText('Customer name'),{target:{value:'Staging Customer'}});fireEvent.change(screen.getByLabelText('Customer email'),{target:{value:'customer@example.test'}});await act(async()=>{submitHold();await vi.advanceTimersByTimeAsync(0);});}
it('confirmed test booking survives consumed original hold deadline but hides receipt at session expiry',async()=>{const fetcher=paymentTransport({holdExpiry:new Date(Date.now()+60000).toISOString()});start(fetcher);await prepareTimedPayment();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await vi.advanceTimersByTimeAsync(0);});expect(screen.getByText('Confirmed TEST / SIMULATED')).toBeVisible();await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(screen.getByText('Confirmed TEST / SIMULATED')).toBeVisible();expect(screen.queryByText(/hold receipt expired/)).toBeNull();await act(async()=>vi.advanceTimersByTimeAsync(900000));expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();expect(screen.getByText(/TEST confirmation was previously verified/)).toBeVisible();expect(paymentCalls(fetcher)).toHaveLength(1);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});
it('original hold expiry during payment rejects late confirmation and never retries',async()=>{let finish!:(value:unknown)=>void;const ordinary=paymentTransport({holdExpiry:new Date(Date.now()+60000).toISOString()}),fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/mock-payment')?Promise.resolve({status:200,redirected:false,json:()=>new Promise(resolve=>finish=resolve)} as Response):ordinary(url,init));start(fetcher);await prepareTimedPayment();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await vi.advanceTimersByTimeAsync(0);});await act(async()=>vi.advanceTimersByTimeAsync(60000));await act(async()=>finish({ok:true,data:paidReceipt()}));expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();expect(screen.getByText(/test payment result is unverified after the original hold deadline/)).toBeVisible();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();expect(paymentCalls(fetcher)[0]![1]?.signal?.aborted).toBe(true);expect(paymentCalls(fetcher)).toHaveLength(1);});
it('payment response deadline aborts and honest unknown is never retried by reload',async()=>{const ordinary=paymentTransport(),fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/mock-payment')?new Promise(()=>{}):ordinary(url,init));start(fetcher);await prepareTestPayment();vi.useFakeTimers();await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await vi.advanceTimersByTimeAsync(30000);});expect(screen.getByText(/TEST payment response is unverified/)).toBeVisible();expect(paymentCalls(fetcher)[0]![1]?.signal?.aborted).toBe(true);await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Reload published preview'}));await vi.advanceTimersByTimeAsync(0);});expect(paymentCalls(fetcher)).toHaveLength(1);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);});

it('expired draft hold prevents even an intentional test payment before any financial dispatch',async()=>{const fetcher=paymentTransport({holdExpiry:new Date(Date.now()+60000).toISOString()});start(fetcher);await prepareTimedPayment();expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeEnabled();await act(async()=>vi.advanceTimersByTimeAsync(60000));expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));expect(paymentCalls(fetcher)).toHaveLength(0);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);});


const recoveredStatus=()=>({
 schemaVersion:2,status:'confirmed',installationId:id,versionId:id,serviceId:id,
 reference:paidReceipt().reference,amount:12500,currency:'USD',simulated:true,
});
const checkPaymentStatus=()=>fireEvent.click(screen.getByRole('button',{name:'Check payment status'}));
async function ambiguousPayment(){
 fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
 await screen.findByText(/TEST payment response is unverified/);
}

it('checks the original uncertain TEST payment only on explicit clicks and renders only verified status facts',async()=>{
 const fetcher=paymentTransport({lost:true});
 readRecovery.mockResolvedValueOnce({schemaVersion:2,status:'unverified'}).mockResolvedValueOnce(recoveredStatus());
 start(fetcher);await prepareTestPayment();
 expect(screen.queryByRole('button',{name:'Check payment status'})).toBeNull();
 await ambiguousPayment();
 expect(readRecovery).not.toHaveBeenCalled();
 checkPaymentStatus();
 await screen.findByText(/The server did not verify a TEST confirmation/);
 expect(readRecovery).toHaveBeenCalledExactlyOnceWith(id,{token:recoveryToken,origin:'https://checkout.example',expiresAt:expect.any(String),signal:expect.any(AbortSignal)});
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
 expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();
 checkPaymentStatus();
 const result=await screen.findByLabelText('TEST payment result');
 await waitFor(()=>expect(result).toHaveTextContent('Confirmed TEST / SIMULATED'));
 expect(result).toHaveTextContent(recoveredStatus().reference);
 expect(result).toHaveTextContent('$125.00 USD');
 expect(result).not.toHaveTextContent('Server booking ID');
 expect(result).not.toHaveTextContent('Provider');
 expect(screen.queryByRole('button',{name:'Check payment status'})).toBeNull();
 next();expect(screen.getByText('The server confirmed this TEST booking with a SIMULATED payment. No real money moved.')).toBeVisible();
 expect(readRecovery).toHaveBeenCalledTimes(2);
 expect(paymentCalls(fetcher)).toHaveLength(1);
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);
});

it('releases a timed-out status check and ignores its late response without replaying payment',async()=>{
 let finish!:(value:unknown)=>void;
 const fetcher=paymentTransport({lost:true});
 readRecovery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve)).mockResolvedValueOnce({schemaVersion:2,status:'unverified'});
 start(fetcher);await prepareTestPayment();await ambiguousPayment();
 vi.useFakeTimers();
 await act(async()=>{checkPaymentStatus();await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByRole('button',{name:'Checking payment status…'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Checking payment status…'}));
 expect(readRecovery).toHaveBeenCalledTimes(1);
 await act(async()=>vi.advanceTimersByTimeAsync(15000));
 expect(screen.getByRole('button',{name:'Check payment status'})).toBeEnabled();
 expect(screen.getByText(/Payment status check took too long/)).toBeVisible();
 expect(readRecovery.mock.calls[0]![1].signal?.aborted).toBe(true);
 await act(async()=>{checkPaymentStatus();await vi.advanceTimersByTimeAsync(0);});
 await act(async()=>finish(recoveredStatus()));
 expect(screen.getByText(/The server did not verify a TEST confirmation/)).toBeVisible();
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
 expect(paymentCalls(fetcher)).toHaveLength(1);
});

it('blocks preview reload during a status read, and discards its late response on context replacement',async()=>{
 let finish!:(value:unknown)=>void;
 readRecovery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const fetcher=paymentTransport({lost:true});const {view}=start(fetcher);await prepareTestPayment();await ambiguousPayment();
 const reload=screen.getByRole('button',{name:'Reload published preview'});
 expect(reload).toBeDisabled();
 expect(screen.getByText('You can also check the original TEST payment after refreshing this tab.')).toBeVisible();
 checkPaymentStatus();
 expect(screen.getByRole('button',{name:'Checking payment status…'})).toBeDisabled();
 expect(reload).toBeDisabled();
 fireEvent.click(reload);
 expect(fetcher.mock.calls.filter(([url])=>String(url).endsWith('/render'))).toHaveLength(1);
 expect(readRecovery.mock.calls[0]![1].signal?.aborted).toBe(false);
 view.rerender(<HostedJourneyCustomerFieldFlow installationId={other} config={config}/>);
 view.rerender(<HostedJourneyCustomerFieldFlow installationId={id} config={config}/>);
 await ready();
 expect(readRecovery.mock.calls[0]![1].signal?.aborted).toBe(true);
 await act(async()=>finish(recoveredStatus()));
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
 expect(screen.getByRole('button',{name:'Check payment status'})).toBeEnabled();
 expect(paymentCalls(fetcher)).toHaveLength(1);
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);
});

it('withholds confirmation when the status is outside the original booking context',async()=>{
 readRecovery.mockResolvedValueOnce({...recoveredStatus(),reference:'LMN-'+id.replaceAll('-','')});
 const fetcher=paymentTransport({lost:true});start(fetcher);await prepareTestPayment();await ambiguousPayment();
 checkPaymentStatus();
 await screen.findByText(/The server did not verify a TEST confirmation/);
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
 expect(paymentCalls(fetcher)).toHaveLength(1);
});

it('retains the read-only check after the original hold deadline and removes it at session expiry',async()=>{
 let finish!:(value:unknown)=>void;
 const fetcher=paymentTransport({lost:true,holdExpiry:new Date(Date.now()+60000).toISOString()});
 readRecovery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 start(fetcher);await prepareTimedPayment();
 await act(async()=>{
  fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
  await vi.advanceTimersByTimeAsync(0);
 });
 await act(async()=>vi.advanceTimersByTimeAsync(895000));
 expect(screen.getByRole('button',{name:'Check payment status'})).toBeEnabled();
 checkPaymentStatus();
 await act(async()=>vi.advanceTimersByTimeAsync(10000));
 expect(readRecovery.mock.calls[0]![1].signal?.aborted).toBe(true);
 await act(async()=>finish(recoveredStatus()));
 expect(screen.queryByRole('button',{name:'Check payment status'})).toBeNull();
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
 expect(screen.getByText(/test payment result is unverified after session expiry/)).toBeVisible();
 expect(paymentCalls(fetcher)).toHaveLength(1);
});

it('lets the customer check again after an interim not-sent status while the original write settles',async()=>{
 let acknowledgeAbort!:()=>void;
 const ordinary=paymentTransport();
 const fetcher=vi.fn<typeof fetch>((url,init)=>new URL(String(url)).pathname.endsWith('/mock-payment')
  ? new Promise((_resolve,reject)=>acknowledgeAbort=()=>reject(new DOMException('Interrupted','AbortError')))
  : ordinary(url,init));
 readRecovery
  .mockRejectedValueOnce(new PaidJourneyCustomerFieldPaymentError('not_sent','Status is not ready'))
  .mockResolvedValueOnce(recoveredStatus());
 start(fetcher);await prepareTestPayment();
 vi.useFakeTimers();
 await act(async()=>{
  fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
  await vi.advanceTimersByTimeAsync(30000);
 });
 const attempted=paymentCalls(fetcher)[0]!;
 expect(attempted[1]?.signal?.aborted).toBe(true);
 await act(async()=>{checkPaymentStatus();await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByText(/Payment status is not available yet/)).toBeVisible();
 expect(screen.getByRole('button',{name:'Check payment status'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Reload published preview'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();
 await act(async()=>acknowledgeAbort());
 await act(async()=>{checkPaymentStatus();await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByText('Confirmed TEST / SIMULATED')).toBeVisible();
 expect(readRecovery).toHaveBeenCalledTimes(2);
 expect(paymentCalls(fetcher)).toHaveLength(1);
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(3);
});

it('checks the original payment after a full remount and blocks new reservations in that tab',async()=>{
 const fetcher=paymentTransport({lost:true});const {view}=start(fetcher);
 await prepareTestPayment();await ambiguousPayment();
 expect(sessionStorage.length).toBe(1);
 const raw=sessionStorage.getItem(sessionStorage.key(0)!);
 expect(JSON.parse(raw!)).toEqual({schemaVersion:1,token:recoveryToken,expiresAt:expect.any(String)});
 expect(raw).not.toContain('A'.repeat(43));expect(raw).not.toContain(paidReceipt().reference);
 view.unmount();start(fetcher);
 await screen.findByRole('button',{name:'Check payment status'});
 expect(readRecovery).not.toHaveBeenCalled();
 readRecovery.mockResolvedValueOnce(recoveredStatus());
 checkPaymentStatus();
 await screen.findByText('Confirmed TEST / SIMULATED');
 expect(readRecovery).toHaveBeenCalledExactlyOnceWith(id,{token:recoveryToken,origin:'https://checkout.example',expiresAt:expect.any(String),signal:expect.any(AbortSignal)});
 expect(paymentCalls(fetcher)).toHaveLength(1);
 await schedule();
 expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();
 expect(document.body.textContent).not.toContain(recoveryToken);
});

it.each(['write error','missing readback'])('sends no test payment when recovery storage reports %s',async outcome=>{
 const fetcher=paymentTransport();start(fetcher);await prepareTestPayment();
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{if(outcome==='write error')throw new DOMException('Storage denied','QuotaExceededError');});
 fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
 await screen.findByText(/No TEST payment was sent/);
 expect(prepareRecovery).toHaveBeenCalledTimes(1);
 expect(paymentCalls(fetcher)).toHaveLength(0);
 expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeEnabled();
 expect(screen.queryByText('Confirmed TEST / SIMULATED')).toBeNull();
});
it('keeps an expired recovery marker without a credential and allows no writer after a remount',async()=>{
 const key=paymentRecoveryKey('https://api.example','https://checkout.example',id);
 sessionStorage.setItem(key,JSON.stringify({schemaVersion:1,token:recoveryToken,expiresAt:new Date(Date.now()-1).toISOString()}));
 const fetcher=paymentTransport();const first=start(fetcher);
 await screen.findByText(/Its recovery is unavailable/);
 expect(screen.queryByRole('button',{name:'Check payment status'})).toBeNull();
 expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({schemaVersion:1,status:'unverified'});
 first.view.unmount();start(fetcher);await schedule();
 expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();
 next();
 expect(screen.getByRole('button',{name:'Request draft reservation'})).toBeDisabled();
 expect(readRecovery).not.toHaveBeenCalled();
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0);
});

it('can explicitly check a retained payment even when the current public preview cannot be loaded',async()=>{
 const key=paymentRecoveryKey('https://api.example','https://checkout.example',id);
 sessionStorage.setItem(key,JSON.stringify({schemaVersion:1,token:recoveryToken,expiresAt:new Date(Date.now()+60000).toISOString()}));
 const fetcher=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify({ok:false,code:'NOT_AVAILABLE'}),{status:404}));
 start(fetcher);
 await screen.findByRole('alert');
 expect(screen.queryByRole('heading',{name:'Published cleaning'})).toBeNull();
 expect(readRecovery).not.toHaveBeenCalled();
 readRecovery.mockResolvedValueOnce(recoveredStatus());
 checkPaymentStatus();
 await screen.findByText('Confirmed TEST / SIMULATED');
 expect(fetcher).toHaveBeenCalledTimes(1);
});

it('does not restore another installation, origin or API scope',async()=>{
 const record=JSON.stringify({schemaVersion:1,token:recoveryToken,expiresAt:new Date(Date.now()+60000).toISOString()});
 sessionStorage.setItem(paymentRecoveryKey('https://other-api.example','https://checkout.example',id),record);
 sessionStorage.setItem(paymentRecoveryKey('https://api.example','https://other-checkout.example',id),record);
 sessionStorage.setItem(paymentRecoveryKey('https://api.example','https://checkout.example',other),record);
 const fetcher=paymentTransport();start(fetcher);await schedule();
 expect(screen.queryByRole('button',{name:'Check payment status'})).toBeNull();
 expect(screen.getByRole('button',{name:'Check available times'})).toBeEnabled();
 expect(readRecovery).not.toHaveBeenCalled();
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0);
});

it('bounds recovery preparation and ignores a late preparation without dispatching a payment',async()=>{
 let finish!:(value:unknown)=>void;
 prepareRecovery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const fetcher=paymentTransport();start(fetcher);await prepareTestPayment();
 vi.useFakeTimers();
 await act(async()=>{
  fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));
  await vi.advanceTimersByTimeAsync(30000);
 });
 expect(screen.getByText(/No TEST payment was sent/)).toBeVisible();
 expect(prepareRecovery.mock.calls[0]![1].signal?.aborted).toBe(true);
 await act(async()=>finish({token:recoveryToken,installationId:id,expiresAt:new Date(Date.now()+60000).toISOString()}));
 expect(paymentCalls(fetcher)).toHaveLength(0);
 expect(readRecovery).not.toHaveBeenCalled();
 expect(sessionStorage.length).toBe(0);
});
it.each(['hold','session'] as const)('settles an unsent payment when the %s expires during preparation',async deadline=>{
 let finish!:(value:unknown)=>void;
 prepareRecovery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const beforeExpiry=new Date(Date.now()+65000).toISOString();
 const fetcher=paymentTransport(deadline==='hold'?{holdExpiry:beforeExpiry}:{sessionExpiry:beforeExpiry});
 start(fetcher);await prepareTimedPayment();
 await act(async()=>vi.advanceTimersByTimeAsync(50000));
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Simulate test payment'}));await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByText('Preparing recovery for this TEST payment.')).toBeVisible();
 expect(screen.getByRole('button',{name:'Reload published preview'})).toBeDisabled();
 await act(async()=>vi.advanceTimersByTimeAsync(20000));
 expect(screen.getByText(/No TEST payment was sent/)).toBeVisible();
 expect(screen.queryByText('Preparing recovery for this TEST payment.')).toBeNull();
 expect(prepareRecovery.mock.calls[0]![1].signal?.aborted).toBe(true);
 expect(screen.getByRole('button',{name:'Reload published preview'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Simulate test payment'})).toBeDisabled();
 await act(async()=>finish({token:recoveryToken,installationId:id,expiresAt:new Date(Date.now()+60000).toISOString()}));
 expect(paymentCalls(fetcher)).toHaveLength(0);
 expect(sessionStorage.length).toBe(0);
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Reload published preview'}));await vi.advanceTimersByTimeAsync(0);});
 next();next();next();
 expect(screen.getByRole('button',{name:'Check available times'})).toBeDisabled();
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2);
});
