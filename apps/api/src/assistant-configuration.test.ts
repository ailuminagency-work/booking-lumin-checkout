import {readdirSync,readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {CAPABILITIES} from '@lumin/assistant';
import {assistantConfiguration} from './assistant-configuration';

const on={BOOKING_LUMIN_ASSISTANT:'1'},key={ANTHROPIC_API_KEY:'secret-key',BOOKING_LUMIN_ASSISTANT_MODEL:'some-model-1'};
it('is off until it is switched on, in every environment',()=>{
  for(const env of [{},{...key},{BOOKING_LUMIN_ASSISTANT:'0',...key},{BOOKING_LUMIN_ASSISTANT:' ',...key},{BOOKING_LUMIN_ENV:'staging',...key}])expect(assistantConfiguration(env)).toBeNull();
  expect(assistantConfiguration({...on,...key})).toEqual({model:{kind:'claude',apiKey:'secret-key',name:'some-model-1'},limits:{month:5000000,day:100000000}});
  expect(assistantConfiguration({BOOKING_LUMIN_ASSISTANT:'1 ',BOOKING_LUMIN_ASSISTANT_UNITS_PER_MONTH:'300000'})).toEqual({model:null,limits:{month:300000,day:100000000}});
});
it('never answers from a script outside staging, and never repeats a secret in an error',()=>{
  const simulated={...on,BOOKING_LUMIN_ASSISTANT_SIMULATED:'1'};
  expect(assistantConfiguration({...simulated,BOOKING_LUMIN_ENV:'staging',...key})!.model).toEqual({kind:'simulated'});
  for(const env of [simulated,{...simulated,BOOKING_LUMIN_ENV:'production'},{...on,ANTHROPIC_API_KEY:'secret-key'},{...on,BOOKING_LUMIN_ASSISTANT_MODEL:'some-model-1'},
    {BOOKING_LUMIN_ASSISTANT:'true',...key},{...on,BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_ASSISTANT_SIMULATED:'yes'},{...on,...key,ANTHROPIC_API_KEY:'secret-\nkey'},
    {...on,...key,BOOKING_LUMIN_ASSISTANT_UNITS_PER_MONTH:'1000'},{...on,...key,BOOKING_LUMIN_ASSISTANT_MODEL:'secret key pasted here'},{...on,...key,BOOKING_LUMIN_ASSISTANT_UNITS_PER_DAY:'0'},{...on,...key,BOOKING_LUMIN_ASSISTANT_UNITS_PER_DAY:'many'}]){
    let message='';
    try{assistantConfiguration(env);}catch(error){message=(error as Error).message;}
    expect(message).toMatch(/^(?:BOOKING_LUMIN|ANTHROPIC)_/);
    expect(message).not.toMatch(/secret/);
  }
});

describe('the capability registry of the assistant',()=>{
  const here=new URL('.',import.meta.url),sources=readdirSync(here).filter(file=>file.endsWith('.ts')&&!file.endsWith('.test.ts')).map(file=>readFileSync(new URL(file,here),'utf8')).join('\n');
  it.each(Object.entries(CAPABILITIES))('%s names owner functions and switches that this server has',(_domain,{through,flags})=>{
    expect(through.filter(name=>!new RegExp('export function '+name+'\\(').test(sources))).toEqual([]);
    expect(flags.filter(flag=>!sources.includes("on('"+flag+"')")&&!sources.includes('BOOKING_LUMIN_'+flag))).toEqual([]);
  });
});
