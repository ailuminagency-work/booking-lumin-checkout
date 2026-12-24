import {same} from '../changes';
import {kindOf,type Kinds} from '../kinds';
import type {BusinessView} from '../state';
import type {Json,PlannedStep} from '../types';

type Path=(string|number)[];
function leaves(value:Json,path:Path=[]):{path:Path;value:Json}[]{
  if(value&&typeof value==='object'){
    const entries=Array.isArray(value)?value.map((item,index)=>[index,item] as const):Object.entries(value);
    if(entries.length)return entries.flatMap(([key,item])=>leaves(item,[...path,key]));
  }
  return [{path,value}];
}
function put(value:Json,path:Path,next:Json):Json{
  if(!path.length)return next;
  const [key,...rest]=path as [string,...Path],copy:any=Array.isArray(value)?[...value]:{...value as object};
  copy[key]=put(copy[key],rest,next);
  return copy;
}
/** Another value of the same type, so the card has to look different. */
const altered=(value:Json):Json=>typeof value==='number'?value+1:typeof value==='boolean'?!value:typeof value==='string'
  ?/^[0-9a-f]{8}-/.test(value)?'d0000000-0000-4000-8000-000000000001':/^\d{4}-\d{2}-\d{2}T/.test(value)?new Date(Date.parse(value)+3600000).toISOString()
    :/^\d{4}-\d{2}-\d{2}$/.test(value)?'2027-02-03':/^#[0-9a-f]{6}$/i.test(value)?'#123456':value+' x'
  :value===null?'changed':Array.isArray(value)?['x']:{x:'x'};

/**
 * Every value in a command has to be visible on the card. Changes one value after
 * the other and reports those the card does not react to, by path. Values that
 * make the card impossible to draw count as noticed. Name fields that are
 * internal ids nobody can read, with the reason, in `internal`.
 */
export async function hiddenValues(step:PlannedStep,view:BusinessView,kinds:Kinds,internal:readonly RegExp[]=[]):Promise<string[]>{
  const kind=kindOf(kinds,step.kind),facts=await kind.facts(view,step.command),shown=await kind.show(step.command,facts,view),hidden:string[]=[];
  for(const {path,value} of leaves(step.command)){
    const name=path.join('.');
    if(internal.some(pattern=>pattern.test(name)))continue;
    try{
      const command=put(step.command,path,altered(value));
      if(same(await kind.show(command,await kind.facts(view,command),view),shown))hidden.push(name);
    }catch{/* It cannot even be drawn, so it cannot be hidden. */}
  }
  return hidden;
}
