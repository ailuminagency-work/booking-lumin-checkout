import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen} from '@testing-library/react';
import {useBusinessName} from './useBusinessName';

const tenant='10000000-0000-4000-8000-00000000000A',other='20000000-0000-4000-8000-00000000000B';
type Context={tenantId:string;name:string};
type Props={tenantId:string;enabled:boolean;read:boolean};

function fixture(){
  let revision=1;
  const pending:{tenantId:string;answer(value:Context):void;fail():void}[]=[];
  const client={
    authContextRevision:()=>revision,
    ownerBusinessContext:vi.fn((tenantId:string)=>new Promise<Context>((resolve,reject)=>{
      pending.push({tenantId,answer:resolve,fail:()=>reject(Error('private'))});
    })),
  };
  return {client,pending,signInAgain:()=>{revision+=1;}};
}
function Probe({client,tenantId,enabled,read}:Props&{client:ReturnType<typeof fixture>['client']|null}){
  return <output>{useBusinessName(client,tenantId,enabled,read)??'none'}</output>;
}
const shown=()=>screen.getByRole('status').textContent;
// Settles a read and lets React apply the result.
const settle=async(run:()=>void)=>{await act(async()=>{run();await Promise.resolve();await Promise.resolve();});};
function mount(client:ReturnType<typeof fixture>['client']|null,first:Props){
  const view=render(<Probe client={client} {...first}/>);
  return (next:Props)=>view.rerender(<Probe client={client} {...next}/>);
}
afterEach(cleanup);

it('requests nothing until a screen that needs the name asks for it',()=>{
  const {client}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:false});
  expect(client.ownerBusinessContext).not.toHaveBeenCalled();
  expect(shown()).toBe('none');
  update({tenantId:tenant,enabled:false,read:true});
  expect(client.ownerBusinessContext).not.toHaveBeenCalled();
  update({tenantId:'',enabled:true,read:true});
  expect(client.ownerBusinessContext).not.toHaveBeenCalled();
  expect(shown()).toBe('none');
});

it('requests nothing without a client',()=>{
  mount(null,{tenantId:tenant,enabled:true,read:true});
  expect(shown()).toBe('none');
});

it('reads on each visit to the screen that needs it, keeps the name meanwhile and picks up a rename',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
  expect(client.ownerBusinessContext).toHaveBeenCalledWith(tenant);
  expect(shown()).toBe('none');
  await settle(()=>pending[0]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('Harbor Detailing');
  // Leaving for a screen with its own fixed requests: no further read, and the name stays.
  update({tenantId:tenant,enabled:true,read:false});
  expect(shown()).toBe('Harbor Detailing');
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
  // Coming back asks again, so a rename made meanwhile is picked up; the earlier name stays until it answers.
  update({tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(2);
  expect(shown()).toBe('Harbor Detailing');
  await settle(()=>pending[1]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing Co.'}));
  expect(shown()).toBe('Harbor Detailing Co.');
  // Staying on the screen asks nothing more.
  update({tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(2);
});

it('keeps an answer that arrives after the owner left the screen that asked, and asks once while it is on its way',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  update({tenantId:tenant,enabled:true,read:false});
  // Back before the answer: the read already on its way is not repeated.
  update({tenantId:tenant,enabled:true,read:true});
  update({tenantId:tenant,enabled:true,read:false});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
  await settle(()=>pending[0]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('Harbor Detailing');
  // The next visit, after the answer, reads again.
  update({tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(2);
});

it('keeps an answer when the business changed and changed back while it was on its way',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  update({tenantId:other,enabled:true,read:false});
  update({tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
  await settle(()=>pending[0]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('Harbor Detailing');
});

it('asks again on the next visit after a failed read',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[0]!.fail());
  expect(shown()).toBe('none');
  // A failure is not retried on its own while the screen stays open.
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
  update({tenantId:tenant,enabled:true,read:false});
  update({tenantId:tenant,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(2);
  await settle(()=>pending[1]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('Harbor Detailing');
});

it('never shows one business under another or after access is withdrawn',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[0]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('Harbor Detailing');
  update({tenantId:other,enabled:true,read:false});
  expect(shown()).toBe('none');
  update({tenantId:tenant,enabled:false,read:false});
  expect(shown()).toBe('none');
  // Back on the first business with access again, the name read in this sign-in is still valid.
  update({tenantId:tenant,enabled:true,read:false});
  expect(shown()).toBe('Harbor Detailing');
  expect(client.ownerBusinessContext).toHaveBeenCalledTimes(1);
});

it('drops the name after a new sign-in',async()=>{
  const {client,pending,signInAgain}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[0]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  signInAgain();
  update({tenantId:tenant,enabled:true,read:false});
  expect(shown()).toBe('none');
});

it('ignores an answer for another business, a late answer and an answer from an earlier sign-in',async()=>{
  const {client,pending,signInAgain}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[0]!.answer({tenantId:other.toLowerCase(),name:'Someone else'}));
  expect(shown()).toBe('none');
  // The business changes while its read is in flight: the late answer is for the earlier business.
  update({tenantId:other,enabled:true,read:true});
  expect(client.ownerBusinessContext).toHaveBeenLastCalledWith(other);
  update({tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[1]!.answer({tenantId:other.toLowerCase(),name:'Other business'}));
  expect(shown()).toBe('none');
  // A new sign-in while the read is in flight: the answer belongs to the earlier one.
  signInAgain();
  await settle(()=>pending[2]!.answer({tenantId:tenant.toLowerCase(),name:'Harbor Detailing'}));
  expect(shown()).toBe('none');
});

it('keeps the neutral label when the read fails or the client throws',async()=>{
  const {client,pending}=fixture();
  const update=mount(client,{tenantId:tenant,enabled:true,read:true});
  await settle(()=>pending[0]!.fail());
  expect(shown()).toBe('none');
  client.ownerBusinessContext.mockImplementationOnce(()=>{throw Error('private');});
  update({tenantId:tenant,enabled:true,read:false});
  update({tenantId:tenant,enabled:true,read:true});
  await settle(()=>{});
  expect(shown()).toBe('none');
});
