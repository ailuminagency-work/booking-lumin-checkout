import {useEffect} from 'react';
import type {AssistantDomain,AssistantPlace} from '@lumin/contracts';

type Chosen=NonNullable<AssistantPlace['record']>;
type RecordType=Chosen['type'];
const identifier=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const settings:Record<string,AssistantDomain>={availability:'availability',payments:'payments',notifications:'communications',documents:'documents',team:'workforce',domains:'website',calendar:'calendar'};

/** What is chosen on a page without standing in its address: a schedule on Availability, a picture in the Media library. */
let chosen:Chosen|null=null;
const watching=new Set<()=>void>();
export const chosenRecord=()=>chosen;
export const watchChosen=(tell:()=>void)=>{watching.add(tell);return ()=>{watching.delete(tell);};};
/** A page says what is chosen on it, as long as it is shown. */
export function useChosen(type:RecordType,id:string|null){
  useEffect(()=>{
    if(!id||!identifier.test(id))return;
    const now=chosen={type,id:id.toLowerCase()},tell=()=>watching.forEach(told=>told());
    tell();
    return ()=>{if(chosen===now){chosen=null;tell();}};
  },[type,id]);
}

/**
 * What the address of a page and the choice on it say about where the owner is. Only the name of
 * the part and an id leave the browser. The server looks the record up itself.
 */
export function assistantPlace(pathname:string,search='',chosen:Chosen|null=null):AssistantPlace|undefined{
  const [section='',item='',part='']=pathname.split('/').filter(Boolean),query=new URLSearchParams(search);
  const at=(domain:AssistantDomain,type?:RecordType,id?:string|null):AssistantPlace=>
    ({domain,record:type&&id&&identifier.test(id)?{type,id:id.toLowerCase()}:chosen});
  switch(section){
    case '':return at('onboarding');
    case 'services':
      if(item==='resources')return at('resources','unit',part);
      if(item==='categories')return at('resources');
      return at(query.get('tab')==='journey'?'journey':query.get('section')==='scheduling'?'availability':part==='edit'?'pricing':'services','service',item);
    case 'media':return at('media');
    case 'embed':return at('form_design','service',query.get('service'));
    case 'booking-journey':return at(query.get('view')==='website'?'website':'journey','service',query.get('service'));
    case 'calendar':return item==='availability'?at('availability'):at('calendar','unit',query.get('resource'));
    case 'bookings':return at('bookings','booking',item);
    case 'payments':return at('payments','payment',item);
    case 'customers':return at('customers','customer',item);
    case 'leads':return at('leads','lead',item);
    case 'analytics':return at('analytics');
    case 'settings':return at(settings[item]??'settings');
  }
}
/** For the owner, next to the name of the page. */
export const openRecord:Record<RecordType,string>={
  service:'the open service',unit:'the open unit',booking:'the open booking',payment:'the open payment',customer:'the open customer',lead:'the open enquiry',
  picture:'the open picture',
};
