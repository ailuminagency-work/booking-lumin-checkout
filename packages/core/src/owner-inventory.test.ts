import {describe,expect,it} from 'vitest';
import {Selection,type InventoryService,type Service,toInventoryService} from '@lumin/contracts';
import {createPricingEngine} from './pricing';

const id='60000000-0000-4000-8000-000000000001';
const tenant='60000000-0000-4000-8000-000000000002';
const resourceId='60000000-0000-4000-8000-000000000003';
const locationId='60000000-0000-4000-8000-000000000004';
const engine=createPricingEngine();
const base:InventoryService={
  id,name:'Synthetic package',description:'',mode:'TIME_SLOT_SERVICE',active:true,
  price:12000,taxRateBp:825,durationMinutes:90,capacity:1,turnaroundMinutes:0,
  resourceId:null,categoryId:null,locationId:null,detailing:null,rental:null,
  questions:[],addons:[{id:'extra',name:'Extra',price:2500}],
};
function projected(changes:Partial<InventoryService>):Service{
  const service=toInventoryService({...base,...changes},tenant,'USD');
  if(!service)throw new Error('Service expected');
  expect(service.tenantId).toBe(tenant);
  expect(service.id).toBe(id);
  return service;
}
function cost(service:Service,choices:Partial<Selection>={}){
  return engine.price(service,Selection.parse({serviceId:id,...choices}));
}
const select=(...choiceIds:string[])=>({choiceIds});
const count=(quantity:number)=>({choiceIds:[],quantity});

describe('Wave 3 catalog projects into the existing pricing engine',()=>{
  it('uses detailing package, vehicle, location, extras and custom inputs before applying tax',()=>{
    const service=projected({
      mode:'CONFIGURABLE_PACKAGE',
      detailing:{serviceMode:'Both',serviceArea:'Synthetic region',mobileSurcharge:1000,vehicles:[
        {id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12500},
      ]},
      questions:[
        {id:'finish',prompt:'Finish',kind:'single_choice',required:true,unitPrice:0,minQty:0,maxQty:1,
          choices:[{id:'premium',label:'Premium',priceDelta:1000},{id:'regular',label:'Regular',priceDelta:0}]},
        {id:'seats',prompt:'Seat cleaning',kind:'quantity',required:false,choices:[],unitPrice:300,minQty:1,maxQty:5},
      ],
    });
    const answers={package:select('package'),vehicle:select('suv'),location:select('mobile'),finish:select('premium'),seats:count(2)};
    expect(service.basePrice).toBe(0);
    expect(cost(service,{addonIds:['extra'],answers})).toMatchObject({
      subtotal:{amount:21375,currency:'USD'},tax:{amount:1763},total:{amount:23138},deposit:{amount:0},
    });
    const standard={package:select('package'),vehicle:select('sedan'),location:select('shop'),finish:select('regular')};
    expect(cost(service,{answers:standard}).total.amount).toBe(12990);
    const invalid:Selection['answers'][]=[{location:select('other')},{vehicle:select('suv','sedan')},{package:select('foreign')},
      {seats:count(0)},{seats:count(6)},{finish:select()},{invented:count(1)}];
    for(const bad of invalid){
      expect(()=>cost(service,{answers:{...answers,...bad}})).toThrow();
    }
    expect(()=>cost(service,{answers,addonIds:['extra','extra']})).toThrow();
  });
  it('restricts detailing to the offered locations and rejects incompatible hidden mobile pricing',()=>{
    const options={serviceMode:'Shop' as const,serviceArea:'',mobileSurcharge:0,
      vehicles:[{id:'truck',label:'Truck',multiplierBp:10000}]};
    const service=projected({mode:'CONFIGURABLE_PACKAGE',detailing:options});
    const answers={package:select('package'),vehicle:select('truck'),location:select('mobile')};
    expect(()=>cost(service,{answers})).toThrow();
    expect(()=>projected({mode:'CONFIGURABLE_PACKAGE',detailing:{...options,mobileSurcharge:200}})).toThrow();
    expect(()=>projected({mode:'CONFIGURABLE_PACKAGE',detailing:{...options,serviceMode:'Mobile'}})).toThrow();
  });
  it('charges configured rental periods once and separates deposit from taxed items',()=>{
    const service=projected({mode:'DATE_RANGE_RESOURCE',locationId,resourceId,durationMinutes:1440,price:7000,taxRateBp:625,
      rental:{periodMinutes:1440,minPeriods:2,maxPeriods:7,depositAmount:35000},turnaroundMinutes:90});
    expect(service.archetype).toBe('rental');
    expect(service.basePrice).toBe(0);
    expect(cost(service,{rentalPeriods:3,addonIds:['extra']})).toMatchObject({
      subtotal:{amount:23500},tax:{amount:1469},total:{amount:24969},deposit:{amount:35000},
    });
    expect(cost(service,{rentalPeriods:7}).subtotal.amount).toBe(49000);
    for(const rentalPeriods of [undefined,1,8])expect(()=>cost(service,{rentalPeriods})).toThrow();
  });
  it('distinguishes scheduled per-person pricing from a flat private charter',()=>{
    for(const mode of ['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'] as const){
      const service=projected({mode,resourceId,capacity:42,taxRateBp:0});
      const quote=(n:number)=>cost(service,{answers:{guests:count(n)},addonIds:['extra']});
      expect(quote(1).subtotal.amount).toBe(14500);
      expect(quote(42).subtotal.amount).toBe(mode==='SCHEDULED_CAPACITY'?506500:14500);
      for(const n of [0,43])expect(()=>quote(n)).toThrow();
      expect(()=>cost(service)).toThrow();
    }
  });
  it('retains the earlier terms when a service is repriced and rejects forged choices',()=>{
    const extras:InventoryService['questions']=[{
      id:'surfaces',prompt:'Surfaces',kind:'multi_choice',required:true,unitPrice:0,minQty:0,maxQty:1,
      choices:[{id:'tile',label:'Tile',priceDelta:300},{id:'glass',label:'Glass',priceDelta:700}],
    }];
    const first=projected({questions:extras}),second=projected({questions:extras,price:13500});
    const input={answers:{surfaces:select('glass','tile')}};
    extras[0]!.choices[0]!.priceDelta=1000;
    expect(cost(first,input).subtotal.amount).toBe(13000);
    expect(cost(second,input).subtotal.amount).toBe(14500);
    for(const choices of [['unknown'],['tile','tile'],[]])
      expect(()=>cost(first,{answers:{surfaces:select(...choices)}})).toThrow();
    expect(()=>cost(first,{...input,serviceId:locationId})).toThrow();
  });
});
