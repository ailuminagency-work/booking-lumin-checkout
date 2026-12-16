import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenantId='82000000-0000-4000-8000-000000000004';
const bookingId='82000000-0000-4000-8000-000000000010';
const actor='82000000-0000-4000-8000-000000000001';
const invoice={
  schemaVersion:1,kind:'test-invoice',simulated:true,invoiceId:'c793049c-67c6-47aa-909d-ed2b8ae81203',
  tenantId,bookingId,issuedAt:'2026-12-10T20:00:00.000Z',bookingReference:'INVTEST-10',
  businessName:'Invoice Business',customerName:'Invoice Customer',currency:'USD',
  lines:[{label:'Saved service',quantity:1,unitMinor:125}],subtotalMinor:125,taxMinor:0,totalMinor:125,paidMinor:125,
};
const readback={ok:true,data:{status:'issued',invoice}};
async function fixture(role='BUSINESS_OWNER'){
  const result=vi.fn(async()=>Response.json(readback));
  const transport=vi.fn<typeof fetch>(async input=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-private-owner'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:actor});
    if(url.pathname==='/rest/v1/tenant_members')return Response.json([{tenant_id:tenantId,role}]);
    if(url.pathname==='/api/bookings/test-invoice')return result();
    throw Error('Unexpected fixture request');
  });
  const client=createRuntimeClient({url:'https://auth.example.test',publishableKey:'sb_publishable_synthetic',
    tenantId,bookingApiOrigin:'https://api.example.test'},transport);
  await client.signIn('test@example.test','fixture-only');
  transport.mockClear();
  return {client,result,transport};
}

it('uses authenticated uncached read and fixed minimal write with no price input',async()=>{
  const {client,transport}=await fixture();
  await expect(client.readBookingTestInvoice(tenantId,bookingId)).resolves.toEqual(readback.data);
  await expect(client.issueBookingTestInvoice(tenantId,bookingId)).resolves.toEqual(readback.data);
  const requests=transport.mock.calls.filter(([input])=>String(input).includes('/api/bookings/test-invoice'));
  expect(requests).toHaveLength(2);
  expect(requests.map(([input])=>String(input))).toEqual(Array(2).fill(
    'https://api.example.test/api/bookings/test-invoice?tenantId='+tenantId+'&bookingId='+bookingId));
  expect(requests[0]?.[1]).toMatchObject({method:'GET',cache:'no-store',redirect:'error',credentials:'omit'});
  expect(requests[0]?.[1]).not.toHaveProperty('body');
  expect(requests[1]?.[1]).toMatchObject({method:'POST',cache:'no-store',redirect:'error',credentials:'omit',body:'{}'});
});
it('refuses worker scope before either route is attempted',async()=>{
  const {client,transport}=await fixture('BUSINESS_STAFF');
  await expect(client.readBookingTestInvoice(tenantId,bookingId)).rejects.toMatchObject({code:'FORBIDDEN'});
  await expect(client.issueBookingTestInvoice(tenantId,bookingId)).rejects.toMatchObject({code:'FORBIDDEN'});
  expect(transport.mock.calls.filter(([input])=>String(input).includes('/api/bookings/test-invoice'))).toHaveLength(0);
});
it('never emits automatic issue retry after uncertain response or wrong document',async()=>{
  const {client,result}=await fixture();
  result.mockResolvedValueOnce(Response.json({ok:true,data:{status:'issued',invoice:{...invoice,bookingId:actor}}}));
  await expect(client.issueBookingTestInvoice(tenantId,bookingId)).rejects.toMatchObject({code:'UNVERIFIED'});
  expect(result).toHaveBeenCalledOnce();
  await expect(client.readBookingTestInvoice(tenantId,bookingId)).resolves.toEqual(readback.data);
  expect(result).toHaveBeenCalledTimes(2);
});
