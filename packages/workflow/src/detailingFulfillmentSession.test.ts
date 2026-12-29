import {expect,it} from 'vitest';
import {DetailingFulfillmentSessionToken,DetailingLocationAddressRequirement} from './detailingPublication';

const id='11111111-1111-4111-8111-111111111111';
const mobile={
 schemaVersion:2,installationId:id,versionId:id,serviceId:id,
 expiresAt:'2030-01-01T12:00:00.000Z',locationId:'van-service',mode:'mobile',
 addressRequired:true,
};

it('keeps fulfillment session credentials separate from legacy Detailing tokens',()=>{
 const legacy='A'.repeat(43);
 expect(DetailingFulfillmentSessionToken.safeParse(legacy).success).toBe(false);
 expect(DetailingFulfillmentSessionToken.safeParse('detailing-v2.'+legacy).success).toBe(true);
 expect(DetailingFulfillmentSessionToken.safeParse('detailing-v2.'+'A'.repeat(42)+'B').success).toBe(false);
});

it('requires the authoritative location mode to agree with the projected address requirement',()=>{
 expect(DetailingLocationAddressRequirement.parse(mobile)).toEqual(mobile);
 const shop={...mobile,locationId:'uptown-studio',mode:'shop',addressRequired:false};
 expect(DetailingLocationAddressRequirement.parse(shop)).toEqual(shop);
 expect(DetailingLocationAddressRequirement.safeParse({...mobile,addressRequired:false}).success).toBe(false);
 expect(DetailingLocationAddressRequirement.safeParse({...shop,addressRequired:true}).success).toBe(false);
});

it.each([
 {tenantId:id},{publicationPolicy:{}},{address:'Private address'},{bookingId:id},
 {schemaVersion:1},{locationId:'unknown location'},{serviceId:'unscoped'},{expiresAt:'tomorrow'},
])('rejects widened or invalid selected-location status %j',extra=>{
 expect(DetailingLocationAddressRequirement.safeParse({...mobile,...extra}).success).toBe(false);
});
