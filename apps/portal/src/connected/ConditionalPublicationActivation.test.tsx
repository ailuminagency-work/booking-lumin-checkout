import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import type {ComponentProps} from 'react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedPortal} from './ConnectedPortal';

vi.mock('./ConnectedBookingFormLoader',()=>({
 ConnectedBookingFormLoader:({conditionalPublicationAvailable}:{
  conditionalPublicationAvailable?:boolean;
 })=><p>Conditional authoring: {String(conditionalPublicationAvailable)}</p>,
}));

const tenant='11111111-1111-4111-8111-111111111111';
const actor='22222222-2222-4222-8222-222222222222';
const config={
 url:'https://example.supabase.co',
 publishableKey:'sb_publishable_controlled',
 tenantId:'',
 bookingApiOrigin:'https://booking-lumin-api-staging.onrender.com',
};
type PublicationFlags=NonNullable<ComponentProps<typeof ConnectedPortal>['publicationFlags']>;

afterEach(()=>{
 cleanup();
 vi.unstubAllGlobals();
});

async function fixture(staging:boolean,role:string,publicationFlags:PublicationFlags){
 const json=(value:unknown)=>new Response(JSON.stringify(value));
 const fetcher=vi.fn(async(input:RequestInfo|URL)=>{
  const url=String(input);
  if(url.includes('/auth/v1/token'))return json({access_token:'controlled-owner-test-token'});
  if(url.includes('/auth/v1/user'))return json({id:actor});
  if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role}]);
  if(url.includes('/services?')||url.includes('/bookings?'))return json([]);
  throw Error('Unexpected read');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/embed']}>
  <ConnectedPortal config={config} staging={staging} publicationFlags={publicationFlags}/>
 </MemoryRouter>);
 fireEvent.change(screen.getByLabelText('Email'),{target:{value:'controlled@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'test-fixture-only'}});
 fireEvent.click(screen.getByText('Sign in'));
 await screen.findByText('Sign out');
 return fetcher;
}

it.each(['false','TRUE','',undefined])('keeps conditional authoring closed without exact staging opt-in %s',async flag=>{
 await fixture(true,'BUSINESS_OWNER',{customerFields:'true',conditionalCustomerFields:flag});
 await screen.findByText('Conditional authoring: false');
});

it('enables only the independently gated staging owner surface without automatic writes',async()=>{
 const calls=await fixture(true,'BUSINESS_OWNER',{customerFields:'false',conditionalCustomerFields:'true'});
 await screen.findByText('Conditional authoring: true');
 expect(calls.mock.calls.some(([url])=>/\/publish|\/draft/.test(String(url)))).toBe(false);
});

it('does not activate an owner editor in nonstaging or staff contexts',async()=>{
 const flags={customerFields:undefined,conditionalCustomerFields:'true'};
 await fixture(false,'BUSINESS_OWNER',flags);
 expect(screen.queryByText(/Conditional authoring:/)).toBeNull();
 cleanup();
 await fixture(true,'BUSINESS_STAFF',flags);
 await screen.findByText('Only a business owner can publish a staging paid form.');
 expect(screen.queryByText(/Conditional authoring:/)).toBeNull();
});
