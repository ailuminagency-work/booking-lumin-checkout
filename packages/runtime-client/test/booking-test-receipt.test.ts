import {afterEach,expect,it,vi} from 'vitest';
import {bookingTestReceiptContentType,bookingTestReceiptMaximumBytes,createRuntimeClient} from '../src/index';

const tenant = 'a1111111-1111-4111-8111-111111111111';
const booking = 'b2222222-2222-4222-8222-222222222222';
const actor = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const filename = 'booking-test-receipt-' + booking + '.txt';
const content = 'BOOKING TEST RECEIPT\nSTAGING / SIMULATED PAYMENT\n' +
  'No real money moved for this simulated payment.\n\nBooking ID: ' + booking +
  '\nCurrency: USD\n\nSaved booking items\nItem: Éclairage\n  Quantity: 1\n  Unit amount: $125.00' +
  '\n\nSaved subtotal: $125.00\nSaved tax: $0.00\nSaved booking total: $125.00\nRecorded simulated payment: $125.00\n';
const headers = {'content-type':bookingTestReceiptContentType,'content-disposition':`attachment; filename="${filename}"`};

function fixture(read:()=>Response|Promise<Response> = ()=>new Response(content,{headers}), role='BUSINESS_OWNER') {
  const transport=vi.fn<typeof fetch>(async(input)=>{
    const path=String(input);
    if(path.includes('/token?'))return Response.json({access_token:'synthetic-owner-token'});
    if(path.endsWith('/user'))return Response.json({id:actor});
    if(path.includes('/tenant_members?'))return Response.json([{tenant_id:tenant,role}]);
    if(path.includes('/api/bookings/test-receipt?'))return read();
    throw Error('Unexpected transport');
  });
  const client=createRuntimeClient({
    url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:tenant,
    allowMembershipDiscovery:true,bookingApiOrigin:'https://api.example.test',
  },transport);
  return {client,transport,downloadCalls:()=>transport.mock.calls.filter(([url])=>String(url).includes('/test-receipt?'))};
}
afterEach(()=>vi.useRealTimers());

it('returns the exact verified UTF-8 attachment for a fresh owner and scoped booking',async()=>{
  const {client,transport,downloadCalls}=fixture();
  await client.signIn('owner@example.test','synthetic');
  expect(downloadCalls()).toHaveLength(0);
  const result=await client.readBookingTestReceipt(tenant.toUpperCase(),booking.toUpperCase());
  expect(result).toMatchObject({filename,tenantId:tenant,bookingId:booking});
  expect(result.blob.type).toBe(bookingTestReceiptContentType);
  expect(await result.blob.text()).toBe(content);
  expect(transport.mock.calls.some(([url])=>String(url).includes('/tenant_members?'))).toBe(true);
  expect(downloadCalls()).toEqual([[
    'https://api.example.test/api/bookings/test-receipt?tenantId='+tenant+'&bookingId='+booking,
    expect.objectContaining({method:'GET',credentials:'omit',redirect:'error',cache:'no-store',
      referrerPolicy:'no-referrer',headers:{Authorization:'Bearer synthetic-owner-token'}}),
  ]]);
  expect(downloadCalls()[0]![1]).not.toHaveProperty('body');
});

it('does not request an attachment for signed-out, invalid-scope or staff contexts',async()=>{
  const {client,downloadCalls}=fixture(undefined,'BUSINESS_STAFF');
  await expect(client.readBookingTestReceipt(tenant,booking)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
  await client.signIn('owner@example.test','synthetic');
  await expect(client.readBookingTestReceipt(tenant,'wrong-booking')).rejects.toMatchObject({code:'INVALID_REQUEST'});
  await expect(client.readBookingTestReceipt(tenant,booking)).rejects.toMatchObject({code:'FORBIDDEN'});
  expect(downloadCalls()).toHaveLength(0);
});

it.each([
  {label:'different filename',response:()=>new Response(content,{headers:{...headers,'content-disposition':'attachment; filename="other.txt"'}})},
  {label:'different booking in the bytes',response:()=>new Response(content.replace(booking,other),{headers})},
  {label:'HTML or JSON type',response:()=>new Response(content,{headers:{...headers,'content-type':'text/html'}})},
  {label:'invalid UTF-8',response:()=>new Response(new Uint8Array([255,10]),{headers})},
  {label:'truncated footer',response:()=>new Response(content.slice(0,content.lastIndexOf('Recorded simulated payment: ')),{headers})},
  {label:'large declared body',response:()=>new Response(content,{headers:{...headers,'content-length':String(bookingTestReceiptMaximumBytes+1)}})},
  {label:'Bidi control',response:()=>new Response(content.replace('Éclairage','\u202EÉclairage'),{headers})},
])('refuses an unverified receipt with $label',async({response})=>{
  const {client}=fixture(response);
  await client.signIn('owner@example.test','synthetic');
  await expect(client.readBookingTestReceipt(tenant,booking)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('cancels an oversized streaming response even without a Content-Length header',async()=>{
  const cancel=vi.fn();
  const body=new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(new Uint8Array(bookingTestReceiptMaximumBytes+1));},
    cancel,
  });
  const {client}=fixture(()=>new Response(body,{headers}));
  await client.signIn('owner@example.test','synthetic');
  await expect(client.readBookingTestReceipt(tenant,booking)).rejects.toMatchObject({code:'UNVERIFIED'});
  expect(cancel).toHaveBeenCalledOnce();
});

it.each(['context','deadline'] as const)('stops a stalled body after %s and delivers no bytes',async cause=>{
  const cancel=vi.fn();
  const pull=vi.fn();
  const body=new ReadableStream<Uint8Array>({pull,cancel});
  const {client,downloadCalls}=fixture(()=>new Response(body,{headers}));
  await client.signIn('owner@example.test','synthetic');
  vi.useFakeTimers();
  const result=client.readBookingTestReceipt(tenant,booking).catch(error=>error);
  await vi.advanceTimersByTimeAsync(0);
  expect(downloadCalls()).toHaveLength(1);
  if(cause==='context'){
    client.signOut();
    await client.signIn('owner@example.test','synthetic');
    expect(await result).toMatchObject({code:'STALE_CONTEXT'});
  }else{
    await vi.advanceTimersByTimeAsync(15000);
    expect(await result).toMatchObject({code:'UNVERIFIED'});
  }
  expect(cancel).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
