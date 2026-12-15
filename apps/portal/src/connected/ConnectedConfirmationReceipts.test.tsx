import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {useLayoutEffect} from 'react';
import {ConfirmationReceiptStatus,ConfirmationReceiptHistory} from '@lumin/contracts';
import {createRuntimeClient,ConfirmationReceiptStatusError,ConfirmationReceiptHistoryError} from '@lumin/runtime-client';
import {ConnectedConfirmationReceipts,type ConfirmationReceiptsClient} from './ConnectedConfirmationReceipts';
const tenant='11111111-1111-4111-8111-111111111111',booking='22222222-2222-4222-8222-222222222222',foreign='33333333-3333-4333-8333-333333333333';
const receipt=(email=false,sms=false)=>ConfirmationReceiptStatus.parse({schemaVersion:1,tenantId:tenant,bookingId:booking,channels:[{channel:'email',receiptRecorded:email},{channel:'sms',receiptRecorded:sms}]});
function fixture(value=receipt()){let auth=0;const client:ConfirmationReceiptsClient={authContextRevision:vi.fn(()=>auth),readConfirmationReceiptStatus:vi.fn(async()=>value)};return{client,reauth:()=>{auth++;}};}
const setup=(client?:ConfirmationReceiptsClient)=>render(<ConnectedConfirmationReceipts client={client} tenantId={tenant} bookingId={booking}/>);
const refresh=()=>fireEvent.click(screen.getByRole('button',{name:'Refresh confirmation receipts'}));
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
it('starts unverified and never automatically reads or invents false flags',()=>{const f=fixture();setup(f.client);expect(screen.getByRole('status')).toHaveTextContent('not been checked');expect(screen.queryByRole('table')).toBeNull();expect(f.client.readConfirmationReceiptStatus).not.toHaveBeenCalled();const button=screen.getByRole('button',{name:'Refresh confirmation receipts'});button.focus();expect(button).toHaveFocus();});
it.each([[false,false],[true,false],[false,true],[true,true]])('shows only recorded receipt flags email=%s/SMS=%s with their truthful limits',async(email,sms)=>{
 const f=fixture(receipt(email,sms));setup(f.client);refresh();const table=await screen.findByRole('table');expect(screen.getByRole('rowheader',{name:'Email'})).toBeTruthy();expect(screen.getByRole('rowheader',{name:'SMS'})).toBeTruthy();const cells=table.querySelectorAll('td');expect(cells[0]).toHaveTextContent(email?'Successful-send receipt recorded':'No successful-send receipt recorded');expect(cells[1]).toHaveTextContent(sms?'Successful-send receipt recorded':'No successful-send receipt recorded');expect(screen.getByText(/does not verify delivery to the customer or prove provider activation/)).toBeTruthy();expect(table.textContent).not.toMatch(/pending|failed|delivered|simulated|staging|UTC|provider/i);expect(f.client.readConfirmationReceiptStatus).toHaveBeenCalledWith(tenant,booking,{signal:expect.any(AbortSignal)});expect(screen.getByRole('region',{name:'Confirmation receipt records'})).toHaveStyle({minWidth:'0',maxWidth:'100%',overflowWrap:'anywhere'});expect(table).toHaveStyle({maxWidth:'100%',tableLayout:'fixed'});
});
it('withholds prior flags during a fresh read and after an unverified read instead of showing false or stale success',async()=>{const f=fixture(receipt(true,true));setup(f.client);refresh();await screen.findByRole('table');let fail!:(error:Error)=>void;vi.mocked(f.client.readConfirmationReceiptStatus).mockImplementation(()=>new Promise((_resolve,reject)=>fail=reject));refresh();expect(screen.queryByRole('table')).toBeNull();expect(screen.getByRole('button')).toBeDisabled();fail(Error('private-recipient-and-token'));await screen.findByRole('alert');expect(screen.queryByRole('table')).toBeNull();expect(screen.queryByText('No successful-send receipt recorded')).toBeNull();expect(document.body.textContent).not.toContain('private-recipient-and-token');});
it.each(['tenant','booking','client','auth'] as const)('drops rendered receipts before passive effects when %s changes',async(change)=>{const f=fixture(receipt(true,true)),next=fixture();let observed='';function Observer({client,t,b}:{client:ConfirmationReceiptsClient;t:string;b:string}){useLayoutEffect(()=>{observed=document.body.textContent??'';});return <ConnectedConfirmationReceipts client={client} tenantId={t} bookingId={b}/>;}const view=render(<Observer client={f.client} t={tenant} b={booking}/>);refresh();await screen.findByRole('table');if(change==='auth')f.reauth();view.rerender(<Observer client={change==='client'?next.client:f.client} t={change==='tenant'?foreign:tenant} b={change==='booking'?foreign:booking}/>);expect(observed).not.toContain('Successful-send receipt recorded');expect(screen.queryByRole('table')).toBeNull();});
it.each(['tenant','booking','client','auth'] as const)('ignores a late receipt when %s changes',async(change)=>{const f=fixture();let finish!:(value:ConfirmationReceiptStatus)=>void;vi.mocked(f.client.readConfirmationReceiptStatus).mockImplementation(()=>new Promise(resolve=>finish=resolve));const view=setup(f.client);refresh();const next=fixture();if(change==='auth')f.reauth();view.rerender(<ConnectedConfirmationReceipts client={change==='client'?next.client:f.client} tenantId={change==='tenant'?foreign:tenant} bookingId={change==='booking'?foreign:booking}/>);expect(vi.mocked(f.client.readConfirmationReceiptStatus).mock.calls[0]![2]?.signal?.aborted).toBe(true);finish(receipt(true,true));await waitFor(()=>expect(screen.getByRole('button')).toBeEnabled());expect(screen.queryByRole('table')).toBeNull();});
it('drops late same-client authentication results even without an external rerender and releases the read control',async()=>{const f=fixture();let finish!:(value:ConfirmationReceiptStatus)=>void;vi.mocked(f.client.readConfirmationReceiptStatus).mockImplementation(()=>new Promise(resolve=>finish=resolve));setup(f.client);refresh();f.reauth();finish(receipt(true,true));await waitFor(()=>expect(screen.getByRole('button')).toBeEnabled());expect(screen.queryByRole('table')).toBeNull();});
it('prevents overlapping reads and has no send or queue retry control',async()=>{const f=fixture();let finish!:(value:ConfirmationReceiptStatus)=>void;vi.mocked(f.client.readConfirmationReceiptStatus).mockImplementation(()=>new Promise(resolve=>finish=resolve));setup(f.client);const button=screen.getByRole('button');fireEvent.click(button);fireEvent.click(button);expect(f.client.readConfirmationReceiptStatus).toHaveBeenCalledTimes(1);expect(screen.getAllByRole('button')).toHaveLength(1);finish(receipt());await screen.findByRole('table');});
it.each([{...receipt(),tenantId:foreign},{...receipt(),bookingId:foreign},{...receipt(),delivered:true},{...receipt(),channels:[{channel:'email',receiptRecorded:'true'},{channel:'sms',receiptRecorded:false}]}])('rejects malformed or foreign flags without displaying any rows',async(value)=>{const f=fixture();vi.mocked(f.client.readConfirmationReceiptStatus).mockResolvedValue(value as ConfirmationReceiptStatus);setup(f.client);refresh();await screen.findByRole('alert');expect(screen.queryByRole('table')).toBeNull();});
it('shows unavailable capability without an invented read result',()=>{setup();expect(screen.getByRole('status')).toHaveTextContent('unavailable');expect(screen.queryByRole('button')).toBeNull();expect(screen.queryByRole('table')).toBeNull();});
it.each(['FORBIDDEN','UNAUTHENTICATED','UNSUPPORTED_CONFIG','NOT_AVAILABLE'] as const)('renders sanitized %s read failure without any recorded flags',async(code)=>{const f=fixture();vi.mocked(f.client.readConfirmationReceiptStatus).mockRejectedValue(new ConfirmationReceiptStatusError(code,'raw-private-value'));setup(f.client);refresh();await screen.findByRole('alert');expect(screen.queryByRole('table')).toBeNull();expect(document.body.textContent).not.toContain('raw-private-value');});
it('uses the real client fresh owner gate and never reaches the receipt API for a staff membership',async()=>{const json=(value:unknown)=>new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});const transport=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'synthetic-private-token'});if(url.endsWith('/user'))return json({id:'44444444-4444-4444-8444-444444444444'});if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_STAFF'}]);throw Error('Receipt API should not be called');});const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:tenant,bookingApiOrigin:'https://api.example.test',allowMembershipDiscovery:true},transport);await client.signIn('owner@example.test','synthetic');setup(client);refresh();await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('authenticated owner');expect(transport.mock.calls.some(([url])=>String(url).includes('/api/confirmation-receipts'))).toBe(false);expect(document.body.textContent).not.toContain('synthetic-private-token');});
it('accepts an explicit first refresh immediately after commit before passive effects can run',async()=>{
 const f=fixture(receipt(true,false));
 function EarliestRefresh(){useLayoutEffect(()=>{fireEvent.click(screen.getByRole('button',{name:'Refresh confirmation receipts'}));},[]);return <ConnectedConfirmationReceipts client={f.client} tenantId={tenant} bookingId={booking}/>;}
 render(<EarliestRefresh/>);await screen.findByRole('table');expect(f.client.readConfirmationReceiptStatus).toHaveBeenCalledTimes(1);expect(screen.getByText('Successful-send receipt recorded')).toBeTruthy();
});

