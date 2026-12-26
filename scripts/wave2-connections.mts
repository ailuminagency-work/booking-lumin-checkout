import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';

const labels={payment:'Payment',calendar:'Calendar',email:'Email',sms:'SMS'};
const authority={
  payment:['payment_connections','staging_mock'],
  calendar:['calendar_connections','staging_mock_calendar'],
  email:['notification_connections','staging_mock_email'],
  sms:['notification_connections','staging_mock_sms'],
};
export async function exerciseConnections({owner,simulator,pool,page,button,api,check,inspect,keys,navigate,providers,loseReply,writeCount}){
  const tenant=owner.tenant;
  const card=key=>page.getByRole('region',{name:labels[key]+' provider',exact:true});
  const control=(key,name)=>button(name,card(key));
  const dialog=page.getByRole('dialog');
  const state=async key=>(await api(providers)).connections.find(c=>c.provider===key);
  const checkState=async(key,status)=>{
    // The card behind a real modal is inert until the decision returns.
    const panel=status==='AUTHORIZING'?page.locator('section[aria-label="'+labels[key]+' provider"]'):card(key);
    await panel.locator('[data-status="'+status+'"]').waitFor();
    assert.equal(await panel.locator('[data-status]').count(),1);
    const item=await state(key);
    assert.equal(item.status,status);
    if(!['CONNECTED','DEGRADED'].includes(status))assert.deepEqual(item.capabilities,[]);
    if(item.revision>0){
      const [table,provider]=authority[key];
      const stored=(await pool.query(
        'select s.revision,s.outcome,s.checked_at is not null as checked,s.state_hash is not null as pending,'+
        ' c.status as actual from lumin.test_provider_settings s left join public.'+table+
        ' c on c.tenant_id=s.tenant_id and c.provider=$3 where s.tenant_id=$1 and s.provider=$2',
        [tenant,key,provider])).rows;
      assert.equal(stored.length,1);
      const [row]=stored;
      assert.equal(row.revision,item.revision);
      if(status==='AUTHORIZING')assert.equal(row.pending,true);
      else{
        assert.equal(row.pending,false);
        assert.equal(row.outcome,status);
        if(status==='CONNECTED'){
          assert.ok(row.checked&&item.checkedAt&&item.accountLabel&&item.capabilities.length);
          assert.equal(row.actual,'connected');
        }else assert.notEqual(row.actual,'connected');
      }
    }
  };
  const authorize=async(key,action='Connect',decision='Allow access',keyboard=false)=>{
    const begin=control(key,action);
    if(keyboard)await keys(begin);else await begin.click();
    await dialog.getByRole('heading',{name:'Authorize test connection'}).waitFor();
    if(key==='payment'&&decision==='Deny'){
      await inspect('payment-authorization');
      assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)),'Focus must enter the authorization dialog');
      await checkState(key,'AUTHORIZING');
    }
    const finish=button(decision,dialog);
    if(keyboard)await keys(finish);else await finish.click();
    await dialog.waitFor({state:'hidden'});
  };
  await navigate('Payments','payments');
  const merchantChecks = () => page.getByText('Test merchant checks',{exact:true}).click();
  await merchantChecks();
  await checkState('payment','NOT_CONNECTED');
  await authorize('payment','Connect','Deny');
  await checkState('payment','NOT_CONNECTED');
  await authorize('payment','Connect','Cancel');
  await checkState('payment','NOT_CONNECTED');
  await control('payment','Connect').click();
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await checkState('payment','NOT_CONNECTED');
  assert.ok(await card('payment').evaluate(el=>el.contains(document.activeElement)),'Restore keyboard focus after Escape');
  check('C · Payment cancellation and denial never imply authorization');
  await authorize('payment','Connect','Allow access',true);
  await checkState('payment','CONNECTED');
  await inspect('payment-connected');
  await page.reload();
  await merchantChecks();
  await checkState('payment','CONNECTED');
  check('C · Keyboard authorization persists verified payment state across reload');
  simulator.arm(tenant,'payment','revoked');
  await control('payment','Refresh status').click();
  await checkState('payment','ACTION_REQUIRED');
  await inspect('payment-revoked');
  await page.reload();
  await merchantChecks();
  await checkState('payment','ACTION_REQUIRED');
  await authorize('payment','Reconnect');
  await checkState('payment','CONNECTED');
  check('C · Revocation removes active status and reconnect requires fresh verification');
  await loseReply(()=>control('payment','Refresh status').click());
  await page.getByRole('alert').filter({has:button('Retry')}).waitFor();
  assert.equal(await card('payment').locator('[data-status="CONNECTED"]').count(),0);
  const sent=writeCount();
  await button('Retry').click();
  await checkState('payment','CONNECTED');
  assert.equal(writeCount(),sent);
  check('C · Lost provider receipt hides prior connection health until verified read');

  await navigate('Calendar','calendar');
  await checkState('calendar','NOT_CONNECTED');
  await authorize('calendar');
  await checkState('calendar','CONNECTED');
  simulator.arm(tenant,'calendar','timeout');
  await control('calendar','Refresh status').click();
  await checkState('calendar','UNKNOWN');
  await inspect('calendar-timeout');
  await page.reload();
  await checkState('calendar','UNKNOWN');
  await control('calendar','Refresh status').click();
  await checkState('calendar','CONNECTED');
  check('D · Calendar timeout is unknown through reload and only recovers after verification');
  await page.setViewportSize({width:768,height:1024});
  await navigate('Notifications','notifications');
  for(const key of ['email','sms']){
    await checkState(key,'NOT_CONNECTED');
    await authorize(key);
    await checkState(key,'CONNECTED');
  }
  await inspect('notifications');
  simulator.arm(tenant,'email','malformed');
  await control('email','Refresh status').click();
  await checkState('email','UNKNOWN');
  await checkState('sms','CONNECTED');
  await control('email','Refresh status').click();
  await checkState('email','CONNECTED');
  check('D · Independent email and SMS state, malformed response cannot claim email verification');
  await control('sms','Disconnect').click();
  await checkState('sms','DISCONNECTED');
  await page.reload();
  await checkState('sms','DISCONNECTED');
  await checkState('email','CONNECTED');
  check('D · SMS disconnect persists independently');
}

