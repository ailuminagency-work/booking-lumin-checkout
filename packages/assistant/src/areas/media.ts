import {z} from 'zod';
import {describeChanges} from '../changes';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf,waitingFor} from '../results';
import type {BusinessView} from '../state';
import {dateLabel,localDate} from '../time';
import {CannotPropose,defineTool,type Json,type MediaLibrary,type ReadPort} from '../types';
import {fold,listed,nameOnCard,quoted} from './catalog-core';

/**
 * The pictures of the business. The assistant only knows what the library says
 * about them. What a picture shows never comes here and never goes to an AI: it
 * leaves the server only for the owner's own browser, where the card of a
 * proposal shows it. Adding, replacing and deleting pictures stays with the owner.
 */
type Picture=MediaLibrary['assets'][number];
const TYPES:Record<string,string>={'image/jpeg':'JPG','image/png':'PNG','image/webp':'WebP'};
/** The name it has in the media library. Of several with one description each has a part of its id. */
export function pictureName({assets}:Pick<MediaLibrary,'assets'>,{id,altText}:Pick<Picture,'id'|'altText'>):string{
  const short=id.slice(0,8);
  return !altText?'Image '+short:quoted(altText)+(assets.some(other=>other.id!==id&&fold(other.altText??'')===fold(altText))?' (image '+short+')':'');
}
const coverOf=({covers}:MediaLibrary,serviceId:string)=>covers.find(cover=>cover.serviceId===serviceId)?.assetId??null;
const named=(library:MediaLibrary,id:string|null)=>{
  const picture=library.assets.find(item=>item.id===id);
  return id===null?null:picture?pictureName(library,picture):'A picture that is gone';
};
/** The owner can put another picture under the same id. Then it is not the one the card has shown. */
const seen=({assets}:MediaLibrary,id:string|null):Json=>{
  const picture=assets.find(item=>item.id===id);
  return picture?{id:picture.id,updatedAt:picture.updatedAt,bytes:picture.bytes,mimeType:picture.mimeType}:null;
};
const NOT_SHOWN='A combined trip is only an outline, so it has no cover.';

const CoverCommand=z.strictObject({serviceId:z.guid(),
  /** Null takes the cover off. The picture itself stays in the library. */
  assetId:z.guid().nullable()});
type CoverCommand=z.output<typeof CoverCommand>;
async function serviceOf(view:BusinessView,serviceId:string){
  const inventory=await view.inventory(),service=inventory.services.find(item=>item.id===serviceId);
  return {service,name:service?nameOnCard(inventory,service):'Unknown'};
}
const setCover=defineKind<CoverCommand,{now:Json;next:Json}>({
  kind:'media.cover',area:'catalog',object:'service',command:CoverCommand,
  writes:({serviceId})=>['cover:'+serviceId],reads:({serviceId})=>['service:'+serviceId],
  async facts(view,{serviceId,assetId}){
    const library=await view.media();
    return {now:seen(library,coverOf(library,serviceId)),next:seen(library,assetId)};
  },
  async show({serviceId,assetId},_facts,view){
    const library=await view.media(),before=coverOf(library,serviceId),row=(id:string|null)=>[['Cover',named(library,id)]] as const;
    return {target:{id:serviceId,name:(await serviceOf(view,serviceId)).name},changes:describeChanges(row(before),row(assetId)),picture:{before,after:assetId}};
  },
  async refusal(view,{serviceId,assetId}){
    const {service}=await serviceOf(view,serviceId);
    if(!service)return 'There is no service with the id '+serviceId+'. Look it up with get_catalog.';
    if(assetId===null)return null;
    if(service.mode==='RESERVATION_GROUP')return NOT_SHOWN;
    return (await view.media()).assets.some(picture=>picture.id===assetId)?null:'There is no picture with the id '+assetId+' in the media library. Look it up with list_pictures.';
  },
  async already(view,{serviceId,assetId}){
    if(coverOf(await view.media(),serviceId)!==assetId)return null;
    const {name}=await serviceOf(view,serviceId);
    return {object:{type:'service',id:serviceId,name},lines:[quoted(name)+(assetId?' has this cover already.':' has no cover already.')]};
  },
  project:{media:(library,{serviceId,assetId})=>({...library,
    covers:[...library.covers.filter(cover=>cover.serviceId!==serviceId),...(assetId?[{serviceId,assetId}]:[])]})},
  async apply({port,view,command:{serviceId,assetId}}){
    // The owner function compares the present cover once more under its own lock.
    const saved=await port.media!.write({serviceId,assetId,expectedAssetId:coverOf(await view.media(),serviceId)}),{name}=await serviceOf(view,serviceId),now=named(saved,coverOf(saved,serviceId));
    return {object:{type:'service',id:serviceId,name},lines:[now?'The cover of '+quoted(name)+' is now '+now+'.':quoted(name)+' has no cover any more.']};
  },
});