const recordedAt='2026-10-01T12:34:56.123456Z';
const history=(receipts:ConfirmationReceiptHistory['receipts']=[{channel:'email',recordedAt}])=>ConfirmationReceiptHistory.parse({schemaVersion:1,tenantId:tenant,bookingId:booking,receipts});
function historyFixture(value=history()){const f=fixture();return{...f,client:{...f.client,readConfirmationReceiptHistory:vi.fn<NonNullable<ConfirmationReceiptsClient['readConfirmationReceiptHistory']>>(async()=>value)}};}
const refreshHistory=()=>fireEvent.click(screen.getByRole('button',{name:'Refresh recorded-send history'}));
it('old clients have unavailable history without invented metadata or an action',()=>{const f=fixture();setup(f.client);expect(screen.getByText('Recorded-send history is unavailable in this view.')).toBeTruthy();expect(screen.queryByRole('button',{name:'Refresh recorded-send history'})).toBeNull();expect(f.client.readConfirmationReceiptStatus).not.toHaveBeenCalled();});
it('history is explicit, focusable and keeps boolean refresh independent',async()=>{const f=historyFixture();setup(f.client);expect(f.client.readConfirmationReceiptHistory).not.toHaveBeenCalled();expect(f.client.readConfirmationReceiptStatus).not.toHaveBeenCalled();const button=screen.getByRole('button',{name:'Refresh recorded-send history'});button.focus();expect(button).toHaveFocus();refreshHistory();const table=await screen.findByRole('table',{name:'Stored recorded-send timestamps for this booking'});expect(table.querySelector('time')).toHaveAttribute('dateTime',recordedAt);expect(table.querySelector('time')).toHaveTextContent(recordedAt+' (UTC)');expect(f.client.readConfirmationReceiptHistory).toHaveBeenCalledWith(tenant,booking,{signal:expect.any(AbortSignal)});expect(f.client.readConfirmationReceiptStatus).not.toHaveBeenCalled();expect(screen.getByText(/These timestamps do not verify customer delivery or provide independent provider proof/)).toBeTruthy();expect(table).toHaveStyle({tableLayout:'fixed',maxWidth:'100%',overflowWrap:'anywhere'});expect(table.textContent).not.toMatch(/pending|failed|delivered|simulation|recipient|provider/i);});
it.each([[],[{channel:'email',recordedAt}],[{channel:'sms',recordedAt}],[{channel:'email',recordedAt},{channel:'sms',recordedAt:'2026-10-02T01:02:03.654321Z'}]].map(receipts=>({receipts})))('renders exact persisted rows or explicit empty history',async({receipts})=>{const f=historyFixture(history(receipts as ConfirmationReceiptHistory['receipts']));setup(f.client);refreshHistory();if(!receipts.length){await screen.findByText('No successful-send receipt history is recorded for this booking.');expect(screen.queryByRole('table')).toBeNull();expect(document.querySelector('time')).toBeNull();}else{const table=await screen.findByRole('table');expect(Array.from(table.querySelectorAll('time')).map(row=>row.getAttribute('dateTime'))).toEqual(receipts.map(row=>row.recordedAt));}});
it('withholds previous history while checking/unknown, prevents overlapping reads and has no sends or retries',async()=>{const f=historyFixture();setup(f.client);refreshHistory();await screen.findByRole('table');let fail!:(error:Error)=>void;f.client.readConfirmationReceiptHistory.mockImplementation(()=>new Promise((_resolve,reject)=>fail=reject));refreshHistory();refreshHistory();expect(f.client.readConfirmationReceiptHistory).toHaveBeenCalledTimes(2);expect(screen.getByRole('button',{name:'Refresh recorded-send history'})).toBeDisabled();expect(screen.queryByRole('table')).toBeNull();expect(screen.getByText('Checking recorded-send history…')).toHaveAttribute('role','status');expect(screen.getAllByRole('button').map(button=>button.textContent)).toEqual(['Refresh confirmation receipts','Refresh recorded-send history']);fail(Error('PRIVATE_CONTACT_TOKEN'));await screen.findByRole('alert');expect(document.querySelector('time')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE_CONTACT_TOKEN');});
it.each(['tenant','booking','client','auth'] as const)('removes history during render when %s changes without automatic reads',async(change)=>{const f=historyFixture(),next=historyFixture();let observed='';function Observer({client,t,b}:{client:ConfirmationReceiptsClient;t:string;b:string}){useLayoutEffect(()=>{observed=document.body.textContent??'';});return <ConnectedConfirmationReceipts client={client} tenantId={t} bookingId={b}/>;}const view=render(<Observer client={f.client} t={tenant} b={booking}/>);refreshHistory();await screen.findByRole('table');if(change==='auth')f.reauth();view.rerender(<Observer client={change==='client'?next.client:f.client} t={change==='tenant'?foreign:tenant} b={change==='booking'?foreign:booking}/>);expect(observed).not.toContain(recordedAt);expect(screen.queryByRole('table')).toBeNull();expect(f.client.readConfirmationReceiptHistory).toHaveBeenCalledTimes(1);expect(next.client.readConfirmationReceiptHistory).not.toHaveBeenCalled();});
it.each(['tenant','booking','client','auth'] as const)('ignores late history after %s changes',async(change)=>{const f=historyFixture(),next=historyFixture();let finish!:(value:ConfirmationReceiptHistory)=>void;f.client.readConfirmationReceiptHistory.mockImplementation(()=>new Promise(resolve=>finish=resolve));const view=setup(f.client);refreshHistory();if(change==='auth')f.reauth();view.rerender(<ConnectedConfirmationReceipts client={change==='client'?next.client:f.client} tenantId={change==='tenant'?foreign:tenant} bookingId={change==='booking'?foreign:booking}/>);expect(vi.mocked(f.client.readConfirmationReceiptHistory).mock.calls[0]![2]?.signal?.aborted).toBe(true);finish(history());await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh recorded-send history'})).toBeEnabled());expect(document.querySelector('time')).toBeNull();expect(next.client.readConfirmationReceiptHistory).not.toHaveBeenCalled();});
it('old-context rejection cannot overwrite fresh context data or expose raw diagnostics',async()=>{const old=historyFixture(),next=historyFixture(history([{channel:'sms',recordedAt}]));let fail!:(error:Error)=>void;old.client.readConfirmationReceiptHistory.mockImplementation(()=>new Promise((_resolve,reject)=>fail=reject));const view=setup(old.client);refreshHistory();view.rerender(<ConnectedConfirmationReceipts client={next.client} tenantId={tenant} bookingId={booking}/>);refreshHistory();await screen.findByRole('table');fail(Error('PRIVATE_OLD_ERROR'));await waitFor(()=>expect(screen.getByRole('rowheader',{name:'SMS'})).toBeTruthy());expect(screen.queryByRole('alert')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE_OLD_ERROR');});
it('auth changes discard history even without external rerender',async()=>{const f=historyFixture();let finish!:(value:ConfirmationReceiptHistory)=>void;f.client.readConfirmationReceiptHistory.mockImplementation(()=>new Promise(resolve=>finish=resolve));setup(f.client);refreshHistory();f.reauth();finish(history());await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh recorded-send history'})).toBeEnabled());expect(document.querySelector('time')).toBeNull();expect(screen.getByText('Recorded-send history has not been checked.')).toBeTruthy();});
it('unmount discards late history and remount stays unchecked',async()=>{const f=historyFixture();let finish!:(value:ConfirmationReceiptHistory)=>void;f.client.readConfirmationReceiptHistory.mockImplementation(()=>new Promise(resolve=>finish=resolve));const view=setup(f.client);refreshHistory();view.unmount();finish(history());setup(f.client);await waitFor(()=>expect(screen.getByText('Recorded-send history has not been checked.')).toBeTruthy());expect(document.querySelector('time')).toBeNull();expect(f.client.readConfirmationReceiptHistory).toHaveBeenCalledTimes(1);});
it.each([{...history(),tenantId:foreign},{...history(),bookingId:foreign},{...history(),delivered:true},{...history(),receipts:[{channel:'email',recordedAt:'invalid'}]},{...history(),receipts:[{channel:'sms',recordedAt},{channel:'email',recordedAt}]},{...history(),receipts:[{channel:'email',recordedAt,recipient:'PRIVATE'}]}])('rejects malformed/foreign history without timestamps',async value=>{const f=historyFixture();f.client.readConfirmationReceiptHistory.mockResolvedValue(value as ConfirmationReceiptHistory);setup(f.client);refreshHistory();await screen.findByRole('alert');expect(document.querySelector('time')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE');});
it.each(['FORBIDDEN','UNAUTHENTICATED','UNSUPPORTED_CONFIG','NOT_AVAILABLE','STALE_CONTEXT'] as const)('history uses fixed %s error copy without raw details',async code=>{const f=historyFixture();f.client.readConfirmationReceiptHistory.mockRejectedValue(new ConfirmationReceiptHistoryError(code,'PRIVATE_PROVIDER_ERROR'));setup(f.client);refreshHistory();await screen.findByRole('alert');expect(document.querySelector('time')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE_PROVIDER_ERROR');});
it('accepts earliest explicit history refresh after commit',async()=>{const f=historyFixture();function EarliestHistory(){useLayoutEffect(()=>{refreshHistory();},[]);return <ConnectedConfirmationReceipts client={f.client} tenantId={tenant} bookingId={booking}/>;}render(<EarliestHistory/>);await screen.findByRole('table');expect(f.client.readConfirmationReceiptHistory).toHaveBeenCalledTimes(1);});

it('history uses the real client fresh owner gate before any history HTTP',async()=>{const json=(value:unknown)=>new Response(JSON.stringify(value),{status:200});const transport=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'synthetic-private-token'});if(url.endsWith('/user'))return json({id:foreign});if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_STAFF'}]);throw Error('History API must not be called');});const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:tenant,bookingApiOrigin:'https://api.example.test',allowMembershipDiscovery:true},transport);await client.signIn('owner@example.test','synthetic');setup(client);refreshHistory();await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('authenticated owner');expect(transport.mock.calls.some(([url])=>String(url).includes('/api/confirmation-receipt-history'))).toBe(false);expect(document.body.textContent).not.toContain('synthetic-private-token');});

it.each(['receipts','history'] as const)('recovers bounded %s refresh after a stalled transport or response body',async kind=>{
 const readStatus=kind==='receipts';
 const button=()=>screen.getByRole('button',{name:readStatus?'Refresh confirmation receipts':'Refresh recorded-send history'});
 const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
 const endpoint=readStatus?'/api/confirmation-receipts?':'/api/confirmation-receipt-history?';
 const members=[{tenant_id:tenant,role:'BUSINESS_OWNER'}];
 let release!:()=>void,signal:AbortSignal|null|undefined;
 let membershipReads=0,receiptReads=0;
 const transport=vi.fn<typeof fetch>(async(input,init)=>{
  const url=String(input);
  if(url.includes('/token?'))return json({access_token:'synthetic-owner-credential'});
  if(url.endsWith('/user'))return json({id:foreign});
  if(url.includes('/tenant_members?')){
   membershipReads++;
   if(readStatus&&membershipReads===1){
    signal=init?.signal;
    return new Promise(resolve=>release=()=>resolve(json({ok:false},401)));
   }
   return json(members);
  }
  if(url.includes(endpoint)){
   receiptReads++;
   if(!readStatus&&receiptReads===1){
    signal=init?.signal;
    const pending=json({});
    vi.spyOn(pending,'json').mockImplementation(()=>new Promise(resolve=>
     release=()=>resolve({ok:true,data:history([{channel:'sms',recordedAt}])})));
    return pending;
   }
   return json({ok:true,data:readStatus?receipt(true,false):history()});
  }
  throw Error('Unexpected synthetic transport');
 });
 const client=createRuntimeClient({
  url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:tenant,
  bookingApiOrigin:'https://api.example.test',allowMembershipDiscovery:true,
 },transport);
 await client.signIn('owner@example.test','synthetic');
 const auth=client.authContextRevision();
 setup(client);
 vi.useFakeTimers();
 await act(async()=>{fireEvent.click(button());await vi.advanceTimersByTimeAsync(0);});
 expect(button()).toBeDisabled();
 expect(release).toBeTypeOf('function');
 await act(async()=>vi.advanceTimersByTimeAsync(15_000));
 expect(button()).toBeEnabled();
 expect(screen.getByRole('alert')).toHaveTextContent('took too long');
 expect(signal?.aborted).toBe(true);
 expect(screen.queryByRole('table')).toBeNull();
 await act(async()=>{fireEvent.click(button());await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByRole('rowheader',{name:'Email'})).toBeVisible();
 await act(async()=>release());
 expect(screen.getByRole('rowheader',{name:'Email'})).toBeVisible();
 expect(client.authContextRevision()).toBe(auth);
 expect(membershipReads).toBe(2);
 expect(receiptReads).toBe(readStatus?1:2);
 expect(transport.mock.calls.filter(([url,init])=>String(url).includes('/api/confirmation-')&&init?.method!=='GET')).toHaveLength(0);
});


type ReceiptRead='flags'|'history';
const runReceiptRead=(side:ReceiptRead)=>side==='flags'?refresh():refreshHistory();
async function expiringReceiptFixture(){
 const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
 let expired:ReceiptRead|undefined,stalled:ReceiptRead|undefined;
 let pending:{signal:AbortSignal|null|undefined;release:()=>void}|undefined;
 const transport=vi.fn<typeof fetch>(async(input,init)=>{
  const url=String(input);
  if(url.includes('/token?'))return json({access_token:'synthetic-owner-credential'});
  if(url.endsWith('/user'))return json({id:foreign});
  if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  const side=url.includes('/api/confirmation-receipts?')?'flags':
   url.includes('/api/confirmation-receipt-history?')?'history':null;
  if(!side)throw Error('Unexpected synthetic transport');
  if(side===expired)return json({ok:false,code:'UNAUTHENTICATED'},401);
  const snapshot={ok:true,data:side==='flags'?receipt(true,false):history()};
  if(side===stalled)return new Promise(resolve=>{
   pending={signal:init?.signal,release:()=>resolve(json(snapshot))};
  });
  return json(snapshot);
 });
 const client=createRuntimeClient({
  url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:tenant,
  bookingApiOrigin:'https://api.example.test',allowMembershipDiscovery:true,
 },transport);
 await client.signIn('owner@example.test','synthetic');
 setup(client);
 return {client,expire:(side:ReceiptRead)=>{expired=side;},stall:(side:ReceiptRead)=>{stalled=side;},pending:()=>pending};
}

it.each(['flags','history'] as const)('clears both verified tables after a current %s 401 without a parent rerender',async side=>{
 const f=await expiringReceiptFixture();
 const auth=f.client.authContextRevision();
 refresh();
 refreshHistory();
 await waitFor(()=>expect(screen.getAllByRole('table')).toHaveLength(2));
 expect(screen.getByText('Successful-send receipt recorded')).toBeVisible();
 expect(screen.getByText(recordedAt+' (UTC)')).toBeVisible();

 f.expire(side);
 runReceiptRead(side);
 await waitFor(()=>expect(f.client.authContextRevision()).toBeGreaterThan(auth));
 expect(screen.queryByText('Successful-send receipt recorded')).toBeNull();
 expect(screen.queryByText(recordedAt+' (UTC)')).toBeNull();
 expect(screen.queryByRole('table')).toBeNull();
 expect(screen.getByRole('button',{name:'Refresh confirmation receipts'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Refresh recorded-send history'})).toBeEnabled();
});

it.each(['flags','history'] as const)('aborts the pending sibling request after a current %s 401',async side=>{
 const f=await expiringReceiptFixture();
 const auth=f.client.authContextRevision();
 const sibling=side==='flags'?'history':'flags';
 f.stall(sibling);
 runReceiptRead(sibling);
 await waitFor(()=>expect(f.pending()?.signal).toBeInstanceOf(AbortSignal));

 f.expire(side);
 runReceiptRead(side);
 await waitFor(()=>expect(f.client.authContextRevision()).toBeGreaterThan(auth));
 expect(f.pending()?.signal?.aborted).toBe(true);
 await act(async()=>f.pending()?.release());
 expect(screen.queryByRole('table')).toBeNull();
 expect(screen.getByRole('button',{name:'Refresh confirmation receipts'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Refresh recorded-send history'})).toBeEnabled();
});
