export const processorLabels = {
  stripe: 'Stripe',
  airwallex: 'Airwallex',
  paypal: 'PayPal',
  mercado_pago: 'Mercado Pago',
  mollie: 'Mollie',
} as const;

export function processorName(id: string) {
  if (id === 'stripe_connect') return 'Stripe Connect';
  if (id === 'paypal_sandbox') return 'PayPal Sandbox';
  return Object.hasOwn(processorLabels, id) ? processorLabels[id as keyof typeof processorLabels] : undefined;
}
