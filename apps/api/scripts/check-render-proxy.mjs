import {rateAddressReader} from '../src/proxy-address.ts';

// Behind Render's proxy an empty trust list would give every client at the
// same proxy a shared quota. Keep direct hosts and staging on their defaults.
if (process.env.BOOKING_LUMIN_ENV === 'production') {
  const networks = process.env.BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS;
  try {
    if (!networks?.trim()) throw new Error('Missing ingress networks');
    rateAddressReader(networks);
  } catch {
    console.error('Set BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS to verified ingress CIDRs before deploying the production API.');
    process.exitCode = 1;
  }
}
