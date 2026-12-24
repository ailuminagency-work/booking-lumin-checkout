import type {OwnerCalendar} from '@lumin/contracts';
import {canonical} from './changes';

/**
 * Everything a published form depends on. It is online only while this is the
 * same as at the moment of publishing. Mirrors `lumin.journey_binding`, which
 * decides; here it only predicts which forms a change will take offline. An
 * integration test compares the two.
 */
export function bindingOf(calendar:OwnerCalendar,serviceId:string):string{
  const {inventory}=calendar,service=inventory.services.find(item=>item.id===serviceId);
  if(!service)return 'none';
  const units=inventory.resources.filter(unit=>unit.id===service.resourceId||service.categoryId!==null&&unit.categoryId===service.categoryId);
  const category=inventory.categories.find(item=>item.id===service.categoryId);
  return canonical([inventory.currency,calendar.timezone,service,category&&{...category,description:null},
    units.map(({vehicle:_,...unit})=>unit).sort((a,b)=>a.id.localeCompare(b.id)),
    inventory.locations.filter(location=>location.id===service.locationId||units.some(unit=>unit.locationId===location.id)).sort((a,b)=>a.id.localeCompare(b.id)),
    calendar.schedules.filter(schedule=>schedule.scope==='business'||schedule.scope==='service'&&schedule.targetId===serviceId||
      schedule.scope==='resource'&&units.some(unit=>unit.id===schedule.targetId)).sort((a,b)=>(a.scope+a.targetId).localeCompare(b.scope+b.targetId))]);
}
