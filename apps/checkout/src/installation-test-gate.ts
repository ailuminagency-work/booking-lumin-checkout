export const testWebsiteOrigin='https://booking-lumin-checkout-staging.netlify.app';
export const stagingModule='https://booking-lumin-checkout-staging-staging.up.railway.app/journey-embed.js';

// The static host opt-in is separate from the existing Checkout module flags.
// Production and the Railway Checkout build must not emit the pilot page.
export function testWebsiteEnabled(env:Record<string,unknown>){
  return env.VITE_TEST_WEBSITE_ORIGIN===testWebsiteOrigin&&env.VITE_RUNTIME_ENV==='staging'&&
    env.VITE_RUNTIME_MODE==='supabase'&&env.VITE_WEBSITE_ADAPTATION_STAGING==='true'&&
    env.VITE_CUSTOMER_RUNTIME_STAGING==='true'&&env.VITE_FLOW_API_URL==='https://booking-lumin-api-staging.onrender.com';
}
