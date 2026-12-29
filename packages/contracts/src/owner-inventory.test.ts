import {describe,expect,it} from 'vitest';
import {BusinessType} from './business-profile';
import {ownerSetupCapabilities} from './owner-setup';
import {
  InventoryCategory,InventoryQuestion,InventoryResource,InventoryService,InventoryServiceMode,OwnerInventory,
  SaveOwnerInventory,inventoryMatches,inventoryModes,inventoryResourceKinds,inventoryScopeError,toInventoryService,
} from './owner-inventory';

const uid=(n:number)=>'77000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenantId=uid(1),categoryId=uid(2),locationId=uid(3),resourceId=uid(4),serviceId=uid(5);
const key='synthetic-inventory-operation';
const category:InventoryCategory={id:categoryId,name:'Island vehicles',description:'',active:true};
const resource:InventoryResource={
  id:resourceId,name:'Test vehicle',active:true,maintenance:false,kind:'vehicle',mode:'exclusive',
  capacity:1,turnaroundMinutes:90,categoryId,locationId,
  vehicle:{make:'Synthetic',model:'Car',year:2024,odometer:3600,plate:'SYNTH-01',maintenanceNote:'Next service at 10,000 km'},
};
const rental:InventoryService={
  id:serviceId,name:'Weekend hire',description:'',active:true,mode:'DATE_RANGE_RESOURCE',
  categoryId,resourceId:null,locationId,price:7000,durationMinutes:1440,capacity:1,turnaroundMinutes:45,taxRateBp:600,
  addons:[{id:'extra',name:'Passenger seat',price:1200}],questions:[],detailing:null,
  rental:{periodMinutes:1440,minPeriods:2,maxPeriods:30,depositAmount:5000},
};
const current:OwnerInventory={
  tenantId,businessType:'VEHICLE_RENTAL',currency:'AWG',revision:3,lastMutationId:key,lastObjectId:serviceId,
  locations:[{id:locationId,name:'Main pickup',active:true}],services:[rental],categories:[category],resources:[resource],
};
const op={idempotencyKey:key,revision:2};
const service=(overrides:Partial<InventoryService>={}):SaveOwnerInventory=>
  ({...op,action:'service',service:{...rental,...overrides}});
const unit=(overrides:Partial<InventoryResource>={}):SaveOwnerInventory=>
  ({...op,action:'resource',resource:{...resource,...overrides}});
const choice={id:'size',prompt:'How large?',kind:'single_choice',required:true,unitPrice:0,minQty:0,maxQty:1,
  choices:[{id:'compact',label:'Compact',priceDelta:1900}]};
const group:InventoryService={...rental,mode:'RESERVATION_GROUP',price:0,durationMinutes:0,active:false,categoryId:null,
  locationId:null,turnaroundMinutes:0,taxRateBp:0,rental:null,addons:[]};

