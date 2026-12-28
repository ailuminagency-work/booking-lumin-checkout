import { portalSession } from '../../../../scripts/portal-session.mjs';
import { productionOrigin } from '../../../../packages/contracts/src/production-owner.mjs';

export const config = { path: '/_portal/session' };
const staging = new URL('https://booking-lumin-portal-staging.netlify.app');

export default async function handler(request) {
  let portal = staging;
  try {
    if (process.env.BOOKING_LUMIN_ENV === 'production' || process.env.BOOKING_LUMIN_PRODUCTION_OWNER === '1') {
      portal = process.env.BOOKING_LUMIN_ENV === 'production' && process.env.BOOKING_LUMIN_PRODUCTION_OWNER === '1'
        ? new URL(productionOrigin(process.env.BOOKING_LUMIN_OWNER_ORIGIN)) : null;
    }
  } catch { portal = null; }
  if (!portal || request.url !== portal.origin + config.path) {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  }
  const { headers } = request;
  const result = portalSession({
    host: portal.host,
    origin: headers.get('origin'),
    site: headers.get('sec-fetch-site'),
    action: headers.get('x-portal-session'),
    draftId: headers.get('x-portal-draft'),
    cookie: headers.get('cookie') ?? '',
  });
  return new Response(result.body, { status: result.status, headers: result.headers });
}
