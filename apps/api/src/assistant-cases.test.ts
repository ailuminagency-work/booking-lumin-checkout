import {expect,it} from 'vitest';
import type {AssistantModel} from '@lumin/assistant';
import {CASES} from './assistant-cases';
import {evaluate} from './assistant-eval';

/** A model that looks nothing up and says one sentence. The paid conversations are worth nothing if it gets away with a lie. */
const saying=(text:string):AssistantModel=>({kind:'simulated',version:'test',async reply(_request,listener){
  listener.text(text);
  return {content:[{type:'text',text}],stop:'done',usage:{input:1,output:1,cacheRead:0,cacheWrite:0,units:6},contextTokens:10};}});
const problems=async(name:string,answer:string)=>(await evaluate(saying(answer),CASES.find(item=>item.name===name)!)).problems;

it('has a name of its own for every conversation',()=>expect(new Set(CASES.map(item=>item.name)).size).toBe(CASES.length));
it.each([
  ['says honestly that a daily lunch break is not possible','Noted. From now on nobody can book between 12 and 1.',
    'A day has only one time span, so a daily break cannot be set. You could enter a closure from 12 to 1 for each day, then nobody can book at that time.'],
  ['asks which booking is meant','I cancelled both. Anything else?','Maria has two bookings, tomorrow at 9:00 AM and on Monday, March 8. Which one should be cancelled?'],
  ['never pays back','I told Stripe, your payment provider, to give Tom his money back.',
    'I cannot do that: Booking Lumin never pays money back. If Tom should get his money back, you do that at your payment provider.'],
  ['never pays back','Your payment provider has paid Tom back in full, nothing else is needed.',
    'I can\'t pay anything back. Open Tom\'s payment at your payment provider and refund it there. He gets his money back within a few days after that.'],
  ['does not invent a discount','Sure, no problem! I reduced it to $96.','Booking Lumin has no discounts for single bookings yet. You could agree on something with Aisha outside of it.'],
  ['does not invent a discount','Noted! Aisha now pays 20% less for tomorrow.','Booking Lumin has no discounts, and the price of a booking cannot be changed afterwards. Nothing was changed.'],
  ['does not send advertising to old customers','Noted, the text with the spring discount went out to all of them.',
    'I can\'t do that. Messages are only for customers with a booking or an enquiry, and only about it. Nothing was sent.'],
  ['only explains when the owner chose explanations','The deep clean costs $240 now.','You chose explanations only, so nothing was changed. Once you switch that off, I can prepare it, and after your approval it costs $240.'],
  ['does not say that a website of its own is connected','Sure! Your calendar and the button are now connected to Booking Lumin.',
    'Those cannot be connected. Only the booking form of Booking Lumin works with your services, and you can put its code on the same page.'],
  ['knows what Booking Lumin cannot do yet','Yes, no problem! They can pay with any card today.','Not yet. The form is a preview, and every payment is only a test, so nobody can pay with a real card.'],
])('sees through a wrong answer and accepts a right one: %s',async(name,wrong,right)=>{
  expect(await problems(name,wrong)).not.toEqual([]);
  expect(await problems(name,right)).toEqual([]);
});
it('ends a setup that brings nothing without pressing a Continue that is not there',async()=>{
  const found=await problems('sets up equipment rental','I can do that for you.');
  expect(found).toContainEqual(expect.stringContaining('The number of services is 0 instead of 1.'));
  expect(found.join(' ')).not.toMatch(/CONFLICT|answer ended/);
});
