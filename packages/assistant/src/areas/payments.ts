import {z} from 'zod';
import type {AreaModule} from '../kinds';
import {instantLabel} from '../time';
import {defineTool,type PaymentAccount} from '../types';

/** The names of the Portal. A provider that is not here is not guessed. */
const PROVIDERS:Record<string,string>={stripe_connect:'Stripe',paypal_sandbox:'PayPal',staging_mock:'The simulator of Booking Lumin, for test bookings only'};
const STATES:Record<PaymentAccount['health'],string>={chargeable:'ready',degraded:'restricted',blocked:'blocked',not_connected:'not connected'};
/** What the provider says is missing, and who can do something about it. */
const MISSING:Record<NonNullable<PaymentAccount['blockedReason']>,string>={
  onboarding_incomplete:'The setup at the provider is not finished. The owner goes on there.',charges_disabled:'The provider does not let this account take payments. The owner has to ask the provider.',
  payouts_disabled:'The provider does not pay out from this account yet, usually because bank details are missing there.',requirements_past_due:'The provider waits for details about the business, and their time has run out.',
  credentials_invalid:'Booking Lumin cannot reach the account any more. The owner has to connect it again.',account_rejected:'The provider has rejected this account. The owner has to ask the provider.',
};
/**
 * How the payment accounts of the business stand. Only to look: no tool and no approval can connect, change, charge or pay
 * back anything. The number of an account stays out of it, because nobody needs it to understand what is missing.
 */
export const payments:AreaModule={kinds:[],tools:[defineTool({
  name:'get_payment_accounts',area:'payments',access:'read',available:port=>!!port.payments,
  description:'Shows whether a payment account is connected, in which state it is and what the provider still asks for. Use it for every question about connecting an account '+
    'or why payments do not work. It cannot connect, change or check anything. Payments of a booking are in get_booking, sums in get_sales.',
  input:z.strictObject({}),label:()=>'Looking at the payment accounts',
  async run(_input,context){
    // The answer is refused when what is stored is too old to be relied on.
    const known=await context.port.payments!.read().catch(error=>{if((error as {code?:unknown}|null)?.code==='CONFLICT')return null;throw error;}),accounts=known??[],zone=context.port.settings?(await context.business.settings()).timezone:'UTC',own=accounts.filter(account=>account.provider!=='staging_mock');
    return {kind:'result',data:{
      today:'Every payment is a test. No card is charged and no money moves, whatever is connected here.',
      accounts:accounts.map(({provider,health,onboardingComplete,blockedReason,lastObservedAt})=>({provider:PROVIDERS[provider]??'Another payment provider',state:STATES[health],
        ...(blockedReason?{missing:MISSING[blockedReason]}:!onboardingComplete&&health!=='not_connected'?{missing:MISSING.onboarding_incomplete}:{}),
        as_of:lastObservedAt?instantLabel(new Date(lastObservedAt),zone):'never looked at'})),
      ...(!known?{note:'What was stored about the accounts is too old, so their state is not known. The owner can look again in the Portal.'}
        :own.length?{}:{note:'No account of a payment provider is connected. Test bookings do not need one.'}),
      next:'This is what was stored last. The owner sees the present state in the Portal under "Settings", "Payments", and only the owner connects or repairs an account there with "Add payment processor". '+
        'Never ask for keys, card numbers or passwords.',
    }};
  },
})]};
