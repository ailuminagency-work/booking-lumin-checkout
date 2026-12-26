// Base44 opens the monorepo in Checkout (3000) or the Business Portal tab
// (3001). Both serve the same owner app. Only trust these two verified origins.
const checkoutPreview = 'https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app';
const portalPreview = 'https://3001-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app';
export const stagingPortal = 'https://booking-lumin-portal-staging-staging.up.railway.app/';

export function isBase44Staging(origin: string) {
  return import.meta.env.DEV && (origin === checkoutPreview || origin === portalPreview)
    && !import.meta.env.VITE_RUNTIME_ENV && !import.meta.env.VITE_RUNTIME_MODE
    && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== 'true'
    && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== 'true';
}

// Browser-public connection coordinates only. No selected business, access
// token or server credentials. The owner must authenticate and load memberships.
export function editorRuntime() {
  if (!import.meta.env.DEV) throw new Error('Editor settings require a development build.');
  return {
    VITE_RUNTIME_ENV: 'staging',
    VITE_RUNTIME_MODE: 'supabase',
    VITE_SUPABASE_URL: 'https://hqgtjztrsizjrsidtlqt.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_LMsZKyYBWRYXH0488hurQg_rKDdiPqF',
    VITE_API_ORIGIN: 'https://booking-lumin-api-staging.onrender.com',
  };
}
