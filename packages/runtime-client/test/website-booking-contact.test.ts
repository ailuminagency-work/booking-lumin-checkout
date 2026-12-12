import {expect,it} from 'vitest';
import {createRuntimeClient} from '../src/index';

const id=(n:number)=>'7326f251-fd3d-4230-997f-'+String(n).padStart(12,'0');
const tenant=id(1),actor=id(2),customer=id(3),payment=id(4),booking=id(5);
const original={id:customer,name:'First traveler',email:'family@example.test',phone:'+12025550101'};
const contact={...original,name:'Second traveler',phone:'+12025550102'};
const record={id:booking,tenant_id:tenant,reference:'LMN-WA23C567890AB',state:'confirmed',
  slot_start:'2027-07-04T13:00:00Z',slot_end:'2027-07-04T14:00:00Z',created_at:'2027-07-02T11:00:00Z',
  selection:{serviceId:id(6)},pricing:{total:{amount:12000,currency:'USD'},deposit:{amount:0,currency:'USD'}},
  customer_id:customer,customer:{...original,tenant_id:tenant},payment_id:payment,
  payment:{id:payment,tenant_id:tenant,booking_id:booking,state:'succeeded',provider:'staging_mock',amount:12000,currency:'USD'},
  history:[],address:null,notes:null};
const receipt={tenantId:tenant,bookingId:booking,contactSource:'website_booking',customer:contact,
  booking:{id:booking,state:'confirmed',reference:record.reference}};

async function detail(response:unknown,reference=record.reference){
  const client=createRuntimeClient({url:'https://example.supabase.co',tenantId:tenant,allowMembershipDiscovery:true,
    publishableKey:'sb_publishable_synthetic_fixture',bookingApiOrigin:'https://api.example.test'},async input=>{
    switch(new URL(String(input)).pathname){
      case '/auth/v1/token':return Response.json({access_token:'synthetic-owner-token'});
      case '/auth/v1/user':return Response.json({id:actor});
      case '/rest/v1/tenant_members':return Response.json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
      case '/rest/v1/bookings':return Response.json([{...record,reference}]);
      case '/api/bookings/detail':return Response.json({ok:true,data:response});
      default:throw Error('Unexpected read');
    }
  });
  await client.signIn('owner@example.test','synthetic');
  return client.bookingDetail(tenant,booking);
}
it('renders the traveler on the actual reservation even when a family shares an email',async()=>{
  expect((await detail(receipt))?.customer).toEqual({name:contact.name,email:contact.email,phone:contact.phone});
  expect((await detail(null,'OLD-1234'))?.customer?.name).toBe(original.name);
});
it('does not substitute an unverified contact on a website reservation',async()=>{
  for(const changes of [{contactSource:null},{tenantId:id(10)},{bookingId:id(11)},
    {booking:{...receipt.booking,state:'cancelled'}},{customer:{...contact,id:id(12)}}]){
    await expect(detail({...receipt,...changes})).rejects.toThrow();
  }
});
