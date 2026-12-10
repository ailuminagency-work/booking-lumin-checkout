import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDraftDetails,type BusinessImportDraftReceipt} from '@lumin/runtime-client';
import {ConnectedWebsiteDiscovery,type WebsiteDiscoveryClient} from './ConnectedWebsiteDiscovery';

const tenant='11111111-1111-4111-8111-111111111111';
const foreign='44444444-4444-4444-8444-444444444444';
const actor='22222222-2222-4222-8222-222222222222';
const draftId='33333333-3333-4333-8333-333333333333';
const websiteUrl='https://example.test/services';
const receipt:BusinessImportDraftReceipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
const draft=CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl,candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',source:{type:'website_page',url:websiteUrl,observedAt:'2026-12-03T00:00:00.000Z'},confidence:0.4,validation:{state:'unverified'},decision:'pending'}]});
const details:BusinessImportDraftDetails={...receipt,draft};

function fixture(signedInActor=actor){
 let revision=0;
 const client:WebsiteDiscoveryClient={authContextRevision:vi.fn(()=>revision),businessImportActor:vi.fn(()=>signedInActor),discoverBusinessImportDraft:vi.fn(async()=>receipt),readBusinessImportDraft:vi.fn(async()=>details)};
 return {client,reauth:()=>{revision++;}};
}
function setup(client:WebsiteDiscoveryClient,props:{tenantId?:string;role?:string;staging?:boolean;apiConfigured?:boolean;capabilityConfigured?:boolean}={}){
 return render(<ConnectedWebsiteDiscovery client={client} tenantId={tenant} role="BUSINESS_OWNER" staging apiConfigured capabilityConfigured {...props}/>);
}
function start(){
 fireEvent.change(screen.getByLabelText('Public website page URL'),{target:{value:websiteUrl}});
 fireEvent.click(screen.getByRole('button',{name:'Check website and save pending fact'}));
}
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();});

