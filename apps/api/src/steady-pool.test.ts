import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import type {Pool,PoolClient} from 'pg';
import {expect,it} from 'vitest';
import {steady} from './steady-pool';

it('lives on when a connection breaks, whether it is in use or not',()=>{
  const pool=new EventEmitter(),client=new EventEmitter(),broken=()=>new Error('Connection terminated unexpectedly');
  expect(()=>client.emit('error',broken())).toThrow('Connection terminated unexpectedly');
  expect(steady(pool as Pool)).toBe(pool);
  pool.emit('connect',client as PoolClient);
  expect([pool.emit('error',broken()),client.emit('error',broken())]).toEqual([true,true]);
});
it('is what both pools of the server are',()=>{
  for(const [file,count] of [['main.ts',1],['assistant-composition.ts',1]] as const){
    const source=readFileSync(new URL(file,import.meta.url),'utf8');
    expect(source.match(/new Pool\(/g),file).toHaveLength(count);
    expect(source.match(/steady\(new Pool\(/g),file).toHaveLength(count);
  }
});
