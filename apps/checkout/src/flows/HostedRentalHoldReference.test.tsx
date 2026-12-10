import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID,webcrypto} from 'node:crypto';
import {HostedRentalHoldReference} from './HostedRentalHoldReference';

const apiOrigin='https://rental-api.example.test';
const installationId='1d000000-0000-4000-8000-000000000001';
const versionId='1d000000-0000-4000-8000-000000000002';
const binding={schemaVersion:1,installationId,versionId};
const interval={start:'2099-05-01T10:00:00.000Z',end:'2099-05-01T12:00:00.000Z'};
const offer={...binding,serviceName:'Hourly rental',vehicleName:'Synthetic vehicle',timezone:'UTC',periodMinutes:60,minPeriods:1,maxPeriods:4};
const receipt={...binding,interval,status:'held',reference:'LMN-RENTAL',expiresAt:new Date(Date.now()+200000).toISOString()};
const ok=(data:unknown)=>Response.json({ok:true,data});
function fixture(loss?:'network'|'conflict'|'uncertain-conflict'|'before-send'){
  const methods:string[]=[];
  let held=false,expired=false;
  const mock=vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{
    const url=new URL(String(input));
    const method=init?.method??'GET';
    methods.push(method+' '+url.pathname.split('/').at(-1));
    if(url.pathname.endsWith('/offer'))return ok(offer);
    if(url.pathname.endsWith('/availability'))return ok({...binding,status:'available',interval});
    if(url.pathname.endsWith('/hold')&&method==='GET')return ok(held?{...receipt,status:expired?'expired':'held'}:{...binding,status:'unverified'});
    if(url.pathname.endsWith('/hold')&&method==='POST'){
      if(loss==='conflict')return Response.json({ok:false,code:'CONFLICT',outcome:'unavailable',installationId,versionId},{status:409});
      if(loss==='uncertain-conflict')return Response.json({ok:false,code:'CONFLICT'},{status:409});
      if(loss==='before-send'&&methods.filter(value=>value==='POST hold').length===1)throw Error('Fixture request not delivered');
      held=true;
      if(loss==='network')throw Error('Fixture response lost');
      return ok(receipt);
    }
    return new Response(null,{status:404});
  });
  vi.stubGlobal('fetch',mock);
  vi.stubGlobal('crypto',{randomUUID,subtle:webcrypto.subtle});
  return {methods,mock,expire:()=>{expired=true;}};
}
const open=()=>render(<HostedRentalHoldReference apiOrigin={apiOrigin} installationId={installationId}/>);
async function authorizeInterval(){
  await screen.findByRole('heading',{name:'Synthetic vehicle'});
  fireEvent.change(screen.getByLabelText('Pickup time (UTC)'),{target:{value:'2099-05-01T10:00'}});
  fireEvent.change(screen.getByLabelText('Return time (UTC)'),{target:{value:'2099-05-01T12:00'}});
  expect(screen.queryByRole('button',{name:'Hold this vehicle'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Check vehicle availability'}));
  await screen.findByText('The vehicle is available for this interval.');
  fireEvent.change(screen.getByRole('textbox',{name:'Name'}),{target:{value:'Synthetic Person'}});
  fireEvent.change(screen.getByRole('textbox',{name:'Email'}),{target:{value:'synthetic@example.test'}});
}
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals();});
it('requires a server-returned booking interval before the explicit hold and keeps the contact out of session storage',async()=>{
  const f=fixture();open();await authorizeInterval();
  expect(f.methods).toEqual(['GET offer','GET availability']);
  fireEvent.click(screen.getByRole('button',{name:'Hold this vehicle'}));
  await screen.findByRole('heading',{name:'Vehicle held temporarily'});
  expect(f.methods).toEqual(['GET offer','GET availability','POST hold']);
  const last=f.mock.mock.calls.at(-1)![1]!;
  expect(JSON.parse(String(last.body))).toEqual({interval,customer:{name:'Synthetic Person',email:'synthetic@example.test'}});
  expect(new Headers(last.headers).get('Authorization')).toMatch(/^Bearer rhr_/);
  expect(sessionStorage.getItem(sessionStorage.key(0)!)).not.toContain('synthetic@example.test');
  expect(screen.queryByRole('button',{name:/pay|confirm/i})).toBeNull();
});
it('checks a lost hold result after reload without repeating the write, then allows new times only after verified expiry',async()=>{
  const f=fixture('network');const first=open();await authorizeInterval();
  fireEvent.click(screen.getByRole('button',{name:'Hold this vehicle'}));
  await screen.findByText(/hold result could not be verified/);
  first.unmount();open();
  fireEvent.click(await screen.findByRole('button',{name:'Check hold status'}));
  await screen.findByRole('heading',{name:'Vehicle held temporarily'});
  expect(screen.queryByRole('button',{name:'Choose new times'})).toBeNull();
  f.expire();
  fireEvent.click(screen.getByRole('button',{name:'Check hold status'}));
  fireEvent.click(await screen.findByRole('button',{name:'Choose new times'}));
  expect(f.methods.filter(method=>method==='POST hold')).toHaveLength(1);
  expect(sessionStorage.length).toBe(0);
  expect(screen.getByRole('button',{name:'Check vehicle availability'})).toBeTruthy();
});
it('returns to verification after a definite conflict and leaves no new pending attempt',async()=>{
  const f=fixture('conflict');open();await authorizeInterval();
  fireEvent.click(screen.getByRole('button',{name:'Hold this vehicle'}));
  await screen.findByText(/could not be held for these times/);
  expect(sessionStorage.length).toBe(1);
  fireEvent.click(screen.getByRole('button',{name:'Choose new times'}));
  expect(screen.getByRole('button',{name:'Check vehicle availability'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Hold this vehicle'})).toBeNull();
  expect(f.methods.filter(method=>method==='POST hold')).toHaveLength(1);
  expect(sessionStorage.length).toBe(0);
});
it('locks a generic conflict to its original attempt until status is checked',async()=>{
  const f=fixture('uncertain-conflict');open();await authorizeInterval();
  fireEvent.click(screen.getByRole('button',{name:'Hold this vehicle'}));
  await screen.findByText(/hold result could not be verified/);
  expect(sessionStorage.length).toBe(1);
  expect(screen.queryByRole('button',{name:'Choose new times'})).toBeNull();
  expect(f.methods.filter(method=>method==='POST hold')).toHaveLength(1);
});
it('re-enters the identical contact and reuses the same key after an unverified pre-send outcome',async()=>{
  const f=fixture('before-send'),first=open();await authorizeInterval();
  fireEvent.click(screen.getByRole('button',{name:'Hold this vehicle'}));
  await screen.findByText(/hold result could not be verified/);
  const firstPost=f.mock.mock.calls.at(-1)![1]!;
  first.unmount();open();
  fireEvent.click(await screen.findByRole('button',{name:'Check hold status'}));
  const retry=await screen.findByRole('button',{name:'Retry the same hold request'});
  fireEvent.change(screen.getByRole('textbox',{name:'Name'}),{target:{value:'Synthetic Person'}});
  fireEvent.change(screen.getByRole('textbox',{name:'Email'}),{target:{value:'other@example.test'}});
  fireEvent.click(retry);
  await screen.findByText(/Enter the same name and email/);
  expect(f.methods.filter(method=>method==='POST hold')).toHaveLength(1);
  fireEvent.change(screen.getByRole('textbox',{name:'Email'}),{target:{value:'synthetic@example.test'}});
  fireEvent.click(retry);
  await screen.findByRole('heading',{name:'Vehicle held temporarily'});
  const retryPost=f.mock.mock.calls.at(-1)![1]!;
  expect(retryPost.body).toBe(firstPost.body);
  expect(new Headers(retryPost.headers).get('Authorization')).toBe(new Headers(firstPost.headers).get('Authorization'));
});
it('keeps a cross-date interval out of this same-day UTC reference',async()=>{
 const f=fixture();open();await screen.findByRole('heading',{name:'Synthetic vehicle'});
 fireEvent.change(screen.getByLabelText('Pickup time (UTC)'),{target:{value:'2099-05-01T23:30'}});
 fireEvent.change(screen.getByLabelText('Return time (UTC)'),{target:{value:'2099-05-02T00:30'}});
 fireEvent.click(screen.getByRole('button',{name:'Check vehicle availability'}));
 expect(f.methods).toEqual(['GET offer']);
 expect(screen.queryByRole('button',{name:'Hold this vehicle'})).toBeNull();
});