it('shows no submit control outside an enabled staging owner context',()=>{
 const f=fixture();const view=setup(f.client,{capabilityConfigured:false});
 expect(screen.queryByRole('button',{name:'Check website and save pending fact'})).toBeNull();
 view.rerender(<ConnectedWebsiteDiscovery client={f.client} tenantId={tenant} role="BUSINESS_STAFF" staging apiConfigured capabilityConfigured/>);
 expect(screen.queryByRole('button',{name:'Check website and save pending fact'})).toBeNull();
 expect(f.client.discoverBusinessImportDraft).not.toHaveBeenCalled();
});
it('rejects a query or custom port before any website request',()=>{
 const f=fixture();setup(f.client);
 for(const value of ['http://example.test/','https://example.test/?secret=1','https://example.test:8443/services']){
  fireEvent.change(screen.getByLabelText('Public website page URL'),{target:{value}});
  fireEvent.click(screen.getByRole('button',{name:'Check website and save pending fact'}));
  expect(screen.getByRole('alert')).toHaveTextContent('public HTTPS page URL');
 }
 expect(f.client.discoverBusinessImportDraft).not.toHaveBeenCalled();
});
it('freezes the page and attempt before sending, verifies saved pending evidence, and finishes explicitly',async()=>{
 const f=fixture();setup(f.client);start();
 const saved=await screen.findByRole('region',{name:'Discovered pending facts'});
 expect(within(saved).getByRole('listitem')).toHaveTextContent('Synthetic Studio');
 expect(within(saved).getByRole('listitem')).toHaveTextContent(websiteUrl);
 expect(within(saved).getByRole('listitem')).toHaveTextContent('40%');
 expect(within(saved).getByText(/No catalog, price or payment change/)).toBeTruthy();
 expect(f.client.discoverBusinessImportDraft).toHaveBeenCalledOnce();
 const [bound,input]=vi.mocked(f.client.discoverBusinessImportDraft).mock.calls[0]!;
 expect(bound).toBe(tenant);expect(input.websiteUrl).toBe(websiteUrl);expect(input.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
 expect(sessionStorage.length).toBe(1);expect(f.client.readBusinessImportDraft).toHaveBeenCalledWith(tenant,draftId);
 fireEvent.click(screen.getByRole('button',{name:'Finish this verified check'}));
 expect(sessionStorage.length).toBe(0);expect(screen.getByLabelText('Public website page URL')).toBeEnabled();
 expect(screen.queryByRole('region',{name:'Discovered pending facts'})).toBeNull();
});
it('retries an unknown outcome with the identical page and idempotency key',async()=>{
 const f=fixture();vi.mocked(f.client.discoverBusinessImportDraft).mockRejectedValueOnce(new BusinessImportDraftError('UNKNOWN','Website discovery outcome is unverified.'));
 setup(f.client);start();await screen.findByRole('button',{name:'Retry exact website check'});
 const first=vi.mocked(f.client.discoverBusinessImportDraft).mock.calls[0]![1];
 expect(screen.getByLabelText('Public website page URL')).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Retry exact website check'}));
 await screen.findByRole('region',{name:'Discovered pending facts'});
 expect(vi.mocked(f.client.discoverBusinessImportDraft).mock.calls[1]![1]).toEqual(first);
});
it('keeps an uncertain attempt frozen on a replay rate limit',async()=>{
 const f=fixture();vi.mocked(f.client.discoverBusinessImportDraft)
  .mockRejectedValueOnce(new BusinessImportDraftError('UNKNOWN','Unknown outcome.'))
  .mockRejectedValueOnce(new BusinessImportDraftError('RATE_LIMITED','Too many website checks.'));
 setup(f.client);start();await screen.findByRole('button',{name:'Retry exact website check'});
 fireEvent.click(screen.getByRole('button',{name:'Retry exact website check'}));
 await screen.findByText('Too many website checks.');
 expect(sessionStorage.length).toBe(1);expect(screen.getByLabelText('Public website page URL')).toBeDisabled();
});
it('blocks retry if its frozen browser recovery record becomes corrupt',async()=>{
 const f=fixture();vi.mocked(f.client.discoverBusinessImportDraft).mockRejectedValueOnce(new BusinessImportDraftError('UNKNOWN','Unknown outcome.'));
 setup(f.client);start();await screen.findByRole('button',{name:'Retry exact website check'});
 sessionStorage.setItem(sessionStorage.key(0)!, '{corrupt');
 fireEvent.click(screen.getByRole('button',{name:'Retry exact website check'}));
 expect(f.client.discoverBusinessImportDraft).toHaveBeenCalledOnce();
 expect(screen.getByRole('alert')).toHaveTextContent('Browser session recovery is unavailable');
});
it('recovers a known draft ID after reload and verifies its business, page, and pending facts',async()=>{
 const first=fixture();const view=setup(first.client);start();await screen.findByRole('region',{name:'Discovered pending facts'});view.unmount();
 const other=fixture(foreign);const otherView=setup(other.client);expect(screen.queryByText(/A previous website check is frozen/)).toBeNull();otherView.unmount();
 const next=fixture();setup(next.client);await screen.findByText(/A previous website check is frozen/);
 expect(screen.getByText(/Draft ID:/)).toHaveTextContent(draftId);
 fireEvent.click(screen.getByRole('button',{name:'Read saved pending facts'}));
 await screen.findByRole('region',{name:'Discovered pending facts'});
 expect(next.client.discoverBusinessImportDraft).not.toHaveBeenCalled();
 expect(next.client.readBusinessImportDraft).toHaveBeenCalledWith(tenant,draftId);
});
it('does not send a request when session recovery cannot be written, and drops a stale receipt',async()=>{
 const f=fixture();const view=setup(f.client);
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota');});start();
 expect(f.client.discoverBusinessImportDraft).not.toHaveBeenCalled();
 expect(screen.getByRole('alert')).toHaveTextContent('Browser session recovery is unavailable');
 view.unmount();vi.restoreAllMocks();sessionStorage.clear();
 const late=fixture();let finish!:(value:BusinessImportDraftReceipt)=>void;
 vi.mocked(late.client.discoverBusinessImportDraft).mockImplementation(()=>new Promise(resolve=>finish=resolve));
 const second=setup(late.client);start();await waitFor(()=>expect(finish).toBeTypeOf('function'));
 second.rerender(<ConnectedWebsiteDiscovery client={late.client} tenantId={foreign} role="BUSINESS_OWNER" staging apiConfigured capabilityConfigured/>);
 finish(receipt);await waitFor(()=>expect(screen.queryByText(/Checking this public page/)).toBeNull());
 expect(screen.queryByText(/Server receipt:/)).toBeNull();
 expect(late.client.readBusinessImportDraft).not.toHaveBeenCalled();
});
it('keeps the saved draft ID visible if the second recovery write fails after the server save',async()=>{
 const f=fixture();setup(f.client);
 const original=Storage.prototype.setItem;let writes=0;
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key:string,value:string){
  if(++writes===3)throw Error('quota after request');
  return original.call(this,key,value);
 });
 start();
 expect(await screen.findByText(/Saved pending draft ID:/)).toHaveTextContent(draftId);
 expect(screen.getByRole('alert')).toHaveTextContent('Browser session recovery is unavailable');
 expect(f.client.discoverBusinessImportDraft).toHaveBeenCalledOnce();
 expect(screen.queryByRole('button',{name:'Check website and save pending fact'})).toBeNull();
});
