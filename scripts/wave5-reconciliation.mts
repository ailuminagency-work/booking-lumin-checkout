import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Reconcile authoring, the legacy workflow projection, the version pointer,
// installation, exact contracts and audit receipts independently of React.
export async function reconcile({api,pool,checkoutOrigin},owner,service){
  const state=await api(owner,service);
  assert.equal(state.checkoutOrigin,checkoutOrigin);
  const {rows}=await pool.query(
    'select j.flow_id,j.draft,d.config,d.revision::int,f.status,f.published_version_id,i.id,i.version_id,i.allowed_origins '+
    'from public.owner_journeys j join public.flow_drafts d on d.tenant_id=j.tenant_id and d.flow_id=j.flow_id '+
    'join public.flows f on f.tenant_id=j.tenant_id and f.id=j.flow_id '+
    'left join public.flow_installations i on i.tenant_id=j.tenant_id and i.flow_id=j.flow_id '+
    'where j.tenant_id=$1 and j.service_id=$2',[owner.tenant,service.id]);
  if(!state.revision){
    assert.deepEqual(rows,[]);
    assert.equal(state.activeVersionId,null);
    return state;
  }
  assert.equal(rows.length,1);
  const row=rows[0];
  assert.equal(row.status,'journey');
  assert.equal(state.revision,row.revision);
  assert.deepEqual(state.draft,row.draft);
  assert.equal(row.config.key,service.id);
  assert.deepEqual(row.config.steps.map(s=>[s.key,s.title]),state.draft.steps.map(s=>[s.id,s.label]));
  assert.equal(row.id,state.installationId);
  assert.equal(row.version_id,state.activeVersionId);
  assert.equal(row.published_version_id,state.activeVersionId);
  if(row.id)assert.deepEqual(row.allowed_origins,[checkoutOrigin]);
  const receipts=(await pool.query(
    'select actor_id,revision,mutation_id,action from public.owner_journey_receipts '+
    'where tenant_id=$1 and flow_id=$2 order by revision',[owner.tenant,row.flow_id])).rows;
  assert.equal(receipts.length,state.revision);
  assert.ok(receipts.every((r,i)=>r.revision===i+1&&r.actor_id===owner.actor));
  assert.equal(receipts.at(-1).mutation_id,state.lastMutationId);
  const audit=(await pool.query(
    "select data from public.audit_events where tenant_id=$1 and data->>'section'='journey' "+
    "and data->>'serviceId'=$2 order by (data->>'revision')::int",[owner.tenant,service.id])).rows;
  assert.deepEqual(audit.map(r=>[r.data.revision,r.data.action]),receipts.map(r=>[r.revision,r.action]));
  const versions=(await pool.query(
    'select v.version_id,v.document,v.contract,x.config,x.source_revision::int from public.owner_journey_versions v '+
    'join public.flow_versions x on x.tenant_id=v.tenant_id and x.flow_id=v.flow_id and x.id=v.version_id '+
    'where v.tenant_id=$1 and v.flow_id=$2',[owner.tenant,row.flow_id])).rows;
  assert.equal(versions.length,state.versions.length);
  assert.equal(versions.length,receipts.filter(r=>r.action==='publish').length);
  for(const v of versions){
    const known=state.versions.find(w=>w.versionId===v.version_id);
    assert.equal(known.revision,v.source_revision);
    assert.deepEqual(known.document,v.document);
    assert.deepEqual(known.contract,v.contract);
    assert.deepEqual(v.config,v.contract.workflow);
    assert.deepEqual(known.contract.steps.map(s=>s.label),v.document.steps.map(s=>s.label));
    assert.ok(known.contract.steps.every(s=>s.operation&&s.validation.length&&s.failure.length&&s.recovery));
    assert.equal(known.contract.tenantId,owner.tenant);
    assert.equal(known.contract.serviceId,service.id);
    assert.equal(known.contract.mode,service.mode);
    assert.equal(known.contract.paymentMode,'staging_mock');
  }
  return state;
}

export async function pinned({pool,sessions,checkoutOrigin},page,state,previous?){
  await page.locator('[data-testid="journey-surface"][data-version="'+state.activeVersionId+'"]').waitFor();
  const record=sessions.at(-1);
  assert.equal(record.input.installationId,state.installationId);
  assert.equal(record.data.installationId,state.installationId);
  assert.equal(record.data.versionId,state.activeVersionId);
  assert.equal(new URL(page.url()).origin,checkoutOrigin);
  assert.equal(new URL(page.url()).pathname,'/journey/installation/'+state.installationId);
  const version=state.versions.find(v=>v.versionId===state.activeVersionId);
  assert.deepEqual(record.data.contract,version.contract);
  if(previous){
    assert.ok(previous.token===record.data.token&&record.input.token===previous.token,'Reload replaced the session');
    assert.equal(record.data.expiresAt,previous.expiresAt);
  }else assert.equal(record.input.token,null);
  const hash=createHash('sha256').update(record.data.token).digest('hex');
  const {rows}=await pool.query(
    'select version_id,installation_id,origin,expires_at,revoked from public.owner_journey_sessions '+
    'where token_hash=$1 and tenant_id=$2',[hash,state.tenantId]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].origin,checkoutOrigin);
  assert.equal(rows[0].version_id,state.activeVersionId);
  assert.equal(rows[0].installation_id,state.installationId);
  assert.equal(rows[0].revoked,false);
  assert.equal(rows[0].expires_at.getTime(),Date.parse(record.data.expiresAt));
  return record.data;
}
