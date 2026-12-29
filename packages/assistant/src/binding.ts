import type {OwnerCalendar} from '@lumin/contracts';
import {canonical} from './changes';

/**
 * Everything a published form depends on. It is online only while this is the
 * same as at the moment of publishing. Mirrors `lumin.journey_binding`, which
 * decides; here it only predicts which forms a change will take offline. An
 * integration test compares the two.
 */
export function bindingOf(calendar:OwnerCalendar,serviceId:string):string{
  const parts=partsOf(calendar,serviceId);
  if(!parts)return 'none';
  const {service,category,units,locations,schedules}=parts;
  return canonical([calendar.inventory.currency,calendar.timezone,service,category&&{...category,description:null},
    units.map(({vehicle:_,...unit})=>unit).sort((a,b)=>a.id.localeCompare(b.id)),[...locations].sort((a,b)=>a.id.localeCompare(b.id)),
    [...schedules].sort((a,b)=>(a.scope+a.targetId).localeCompare(b.scope+b.targetId))]);
}
function partsOf(calendar:OwnerCalendar,serviceId:string){
  const {inventory}=calendar,service=inventory.services.find(item=>item.id===serviceId);
  if(!service)return null;
  const units=inventory.resources.filter(unit=>unit.id===service.resourceId||service.categoryId!==null&&unit.categoryId===service.categoryId);
  return {service,category:inventory.categories.find(item=>item.id===service.categoryId),units,
    locations:inventory.locations.filter(location=>location.id===service.locationId||units.some(unit=>unit.locationId===location.id)),
    schedules:calendar.schedules.filter(schedule=>schedule.scope==='business'||schedule.scope==='service'&&schedule.targetId===serviceId||
      schedule.scope==='resource'&&units.some(unit=>unit.id===schedule.targetId))};
}
/** Whether a form published with one calendar still fits another one. Mostly nothing it depends on was touched, which is seen without writing it all out. */
export function sameBinding(before:OwnerCalendar,after:OwnerCalendar,serviceId:string):boolean{
  if(before===after)return true;
  const [old,now]=[partsOf(before,serviceId),partsOf(after,serviceId)],untouched=(a:readonly unknown[],b:readonly unknown[])=>a.length===b.length&&a.every((item,index)=>item===b[index]);
  return !!old&&!!now&&before.timezone===after.timezone&&before.inventory.currency===after.inventory.currency&&old.service===now.service&&old.category===now.category&&
    untouched(old.units,now.units)&&untouched(old.locations,now.locations)&&untouched(old.schedules,now.schedules)||bindingOf(before,serviceId)===bindingOf(after,serviceId);
}
