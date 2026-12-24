import type {AssistantChange} from '@lumin/contracts';
import type {Json} from './types';

/** An object described for its owner, in display order. `null` means "not set" and is left out of a new object's list. */
export type Description=readonly (readonly [field:string,value:string|null])[];

/** Field-by-field before and after. Pass null for `before` when creating and for `after` when removing. */
export function describeChanges(before:Description|null,after:Description|null):AssistantChange[]{
  // Two rows with one label would hide a change behind the other.
  for(const rows of [before??[],after??[]])if(new Set(rows.map(([field])=>field)).size!==rows.length)throw new Error('AMBIGUOUS_CARD');
  const old=new Map(before??[]),next=new Map(after??[]);
  return [...new Set([...next.keys(),...old.keys()])].flatMap(field=>{
    const change={field,before:old.get(field)??null,after:next.get(field)??null};
    return change.before===change.after?[]:[change];
  });
}

/** Same bytes for the same content whatever the key order, because jsonb does not keep it. */
export function canonical(value:unknown):string{
  if(value===undefined)return 'null';
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  const object=value as Record<string,unknown>;
  return '{'+Object.keys(object).filter(key=>object[key]!==undefined).sort()
    .map(key=>JSON.stringify(key)+':'+canonical(object[key])).join(',')+'}';
}
export const same=(a:unknown,b:unknown)=>canonical(a)===canonical(b);

/** The current values of exactly the fields a patch is about to replace. */
export function touched<T extends object>(current:T,patch:Partial<T>):Json{
  return Object.fromEntries(Object.keys(patch).map(key=>[key,current[key as keyof T]])) as Json;
}
/** A patch without the fields that already have that value. Empty when nothing would change. */
export function effective<T extends object>(current:T,patch:Partial<T>):Partial<T>{
  return Object.fromEntries(Object.entries(patch).filter(([key,value])=>
    value!==undefined&&!same(current[key as keyof T],value))) as Partial<T>;
}

/** Replaces whole uuid values, never parts of a text, so temporary ids of approved proposals become real ones. */
export function replaceIds(value:Json,ids:ReadonlyMap<string,string>):Json{
  if(typeof value==='string')return ids.get(value)??value;
  if(Array.isArray(value))return value.map(item=>replaceIds(item,ids));
  if(value&&typeof value==='object')
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replaceIds(item,ids)]));
  return value;
}
export function mentions(value:Json,ids:ReadonlySet<string>,found=new Set<string>()):Set<string>{
  if(typeof value==='string'){if(ids.has(value))found.add(value);}
  else if(Array.isArray(value))value.forEach(item=>mentions(item,ids,found));
  else if(value&&typeof value==='object')Object.values(value).forEach(item=>mentions(item,ids,found));
  return found;
}
