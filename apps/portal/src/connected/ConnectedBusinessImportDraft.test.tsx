import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDraftDetails,type BusinessImportDraftReceipt} from '@lumin/runtime-client';
import {ConnectedBusinessImportDraft,type BusinessImportClient} from './ConnectedBusinessImportDraft';

const tenant='11111111-1111-4111-8111-111111111111',foreign='44444444-4444-4444-8444-444444444444',draftId='33333333-3333-4333-8333-333333333333';
const draft=CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:'https://example.test/',candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',source:{type:'website_page',url:'https://example.test/about',observedAt:'2026-12-03T00:00:00.000Z',excerpt:'Synthetic Studio'},confidence:0.8,validation:{state:'unverified'},decision:'pending'}]});
const receipt:BusinessImportDraftReceipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
const details:BusinessImportDraftDetails={...receipt,draft};
function fixture(){
 let revision=0;
 const client:BusinessImportClient={authContextRevision:vi.fn(()=>revision),saveBusinessImportDraft:vi.fn(async()=>receipt),readBusinessImportDraft:vi.fn(async()=>details)};
 return {client,reauth:()=>{revision++;}};
}
function setup(client:BusinessImportClient,props:{tenantId?:string;role?:string;staging?:boolean;apiConfigured?:boolean;capabilityConfigured?:boolean}={}){
 return render(<ConnectedBusinessImportDraft client={client} tenantId={tenant} role="BUSINESS_OWNER" staging apiConfigured capabilityConfigured {...props}/>);
}
function prepare(){fireEvent.change(screen.getByLabelText('Structured website draft JSON'),{target:{value:JSON.stringify(draft)}});fireEvent.click(screen.getByRole('button',{name:'Review pending website facts'}));}
afterEach(()=>{cleanup();vi.restoreAllMocks();});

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
  view.unmount();
 }
});
