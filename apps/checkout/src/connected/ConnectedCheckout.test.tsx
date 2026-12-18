import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {ConnectedCheckout} from './ConnectedCheckout';
const T='11111111-1111-4111-8111-111111111111',S='22222222-2222-4222-8222-222222222222';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic_fixture',tenantId:T};
const catalog=[{id:S,tenant_id:T,name:'Preview service',currency:'USD',base_price:1000,duration_minutes:60,active:true}];
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const isCatalog=(url:RequestInfo|URL)=>String(url).includes('/services?');
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();sessionStorage.clear()});
async function fill(){
 await screen.findByText('Preview service · 60 minutes');
 fireEvent.change(screen.getByLabelText(/desired date and time/i),{target:{value:'2030-01-01T12:00'}});
 fireEvent.change(screen.getByLabelText(/your name/i),{target:{value:'Synthetic Example'}});
 fireEvent.change(screen.getByLabelText('Email'),{target:{value:'synthetic@example.test'}});
}
it('freezes the exact submitted request; a lost response retries identically and reports unconfirmed without charging',async()=>{
 const bodies:string[]=[];let attempts=0;const fetcher=vi.fn(async(url:RequestInfo|URL,options?:RequestInit)=>{
  if(isCatalog(url))return json(catalog);
  bodies.push(String(options?.body));attempts++;return attempts===1?json({message:'private error'},500):json([{booking_id:S,reference:'LMN-ABC123'}]);
 });
 vi.stubGlobal('fetch',fetcher);render(<ConnectedCheckout config={config}/>);await fill();
 fireEvent.click(screen.getByRole('button',{name:'Save unconfirmed request'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Retry this same request');
 expect(screen.queryByText('private error')).toBeNull();
 expect(screen.getByLabelText(/your name/i)).toBeDisabled();
 expect(screen.getByLabelText(/desired date and time/i)).toBeDisabled();
 expect(screen.getByLabelText('Email')).toBeDisabled();
 expect(screen.getByLabelText('Service')).toBeDisabled();
 await waitFor(()=>expect(screen.getByRole('button',{name:'Retry same request'})).not.toBeDisabled());
 // Even synthetic change events cannot change the frozen transport payload.
 fireEvent.change(screen.getByLabelText('Email'),{target:{value:'changed@example.test'}});
 fireEvent.click(screen.getByRole('button',{name:'Retry same request'}));
 await screen.findByText('Request saved — unconfirmed');expect(screen.getByText('LMN-ABC123')).toBeInTheDocument();
 expect(bodies).toHaveLength(2);expect(bodies[0]).toBe(bodies[1]);expect(bodies[1]).not.toContain('changed@example.test');
 expect(fetcher.mock.calls.every(([url])=>!String(url).includes('payment'))).toBe(true);
 const stored=Object.entries(sessionStorage);
 expect(stored).toHaveLength(1);expect(stored[0]?.[1]).toBe('pending');expect(JSON.stringify(stored)).not.toContain('synthetic@example.test');
 fireEvent.click(screen.getByRole('button',{name:'Start another request'}));expect(sessionStorage.length).toBe(0);
 await screen.findByRole('button',{name:'Save unconfirmed request'});expect(screen.getByLabelText('Email')).toHaveValue('');
});
it('distinguishes a failed catalog from an empty catalog and retries only the read',async()=>{
 let reads=0;const fetcher=vi.fn(async(url:RequestInfo|URL)=>{expect(isCatalog(url)).toBe(true);return ++reads===1?json({message:'private error'},500):json([])});
 vi.stubGlobal('fetch',fetcher);render(<ConnectedCheckout config={config}/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
 expect(screen.queryByText(/No active simple services/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Retry loading services'}));
 expect(await screen.findByText(/No active simple services/)).toBeVisible();expect(screen.queryByRole('alert')).toBeNull();expect(fetcher).toHaveBeenCalledTimes(2);
});
it('fences a previous uncertain attempt after reload without storing contact data or dispatching a new request',async()=>{
 const fetcher=vi.fn(async(url:RequestInfo|URL)=>isCatalog(url)?json(catalog):Promise.reject(Error('lost response')));
 vi.stubGlobal('fetch',fetcher);const view=render(<ConnectedCheckout config={config}/>);await fill();
 fireEvent.click(screen.getByRole('button',{name:'Save unconfirmed request'}));await screen.findByRole('alert');
 expect(sessionStorage.length).toBe(1);expect(Object.values(sessionStorage)).toEqual(['pending']);
 view.unmount();fetcher.mockClear();render(<ConnectedCheckout config={config}/>);
 expect(screen.getByRole('alert')).toHaveTextContent('A previous request may have been saved');
 expect(screen.queryByRole('button',{name:'Save unconfirmed request'})).toBeNull();expect(fetcher).not.toHaveBeenCalled();
});
it('does not dispatch a write when the opaque reload marker cannot be persisted',async()=>{
 const fetcher=vi.fn(async(url:RequestInfo|URL)=>{expect(isCatalog(url)).toBe(true);return json(catalog)});
 vi.stubGlobal('fetch',fetcher);render(<ConnectedCheckout config={config}/>);await fill();
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('storage disabled')});
 fireEvent.click(screen.getByRole('button',{name:'Save unconfirmed request'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('No new request has been sent');expect(fetcher).toHaveBeenCalledTimes(1);
});
it('does not carry an unresolved request or private data to a different tenant',async()=>{
 const tenant2='33333333-3333-4333-8333-333333333333';
 const fetcher=vi.fn(async(url:RequestInfo|URL)=>isCatalog(url)?json([{...catalog[0],tenant_id:String(url).includes(tenant2)?tenant2:T}]):Promise.reject(Error('lost')));
 vi.stubGlobal('fetch',fetcher);const view=render(<ConnectedCheckout config={config}/>);await fill();
 fireEvent.click(screen.getByRole('button',{name:'Save unconfirmed request'}));await screen.findByRole('alert');
 view.rerender(<ConnectedCheckout config={{...config,tenantId:tenant2}}/>);
 await screen.findByRole('button',{name:'Save unconfirmed request'});expect(screen.getByLabelText('Email')).toHaveValue('');
 view.rerender(<ConnectedCheckout config={config}/>);expect(screen.getByRole('alert')).toHaveTextContent('A previous request may have been saved');
});
