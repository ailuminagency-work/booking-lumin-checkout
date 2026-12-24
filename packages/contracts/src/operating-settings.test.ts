import {expect,it} from 'vitest';
import {OperatingSettings,SaveOperatingSettings,operatingSettingsMatch} from './operating-settings';

const tenantId='23000000-0000-4000-8000-000000000001';
const idempotencyKey='owner-settings-attempt-0001';
const identity={action:'identity',revision:0,idempotencyKey,name:'  Blue Îles  ',phone:'+1 (202) 555-0101',
  email:'owner@example.test',websiteUrl:'https://BLUE.example.test',timezone:'America/Aruba',locale:'en-us',acknowledgeTimezone:true};
const state={tenantId,status:'active',businessType:'TOURS_EXPERIENCES',name:'Blue Îles',phone:'+12025550101',email:identity.email,
  websiteUrl:'https://blue.example.test/',timezone:identity.timezone,timezoneLocked:false,locale:'en-US',slug:'blue',currency:'USD',
  setupSource:'manual',setupWebsiteUrl:'',revision:1,lastMutationId:idempotencyKey,lastLocationId:null,locations:[],defaults:null};
const location={action:'location',revision:1,idempotencyKey,location:{id:null,name:'Pier',address:'Palm Beach',type:'departure',active:true}};
const defaults={action:'defaults',revision:2,idempotencyKey,defaults:{leadTimeMinutes:60,horizonDays:10,slotIntervalMinutes:30}};
it('normalizes owner input and binds every saved identity field',()=>{
  const parsed=SaveOperatingSettings.parse(identity);
  expect(parsed).toMatchObject({name:'Blue Îles',phone:'+12025550101',websiteUrl:'https://blue.example.test/',locale:'en-US'});
  expect(operatingSettingsMatch(OperatingSettings.parse(state),parsed)).toBe(true);
  for(const changed of [{revision:2},{lastMutationId:idempotencyKey+'2'},{name:'Stale'},{phone:'+12025550102'},
    {email:''},{websiteUrl:''},{timezone:'UTC'},{locale:'en-GB'}]){
    expect(operatingSettingsMatch(OperatingSettings.parse({...state,...changed}),parsed)).toBe(false);
  }
});
it.each([['+31 (0)6 12345678','+31612345678'],['+44 (0)20 7946 0958','+442079460958'],['+1 (202) 555-0101','+12025550101']])('stores %s as %s',(phone,stored)=>{
  expect(SaveOperatingSettings.parse({...identity,phone})).toMatchObject({phone:stored});
});
it('accepts a website with an accent on a server that has run for a while',()=>{
  // Once it has been used a few thousand times, `URL.canParse` says no to all of them.
  for(let n=0;n<20000;n++)URL.canParse('https://example.test/'+n);
  expect(SaveOperatingSettings.parse({...identity,websiteUrl:'https://www.café-rosa.example/'})).toMatchObject({websiteUrl:'https://www.xn--caf-rosa-d1a.example/'});
});
it.each([
  {name:''},{name:'   '},{name:'Invalid\ntext'},{name:'x'.repeat(201)},
  {phone:''},{phone:'297 594 2323'},{phone:'+000000000'},{phone:'+12025550101 ext. 11'},{phone:'+1234567'},
  {phone:'+12)3456(789'},{phone:'+1234567890123456'},{phone:123456789},
  {email:'not-an-email'},{locale:'invalid-language'},{timezone:'PST'},{timezone:'America/Neverland'},
  {websiteUrl:'http://example.test/'},{websiteUrl:'https://localhost/'},{websiteUrl:'https://example.test/?secret=bad'},
  {websiteUrl:'https://user:pass@example.test'},{websiteUrl:'https://example.test:8000/'},
  {currency:'EUR'},{businessType:'VEHICLE_RENTAL'},{slug:'test'},{status:'active'},{tenantId},{role:'BUSINESS_OWNER'},
  {revision:-1},{idempotencyKey:'abc'},{acknowledgeTimezone:'true'},
])('rejects invalid or unauthorized settings input %j',change=>{
  expect(SaveOperatingSettings.safeParse({...identity,...change}).success).toBe(false);
});
it('accepts optional contact fields cleared and explicit reset of defaults',()=>{
  expect(SaveOperatingSettings.parse({...identity,email:'',locale:'',websiteUrl:''})).toMatchObject({email:'',locale:'',websiteUrl:''});
  expect(SaveOperatingSettings.parse({...defaults,defaults:null})).toMatchObject({defaults:null});
});
it.each([{leadTimeMinutes:-1},{leadTimeMinutes:1440,horizonDays:1},{horizonDays:31},{horizonDays:0},
  {slotIntervalMinutes:10},{slotIntervalMinutes:'30'},{provider:'arbitrary'},{timezone:'UTC'}])
('rejects impossible or widened defaults %j',change=>{
  expect(SaveOperatingSettings.safeParse({...defaults,defaults:{...defaults.defaults,...change}}).success).toBe(false);
});
it.each([{name:''},{name:'a'.repeat(121)},{address:''},{address:'x'.repeat(301)},{active:'yes'},
  {type:'warehouse'},{tenantId},{id:'unknown'},{availability:true}])
('requires valid location fields without defining availability %j',change=>{
  expect(SaveOperatingSettings.safeParse({...location,location:{...location.location,...change}}).success).toBe(false);
});
it('rejects duplicate location IDs, stale location receipt and unsafe response fields',()=>{
  const item={...location.location,id:'23000000-0000-4000-8000-000000000002'};
  const saved=OperatingSettings.parse({...state,revision:2,lastLocationId:item.id,locations:[item]});
  expect(operatingSettingsMatch(saved,SaveOperatingSettings.parse(location))).toBe(true);
  expect(operatingSettingsMatch({...saved,lastLocationId:null},SaveOperatingSettings.parse(location))).toBe(false);
  for(const change of [{locations:[item,item]},{lastLocationId:tenantId},{setupSource:'website'},{token:'private'}]){
    expect(OperatingSettings.safeParse({...saved,...change}).success).toBe(false);
  }
});
