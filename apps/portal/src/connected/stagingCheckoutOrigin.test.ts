import {expect,it} from 'vitest';
import {approvedStagingCheckoutOrigin,configuredStagingCheckoutOrigin,NETLIFY_FALLBACK_CHECKOUT_ORIGIN,provenCustomerFieldCheckoutOrigin,RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';
import type {PaidCustomerFieldPublicationState} from '@lumin/runtime-client';

it('uses only the explicitly configured Railway origin for current staging publications',()=>{
 expect(configuredStagingCheckoutOrigin).toBe(RAILWAY_STAGING_CHECKOUT_ORIGIN);
 expect(approvedStagingCheckoutOrigin(configuredStagingCheckoutOrigin)).toBe(true);
});

it.each([undefined,'','*','https://merchant.example.test','http://booking-lumin-checkout-staging-staging.up.railway.app','https://booking-lumin-checkout-staging-staging.up.railway.app/','https://booking-lumin-checkout-staging-staging.up.railway.app.evil.test'])('rejects missing and unapproved origins (%s)',origin=>{
 expect(approvedStagingCheckoutOrigin(origin)).toBe(false);
});

it('allows the old Netlify origin only when it is explicitly pinned',()=>{
 expect(approvedStagingCheckoutOrigin(NETLIFY_FALLBACK_CHECKOUT_ORIGIN)).toBe(true);
});

const flow='11111111-1111-4111-8111-111111111111',version='22222222-2222-4222-8222-222222222222',installation='33333333-3333-4333-8333-333333333333';
const receipt={versionId:version,installationId:installation,renderSchemaVersion:5 as const,hostedPath:'/checkout/flow/'+installation};
const proven:PaidCustomerFieldPublicationState={phase:'published',flowId:flow,draftRevision:2,checkoutOrigin:NETLIFY_FALLBACK_CHECKOUT_ORIGIN,receipt:{flowId:flow,draftRevision:2,publication:receipt}};
it('preserves a legacy V5 origin only for its exact recorded publication',()=>{
 expect(provenCustomerFieldCheckoutOrigin(proven,flow,2,receipt)).toBe(NETLIFY_FALLBACK_CHECKOUT_ORIGIN);
});
it.each([
 [flow,3,receipt],
 ['44444444-4444-4444-8444-444444444444',2,receipt],
 [flow,2,{...receipt,versionId:'44444444-4444-4444-8444-444444444444'}],
 [flow,2,{...receipt,installationId:'44444444-4444-4444-8444-444444444444'}],
 [flow,2,{...receipt,hostedPath:'/checkout/flow/44444444-4444-4444-8444-444444444444'}],
] as const)('withholds origin when V5 publication identity differs', (candidateFlow,candidateRevision,candidateReceipt)=>{
 expect(provenCustomerFieldCheckoutOrigin(proven,candidateFlow,candidateRevision,candidateReceipt)).toBeUndefined();
});
it('withholds origin from read-only recovery or an unapproved recorded origin',()=>{
 expect(provenCustomerFieldCheckoutOrigin({...proven,checkoutOrigin:undefined},flow,2,receipt)).toBeUndefined();
 expect(provenCustomerFieldCheckoutOrigin({...proven,checkoutOrigin:'https://merchant.example.test'},flow,2,receipt)).toBeUndefined();
});
