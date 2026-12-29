import {createHash} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import {createDetailingFulfillmentSessionApi} from './detailing-fulfillment-session';

const id='11111111-1111-4111-8111-111111111111';
const origin='https://detailing-checkout.example.test';
const expiresAt='2030-01-01T12:00:00.000Z';
const now=Date.parse(expiresAt)-899_000;
const token='detailing-v2.'+'A'.repeat(43);
const legacy=token.slice('detailing-v2.'.length);
const issued={
 schemaVersion:2,installationId:id,expiresAt,
 render:{
  versionId:id,renderSchemaVersion:7,businessType:'AUTO_DETAILING',submissionMode:'detailing_quote',
  bookingMode:'unavailable',paymentMode:'unavailable',pricingModel:'package_subtotal_vehicle_multiplier',
  serviceId:id,publication:{name:'Detailing',presentation:{accentColor:'#4f46e5',layout:'stacked'},draftRevision:1},
  catalog:{
   name:'Detailing',description:'',currency:'USD',durationMinutes:60,
   packages:[{id:'basic',label:'Basic',amount:15000}],vehicles:[{id:'car',label:'Car',multiplierBp:10000}],
   addons:[],locations:[{id:'van-service',label:'Vehicle visit',amount:1500}],
  },
 },
};
const requirement={
 schemaVersion:2,installationId:id,versionId:id,serviceId:id,expiresAt,
 locationId:'van-service',mode:'mobile',addressRequired:true,
};
const digest=(input:string)=>createHash('sha256').update(input).digest('hex');
function fixture(next:unknown=issued,clock=()=>now){
 const query=vi.fn(async (statement:string,_values?:unknown[])=>({rows:statement.startsWith('select')?[{result:next}]:[]}));
 const release=vi.fn(),connect=vi.fn(async()=>({query,release}));
 return {api:createDetailingFulfillmentSessionApi({connect} as never,[origin],clock),connect,query,release};
}

it('returns a distinct v2 capability and stores only its hash at the dedicated issuer',async()=>{
 const {api,query}=fixture();
 const result=await api.issue(id,origin);
 expect(result).toMatchObject(issued);
 expect(result.sessionToken).toMatch(/^detailing-v2\.[A-Za-z0-9_-]{43}$/);
 expect(query).toHaveBeenCalledWith(expect.stringContaining('public.issue_detailing_fulfillment_session'),
  [id,digest(result.sessionToken),origin,JSON.stringify([origin])]);
 expect(JSON.stringify(query.mock.calls)).not.toContain(result.sessionToken);
 expect(query).toHaveBeenLastCalledWith('commit');
});

it('reads the explicit address decision for the requested location without issuing a session',async()=>{
 const {api,query}=fixture(requirement);
 await expect(api.readLocation(token,'van-service',origin)).resolves.toEqual(requirement);
 expect(query).toHaveBeenCalledWith(expect.stringContaining('public.read_detailing_location_address_requirement'),
  [digest(token),origin,JSON.stringify([origin]),'van-service']);
 expect(query.mock.calls.filter(([statement])=>statement.startsWith('select'))).toHaveLength(1);
 expect(query).toHaveBeenLastCalledWith('commit');
});

it('requires the v2 credential, an allowed origin and a syntactically valid location before using the database',async()=>{
 const {api,connect}=fixture(requirement);
 await expect(api.readLocation(legacy,'van-service',origin)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 await expect(api.readLocation(token,'van-service','https://elsewhere.example.test')).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(api.readLocation(token,'invalid location',origin)).rejects.toMatchObject({code:'INVALID_REQUEST'});
 expect(connect).not.toHaveBeenCalled();
});

it.each([{locationId:'other-location'},{addressRequired:false},{address:'private data'}])(
 'withholds a returned address requirement outside the validated projection %o',async extra=>{
  const {api,query}=fixture({...requirement,...extra});
  await expect(api.readLocation(token,'van-service',origin)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
  expect(query).toHaveBeenLastCalledWith('rollback');
 },
);

it('treats a result that reaches its deadline as expired and leaves the session unchanged',async()=>{
 const {api,query}=fixture(requirement,()=>Date.parse(expiresAt));
 await expect(api.readLocation(token,'van-service',origin)).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(query).toHaveBeenLastCalledWith('rollback');
});
