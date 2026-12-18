import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {defaultJourney} from '@lumin/workflow';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createOperatingSettingsApi} from '../apps/api/src/operating-settings';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {seedJourneys} from './wave5-fixtures.mts';
import {syntheticSites} from './wave6-host.mts';

const aruba=JSON.parse(await readFile(new URL('./fixtures/aruba-life-style.json',import.meta.url),'utf8'));

export async function prepareRuntimeFixtures(pool,checkoutOrigin,{rentalChecks=false,rentalDeposit=false,customLabels=false}={}){
  const {rows:[scope]}=await pool.query('select current_database() as db,host(inet_server_addr()) as host');
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  const setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const journey=createOwnerJourneyApi(pool,checkoutOrigin),website=createWebsiteApi(pool,checkoutOrigin);
  async function business(businessType){
    const actor=randomUUID(),slug='island-'+actor.slice(0,8);
    await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,slug+'@example.test']);
    const document={source:'manual',step:'review',businessType,websiteUrl:'',name:'Studio '+slug,slug,
      timezone:'America/Aruba',currency:'USD',facts:[],answers:businessType==='VEHICLE_RENTAL'?
        {pricingUnit:'Day',pickupLocation:'Palm Beach',minimumMinutes:'1440',turnaroundMinutes:'90',
          ...(rentalChecks?{ageRule:'Yes',minimumAge:'25'}:{ageRule:'No'})}:
        businessType==='TOURS_EXPERIENCES'?{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'}:
        {serviceMode:'Both',serviceArea:'Palm Beach',durationMinutes:'90',capacityModel:'Bays'}};
    const saved=await setup.write(actor,{action:'save',revision:0,document});
    const created=await setup.write(actor,{action:'create',revision:saved.revision,document});
    const tenant=created.profile?.tenantId;
    assert.ok(tenant);
    const initial=await settings.read(actor,tenant);
    const current=await settings.write(actor,tenant,{action:'location',revision:initial.revision,idempotencyKey:randomUUID(),
      location:{id:null,name:'Palm Beach',address:'1 Palm Beach Road',active:true,
        type:businessType==='AUTO_DETAILING'?'shop':businessType==='VEHICLE_RENTAL'?'pickup':'departure'}});
    const locationId=current.lastLocationId;
    assert.ok(locationId);
    await settings.write(actor,tenant,{action:'defaults',revision:current.revision,idempotencyKey:randomUUID(),
      defaults:{leadTimeMinutes:30,horizonDays:14,slotIntervalMinutes:30}});
    return {actor,tenant,locationId};
  }
  const auto=await business('AUTO_DETAILING'),rental=await business('VEHICLE_RENTAL'),tour=await business('TOURS_EXPERIENCES');
  const catalog=await seedJourneys(pool,inventory,calendar,{auto,rental,tour});
  if(rentalChecks||rentalDeposit){
    const {tenant,actor}=rental;
    const updated=await inventory.write(actor,tenant,{action:'service',idempotencyKey:randomUUID(),
      revision:(await inventory.read(actor,tenant)).revision,
      service:{...catalog.vehicle,rental:{...catalog.vehicle.rental,depositAmount:5000}}});
    catalog.vehicle=updated.services.find(s=>s.id===catalog.vehicle.id);
    assert.equal(catalog.vehicle.rental.depositAmount,5000);
  }
  // Configure the actual travel fee before publishing either variant.
  const revised=await inventory.write(auto.actor,auto.tenant,{action:'service',idempotencyKey:randomUUID(),
    revision:(await inventory.read(auto.actor,auto.tenant)).revision,
    service:{...catalog.detail,detailing:{...catalog.detail.detailing,mobileSurcharge:2000}}});
  const detailing=revised.services.find(s=>s.id===catalog.detail.id);
  assert.equal(detailing.detailing.mobileSurcharge,2000);

  async function install(owner,service,key,question,condition){
    const {actor,tenant}=owner;
    const serviceId=service.id;
    const read=()=>journey.read(actor,tenant,serviceId);
    const publish=async(title=service.name)=>{
      const document=defaultJourney(service);
      document.steps[0].label=title;
      if(customLabels&&key==='rental')document.steps.find(step=>step.kind==='resource').label='Select your rental vehicle';
      if(customLabels&&key==='shared'){
        const labels={service:'Plan your sunset departure',guests:'Party size',time:'Choose a sailing time',
          availability:'Find sailings',quote:'Review the tour price',hold:'Reserve your places',
          review:'Check your passenger details',payment:'Tour payment',confirmation:'Your tour is reserved'};
        for(const step of document.steps)if(labels[step.kind])step.label=labels[step.kind];
      }
      document.steps.splice(document.steps.findIndex(s=>s.kind==='review'),0,
        {id:'custom_000000000001',kind:'question',label:question,condition,required:true});
      const changes=current=>({serviceId,inventoryRevision:current.inventoryRevision,calendarRevision:current.calendarRevision,
        idempotencyKey:randomUUID(),revision:current.revision});
      const draft=await journey.write(actor,tenant,{...changes(await read()),action:'save',document});
      const pickup=service.rental?{reviewedPickup:{id:owner.locationId,name:'Palm Beach'}}:{};
      const version=await journey.write(actor,tenant,{...changes(draft),action:'publish',reviewedTimezone:'America/Aruba',...pickup});
      assert.deepEqual(version,await read());
      return version;
    };
    const initial=await publish();
    const generic=owner!==tour;
    const origin=syntheticSites[owner===auto?0:owner===rental?1:2];
    const profile=generic?{...aruba,origin,platform:'generic',headingFont:owner===auto?'Georgia':'Verdana',
      bodyFont:'Arial',primary:owner===auto?'#172554':'#17372d',radius:owner===auto?18:8,componentRefs:[]}:{...aruba,origin};
    const style=await website.write(actor,tenant,{action:'save',serviceId,revision:0,idempotencyKey:randomUUID(),profile});
    const installed=await website.write(actor,tenant,{action:'install',serviceId,revision:style.revision,
      versionId:initial.activeVersionId,installationId:initial.installationId,idempotencyKey:randomUUID()});
    assert.deepEqual(installed,await website.read(actor,tenant,serviceId));
    assert.deepEqual(installed.profile,profile);
    assert.equal(installed.installation.versionId,initial.activeVersionId);
    const siteId=installed.installation.siteId;
    return {owner,service,key,question,initial,publish,read,origin,source:origin+'/'+key,profile,siteId};
  }
  const detail=await install(auto,detailing,'detailing','Where should we park?',{field:'location',op:'eq',value:'mobile'});
  const fleet=await install(rental,catalog.vehicle,'rental','Driver preference',{field:'category',op:'eq',value:catalog.category.id});
  const island=await install(tour,catalog.charter,'charter','Private charter host',{field:'guests',op:'gt',value:5});
  const shared=await install(tour,catalog.shared,'shared','Group host',{field:'guests',op:'gt',value:5});
  return {detail,fleet,island,shared};
}
