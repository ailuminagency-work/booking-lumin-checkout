export const RAILWAY_STAGING_CHECKOUT_ORIGIN = 'https://booking-lumin-checkout-staging-staging.up.railway.app';
export const NETLIFY_FALLBACK_CHECKOUT_ORIGIN = 'https://booking-lumin-checkout-staging.netlify.app';

const approvedOrigins = new Set([RAILWAY_STAGING_CHECKOUT_ORIGIN, NETLIFY_FALLBACK_CHECKOUT_ORIGIN]);

/** Only exact, explicitly approved staging Checkout origins may appear in publication or install output. */
export function approvedStagingCheckoutOrigin(value: unknown): value is string {
  return typeof value === 'string' && approvedOrigins.has(value);
}

export const configuredStagingCheckoutOrigin = import.meta.env.VITE_CHECKOUT_ORIGIN === RAILWAY_STAGING_CHECKOUT_ORIGIN
  ? RAILWAY_STAGING_CHECKOUT_ORIGIN
  : '';
