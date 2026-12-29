import {describe,expect,it} from 'vitest';
import {PricingError,SeasonalPromotion,Selection,canPromotePrice} from '@lumin/contracts';
import {createPricingEngine} from '../src/pricing';
import {makeService,uuid} from './helpers';

const serviceId=uuid(90),engine=createPricingEngine();
const service=makeService({id:serviceId,archetype:'configurable',taxRateBp:1000,
  questions:[{id:'guests',kind:'quantity',prompt:'Guests',required:true,minQty:1,maxQty:8,unitPrice:12000,choices:[]}],
  addons:[{id:'lunch',name:'Lunch',price:1000}]});
const selection=Selection.parse({serviceId,answers:{guests:{quantity:2}},addonIds:['lunch']});
const promo:SeasonalPromotion={serviceId,currency:'USD',startsOn:'2030-02-01',endsOn:'2030-02-28',
  enabled:true,kind:'percentage',value:1250};
function offer(patch:Partial<SeasonalPromotion>={},departureDate='2030-02-17'){
  return {promotion:{...promo,...patch},departureDate};
}

describe('seasonal tour pricing',()=>{
  it.each(['2030-02-01','2030-02-12','2030-02-28'])('keeps fare and extras visible and taxes the reduced subtotal on %s',date=>{
    const result=engine.price(service,selection,offer({},date));
    expect(result.lines.map(l=>[l.code,l.quantity,l.amount.amount])).toEqual([
      ['addon:lunch',1,1000],['question:guests',2,12000],['promotion',1,-3000],
    ]);
    expect(result.subtotal.amount).toBe(22000);
    expect(result.tax.amount).toBe(2200);
    expect(result.total.amount).toBe(24200);
  });
  it('applies fixed reductions only once per reservation and never changes the catalog',()=>{
    expect(engine.price(service,selection,offer({kind:'fixed',value:2500})).total.amount).toBe(24750);
    expect(engine.price(service,selection).total.amount).toBe(27500);
  });
  it('preserves original lines outside the inclusive date range, when disabled, and on forged selections',()=>{
    const original=engine.price(service,selection);
    for(const context of [offer({},'2030-01-31'),offer({},'2030-03-01'),offer({enabled:false})])
      expect(engine.price(service,selection,context)).toEqual(original);
    expect(engine.price(service,Selection.parse({...selection,promotion:promo}))).toEqual(original);
  });
  it('applies exact half-up rounding and rejects offers that could round a one-guest price down to zero',()=>{
    const tiny={...service,questions:[{...service.questions[0]!,unitPrice:101}]};
    const result=engine.price(tiny,Selection.parse({serviceId,answers:{guests:{quantity:1}}}),offer({value:5000}));
    expect(result.subtotal.amount).toBe(50);
    expect(canPromotePrice(2,offer({value:7500}).promotion)).toBe(false);
    expect(canPromotePrice(2,offer({value:2499}).promotion)).toBe(false);
    expect(canPromotePrice(2,offer({value:2500}).promotion)).toBe(true);
  });
  it('rejects invalid service, currency, dates, stacked offers and unsafe rates',()=>{
    for(const context of [offer({serviceId:uuid(91)}),offer({currency:'EUR'}),offer({endsOn:'2030-01-01'}),
      offer({},'2030-02-29'),offer({value:0}),offer({value:10000}),offer({value:-10}),offer({value:1.5}),
      offer({kind:'fixed',value:12000}),{...offer(),extra:promo}]){
      expect(()=>engine.price(service,selection,context)).toThrow(PricingError);
    }
    const stacked={...service,addons:[{id:'lunch',name:'Lunch',price:-100}]};
    expect(()=>engine.price(stacked,selection,offer())).toThrow(PricingError);
  });
});
