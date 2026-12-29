import {beforeEach,describe,expect,it} from 'vitest';
import type {BusinessType} from '@lumin/contracts';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {sampleBusiness} from '../testing/samples';
import {plannedView,realView} from '../state';
import {catalog} from './catalog';
import {forms} from './forms';
import {media,pictureName} from './media';

let business:PracticeBusiness,talk:PracticeConversation,clean:string,windows:string;
const start=(type:BusinessType='HOUSEKEEPING')=>{
  business=new PracticeBusiness(type);
  talk=new PracticeConversation(business,[catalog,media]);
};
beforeEach(()=>{
  start();
  clean=business.addService();windows=business.addService({name:'Window cleaning'});
});
const propose=(...changes:[string,string|null][])=>talk.use('propose_service_pictures',{changes:changes.map(([service_id,picture_id])=>({service_id,picture_id}))});
const list=(input:object={})=>talk.use('list_pictures',input);
const last=()=>talk.proposals.at(-1)!,card=()=>last().card,covers=()=>business.state.media.covers;
const rows=()=>card().steps.map(({target,changes,picture})=>[target.name,...changes.map(({field,before,after})=>field+': '+(before??'-')+' -> '+(after??'-')),picture]);
const refusal=(words:string|RegExp)=>({failed:true,error:typeof words==='string'?expect.stringContaining(words):expect.stringMatching(words)});
/** Approves like the owner, and checks first that the card shows everything the commands hold. */
async function approve(){
  const {steps}=last();
  for(const [index,step] of steps.entries())expect(await hiddenValues(step,plannedView(realView(business.port()),steps.slice(0,index),talk.kinds),talk.kinds)).toEqual([]);
  return talk.approve(talk.proposals.length);
}

describe('the pictures of the business',()=>{
  it('are listed by what the owner wrote about them, with the services that use them and those that have none',async()=>{
    expect(await list()).toEqual({failed:false,pictures:[],shown:0,total:0,services_without_cover:[{id:clean,name:'Standard clean'},{id:windows,name:'Window cleaning'}],
      note:'There is no picture yet. The owner adds them under "Media library", "Add asset".'});
    // It is 9 AM in New York. The first one came in late the evening before.
    const kitchen=business.addPicture('Bright kitchen',{createdAt:'2026-12-24T03:00:00.000Z',mimeType:'image/jpeg'}),nameless=business.addPicture(null);
    business.state.media.covers=[{serviceId:clean,assetId:kitchen}];
    const idle=business.addService({name:'Old service',active:false});
    expect(await list()).toEqual({failed:false,shown:2,total:2,pictures:[
      {id:nameless,name:'Image '+nameless.slice(0,8),type:'WebP',added:'2026-12-24',cover_of:[]},
      {id:kitchen,name:'"Bright kitchen"',type:'JPG',added:'2026-12-23',cover_of:['Standard clean']}],
      services_without_cover:[{id:windows,name:'Window cleaning'},{id:idle,name:'Old service',switched_off:true}],
      note:'Pictures without a description are called Image and a part of their id. Only the owner knows what they show.'});
    for(const [search,found] of [['KITCHEN',[kitchen]],['standard',[kitchen]],[nameless.slice(0,8),[nameless]],[kitchen,[kitchen]],['garden',[]]] as const)
      expect((await list({search})).pictures.map((row:{id:string})=>row.id),search).toEqual(found);
  });
  it('are told apart when two of them have the same description, and read page by page',async()=>{
    business.addPicture('Team',{id:'a1b2c3d4-0000-4000-8000-000000000001'});business.addPicture('team ',{id:'e5f6a7b8-0000-4000-8000-000000000002'});
    expect(business.state.media.assets.map(picture=>pictureName(business.state.media,picture))).toEqual(['"team " (image e5f6a7b8)','"Team" (image a1b2c3d4)']);
    for(let n=0;n<60;n++)business.addPicture('Picture '+n);
    const page=await list();
    expect([page.shown,page.total,page.next]).toEqual([50,62,'50']);
    expect((await list({cursor:'50'})).pictures).toHaveLength(12);
  });
  it('never carry what they show or where they are stored',async()=>{
    business.addPicture('Bright kitchen');
    expect(Object.keys((await list()).pictures[0]).sort()).toEqual(['added','cover_of','id','name','type']);
    expect(media.tools.map(({name})=>name)).toEqual(['list_pictures','propose_service_pictures']);
  });
});

