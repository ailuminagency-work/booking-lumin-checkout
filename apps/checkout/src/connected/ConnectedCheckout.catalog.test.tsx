import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {ConnectedCheckout} from './ConnectedCheckout';

// The catalog read can fail (network, 5xx, unverifiable rows). The page must
// then report the failure, not claim that the business offers no services.
const T='11111111-1111-4111-8111-111111111111',S='22222222-2222-4222-8222-222222222222';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic_fixture',tenantId:T};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const empty=/No active simple services are available/;
const failure='The service catalog could not be loaded.';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it.each([
 ['a server error',()=>json({message:'private catalog failure'},500)],
 ['a network failure',()=>Promise.reject(new TypeError('Failed to fetch'))],
 ['unverifiable catalog rows',()=>json([{id:'not-a-uuid',tenant_id:T,name:'x',currency:'USD',base_price:1,duration_minutes:60,active:true}])],
])('reports a failed catalog read after %s instead of an empty catalog',async(_,reply)=>{
 const fetcher=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit)=>reply());vi.stubGlobal('fetch',fetcher);
 render(<ConnectedCheckout config={config}/>);
 expect(await screen.findByRole('alert')).toHaveTextContent(failure);
 expect(screen.getByRole('button',{name:'Retry loading services'})).toBeEnabled();
 expect(screen.queryByText(empty)).toBeNull();
 expect(screen.queryByRole('status')).toBeNull();
 expect(screen.queryByRole('button',{name:'Save unconfirmed request'})).toBeNull();
 expect(screen.queryByText('private catalog failure')).toBeNull();
 expect(fetcher.mock.calls.every(([url])=>String(url).includes('/rest/v1/services?'))).toBe(true);
});

it('still says no services are available when the catalog read succeeds with none',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>json([])));
 render(<ConnectedCheckout config={config}/>);
 expect(await screen.findByText(empty)).toBeInTheDocument();
 expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the request form, not a failure, when the catalog loads',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>json([{id:S,tenant_id:T,name:'Preview service',currency:'USD',base_price:1000,duration_minutes:60,active:true}])));
 render(<ConnectedCheckout config={config}/>);
 expect(await screen.findByText('Preview service · 60 minutes')).toBeInTheDocument();
 expect(screen.queryByRole('alert')).toBeNull();
 expect(screen.queryByText(empty)).toBeNull();
});
