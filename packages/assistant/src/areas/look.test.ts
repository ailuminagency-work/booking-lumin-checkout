import {readFileSync} from 'node:fs';
import {beforeEach,describe,expect,it} from 'vitest';
import {appearanceSchema,decodeAppearance,defaultAppearance,encodeAppearance,themeAppearance,type Appearance} from '@lumin/workflow';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {sampleBusiness} from '../testing/samples';
import {covered,DEVICES,look,RESPONSIVE,SETTINGS,THEMES} from './look';

const LOGO='a0000000-0000-4000-8000-000000000009';
let business:PracticeBusiness,talk:PracticeConversation;
const start=()=>{business=new PracticeBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[look]);};
beforeEach(start);
const propose=(input:object)=>talk.use('propose_form_look',input),set=(...settings:[name:string,value:string,device?:string][])=>
  propose({settings:settings.map(([name,value,device])=>({name,value,...(device?{device}:{})}))});
const last=()=>talk.proposals.at(-1)!,card=()=>last().card,rows=()=>card().steps.flatMap(({changes})=>changes.map(({field,before,after})=>field+': '+(before??'-')+' -> '+(after??'-')));
const saved=()=>decodeAppearance(business.state.look.design!)!;
/** Saves a design like the owner does it on the page, next to the assistant. */
const onPage=(over:Partial<Appearance>,logo?:string)=>{business.state.look={...business.state.look,revision:business.state.look.revision+1,design:encodeAppearance({...defaultAppearance,...over},logo)};};
const refusal=(words:string|RegExp)=>({failed:true,error:typeof words==='string'?expect.stringContaining(words):expect.stringMatching(words)});
async function approve(){
  const {steps}=last();
  for(const [index,step] of steps.entries())expect(await hiddenValues(step,plannedView(realView(business.port()),steps.slice(0,index),talk.kinds),talk.kinds)).toEqual([]);
  return talk.approve(talk.proposals.length);
}

describe('the settings of a look',()=>{
  const page=readFileSync(new URL('../../../../apps/portal/src/connected/V5Inspector.tsx',import.meta.url),'utf8');
  it('are all there, in the words of the page, and nothing else is',()=>{
    expect(covered()).toBe(true);
    const said=[...Object.keys(SETTINGS),...Object.values(THEMES),...Object.values(DEVICES),...[...Object.values(SETTINGS).flatMap(part=>Object.values(part)),...Object.values(RESPONSIVE)].flatMap(({label,words={}})=>[label,...Object.values(words)])];
    for(const words of said)expect(page.includes("'"+words+"'")||page.includes('"'+words+'"'),words).toBe(true);
    // Every option has words, so that a card never shows a name from the code.
    for(const [part,settings] of Object.entries(SETTINGS))for(const [key,{words}] of Object.entries(settings)){
      const {options}=appearanceSchema.shape[key as 'font'] as {options?:readonly string[]};
      if(options&&key!=='font')expect(Object.keys(words??{}),part+' '+key).toEqual(expect.arrayContaining([...options]));
    }
  });
});