describe('the cover of a service',()=>{
  it('is chosen, changed and taken off, and the owner sees the pictures on the card',async()=>{
    const kitchen=business.addPicture('Bright kitchen'),team=business.addPicture('Our team');
    expect(await propose([clean,kitchen])).toMatchObject({failed:false});
    expect(card()).toMatchObject({title:'Use "Bright kitchen" as the cover of "Standard clean"',area:'catalog',risk:'low',warnings:[],
      consequences:['The cover is shown in the Portal and in the preview of the booking form. No published form and no website changes.'],
      steps:[{kind:'media.cover',target:{type:'service',id:clean}}]});
    expect(card().evidence.items).toEqual(['Picture "Bright kitchen", added Thu, Dec 24, 2026']);
    expect(rows()).toEqual([['Standard clean','Cover: - -> "Bright kitchen"',{before:null,after:kitchen}]]);
    expect(covers()).toEqual([]);
    expect(await approve()).toEqual({outcome:'applied',message:'The cover of "Standard clean" is now "Bright kitchen".'});
    expect(last().receipt!.objects).toEqual([{type:'service',id:clean,name:'Standard clean'}]);
    await propose([clean,team]);
    expect(rows()).toEqual([['Standard clean','Cover: "Bright kitchen" -> "Our team"',{before:kitchen,after:team}]]);
    await approve();
    expect(covers()).toEqual([{serviceId:clean,assetId:team}]);
    await propose([clean,null]);
    expect(card()).toMatchObject({title:'Take the cover off "Standard clean"',consequences:[expect.any(String),'The picture stays in the media library.']});
    expect(rows()).toEqual([['Standard clean','Cover: "Our team" -> -',{before:team,after:null}]]);
    expect(await approve()).toMatchObject({message:'"Standard clean" has no cover any more.'});
    expect([covers(),business.state.media.assets.length]).toEqual([[],2]);
  });
  it('is set for several services on one card, and what is right already is left out',async()=>{
    const kitchen=business.addPicture('Bright kitchen'),nameless=business.addPicture(null);
    business.state.media.covers=[{serviceId:clean,assetId:kitchen}];
    const garden=business.addService({name:'Garden'});
    await propose([clean,kitchen],[windows,kitchen],[garden,nameless]);
    expect(card()).toMatchObject({title:'Change the covers of "Window cleaning" and "Garden"',warnings:['The picture has no description. Look at it on this card before you approve.']});
    expect(rows().map(([name])=>name)).toEqual(['Window cleaning','Garden']);
    await approve();
    expect(covers()).toEqual([{serviceId:clean,assetId:kitchen},{serviceId:windows,assetId:kitchen},{serviceId:garden,assetId:nameless}]);
  });
  it('is refused where there is nothing to do or nothing to show',async()=>{
    start('TOURS_EXPERIENCES');
    const picture=business.addPicture('Sunset'),tour=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:business.addUnit({name:'Boat',kind:'vessel',mode:'pooled',capacity:12})});
    const outline=business.addService({name:'Island week',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0}),nothing='d0000000-0000-4000-8000-000000000001';
    expect(await propose([tour,null])).toMatchObject(refusal('"Sunset tour" has no cover.'));
    expect(await propose([tour,picture],[tour,null])).toMatchObject(refusal('Name each service once'));
    expect(await propose([nothing,picture])).toMatchObject(refusal('There is no service with the id '+nothing));
    expect(await propose([tour,nothing])).toMatchObject(refusal(/no picture with the id .* in the media library\. Look it up with list_pictures/));
    expect(await propose([outline,picture])).toMatchObject(refusal('A combined trip is only an outline, so it has no cover.'));
    expect((await list()).services_without_cover.map(({name}:{name:string})=>name)).toEqual(['Sunset tour']);
    business.state.media.covers=[{serviceId:tour,assetId:picture}];
    expect(await propose([tour,picture])).toMatchObject(refusal('"Sunset tour" has exactly this already.'));
    expect(talk.proposals).toEqual([]);
  });
  it('is outdated when the picture was replaced, deleted or another one chosen since the card was shown',async()=>{
    const kitchen=business.addPicture('Bright kitchen'),team=business.addPicture('Our team');
    await propose([clean,kitchen]);
    // Another file under the same id is another picture.
    business.state.media.assets.find(({id})=>id===kitchen)!.updatedAt='2026-12-24T15:00:00.000Z';
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
    await propose([clean,kitchen]);
    business.state.media.covers=[{serviceId:clean,assetId:team}];
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    await propose([windows,kitchen]);
    business.state.media.assets=business.state.media.assets.filter(({id})=>id!==kitchen);
    expect((await talk.approve(3)).outcome).not.toBe('applied');
    expect(covers()).toEqual([{serviceId:clean,assetId:team}]);
  });
  it('counts as done when the owner has already chosen it in the Portal',async()=>{
    const kitchen=business.addPicture('Bright kitchen');
    await propose([clean,kitchen],[windows,kitchen]);
    business.state.media.covers=[{serviceId:clean,assetId:kitchen}];
    expect((await talk.approve(1)).outcome).toBe('stale');
  });
  it('can be chosen for a service that only waits for approval',async()=>{
    const team=business.addPicture('Our team');
    await talk.use('propose_new_services',{services:[{name:'Deep clean',price:'220',duration_minutes:240}],jobs_at_the_same_time:1,ref:'deep'});
    expect(await talk.use('propose_service_pictures',{changes:[{service_id:'ref:deep',picture_id:team}]})).toMatchObject({failed:false,decidedAfter:[1]});
    await talk.approveAll();
    expect(covers()).toEqual([{serviceId:business.state.inventory.services.at(-1)!.id,assetId:team}]);
  });
  it('changes no form, published or not, and no website',async()=>{
    business=await sampleBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[catalog,forms,media]);
    const snapshot=async()=>(await business.port().snapshot!.read()).forms,before=structuredClone([business.state.forms,business.state.sites,await snapshot()]);
    const [service]=business.state.inventory.services;
    await propose([service!.id,business.addPicture('Bright kitchen')]);
    expect(last().steps).toHaveLength(1);
    expect(await approve()).toMatchObject({outcome:'applied'});
    expect([business.state.forms,business.state.sites,await snapshot()]).toEqual(before);
  });
  it('is not offered where the media library is switched off',()=>{
    const {media:_,...port}=business.port();
    expect(media.tools.map(tool=>[tool.available(port),tool.available(business.port())])).toEqual([[false,true],[false,true]]);
  });
});
