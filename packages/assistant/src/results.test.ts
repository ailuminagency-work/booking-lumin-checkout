import {expect,it} from 'vitest';
import {pageOf,waitingFor} from './results';

it('cuts a list at whole rows and carries on where it stopped',()=>{
  const rows=Array.from({length:60},(_,n)=>({n,text:'x'.repeat(n===30?30000:300)})),seen:number[]=[];
  let cursor:string|undefined;
  do{const page=pageOf(rows,{cursor});expect(page.total).toBe(60);seen.push(...page.rows.map(row=>row.n));cursor=page.next;}while(cursor);
  expect(seen).toEqual(rows.map(row=>row.n));
  expect(pageOf([])).toEqual({rows:[],shown:0,total:0});
  expect(()=>pageOf(rows,{cursor:'60'})).toThrow(/nothing after/);
});
it('names the proposals that wait for the same thing',()=>{
  const context={waiting:[{number:2,title:'Add boat',steps:[{kind:'inventory.resource'}]},{number:3,title:'Close Friday',steps:[{kind:'calendar.block'}]}] as any};
  expect(waitingFor(context,'inventory.')).toEqual({waitingForApproval:[{number:2,title:'Add boat'}]});
  expect(waitingFor(context,'notes.')).toEqual({});
});