const available=(port:ReadPort)=>!!port.media&&!!port.inventory;
const listPictures=defineTool({
  name:'list_pictures',area:'catalog',access:'read',available,
  description:'Lists the pictures in the media library with the descriptions the owner gave them and the services that use them as the cover, and names the services without a cover. '+
    'You never see the pictures themselves. To choose a cover use propose_service_pictures.',
  input:z.strictObject({
    search:z.string().min(1).max(200).optional().describe('Part of a description, or of the name of a service that uses the picture, or the id of one picture.'),
    cursor:CURSOR,
  }),
  label:()=>'Looking through the media library',
  async run({search,cursor},context){
    const {business}=context,library=await business.media(),inventory=await business.inventory(),zone=business.has('settings')?(await business.settings()).timezone:'UTC';
    const users=(id:string)=>inventory.services.filter(service=>coverOf(library,service.id)===id).map(service=>nameOnCard(inventory,service)),wanted=fold(search??'');
    const {rows,...page}=pageOf(library.assets.map(picture=>({id:picture.id,name:pictureName(library,picture),type:TYPES[picture.mimeType]??'picture',
      added:localDate(picture.createdAt,zone),cover_of:users(picture.id)})).filter(row=>!wanted||row.id===search||[row.name,...row.cover_of].some(text=>fold(text).includes(wanted))),{cursor,size:50});
    const bare=inventory.services.filter(service=>service.mode!=='RESERVATION_GROUP'&&!coverOf(library,service.id));
    return {kind:'result',data:{pictures:rows,...page,
      services_without_cover:bare.slice(0,50).map(service=>({id:service.id,name:nameOnCard(inventory,service),...(service.active?{}:{switched_off:true})})),
      ...(bare.length>50?{more_without_cover:bare.length-50}:{}),
      ...(!library.assets.length?{note:'There is no picture yet. The owner adds them under "Media library", "Add asset".'}
        :library.assets.some(picture=>!picture.altText)?{note:'Pictures without a description are called Image and a part of their id. Only the owner knows what they show.'}:{}),
      ...waitingFor(context,'media.')}};
  },
});

const proposePictures=defineTool({
  name:'propose_service_pictures',area:'catalog',access:'propose',available,
  description:'Proposes which picture of the media library is the cover of a service: a first one, another one, or none. The card shows the pictures to the owner. '+
    'The library, published booking forms and websites do not change. Take the picture whose description fits what the owner said. If none does or several could be meant, ask, and never guess.',
  input:z.strictObject({
    changes:z.array(z.strictObject({
      service_id:z.guid().describe('The service, from get_catalog.'),
      picture_id:z.guid().nullable().describe('The picture, from list_pictures. null takes the cover off.'),
    })).min(1).max(20),
  }),
  label:()=>'Drafting covers of services',
  async run({changes},context){
    const library=await context.planned.media(),inventory=await context.planned.inventory();
    const wanted=changes.map(({service_id,picture_id})=>{
      const service=inventory.services.find(item=>item.id===service_id);
      if(!service)throw new CannotPropose('There is no service with the id '+service_id+'. Look it up with get_catalog.');
      return {service,name:nameOnCard(inventory,service),assetId:picture_id};
    });
    if(new Set(wanted.map(({service})=>service.id)).size<wanted.length)throw new CannotPropose('A service has only one cover. Name each service once.');
    const news=wanted.filter(({service,assetId})=>coverOf(library,service.id)!==assetId),[first]=news;
    if(!first)throw new CannotPropose(listed(wanted)+(wanted.length>1?' have':' has')+(wanted.every(({assetId})=>!assetId)?' no cover.':' exactly this already.'));
    const off=news.filter(({assetId})=>!assetId),blank=new Set(news.flatMap(({assetId})=>library.assets.filter(picture=>picture.id===assetId&&!picture.altText)));
    return {kind:'proposal',draft:{
      area:'catalog',risk:'low',steps:news.map(({service,assetId})=>({kind:'media.cover',command:{serviceId:service.id,assetId}})),
      title:news.length>1?'Change the covers of '+listed(news,3):first.assetId?'Use '+named(library,first.assetId)+' as the cover of '+quoted(first.name):'Take the cover off '+quoted(first.name),
      consequences:['The cover is shown in the Portal and in the preview of the booking form. No published form and no website changes.',
        ...(off.length?[(off.length>1?'The pictures stay':'The picture stays')+' in the media library.']:[])],
      warnings:blank.size?[(blank.size>1?blank.size+' of the pictures have':'The picture has')+' no description. Look at '+(blank.size>1?'them':'it')+' on this card before you approve.']:[],
      evidence:[...new Set(news.flatMap(({assetId})=>library.assets.filter(picture=>picture.id===assetId)))].slice(0,6)
        .map(picture=>'Picture '+pictureName(library,picture)+', added '+dateLabel(picture.createdAt.slice(0,10))),
    }};
  },
});

export const media:AreaModule={kinds:[setCover],tools:[listPictures,proposePictures]};