export async function exerciseProviderIsolation({owner,staff,foreign,api,providers,check}){
  const before=await api(providers);
  const sms=before.connections.find(c=>c.provider==='sms');
  const verifier=randomBytes(32).toString('base64url');
  const challenge=createHash('sha256').update(verifier).digest('base64url');
  const begin={provider:'sms',action:'begin',revision:sms.revision,challenge};
  for(const denied of [staff,foreign]){
    await api(providers,undefined,denied,403);
    await api(providers,begin,denied,403);
  }
  await api(providers,begin,null,401);
  assert.deepEqual(await api(providers),before);
  const intent=await api(providers,begin);
  const callback={provider:'sms',action:'callback',decision:'approve',revision:sms.revision+1,state:intent.intent.state,verifier};
  const pending=await api(providers);
  assert.equal(pending.intent,null);
  for(const denied of [staff,foreign])await api(providers,callback,denied,403);
  await api(providers,{...callback,verifier:randomBytes(32).toString('base64url')},owner,403);
  assert.deepEqual(await api(providers),pending);
  const close={...callback,decision:'close'};
  await api(providers,close);
  await api(providers,close,owner,409);
  const current=(await api(providers)).connections.find(c=>c.provider==='sms');
  assert.equal(current.status,'DISCONNECTED');
  assert.deepEqual((await api(providers,undefined,foreign,200,foreign.tenant)).connections.map(c=>c.status),Array(4).fill('NOT_CONNECTED'));
  check('E · Unauthenticated, staff and foreign mutations rejected, PKCE mismatch and callback replay fail closed');
}
