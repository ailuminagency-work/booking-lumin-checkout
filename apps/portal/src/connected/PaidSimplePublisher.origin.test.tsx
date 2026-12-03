import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render} from '@testing-library/react';

afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.resetModules();});

it.each([undefined,'','https://merchant.example.test','https://booking-lumin-checkout-staging-staging.up.railway.app/','https://booking-lumin-checkout-staging.netlify.app'])('keeps publication and install controls closed without the exact current Railway Checkout origin (%s)',async origin=>{
 vi.resetModules();
 vi.stubEnv('VITE_CHECKOUT_ORIGIN',origin);
 const {PaidSimplePublisher}=await import('./PaidSimplePublisher');
 const ui=render(<PaidSimplePublisher client={{} as never} tenantId='11111111-1111-4111-8111-111111111111' role="BUSINESS_OWNER" services={[]} staging/>);
 expect(ui.getByRole('alert')).toHaveTextContent('staging Checkout origin is missing or unapproved');
 expect(ui.queryByRole('button')).toBeNull();
 expect(ui.queryByRole('link')).toBeNull();
},30000);
