// Base44 opens the monorepo in Checkout (3000) or the Business Portal tab
// (3001). Both open the same owner app. Only trust these two verified origins.
const checkoutPreview = 'https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app';
const portalPreview = 'https://3001-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app';
export const stagingPortal = 'https://booking-lumin-portal-staging.netlify.app';
const previousPortal = 'https://booking-lumin-portal-staging-staging.up.railway.app';

// Never forward a query, fragment, draft ID, OAuth code or return URL to another origin.
export function portalDestination(pathname: string) {
  const path = pathname.replace(/\/+$/, '');
  if (/^\/(?:services|services\/resources|media|bookings|calendar|calendar\/availability|booking-journey|payments|embed|settings|settings\/payments|settings\/business-type|settings\/integrations)$/.test(path)) return stagingPortal + path;
  if (path === '/resources') return stagingPortal + '/services/resources';
  if (path === '/settings/availability' || path === '/availability') return stagingPortal + '/calendar/availability';
  if (path === '/integrations') return stagingPortal + '/settings/integrations';
  if (/^\/(?:services|resources)(?:\/|$)/.test(path)) return stagingPortal + '/services';
  if (path === '/checkout' || path === '/embed/legacy') return stagingPortal + '/embed';
  return stagingPortal + '/';
}

export function needsPortalHandoff(origin: string, environment: string, authority?: string) {
  if (origin === stagingPortal || environment !== 'staging') return false;
  if (origin === previousPortal) return true;
  // Immutable Netlify deploy URLs and other copies of the connected staging
  // build are entry points only. Synthetic test authorities stay independent.
  return authority?.replace(/\/$/, '') === 'https://hqgtjztrsizjrsidtlqt.supabase.co'
    && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
}


export function isBase44Staging(origin: string) {
  return import.meta.env.DEV && (origin === checkoutPreview || origin === portalPreview)
    && !import.meta.env.VITE_RUNTIME_ENV && !import.meta.env.VITE_RUNTIME_MODE
    && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== 'true'
    && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== 'true';
}
