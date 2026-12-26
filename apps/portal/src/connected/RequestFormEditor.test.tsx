import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {RequestFormEditor} from './RequestFormEditor';

afterEach(cleanup);
const tenantId='11111111-1111-4111-8111-111111111111';
const another='22222222-2222-4222-8222-222222222222';
const service={id:'33333333-3333-4333-8333-333333333333',name:'Quote request',durationMinutes:60,questions:[
  {id:'guests',kind:'quantity' as const,prompt:'Guests',required:true,minQty:1,maxQty:6,choices:[]},
  {id:'area',kind:'single_choice' as const,prompt:'Area',required:true,choices:[{id:'north',label:'North'}]},
]};
const installationId='44444444-4444-4444-8444-444444444444';
const receipt={installationId,versionId:another,hostedPath:'/checkout/flow/'+installationId};
const draft={name:'Your request',flowId:another,service,order:['area','guests'],revision:1};
const list={services:[service],flows:[]};
function fixture(){
  const forms={
    catalog:vi.fn<RuntimeClient['requestForms']['catalog']>().mockResolvedValue(list),
    save:vi.fn<RuntimeClient['requestForms']['save']>().mockResolvedValue(draft),
    load:vi.fn<RuntimeClient['requestForms']['load']>().mockResolvedValue(draft),
    publish:vi.fn<RuntimeClient['requestForms']['publish']>().mockResolvedValue(receipt),
    verifyPublication:vi.fn<RuntimeClient['requestForms']['verifyPublication']>().mockResolvedValue(receipt),
  };
  const client={requestForms:forms,authContextRevision:()=>1} as unknown as RuntimeClient;
  return {forms,client};
}
async function choose(){
  fireEvent.change(await screen.findByLabelText('Request service'),{target:{value:service.id}});
  fireEvent.change(screen.getByLabelText('Request form name'),{target:{value:'Your request'}});
  fireEvent.click(screen.getByRole('button',{name:'Move Area up'}));
}
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
it('reorders service questions in preview, saves once and installs only after explicit publication',async()=>{
  const {forms,client}=fixture();
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  await choose();
  const sample=within(screen.getByRole('region',{name:'Request preview'}));
  expect(sample.getByRole('button',{name:'Send unconfirmed request'})).toBeDisabled();
  expect(sample.getAllByRole('group')[0]).toHaveTextContent('Area');
  expect(screen.queryByRole('link')).toBeNull();
  click('Save request draft');
  await screen.findByText('Draft saved · revision 1');
  expect(forms.save).toHaveBeenCalledWith(tenantId,expect.objectContaining({order:['area','guests'],revision:0,name:draft.name}));
  expect(screen.getByRole('button',{name:'Save request draft'})).toBeDisabled();
  click('Publish request form');
  click('Cancel');
  expect(forms.publish).not.toHaveBeenCalled();
  click('Publish request form');
  click('Confirm publication');
  const link=await screen.findByRole('link',{name:/Open request form/});
  expect(link).toHaveAttribute('href','https://booking-lumin-checkout-staging-staging.up.railway.app'+receipt.hostedPath);
  expect(forms.publish).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Embed on a test page'));
  expect((screen.getByLabelText('Request form embed code') as HTMLTextAreaElement).value).toContain(link.getAttribute('href'));
  fireEvent.change(screen.getByLabelText('Request form name'),{target:{value:'Revised'}});
  expect(screen.queryByRole('link')).toBeNull();
  click('Discard changes');
  expect(screen.getByRole('link')).toBeVisible();
});
it('distinguishes current service details from an independently verified, pinned publication',async()=>{
  const {forms,client}=fixture();
  const updated={...service,name:'Group visit',questions:service.questions.map(q=>q.id==='area'?{...q,prompt:'New region'}:q)};
  const second={...service,id:installationId,name:'Other service'};
  forms.catalog.mockResolvedValue({services:[service,second],flows:[{flowId:another,serviceId:service.id,name:draft.name,revision:1,publishedVersionId:receipt.versionId}]});
  forms.load.mockResolvedValue({...draft,service:updated});
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  fireEvent.change(await screen.findByLabelText('Saved request forms'),{target:{value:another}});
  expect(await screen.findByRole('link',{name:/Open request form/})).toBeVisible();
  const sample=within(screen.getByRole('region',{name:'Request preview'}));
  expect(sample.getByText('Current service preview')).toBeVisible();
  expect(sample.getByRole('heading')).toHaveTextContent('Group visit');
  expect(sample.getAllByRole('group')[0]).toHaveTextContent('New region');
  expect(screen.getByRole('region',{name:'Published request form'})).toHaveTextContent('keeps the service name and questions from when it was published');
  const selector=screen.getByLabelText('Request service');
  expect(selector).toHaveDisplayValue('Group visit');
  fireEvent.change(selector,{target:{value:second.id}});
  fireEvent.change(selector,{target:{value:service.id}});
  expect(screen.getByRole('button',{name:'Move New region up'})).toBeEnabled();
  expect(forms.load).toHaveBeenCalledWith(tenantId,another);
  expect(forms.verifyPublication).toHaveBeenCalledTimes(1);
  expect(forms.publish).not.toHaveBeenCalled();
});
it('lets the owner leave an unverifiable publication without exposing its link or republishing',async()=>{
  const {forms,client}=fixture();
  forms.catalog.mockResolvedValue({...list,flows:[{flowId:another,serviceId:service.id,name:draft.name,revision:1,publishedVersionId:receipt.versionId}]});
  forms.verifyPublication.mockRejectedValue(new SettingsError('dependency'));
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  fireEvent.change(await screen.findByLabelText('Saved request forms'),{target:{value:another}});
  await screen.findByRole('alert');
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button',{name:'Publish request form'})).toBeNull();
  click('Back to forms');
  expect(screen.getByLabelText('Saved request forms')).toBeEnabled();
  expect(screen.getByLabelText('Request service')).toBeEnabled();
  expect(forms.publish).not.toHaveBeenCalled();
  expect(forms.save).not.toHaveBeenCalled();
});
it('can retry failed reads and shows empty catalog without a fake payment override',async()=>{
  const {forms,client}=fixture();
  forms.catalog.mockRejectedValueOnce(new SettingsError('dependency')).mockResolvedValue({services:[],flows:[]});
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
  click('Retry loading forms');
  expect(await screen.findByText(/No eligible services/)).toBeVisible();
  expect(screen.queryByRole('button',{name:/publish|save/i})).toBeNull();
});
it('blocks an unknown save until the same draft can be recovered',async()=>{
  const {forms,client}=fixture();
  forms.save.mockRejectedValueOnce(new SettingsError('unknown'));
  forms.verifyPublication.mockResolvedValue(null);
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  await choose();
  click('Save request draft');
  await screen.findByRole('alert');
  expect(screen.getByRole('button',{name:'Save request draft'})).toBeDisabled();
  click('Reload saved draft');
  await screen.findByText('Loaded revision 1.');
  expect(forms.load).toHaveBeenCalledWith(tenantId,forms.save.mock.calls[0]![1].flowId);
  expect(forms.save).toHaveBeenCalledTimes(1);
});
it('never displays another business’s late saved result',async()=>{
  const {forms,client}=fixture();
  let finish!:(value:typeof draft)=>void;
  forms.save.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  await choose();
  click('Save request draft');
  view.rerender(<RequestFormEditor client={client} tenantId={another}/>);
  finish(draft);
  await waitFor(()=>expect(forms.catalog).toHaveBeenCalledWith(another));
  await screen.findByLabelText('Request service');
  expect(screen.queryByText(/Draft saved/)).toBeNull();
  expect(screen.queryByLabelText('Request form name')).toBeNull();
});
it('can retry an unacknowledged save only with its original identity and contents',async()=>{
  const {forms,client}=fixture();
  forms.save.mockRejectedValueOnce(new SettingsError('unknown'));
  render(<RequestFormEditor client={client} tenantId={tenantId}/>);
  await choose();
  click('Save request draft');
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Request form name')).toBeDisabled();
  click('Retry the same save');
  await screen.findByText('Draft saved · revision 1');
  expect(forms.save.mock.calls[0]).toEqual(forms.save.mock.calls[1]);
});
