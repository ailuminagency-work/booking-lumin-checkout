import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDraftDetails,type BusinessImportDraftReceipt} from '@lumin/runtime-client';
import {ConnectedBusinessImportDraft,type BusinessImportClient} from './ConnectedBusinessImportDraft';

const tenant='11111111-1111-4111-8111-111111111111',foreign='44444444-4444-4444-8444-444444444444',draftId='33333333-3333-4333-8333-333333333333';
const actor='22222222-2222-4222-8222-222222222222';
const draft=CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:'https://example.test/',candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',source:{type:'website_page',url:'https://example.test/about',observedAt:'2026-12-03T00:00:00.000Z',excerpt:'Synthetic Studio'},confidence:0.8,validation:{state:'unverified'},decision:'pending'}]});
const receipt:BusinessImportDraftReceipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
const details:BusinessImportDraftDetails={...receipt,draft};
function fixture(signedInActor=actor){
 let revision=0;
 const client:BusinessImportClient={authContextRevision:vi.fn(()=>revision),businessImportActor:vi.fn(()=>signedInActor),saveBusinessImportDraft:vi.fn(async()=>receipt),readBusinessImportDraft:vi.fn(async()=>details)};
 return {client,reauth:()=>{revision++;}};
}
function setup(client:BusinessImportClient,props:{tenantId?:string;role?:string;staging?:boolean;apiConfigured?:boolean;capabilityConfigured?:boolean}={}){
 return render(<ConnectedBusinessImportDraft client={client} tenantId={tenant} role="BUSINESS_OWNER" staging apiConfigured capabilityConfigured {...props}/>);
}
function prepare(){fireEvent.change(screen.getByLabelText('Structured website draft JSON'),{target:{value:JSON.stringify(draft)}});fireEvent.click(screen.getByRole('button',{name:'Review pending website facts'}));}
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();});

