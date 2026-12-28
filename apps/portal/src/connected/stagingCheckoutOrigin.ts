import type {CustomerFieldInstallReceipt,PaidCustomerFieldPublicationState} from '@lumin/runtime-client';
import {base44VisualPreviewPath,isBase44Staging} from '../base44-staging';

export const RAILWAY_STAGING_CHECKOUT_ORIGIN = 'https://booking-lumin-checkout-staging-staging.up.railway.app';
export const NETLIFY_FALLBACK_CHECKOUT_ORIGIN = 'https://booking-lumin-checkout-staging.netlify.app';

const approvedOrigins = new Set([RAILWAY_STAGING_CHECKOUT_ORIGIN, NETLIFY_FALLBACK_CHECKOUT_ORIGIN]);

/** Only exact, explicitly approved staging Checkout origins may appear in publication or install output. */
export function approvedStagingCheckoutOrigin(value: unknown): value is string {
  return typeof value === 'string' && approvedOrigins.has(value);
}

// Base44's imported branch runs without the deployment environment. An explicit
// invalid destination must still disable publishing, even on a preview host.
const previewCheckout = import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_ORIGIN === undefined
  && typeof window !== 'undefined' && (isBase44Staging(window.location.origin)
    || (window.location.pathname === '/visual.html' && !!base44VisualPreviewPath(window.location.origin, '/', '', '', import.meta.env)));
export const configuredStagingCheckoutOrigin = previewCheckout || import.meta.env.VITE_CHECKOUT_ORIGIN === RAILWAY_STAGING_CHECKOUT_ORIGIN
  ? RAILWAY_STAGING_CHECKOUT_ORIGIN
  : '';

/** A V5 link needs the original origin recorded with the exact publication, not a current deployment default. */
export function provenCustomerFieldCheckoutOrigin(state:PaidCustomerFieldPublicationState|undefined,flowId:string,draftRevision:number,receipt:CustomerFieldInstallReceipt):string|undefined{
 if(state?.phase!=='published'||!approvedStagingCheckoutOrigin(state.checkoutOrigin))return;
 const original=state.receipt.publication;
 return state.flowId===flowId&&state.draftRevision===draftRevision&&state.receipt.flowId===flowId&&state.receipt.draftRevision===draftRevision&&original.versionId===receipt.versionId&&original.installationId===receipt.installationId&&original.renderSchemaVersion===receipt.renderSchemaVersion&&original.hostedPath===receipt.hostedPath?state.checkoutOrigin:undefined;
}
