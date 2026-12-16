import {expect,it} from 'vitest';
import {BookingCommand} from '../src/bookingRuntime';

const binding={idempotencyKey:'4bc07cf9-79d6-4215-96ea-2e71367b1af2',quoteId:'fbdbb3f5-e85a-45f6-9a05-d3c7a395bdd2'};
const pay={action:'pay',...binding};
const decline={testInstrument:'declined_test_card'};

it('keeps the original pay command unchanged and accepts the failure-only test preset',()=>{
  expect(BookingCommand.parse(pay)).toEqual(pay);
  expect(BookingCommand.parse({...pay,...decline})).toEqual({...pay,...decline});
});

it('disallows a client-specified success, provider, amount or free-form card fields',()=>{
  for(const extra of [
    {testInstrument:'approved_test_card'},{testInstrument:'SUCCEEDED'},{testInstrument:null},
    {testInstrument:{token:'user input'}},{provider:'other'},{state:'SUCCEEDED'},
    {amount:1},{cardNumber:'not accepted'},{cvc:'not accepted'},{...decline,secret:'not accepted'},
  ])expect(BookingCommand.safeParse({...pay,...extra}).success).toBe(false);
});

it('accepts the test preset only during payment',()=>{
  for(const command of [
    {action:'restart',...binding},{action:'hold',...binding},{action:'status'},
    {action:'customer',...binding,customer:{}},{action:'availability',answers:{}},
  ]){
    expect(BookingCommand.safeParse(command).success).toBe(true);
    expect(BookingCommand.safeParse({...command,...decline}).success).toBe(false);
  }
});