describe('get_form_look',()=>{
  it('names every setting with its value and what it can be, before anything is saved and after',async()=>{
    const first=await talk.use('get_form_look',{});
    expect(first).toMatchObject({failed:false,base_theme:'glass, or minimal, classic',note:'Nothing is saved yet. This is how forms look at first.',saved_themes:[],has_logo:false,
      settings:{Appearance:{accent:'Accent color: #7A5CFF',font:'Font: Inter, or System Sans, Manrope, Lato, Playfair Display'},'Primary button':{buttonRadius:'Corner radius: 11 px, from 0 to 36',buttonFill:'Fill: gradient, or solid, outline'},
        'Service image':{blur:'Lower-edge blur: 24%, from 0 to 60',imageShadow:'Use soft shadow: on'},Typography:{lineHeight:'Line height: 1.5, from 1.3 to 2'}},
      by_device:{mobile:{},tablet:{},desktop:{},can_be_set:{columns:'Choice columns'}}});
    expect(Object.values(first.settings).flatMap(part=>Object.keys(part as object))).toHaveLength(Object.keys(appearanceSchema.shape).length-2);
    onPage({accent:'#0F766E',responsive:{mobile:{padding:16},tablet:{},desktop:{}}},LOGO);
    business.state.look.themes=[{name:'Summer',design:encodeAppearance(defaultAppearance)}];
    const now=await talk.use('get_form_look',{});
    expect(now).toMatchObject({changed_by_the_owner:['accent'],saved_themes:['Summer'],has_logo:true,by_device:{mobile:{padding:16}},settings:{Appearance:{accent:'Accent color: #0F766E'}}});
    expect(now).not.toHaveProperty('note');
    // Neither the design as it is stored nor the id of the logo is of any use to the model.
    expect(JSON.stringify(now)).not.toMatch(/#bl5-|a0000000/);
  });
  it('says so when the saved look cannot be read, and changes nothing about it',async()=>{
    business.state.look={...business.state.look,revision:1,design:'#bl5-broken'};
    for(const result of [await talk.use('get_form_look',{}),await set(['accent','#112233'])])expect(result).toMatchObject(refusal('cannot be read, so nothing about it can be changed. Only Booking Lumin support'));
  });
});

describe('a new look',()=>{
  it('changes exactly what was asked, shows it in the words of the page with a preview, and keeps the logo and everything else',async()=>{
    onPage({font:'Lato',responsive:{mobile:{padding:16},tablet:{},desktop:{}}},LOGO);
    const before=saved().value,drafted=await set(['accent','#0f766e'],['buttonRadius','36 px'],['buttonFill','Solid accent'],['legend','off'],['lineHeight','1.7'],['columns','two','mobile'],['padding','inherit','mobile']);
    expect(drafted).toMatchObject({failed:false,next:expect.stringContaining('Use saved Booking Form style')});
    expect(rows()).toEqual(['Accent color: #7A5CFF -> #0F766E','Typography: Line height: 1.5 -> 1.7','Primary button: Fill: Accent gradient -> Solid accent','Primary button: Corner radius: 11 px -> 36 px',
      'Calendar appearance: Show availability legend: On -> Off','Mobile: Choice columns: Inherit -> 2','Mobile: Horizontal padding: 16 px -> Inherit']);
    expect(card()).toMatchObject({area:'booking_form',risk:'low',warnings:[],title:'New look for the booking forms: Accent color, Typography: Line height, Primary button: Fill and 4 more',
      consequences:['It is the look of all your booking forms in "Booking Form". Published forms and websites keep theirs until you take it over there.','Steps, questions, prices and times stay as they are.'],
      steps:[{kind:'appearance.save',target:{type:'form_look',name:'Look of the booking forms'},look:{before:business.state.look.design}}]});
    expect(await approve()).toEqual({outcome:'applied',message:'The new look of the booking forms is saved.'});
    expect(saved()).toEqual({logoId:LOGO,value:{...before,accent:'#0F766E',buttonRadius:36,buttonFill:'solid',legend:false,lineHeight:1.7,responsive:{mobile:{columns:'two'},tablet:{},desktop:{}}}});
    // What the card has drawn is what is saved.
    expect(card().steps[0]!.look!.after).toBe(business.state.look.design);
    expect(last().receipt!.objects).toEqual([{type:'form_look',id:business.state.settings.tenantId,name:'Look of the booking forms'}]);
  });
  it('takes over another base theme and keeps what the owner changed by hand',async()=>{
    onPage({accent:'#0F766E',buttonHeight:60});
    await propose({base_theme:'minimal'});
    expect(rows()[0]).toBe('Base theme: Glass -> Minimal');
    await approve();
    expect(saved().value).toEqual({...themeAppearance('minimal'),accent:'#0F766E',buttonHeight:60});
  });
  it('is kept as a theme, and a saved theme is used again',async()=>{
    await propose({settings:[{name:'accent',value:'#BE123C'}],save_as:'Summer'});
    expect(card().steps).toHaveLength(2);
    expect(card().consequences.at(-1)).toBe('The look is kept as the theme "Summer" and can be used again later.');
    expect(rows().at(-1)).toBe('Saved theme: - -> Summer');
    expect(await approve()).toMatchObject({outcome:'applied'});
    expect(business.state.look.themes.map(({name,design})=>[name,decodeAppearance(design)])).toEqual([['Summer',{value:{...defaultAppearance,accent:'#BE123C'}}]]);
    await propose({base_theme:'classic'});await approve();
    await propose({saved_theme:'summer',settings:[{name:'font',value:'manrope'}]});
    await approve();
    expect(saved().value).toEqual({...defaultAppearance,accent:'#BE123C',font:'Manrope'});
    await propose({save_as:'Autumn'});
    expect(card()).toMatchObject({title:'Keep the look of the booking forms as "Autumn"'});
    await approve();
    expect(business.state.look.themes.map(({name})=>name)).toEqual(['Autumn','Summer']);
  });
  it('never takes a layout that fits no form, not even from a saved theme',async()=>{
    business.state.look={...business.state.look,revision:1,themes:[{name:'Old',design:encodeAppearance({...defaultAppearance,layout:'catalog',accent:'#112233'})}]};
    for(const layout of ['calendar','Service catalog'])expect(await set(['layout',layout])).toMatchObject(refusal('fit none of the booking forms of today'));
    await propose({saved_theme:'Old'});
    expect(card().warnings).toEqual(['The theme "Old" has a layout that fits none of the forms of today, so the centered card is used instead.']);
    await approve();
    expect(saved().value).toMatchObject({layout:'centered',accent:'#112233'});
    expect(await set(['layout','split'])).toMatchObject({failed:false});
  });
  it('refuses what does not exist, with what does',async()=>{
    const wrong=async(setting:[string,string,string?],words:string|RegExp)=>expect(await set(setting),setting.join(' ')).toMatchObject(refusal(words));
    await wrong(['buttonRadius','80'],'"buttonRadius" (Corner radius) takes a whole number from 0 to 36.');
    await wrong(['buttonRadius','round'],'takes a whole number from 0 to 36.');
    await wrong(['buttonRadius',''],'takes a whole number');
    await wrong(['titleSize','20.5'],'takes a whole number from 18 to 40.');
    await wrong(['font','Comic Sans'],'takes one of these: Inter, System Sans, Manrope, Lato, Playfair Display.');
    await wrong(['legend','maybe'],'takes on or off.');
    for(const color of ['red','#12345','#1234567','url(https://x)','#0F766E;}body{'])await wrong(['accent',color],'takes a color like #0F766E.');
    await wrong(['css','body{}'],/There is no setting "css"\. These exist: accent, font/);
    await wrong(['theme','minimal'],'Use base_theme.');
    await wrong(['gap','12'],'It needs device.');
    await wrong(['accent','#112233','mobile'],'For one width only these can be set: width, columns, padding, gap, stack, balance.');
    await wrong(['padding','99','tablet'],'takes a whole number from 8 to 32.');
    await wrong(['columns','three','tablet'],'takes one of these: one, two.');
    for(const name of ['__proto__','constructor','toString'])await wrong([name,'1'],/There is no setting/);
    expect(await propose({})).toMatchObject(refusal('Say what should change.'));
    expect(await set(['accent','#7a5cff'])).toMatchObject(refusal('The booking forms already look like this.'));
    expect(await propose({saved_theme:'Winter'})).toMatchObject(refusal('There is no saved theme "Winter". None has been saved yet.'));
    for(const save_as of ['','x'.repeat(65),'two\nlines'])expect((await propose({save_as})).failed,JSON.stringify(save_as)).toBe(true);
    business.state.look={...business.state.look,revision:24,themes:Array.from({length:24},(_,n)=>({name:'Theme '+n,design:encodeAppearance(defaultAppearance)}))};
    expect(await propose({save_as:'theme 3'})).toMatchObject(refusal('There is already a theme called "theme 3".'));
    expect(await propose({save_as:'One more'})).toMatchObject(refusal('All 24 places for saved themes are in use.'));
    expect(talk.proposals).toEqual([]);
  });
  it('keeps what the owner changes on the page in the meantime, and is outdated only when it is the same setting',async()=>{
    await set(['accent','#0F766E']);
    onPage({font:'Lato'});
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
    expect(saved().value).toMatchObject({accent:'#0F766E',font:'Lato'});
    await set(['accent','#BE123C']);
    onPage({accent:'#111111'});
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    expect(saved().value.accent).toBe('#111111');
  });
  it('builds on another one that waits, and is decided after it',async()=>{
    await set(['accent','#0F766E']);
    expect(await set(['buttonRadius','36'])).toMatchObject({failed:false,decidedAfter:[1]});
    expect(await propose({save_as:'Fresh'})).toMatchObject({failed:false,decidedAfter:expect.arrayContaining([1,2])});
    await talk.approveAll();
    expect(decodeAppearance(business.state.look.themes[0]!.design)!.value).toEqual({...defaultAppearance,accent:'#0F766E',buttonRadius:36});
  });
  it('changes no form, published or not, and no website',async()=>{
    business=await sampleBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[look]);
    const snapshot=async()=>(await business.port().snapshot!.read()).forms,before=structuredClone([business.state.forms,business.state.sites,await snapshot()]);
    await propose({base_theme:'classic',settings:[{name:'accent',value:'#BE123C'}]});
    expect(await approve()).toMatchObject({outcome:'applied'});
    expect([business.state.forms,business.state.sites,await snapshot()]).toEqual(before);
  });
  it('is not offered where the look cannot be saved',()=>{
    const {appearance:_,...port}=business.port();
    expect(look.tools.map(tool=>[tool.available(port),tool.available(business.port())])).toEqual([[false,true],[false,true]]);
  });
});
