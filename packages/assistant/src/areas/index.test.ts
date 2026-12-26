import {readFileSync,readdirSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {AssistantArea,AssistantProposalKind} from '@lumin/contracts';
import {modelTools} from '../engine';
import {kindsOf} from '../kinds';
import {SYSTEM_PROMPT} from '../prompt';
import {AREAS} from './index';

const tools=AREAS.flatMap(area=>area.tools),schemas=modelTools(tools),names=new Set(tools.map(tool=>tool.name));
type Schema={[key:string]:any};
/** Every input of a tool with the path to it. */
function inputs(schema:Schema,path=''):[string,Schema][]{
  const parts:Schema[]=[schema,...schema.anyOf??[],...schema.items?[schema.items]:[]];
  return parts.flatMap(part=>Object.entries(part.properties??{}).flatMap(([name,value]):[string,Schema][]=>[[path+name,value as Schema],...inputs(value as Schema,path+name+'.')])
    .concat(part!==schema&&(part.items||part.anyOf)?inputs(part,path):[]));
}

describe('everything the assistant can do',()=>{
  it('has one tool per name and one implementation per kind of change',()=>{
    expect(names.size).toBe(tools.length);
    for(const name of names)expect(name).toMatch(/^[a-z][a-z_]{2,63}$/);
    expect([...kindsOf(AREAS).keys()].sort()).toEqual([...AssistantProposalKind.options].sort());
    expect(new Set(tools.map(tool=>tool.area))).toEqual(new Set(AssistantArea.options));
    // The name says whether a tool only looks or prepares a change.
    for(const {name,access} of tools)expect([name,access==='propose']).toEqual([name,/^(?:propose|withdraw)_/.test(name)]);
  });
  it('explains to the model what its name does not say, in schemas that every provider version accepts',()=>{
    // A choice explains itself by its options and a group by what is in it. These names need no more words.
    const PLAIN=/(?:^|\.)(?:name|description|year|email|sms|required|(?:service|unit|category|location)_id|new_(?:name|text|label))$/;
    const silent=schemas.flatMap(({name,schema})=>inputs(schema).filter(([path,value])=>!value.description&&!value.enum&&!value.properties&&!value.items?.properties&&!value.anyOf&&!PLAIN.test(path))
      .map(([path])=>name+': '+path));
    expect(silent).toEqual([]);
    for(const {name,schema,description} of schemas){
      expect([name,schema.type,schema.additionalProperties,'anyOf' in schema||'oneOf' in schema||'allOf' in schema]).toEqual([name,'object',false,false]);
      expect(description.length,name).toBeGreaterThan(40);
    }
  });
  it('is small enough to be sent with every question',()=>{
    // Some four characters are one word piece. Reading them from the cache costs a tenth.
    expect(JSON.stringify(schemas).length/4).toBeLessThan(24000);
    expect(SYSTEM_PROMPT.length/4).toBeLessThan(5000);
  });
  it('mentions only tools that exist, wherever the model reads something',()=>{
    const sources=readdirSync(new URL('.',import.meta.url)).filter(file=>file.endsWith('.ts')&&!file.endsWith('.test.ts')).map(file=>readFileSync(new URL(file,import.meta.url),'utf8'));
    const mentioned=[SYSTEM_PROMPT,...sources].flatMap(text=>text.match(/\b(?:get|propose|list|find|read|withdraw|how|check(?!_in\b))_[a-z_]+\b/g)??[]);
    expect([...new Set(mentioned)].filter(name=>!names.has(name))).toEqual([]);
  });
});