describe('owner inventory configuration and isolation',()=>{
  it.each(['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'] as const)('allows up to seven elapsed days for %s only',mode=>{
    const trip={mode,categoryId:null,resourceId,rental:null,turnaroundMinutes:0,capacity:6,durationMinutes:7*1440};
    const saved=SaveOwnerInventory.parse(service(trip));
    if(saved.action!=='service')throw new Error('Expected a service');
    expect(InventoryService.parse(saved.service).durationMinutes).toBe(10080);
    expect(toInventoryService({...rental,...trip},tenantId,'USD')?.durationMinutes).toBe(10080);
    expect(SaveOwnerInventory.safeParse(service({...trip,durationMinutes:10081})).success).toBe(false);
    expect(SaveOwnerInventory.safeParse(service({...trip,mode:'TIME_SLOT_SERVICE',capacity:1,durationMinutes:1441})).success).toBe(false);
  });
  it.each(BusinessType.options)('uses capabilities already selected for %s',type=>{
    const supported=inventoryModes(type);
    expect(supported.length).toBeGreaterThan(0);
    expect(supported).toEqual(InventoryServiceMode.options.filter(mode=>ownerSetupCapabilities(type).includes(mode)));
    expect(inventoryResourceKinds(type).length).toBeGreaterThan(0);
  });
  it('rejects cross-vertical services or units without exposing incompatible defaults',()=>{
    expect(inventoryScopeError(current,service())).toBeNull();
    expect(inventoryScopeError(current,unit())).toBeNull();
    expect(inventoryScopeError({...current,businessType:'AUTO_DETAILING'},service())).toBeTruthy();
    expect(inventoryScopeError({...current,businessType:'HOUSEKEEPING'},unit())).toBeTruthy();
    expect(OwnerInventory.safeParse({...current,businessType:'AUTO_DETAILING'}).success).toBe(false);
    expect(inventoryModes('TOURS_EXPERIENCES')).toEqual(expect.arrayContaining([
      'SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','DATE_RANGE_RESOURCE','RESERVATION_GROUP',
    ]));
  });
  it('rejects foreign, inactive and incompatible links even for new disabled objects',()=>{
    expect(OwnerInventory.safeParse(current).success).toBe(true);
    expect(OwnerInventory.safeParse({...current,resources:[resource,resource]}).success).toBe(false);
    expect(OwnerInventory.safeParse({...current,categories:[]}).success).toBe(false);
    expect(OwnerInventory.safeParse({...current,lastObjectId:uid(60)}).success).toBe(false);
    for(const request of [unit({id:uid(99)}),unit({locationId:uid(99)}),unit({categoryId:uid(99)}),
      service({id:uid(99)}),service({categoryId:uid(99)}),service({resourceId:uid(99),categoryId:null})]){
      expect(inventoryScopeError(current,request)).toBeTruthy();
    }
    const inactive=current.locations.map(l=>({...l,active:false}));
    expect(inventoryScopeError({...current,locations:inactive},service())).toBeTruthy();
    expect(inventoryScopeError({...current,locations:inactive},service({active:false}))).toBeNull();
    const fresh={...service(),action:'service',service:{...rental,id:null,active:false}} as const;
    expect(inventoryScopeError({...current,locations:inactive},fresh)).toBeTruthy();
    const unlinked={...current,resources:[{...resource,locationId:null}]};
    expect(inventoryScopeError(unlinked,service())).toBeTruthy();
  });
  it('guards fleet identity and linked categories but permits maintenance',()=>{
    for(const request of [unit({categoryId:null}),unit({kind:'atv'}),unit({locationId:null}),
      {...op,action:'category' as const,category:{...category,active:false}},
      {...op,action:'resource' as const,resource:{...resource,id:null}},
      {...op,action:'category' as const,category:{...category,id:null,name:category.name.toUpperCase()}}]){
      expect(inventoryScopeError(current,request)).toBeTruthy();
    }
    expect(inventoryScopeError(current,unit({maintenance:true}))).toBeNull();
    expect(inventoryScopeError({...current,resources:[{...resource,maintenance:true}]},service())).toBeTruthy();
    const additional={...resource,id:uid(9),vehicle:{...resource.vehicle!,plate:'SYNTH-02'}};
    expect(inventoryScopeError({...current,resources:[resource,additional]},unit({categoryId:null}))).toBeNull();
  });
  it('uses a pooled resource for scheduled guests and exclusivity for private trips',()=>{
    const vessel:InventoryResource={...resource,kind:'vessel',vehicle:null,mode:'pooled',capacity:10};
    const ticket:InventoryService={...rental,mode:'SCHEDULED_CAPACITY',durationMinutes:90,turnaroundMinutes:0,
      categoryId:null,resourceId,rental:null,capacity:10};
    const tours:OwnerInventory={...current,resources:[vessel],businessType:'TOURS_EXPERIENCES',services:[ticket]};
    expect(inventoryScopeError(tours,service(ticket))).toBeNull();
    expect(inventoryScopeError(tours,service({...ticket,capacity:11}))).toBeTruthy();
    expect(inventoryScopeError(tours,service({...ticket,mode:'EXCLUSIVE_RESOURCE_SLOT'}))).toBeTruthy();
    expect(inventoryScopeError({...tours,services:[ticket]},unit({...vessel,capacity:9}))).toBeTruthy();
  });
  it('blocks unknown fields, hidden prices, invalid minor units, mismatched rates and operational group data',()=>{
    for(const bad of [{price:-1},{price:2.1},{price:1_000_000_001},{amount:500},{currency:'USD'},{tenantId},
      {durationMinutes:60},{taxRateBp:10001},{name:' '},{description:'bad\u0000data'},{resourceId},
      {categoryId:null},{rental:null},{rental:{...rental.rental,minPeriods:50}},{locationId:null},
      {capacity:2},{addons:[...rental.addons,...rental.addons]}]){
      expect(InventoryService.safeParse({...rental,...bad}).success).toBe(false);
    }
    for(const bad of [{mode:'pooled'},{capacity:2},{vehicle:null},{vehicle:{...resource.vehicle,odometer:-1}},
      {vehicle:{...resource.vehicle,maintenanceNote:'a'.repeat(501)}},{kind:'crew'}]){
      expect(InventoryResource.safeParse({...resource,...bad}).success).toBe(false);
    }
    expect(toInventoryService(group,tenantId,'USD')).toBeNull();
    for(const bad of [{active:true},{taxRateBp:1},{price:1},{locationId},{resourceId},{addons:rental.addons},{questions:[choice]}])
      expect(InventoryService.safeParse({...group,...bad}).success).toBe(false);
    expect(SaveOwnerInventory.safeParse({...service(),ownerId:uid(4)}).success).toBe(false);
  });
  it('guards generated question IDs and rejects misleading choices or ambiguous questions',()=>{
    expect(InventoryQuestion.safeParse(choice).success).toBe(true);
    for(const id of ['package','vehicle','location','guests','constructor','__proto__','total'])
      expect(InventoryQuestion.safeParse({...choice,id}).success).toBe(false);
    for(const bad of [{unitPrice:1},{choices:[]},{kind:'quantity'},{choices:[...choice.choices,...choice.choices]},
      {choices:[...choice.choices,{...choice.choices[0],label:'Another'}]},
      {choices:[...choice.choices,{...choice.choices[0],id:'another',label:'COMPACT'}]},
      {kind:'quantity',choices:[],minQty:2,maxQty:1}])
      expect(InventoryQuestion.safeParse({...choice,...bad}).success).toBe(false);
  });
  it('reconciles a server-assigned identity and all fields regardless of JSON key order',()=>{
    const request=SaveOwnerInventory.parse({...service(),service:{...rental,id:null}});
    expect(inventoryMatches(current,request)).toBe(true);
    const reversed=Object.fromEntries(Object.entries(rental).reverse()) as InventoryService;
    expect(inventoryMatches({...current,services:[reversed]},request)).toBe(true);
    for(const bad of [{revision:4},{lastObjectId:categoryId},{lastMutationId:'another-operation'},
      {services:[{...rental,price:1000}]},{services:[{...rental,addons:[]}]},{services:[{...rental,rental:{...rental.rental!,depositAmount:0}}]}])
      expect(inventoryMatches({...current,...bad},request)).toBe(false);
    expect(inventoryMatches(current,service({id:uid(77)}))).toBe(false);
    expect(inventoryMatches({...current,lastObjectId:resourceId},unit())).toBe(true);
    expect(inventoryMatches({...current,lastObjectId:categoryId},{...op,action:'category',category})).toBe(true);
  });
});
