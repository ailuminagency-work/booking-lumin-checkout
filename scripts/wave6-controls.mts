import assert from 'node:assert/strict';
import {reconcile} from './wave6-reconciliation.mts';

export function websiteControls(actions,page,site){
  const {ownerOrigin,checkoutOrigin,writes,keys}=actions;
  const root=page.getByRole('region',{name:'Website adaptation',exact:true});
  const heading=page.getByRole('heading',{name:'Booking Journey Composer',exact:true});
  const toggle=actions.button('Website & installation',page);
  const button=name=>actions.button(name,root);
  const field=name=>{
    if(name==='Card radius')return root.getByRole('spinbutton',{name:/^Card radius/});
    if(['Platform','Customer state'].includes(name))return root.getByRole('combobox',{name,exact:true});
    if(name==='Installation code')return root.getByRole('textbox',{name,exact:true});
    return actions.field(name,root);
  };
  const message=label=>root.getByText(label,{exact:false}).first().waitFor();
  const read=()=>reconcile(actions,site);
  const path=ownerOrigin+'/booking-journey?service='+site.service.id;
  async function open({reload=false,keyboard=false}={}){
    if(reload)await page.reload();
    else await page.goto(path);
    await heading.waitFor();
    await toggle.or(root).first().waitFor();
    if(!await root.isVisible()){
      if(keyboard)await keys(toggle,page);
      else await toggle.click();
    }
    await root.waitFor();
    await field('Website origin').waitFor();
    assert.equal(await actions.field('Offering',page).inputValue(),site.service.id);
  }
  async function health(expected){
    await root.getByText(new RegExp('\\b'+expected+'\\b')).first().waitFor();
    assert.equal((await read()).health,expected);
  }
  async function refresh(expected){
    const [reply]=await Promise.all([page.waitForResponse(r=>r.request().method()==='GET'&&
      new URL(r.url()).pathname==='/api/website-adaptation'),button('Refresh status').click()]);
    assert.equal(reply.status(),200);
    assert.equal((await reply.json()).data.health,expected);
    await health(expected);
  }
  async function mutate(action){
    const previous=await read();
    const n=writes.length;
    await button(action==='save'?'Save style':'Install preview').click();
    await message(action==='save'?'Style saved.':'Preview installed.');
    assert.equal(writes.length,n+1);
    const request=writes[n];
    assert.equal(request.action,action);
    assert.equal(request.serviceId,site.service.id);
    assert.equal(request.revision,previous.revision);
    const state=await read();
    assert.equal(state.revision,previous.revision+1);
    assert.equal(state.lastMutationId,request.idempotencyKey);
    if(action==='save'){
      assert.deepEqual(request.profile,state.profile);
      assert.equal(state.profile.origin,site.origin);
    }else{
      const journey=await site.read();
      assert.equal(request.versionId,journey.activeVersionId);
      assert.equal(request.installationId,journey.installationId);
      assert.equal(state.installation.versionId,request.versionId);
      assert.equal(state.installation.installationId,request.installationId);
      assert.equal(state.installation.origin,site.origin);
      assert.deepEqual(state.profile,previous.profile);
    }
    assert.notEqual(state.health,'HEALTHY');
    return state;
  }
  async function snippet(state){
    const control=field('Installation code');
    assert.equal(await root.getByRole('textbox',{name:'Test booking installation code',exact:true}).count(),0);
    assert.equal(await root.getByText(/Test booking code is unavailable/).count(),1);
    assert.equal(await control.isEditable(),false);
    const html=await control.inputValue();
    assert.ok(html.includes(state.installation.siteId));
    assert.ok(html.includes(checkoutOrigin+'/journey-embed.js'));
    assert.ok(!html.includes(site.owner.tenant)&&!html.includes(site.owner.actor));
    assert.doesNotMatch(html,/(?:access_token|authorization|bearer |supabase|password|secret|service_role)/i);
    return html;
  }
  return {page,site,root,button,field,open,health,read,message,refresh,snippet,save:()=>mutate('save'),install:()=>mutate('install')};
}
