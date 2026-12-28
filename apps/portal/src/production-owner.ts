import {ownerCapabilities, productionOrigin, productionProject} from '@lumin/contracts/src/production-owner.mjs';
import type {readPublicRuntimeConfig} from '@lumin/runtime-client';

export function productionPortal(env: Record<string, unknown>, runtime: ReturnType<typeof readPublicRuntimeConfig>, origin: string) {
  if (runtime.environment !== 'production' && env.VITE_PRODUCTION_OWNER !== 'true') return;
  const portal = productionOrigin(env.VITE_OWNER_ORIGIN);
  const api = productionOrigin(runtime.flowApiOrigin);
  productionProject(env.VITE_PRODUCTION_PROJECT_REF, runtime.supabaseUrl, runtime.supabasePublishableKey);
  if (runtime.environment !== 'production' || env.VITE_PRODUCTION_OWNER !== 'true' ||
      runtime.mode !== 'supabase' || runtime.tenantId || portal !== origin || portal === api ||
      api === runtime.supabaseUrl || portal === runtime.supabaseUrl ||
      runtime.apiOrigin && runtime.apiOrigin !== api ||
      Object.entries(env).some(([name, value]) => value === 'true' && /_(?:STAGING(?:_|$)|LOCAL_HARNESS$)/.test(name)) ||
      env.VITE_TEST_WEBSITE_ORIGIN || env.VITE_CHECKOUT_ORIGIN) {
    throw new Error('Invalid production owner configuration');
  }
  return {portal, ...ownerCapabilities(name => env['VITE_' + name] === 'true')};
}
