import {expect,it} from 'vitest';
import {OwnerSetupRequest,OwnerSetupState,OwnerSetupDiscovery,normalizedSetupZone,ownerSetupCapabilities,ownerSetupQuestions,rentalAgePolicy,type OwnerSetupDocument} from './owner-setup';

const review:OwnerSetupDocument={
  step:'review',source:'manual',businessType:'AUTO_DETAILING',websiteUrl:'',
  slug:'test-owner',name:'Ünicode & Co',timezone:'America/Aruba',currency:'AWG',facts:[],
  answers:{serviceMode:'Shop',durationMinutes:'30',capacityModel:'Bays'},
};
const valid=(changes:Partial<OwnerSetupDocument>={})=>OwnerSetupRequest.safeParse({action:'create',revision:4,document:{...review,...changes}}).success;
it('requires only applicable information and rejects hidden or missing answers',()=>{
  expect(valid()).toBe(true);
  expect(valid({answers:{...review.answers,serviceArea:'Unexpected'}})).toBe(false);
  expect(valid({answers:{...review.answers,serviceMode:'Both'}})).toBe(false);
  expect(valid({answers:{...review.answers,serviceMode:'Mobile',serviceArea:'Palm Beach'}})).toBe(true);
  expect(ownerSetupQuestions('VEHICLE_RENTAL',{ageRule:'No'}).map(q=>q.key)).not.toContain('minimumAge');
  expect(ownerSetupQuestions('VEHICLE_RENTAL',{ageRule:'Yes'}).map(q=>q.key)).toContain('minimumAge');
});
it.each(['','-1','3.5','1441','1e2','30000000000000000','00','NaN'])('rejects invalid duration %s',durationMinutes=>{
  expect(valid({answers:{...review.answers,durationMinutes}})).toBe(false);
});
it('distinguishes absent vehicle decisions from equipment and event inventory',()=>{
  for(const type of ['EQUIPMENT_RENTAL','EVENT_RENTAL'] as const){
    expect(rentalAgePolicy(type,{})).toBeNull();
    expect(rentalAgePolicy(type,undefined)).toBe('unsupported');
    expect(rentalAgePolicy(type,{ageRule:'No'})).toBe('unsupported');
  }
  for(const type of ['VEHICLE_RENTAL','TOURS_EXPERIENCES'] as const){
    expect(rentalAgePolicy(type,{})).toBe('unsupported');
    expect(rentalAgePolicy(type,{ageRule:'No',minimumAge:'21'})).toBe('unsupported');
    expect(rentalAgePolicy(type,{ageRule:'No'})).toBeNull();
    expect(rentalAgePolicy(type,{ageRule:'Yes',minimumAge:'21'})).toBe(21);
    for(const minimumAge of ['1e1','21.0',' 21','0','121'])expect(rentalAgePolicy(type,{ageRule:'Yes',minimumAge})).toBe('unsupported');
  }
  expect(rentalAgePolicy('HOUSEKEEPING',{ageRule:'No'})).toBe('unsupported');
});
it('leaves existing tour profiles valid and requires a real driver policy for rental opt-in',()=>{
  const tours=(extra:Record<string,string>)=>valid({businessType:'TOURS_EXPERIENCES',
    answers:{allocation:'Both',schedule:'Mixed',maxGuests:'30',paymentPolicy:'Full payment',...extra}});
  expect(tours({})).toBe(true);
  expect(tours({ageRule:'Yes'})).toBe(false);
  expect(tours({ageRule:'Yes',minimumAge:'25'})).toBe(true);
  expect(tours({ageRule:'No',minimumAge:'18'})).toBe(false);
  expect(tours({ageRule:'No'})).toBe(true);
  expect(tours({schedule:'Scheduled departures',ageRule:'No'})).toBe(false);
});
it('requires explicit resolution of each proposal and owner-controlled information',()=>{
  for(const status of ['proposed','ambiguous'] as const)expect(valid({facts:[{key:'pricing',value:'$1 or $2',status}]})).toBe(false);
  expect(valid({facts:[{key:'name',value:'Different',status:'confirmed'}]})).toBe(false);
  expect(valid({facts:[{key:'type',value:'VEHICLE_RENTAL',status:'confirmed'}]})).toBe(false);
  expect(valid({facts:[{key:'pricing',value:'$1 or $2',status:'rejected'}]})).toBe(true);
  expect(valid({name:''})).toBe(false);
  expect(valid({currency:'ZZZ'})).toBe(false);
  expect(valid({timezone:'america/aruba'})).toBe(false);
  expect(normalizedSetupZone('america/aruba')).toBe('America/Aruba');
  expect(normalizedSetupZone('us/pacific')).toBe('America/Los_Angeles');
  // A database server may only know the names of today, whichever one the browser prefers.
  expect(['Asia/Calcutta','Asia/Kolkata','europe/kiev','Europe/Kyiv','America/Buenos_Aires','Asia/Saigon'].map(normalizedSetupZone))
    .toEqual(['Asia/Kolkata','Asia/Kolkata','Europe/Kyiv','Europe/Kyiv','America/Argentina/Buenos_Aires','Asia/Ho_Chi_Minh']);
  expect(valid({timezone:normalizedSetupZone('us/pacific')})).toBe(true);
});
it('refuses unsafe website URLs, owner decisions in discovery and conflicting readback',()=>{
  for(const url of ['https://example.test:8443/','https://example.test/?secret=unsafe','https://127.0.0.1/','http://example.test/'])
    expect(valid({source:'website',websiteUrl:url})).toBe(false);
  expect(OwnerSetupDiscovery.safeParse({websiteUrl:'https://example.test',facts:[{key:'name',value:'Injected',status:'confirmed'}]}).success).toBe(false);
  const verified={revision:5,document:review,profile:{tenantId:'11111111-1111-4111-8111-111111111111',businessType:'AUTO_DETAILING',schemaVersion:1,templateVersion:1},
    capabilities:ownerSetupCapabilities('AUTO_DETAILING'),discoveryEnabled:false};
  expect(OwnerSetupState.safeParse(verified).success).toBe(true);
  expect(OwnerSetupState.safeParse({...verified,capabilities:['PAYMENTS']}).success).toBe(false);
  expect(OwnerSetupState.safeParse({...verified,profile:{...verified.profile,businessType:'HOUSEKEEPING'}}).success).toBe(false);
});
