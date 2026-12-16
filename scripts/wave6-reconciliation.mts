import assert from 'node:assert/strict';
import {checkWebsitePreview} from '@lumin/workflow';

// Reconcile a fresh HTTP response to PostgreSQL independently of UI status.
export async function reconcile({pool,api},site){
  const {owner,service}=site;
  const state=await api(owner,service);
  const parameters=[owner.tenant,service.id];
  const query=async sql=>(await pool.query(sql,parameters)).rows;
  const scope=' where tenant_id=$1 and service_id=$2';
  const rows=await query('select revision,profile_revision,profile from public.website_adaptations'+scope);
  const installations=await query('select * from public.website_installations'+scope+' and active');
  const receipts=await query('select revision,mutation_id,action,actor_id from public.website_adaptation_receipts'+scope+' order by revision');
  const events=await query("select data from public.audit_events where tenant_id=$1 and data->>'serviceId'=$2 "+
    "and data->>'section'='website' order by (data->>'revision')::int");
  assert.equal(rows.length,state.revision?1:0);
  assert.equal(installations.length,state.installation?1:0);
  assert.equal(receipts.length,state.revision);
  assert.deepEqual(receipts.map(r=>[r.revision,r.action,r.actor_id]),events.map(r=>[r.data.revision,r.data.action,r.data.actorId]));
  assert.ok(receipts.every((r,i)=>r.revision===i+1&&r.actor_id===owner.actor));
  assert.equal(state.lastMutationId,receipts.at(-1)?.mutation_id??null);
  assert.deepEqual(state.profile,rows[0]?.profile??null);
  if(rows.length){
    assert.equal(rows[0].revision,state.revision);
    assert.equal(rows[0].profile_revision,receipts.filter(r=>r.action==='save').at(-1).revision);
  }
  if(state.installation){
    const i=installations[0];
    assert.deepEqual(state.installation,{siteId:i.id,origin:i.origin,versionId:i.version_id,
      installationId:i.installation_id,compatibility:1});
    if(state.health==='HEALTHY'){
      assert.equal(i.profile_revision,rows[0].profile_revision);
      assert.equal(i.origin,state.profile.origin);
      assert.ok(i.last_loaded_at);
      assert.deepEqual(state.issues,[]);
      assert.equal(i.version_id,(await site.read()).activeVersionId);
    }
  }else assert.notEqual(state.health,'HEALTHY');
  return state;
}

export async function assertCustomerReadback(actions,site,tab,state){
  const {sessions,modules}=actions;
  const {installation,profile}=state;
  const shell=tab.getByTestId('adapted-journey');
  await shell.waitFor();
  const record=sessions.at(-1);
  assert.deepEqual(record.input,{siteId:installation.siteId});
  assert.equal(record.origin,profile.origin);
  assert.equal(modules.at(-1).origin,profile.origin);
  assert.equal(new URL(tab.url()).origin,profile.origin);
  const payload=record.data;
  assert.equal(payload.siteId,installation.siteId);
  assert.equal(payload.installationId,installation.installationId);
  assert.equal(payload.versionId,installation.versionId);
  assert.deepEqual(payload.profile,profile);
  const journey=await site.read();
  assert.equal(journey.activeVersionId,installation.versionId);
  assert.deepEqual(payload.contract,journey.versions.find(v=>v.versionId===journey.activeVersionId).contract);
  assert.equal(await shell.getAttribute('data-version'),installation.versionId);
  assert.equal(await shell.getAttribute('data-state'),'READY');
  assert.equal(await shell.getAttribute('data-card'),profile.card);
  assert.equal(await shell.getAttribute('data-input'),profile.input);
  assert.equal(await shell.getAttribute('data-button'),profile.button);
  assert.equal(await shell.getAttribute('data-motion'),profile.motion);
  const local=await shell.evaluate(el=>{
    const styles=getComputedStyle(el);
    return {isolated:el.getRootNode() instanceof ShadowRoot,
      primary:styles.getPropertyValue('--site-primary').trim(),radius:styles.getPropertyValue('--site-radius').trim(),
      exposedStorage:localStorage.length+sessionStorage.length,
      visibleHeadings:[...el.querySelectorAll('h3')].every(h=>h.getBoundingClientRect().height>0)};
  });
  assert.deepEqual(local,{isolated:true,primary:profile.primary,radius:profile.radius+'px',exposedStorage:0,visibleHeadings:true});
  const current=await reconcile(actions,site);
  assert.equal(current.health,'HEALTHY');
  const rendered=await shell.evaluate(el=>({
    fields:Array.from(el.querySelectorAll('[data-field]'),s=>s.dataset.field),
    usableInputs:Array.from(el.querySelectorAll('[data-field]')).filter(s=>
      [...s.querySelectorAll('input,select,textarea')].some(control=>
        !control.matches(':disabled,[readonly],[aria-disabled="true"]')&&control.getClientRects().length>0&&
        getComputedStyle(control).visibility==='visible')).map(s=>s.dataset.field),
    states:Array.from(el.querySelectorAll('.site-preview select option'),s=>s.value),
    interactiveAuthority:Array.from(el.querySelectorAll('[data-field]')).filter(s=>
      s.querySelector('input,button,select,textarea,output,a[href],[role="button"]')).map(s=>s.dataset.field),
  }));
  const audit=checkWebsitePreview(current,journey.versions.find(v=>v.versionId===journey.activeVersionId),{
    origin:record.origin,response:payload,renderedVersion:await shell.getAttribute('data-version'),
    calls:actions.pageCalls.get(tab)??[],...rendered,
  });
  assert.deepEqual(audit,{scope:'preview_only',transactionSupported:false,status:'HEALTHY',issues:[]});
  actions.proof.previewAssurance??={};
  actions.proof.previewAssurance[site.key]=audit;
  return shell;
}
