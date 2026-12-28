import {beforeEach,expect,it} from 'vitest';
import {PaymentConnectionHealth,PaymentConnectionReason} from '@lumin/contracts';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import type {PaymentAccount} from '../types';
import {AREAS} from './index';
import {payments} from './payments';

let business:PracticeBusiness,talk:PracticeConversation;
beforeEach(()=>{business=new PracticeBusiness('HOUSEKEEPING','2026-12-28T15:00:00.000Z');talk=new PracticeConversation(business,[payments]);});
const account=(over:Partial<PaymentAccount>={}):PaymentAccount=>({provider:'stripe_connect',health:'chargeable',onboardingComplete:true,blockedReason:null,lastObservedAt:'2026-12-28T14:00:00.000Z',...over});
const look=()=>talk.use('get_payment_accounts');

it('says that nothing is connected, that every payment is a test, and where the owner connects an account',async()=>{
  expect(await look()).toMatchObject({failed:false,accounts:[],today:expect.stringMatching(/^Every payment is a test\. .*no money moves/),note:expect.stringMatching(/^No account of a payment provider is connected\. Test bookings do not need one\./),
    next:expect.stringMatching(/only the owner connects or repairs an account there with "Add payment processor"\. Never ask for keys, card numbers or passwords\./)});
  // The simulator is no account of the business.
  business.state.accounts=[account({provider:'staging_mock'})];
  expect(await look()).toMatchObject({accounts:[{provider:'The simulator of Booking Lumin, for test bookings only',state:'ready'}],note:expect.stringMatching(/^No account/)});
});
it('names the state, what is missing and how old that is',async()=>{
  business.state.accounts=[account(),account({provider:'paypal_sandbox',health:'degraded',blockedReason:'payouts_disabled'}),account({provider:'somebody_new',health:'blocked',onboardingComplete:false,lastObservedAt:null})];
  const {accounts,note}=await look();
  expect(note).toBeUndefined();
  expect(accounts).toEqual([{provider:'Stripe',state:'ready',as_of:'Mon, Dec 28, 2026, 9:00 AM'},
    {provider:'PayPal',state:'restricted',missing:expect.stringMatching(/does not pay out/),as_of:'Mon, Dec 28, 2026, 9:00 AM'},
    {provider:'Another payment provider',state:'blocked',missing:expect.stringMatching(/setup at the provider is not finished/),as_of:'never looked at'}]);
});
it('has words for every state and every reason of the product',async()=>{
  for(const health of PaymentConnectionHealth.options)for(const blockedReason of [...PaymentConnectionReason.options,null]){
    business.state.accounts=[account({health,blockedReason})];
    const {accounts:[shown]}=await look();
    expect(shown.state).toMatch(/^[a-z ]+$/);
    expect(blockedReason?shown.missing:shown.state).toMatch(/\w/);
    expect(Object.values(shown).join(' ')).not.toMatch(/undefined|_/);
  }
});
it('does not pass on a state that is too old to be relied on',async()=>{
  business.state.accounts=[account()];
  business.conflicts.add('payments');
  expect(await look()).toMatchObject({failed:false,accounts:[],note:expect.stringMatching(/too old, so their state is not known/)});
});
it('is all that can be done with payments: nothing connects an account, charges, refunds or sends a receipt',()=>{
  const tools=AREAS.flatMap(area=>area.tools),kinds=AREAS.flatMap(area=>area.kinds);
  expect(tools.filter(tool=>tool.area==='payments').map(({name,access})=>[name,access]).sort()).toEqual([['get_payment_accounts','read'],['get_sales','read']]);
  expect(kinds.filter(({kind,area})=>area==='payments'||/pay|refund|charge|invoice|receipt/i.test(kind))).toEqual([]);
  // The part of the port for it has one function, and that one looks.
  expect(Object.keys(business.port().payments!)).toEqual(['read']);
});