it('keeps disabled or non-owner staging contexts truthful and without import controls',()=>{
 const f=fixture();const view=setup(f.client,{capabilityConfigured:false});
 expect(screen.getByRole('status')).toHaveTextContent('unavailable');expect(screen.queryByRole('textbox')).toBeNull();expect(f.client.saveBusinessImportDraft).not.toHaveBeenCalled();
 view.rerender(<ConnectedBusinessImportDraft client={f.client} tenantId={tenant} role="BUSINESS_STAFF" staging apiConfigured capabilityConfigured/>);
 expect(screen.getByRole('alert')).toHaveTextContent('Only the authenticated owner');expect(screen.queryByRole('textbox')).toBeNull();
});
it('rejects invalid content before review and never contacts the writer',()=>{
 const f=fixture();setup(f.client);
 fireEvent.change(screen.getByLabelText('Structured website draft JSON'),{target:{value:'{"schemaVersion":1,"websiteUrl":"http://unsafe.test"}'}});
 fireEvent.click(screen.getByRole('button',{name:'Review pending website facts'}));
 expect(screen.getByRole('alert')).toHaveTextContent('invalid');expect(screen.queryByRole('button',{name:'Save pending import draft'})).toBeNull();expect(f.client.saveBusinessImportDraft).not.toHaveBeenCalled();
});
it('reviews source and confidence, saves only after explicit action, then verifies the server draft',async()=>{
 const f=fixture();setup(f.client);prepare();
 expect(screen.getByText('https://example.test/about')).toBeTruthy();expect(screen.getByText('2026-12-03T00:00:00.000Z')).toBeTruthy();expect(screen.getByText('80%')).toBeTruthy();expect(screen.getByText('pending')).toBeTruthy();
 expect(screen.queryByRole('link',{name:'https://example.test/about'})).toBeNull();expect(f.client.saveBusinessImportDraft).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
 await screen.findByText(/Server receipt: pending draft/);await screen.findByText(/Saved facts verified:/);
 expect(f.client.saveBusinessImportDraft).toHaveBeenCalledOnce();expect(f.client.readBusinessImportDraft).toHaveBeenCalledWith(tenant,draftId);
 const [bound,input]=vi.mocked(f.client.saveBusinessImportDraft).mock.calls[0]!;expect(bound).toBe(tenant);expect(input.draft).toEqual(draft);expect(input.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
 expect(screen.getByRole('button',{name:'Read saved pending draft'})).toBeEnabled();expect(screen.queryByRole('button',{name:'Save pending import draft'})).toBeNull();
});
it('reports server-disabled capability without a false saved receipt',async()=>{
 const f=fixture();vi.mocked(f.client.saveBusinessImportDraft).mockRejectedValue(new BusinessImportDraftError('UNAVAILABLE','Business import drafts are unavailable in this staging API. Nothing was saved.'));
 setup(f.client);prepare();fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
 await screen.findByText(/server import capability is disabled/i);
 expect(screen.queryByText(/Server receipt:/)).toBeNull();expect(screen.queryByRole('button')).toBeNull();expect(f.client.readBusinessImportDraft).not.toHaveBeenCalled();
});
it('retries an uncertain save with exactly the same key and facts',async()=>{
 const f=fixture();vi.mocked(f.client.saveBusinessImportDraft).mockRejectedValueOnce(new BusinessImportDraftError('UNKNOWN','Save outcome is unverified.')).mockResolvedValueOnce(receipt);
 setup(f.client);prepare();fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
 await screen.findByRole('button',{name:'Retry exact pending draft attempt'});
 expect(screen.getByLabelText('Structured website draft JSON')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Retry exact pending draft attempt'}));
 await screen.findByText(/Saved facts verified:/);
 const calls=vi.mocked(f.client.saveBusinessImportDraft).mock.calls;expect(calls).toHaveLength(2);expect(calls[1]).toEqual(calls[0]);
});
it('recovers the same tenant, actor, source and idempotency key after an unknown response and re-login',async()=>{
 const first=fixture();vi.mocked(first.client.saveBusinessImportDraft).mockRejectedValueOnce(new BusinessImportDraftError('UNKNOWN','Save outcome is unverified.'));
 const view=setup(first.client);prepare();fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
 await screen.findByRole('button',{name:'Retry exact pending draft attempt'});
 const original=vi.mocked(first.client.saveBusinessImportDraft).mock.calls[0]![1];
 expect(sessionStorage.length).toBe(1);expect(screen.getByText(new RegExp(original.idempotencyKey))).toHaveTextContent('https://example.test/');
 view.unmount();
 const other=fixture(foreign);const otherView=setup(other.client);
 expect(screen.queryByText(new RegExp(original.idempotencyKey))).toBeNull();expect(screen.getByLabelText('Structured website draft JSON')).toBeEnabled();otherView.unmount();
 const otherTenant=fixture();const tenantView=setup(otherTenant.client,{tenantId:foreign});
 expect(screen.queryByText(new RegExp(original.idempotencyKey))).toBeNull();expect(screen.getByLabelText('Structured website draft JSON')).toBeEnabled();tenantView.unmount();
 const next=fixture();setup(next.client);
 await screen.findByText(/A prior pending import attempt was recovered/);
 expect(screen.getByLabelText('Structured website draft JSON')).toBeDisabled();
 expect(screen.getByText(new RegExp(original.idempotencyKey))).toHaveTextContent('https://example.test/');
 fireEvent.click(screen.getByRole('button',{name:'Retry exact pending draft attempt'}));
 await screen.findByText(/Saved facts verified:/);
 expect(vi.mocked(next.client.saveBusinessImportDraft).mock.calls[0]).toEqual([tenant,original]);
 view.unmount();
});
it('restores the known draft ID and complete saved facts after remount, then explicitly clears the recovered attempt',async()=>{
 const first=fixture();const view=setup(first.client);prepare();fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));await screen.findByText(/Saved facts verified:/);
 const original=vi.mocked(first.client.saveBusinessImportDraft).mock.calls[0]![1];view.unmount();
 const next=fixture();setup(next.client);await screen.findByText(/A prior pending import attempt was recovered/);
 expect(screen.getByText(new RegExp(original.idempotencyKey))).toHaveTextContent(draftId);
 expect(screen.getByLabelText('Read saved pending draft ID')).toHaveValue(draftId);
 fireEvent.click(screen.getByRole('button',{name:'Read saved pending draft'}));
 const saved=await screen.findByRole('region',{name:'Saved pending website facts'});
 expect(within(saved).getByText('Synthetic Studio')).toBeTruthy();expect(within(saved).getByText('https://example.test/about')).toBeTruthy();expect(within(saved).getByText('80%')).toBeTruthy();expect(within(saved).getByText('pending')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Finish verified import and start another'}));
 expect(sessionStorage.length).toBe(0);expect(screen.getByLabelText('Structured website draft JSON')).toBeEnabled();
});
it('shows read-by-ID candidate evidence and clarification reason, with no catalog authority',async()=>{
 const f=fixture();const savedDraft=CreateBusinessImportDraft.parse({...draft,candidates:[{...draft.candidates[0]!,source:{...draft.candidates[0]!.source,excerpt:'Source excerpt says Synthetic Studio'},validation:{state:'needs_clarification',reason:'Website wording is ambiguous'}}]});
 vi.mocked(f.client.readBusinessImportDraft).mockResolvedValue({...receipt,draft:savedDraft});setup(f.client);
 fireEvent.change(screen.getByLabelText('Read saved pending draft ID'),{target:{value:draftId}});
 fireEvent.click(screen.getByRole('button',{name:'Read saved pending draft'}));
 const saved=await screen.findByRole('region',{name:'Saved pending website facts'});
 expect(within(saved).getByRole('listitem').textContent).toContain('business_name — Synthetic Studio');expect(within(saved).getByText('https://example.test/about')).toBeTruthy();expect(within(saved).getByText('Source excerpt says Synthetic Studio')).toBeTruthy();
 expect(within(saved).getByText('80%')).toBeTruthy();expect(within(saved).getByText(/needs_clarification: Website wording is ambiguous/)).toBeTruthy();expect(within(saved).getByText('pending')).toBeTruthy();
 expect(saved.textContent).toContain('No catalog or price change was made.');
});
it('sends no writer request if exact attempt recovery cannot be persisted before the save',()=>{
 const f=fixture();setup(f.client);prepare();
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('quota');});
 fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
 expect(f.client.saveBusinessImportDraft).not.toHaveBeenCalled();
 expect(screen.getByRole('alert')).toHaveTextContent('Browser session recovery is unavailable');
});
it('fails closed on a stored recovery whose source does not match its frozen facts',()=>{
 const f=fixture();sessionStorage.setItem('booking-lumin-business-import-v1:'+actor+':'+tenant,JSON.stringify({schemaVersion:1,tenantId:tenant,actorId:actor,sourceUrl:'https://foreign.test/',attempt:{idempotencyKey:'import-attempt-0001',draft}}));
 setup(f.client);expect(screen.getByRole('alert')).toHaveTextContent('Browser session recovery is unavailable');expect(screen.queryByRole('button',{name:'Save pending import draft'})).toBeNull();expect(f.client.saveBusinessImportDraft).not.toHaveBeenCalled();
});
it('drops a late save after business, authentication, role, or client changes',async()=>{
 for(const change of ['tenant','auth','role','client'] as const){
  const f=fixture();let finish!:(value:BusinessImportDraftReceipt)=>void;
  vi.mocked(f.client.saveBusinessImportDraft).mockImplementation(()=>new Promise(resolve=>finish=resolve));
  const view=setup(f.client);prepare();fireEvent.click(screen.getByRole('button',{name:'Save pending import draft'}));
  await waitFor(()=>expect(finish).toBeTypeOf('function'));
  if(change==='auth')f.reauth();
  view.rerender(<ConnectedBusinessImportDraft client={change==='client'?fixture().client:f.client} tenantId={change==='tenant'?foreign:tenant} role={change==='role'?'BUSINESS_STAFF':'BUSINESS_OWNER'} staging apiConfigured capabilityConfigured/>);
  finish(receipt);
  await waitFor(()=>expect(screen.queryByText(/Saving this reviewed/)).toBeNull());
  expect(screen.queryByText(/Server receipt:/)).toBeNull();expect(screen.queryByText(/Saved facts verified:/)).toBeNull();expect(f.client.readBusinessImportDraft).not.toHaveBeenCalled();
  view.unmount();sessionStorage.clear();
 }
});
