import {expect,it} from 'vitest';
import {approvedStagingCheckoutOrigin,configuredStagingCheckoutOrigin,NETLIFY_FALLBACK_CHECKOUT_ORIGIN,RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';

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
