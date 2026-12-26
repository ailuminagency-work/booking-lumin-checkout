import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultJourney} from '@lumin/workflow';
import {seedJourneys} from './wave5-fixtures.mts';

// Use the same catalog, hours, draft and publishing path as Wave 5. Only the
// synthetic business's website and sign-in provider are local substitutes.
export async function createWebsiteFixtures(pool,inventory,calendar,journey,identities){
  const {auto,rental,tour}=identities;
  const catalog=await seedJourneys(pool,inventory,calendar,identities);
  const prepare=async(owner,service,key,question,condition)=>{
    const {tenant,actor}=owner;
    const read=()=>journey.read(actor,tenant,service.id);
    const publish=async(title=service.name)=>{
      const before=await read();
      const document=defaultJourney(service);
      document.steps[0].label=title;
      const custom={id:'custom_000000000001',kind:'question',label:question,condition,required:true};
      const index=document.steps.findIndex(s=>s.kind==='review');
      assert.ok(index>0);
      document.steps.splice(index,0,custom);
      const change=current=>({serviceId:service.id,idempotencyKey:randomUUID(),revision:current.revision,
        inventoryRevision:current.inventoryRevision,calendarRevision:current.calendarRevision});
      const verified=await journey.validate(actor,tenant,document);
      assert.deepEqual(verified.issues,[]);
      const saved=await journey.write(actor,tenant,{...change(before),action:'save',document});
      const pickup=service.rental?{reviewedPickup:{id:owner.locationId,name:'Palm Beach'}}:{};
      const live=await journey.write(actor,tenant,{...change(saved),action:'publish',reviewedTimezone:saved.timezone,...pickup});
      assert.deepEqual(live,await read());
      assert.deepEqual(live.versions[0].contract,verified.contract);
      assert.equal(live.activeVersionId,live.versions[0].versionId);
      assert.notEqual(live.activeVersionId,before.activeVersionId);
      assert.ok(live.installationId);
      return live;
    };
    const initial=await publish();
    const origin='https://'+key+'.wave6.example.test';
    return {owner,service,question,initial,publish,read,origin,key,source:origin+'/'};
  };
  const detail=await prepare(auto,catalog.detail,'detailing','Where should we park?',
    {field:'location',op:'eq',value:'mobile'});
  const fleet=await prepare(rental,catalog.vehicle,'rental','Driver preference',
    {field:'category',op:'eq',value:catalog.category.id});
  const island=await prepare(tour,catalog.charter,'charter','Private charter host',
    {field:'guests',op:'gt',value:5});
  return {detail,fleet,island,catalog};
}

// Styling, installation and verification must never mutate the service,
// inventory, scheduling rules, journey document or its active publication.
export async function operationalSnapshot(pool,site){
  const {owner,service}=site;
  const {rows}=await pool.query(
    'select to_jsonb(s) as service,to_jsonb(f) as flow,to_jsonb(i) as installation, '+
    '(select jsonb_agg(to_jsonb(q) order by q.id) from public.service_questions q where q.service_id=s.id) as questions,'+
    '(select jsonb_agg(to_jsonb(a) order by a.id) from public.service_addons a where a.service_id=s.id) as addons,'+
    '(select jsonb_agg(to_jsonb(r) order by r.id) from public.resources r where r.tenant_id=s.tenant_id) as resources,'+
    '(select jsonb_agg(to_jsonb(p) order by to_jsonb(p)::text) from public.scheduling_policies p where p.tenant_id=s.tenant_id) as policies '+
    'from public.services s join public.owner_journeys j on j.service_id=s.id and j.tenant_id=s.tenant_id '+
    'join public.flows f on f.id=j.flow_id and f.tenant_id=j.tenant_id '+
    'join public.flow_installations i on i.flow_id=f.id and i.tenant_id=s.tenant_id where s.tenant_id=$1 and s.id=$2',
    [owner.tenant,service.id]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].flow.published_version_id,rows[0].installation.version_id);
  const journey=await site.read();
  assert.equal(journey.activeVersionId,rows[0].installation.version_id);
  return {row:rows[0],journey};
}
