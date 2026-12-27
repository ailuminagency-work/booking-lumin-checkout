import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,renderHook,waitFor} from '@testing-library/react';
import type {BookingAppearance,RuntimeClient} from '@lumin/runtime-client';
import {defaultAppearance} from '@lumin/flow-ui/src/v5-appearance';
import {encodeAppearance} from '@lumin/flow-ui/src/v5-codec';
import {useV5Appearance} from './useV5Appearance';

const tenant='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const logo='33333333-3333-4333-8333-333333333333';
const teal={...defaultAppearance,accent:'#007A75'};
const privateDesign=encodeAppearance(defaultAppearance,logo);
const empty={revision:0,design:null,themes:[]};
const saved={revision:1,design:privateDesign,themes:[]};
function deferred(){
  let done!:(row:BookingAppearance)=>void;
  const promise=new Promise<BookingAppearance>(resolve=>{done=resolve;});
  return {promise,done};
}
function fixture(initial:BookingAppearance=empty){
  let row=initial;
  const rpc=vi.fn<RuntimeClient['bookingAppearance']>(async(_id,write)=>{
    if(write){
      if(write.revision!==row.revision)throw Error('conflict');
      const {name,design}=write;
      row={...row,revision:row.revision+1,...(name?{
        themes:[...row.themes.filter(theme=>theme.name!==name),{name,design}],
      }:{design})};
    }
    return row;
  });
  const auth=vi.fn(()=>1);
  const client={bookingAppearance:rpc,authContextRevision:auth} as unknown as RuntimeClient;
  return {rpc,client,auth};
}
function open(client:RuntimeClient){
  return renderHook(({account,id})=>useV5Appearance(account,id),{initialProps:{account:client,id:tenant}});
}
afterEach(cleanup);

it('tracks style and logo history together and drops the redo branch after a new edit',async()=>{
  const {client,rpc}=fixture(saved);
  const {result}=open(client);
  await waitFor(()=>expect(result.current.saved).toBe(true));
  expect(result.current).toMatchObject({dirty:false,logoId:logo,canUndo:false,canRedo:false});
  act(()=>result.current.change(teal));
  expect(result.current).toMatchObject({value:teal,logoId:logo,dirty:true,canUndo:true});
  act(()=>result.current.setLogo());
  expect(result.current.logoId).toBeUndefined();
  act(()=>result.current.undo());
  expect(result.current).toMatchObject({value:teal,logoId:logo,canRedo:true});
  act(()=>result.current.undo());
  expect(result.current.dirty).toBe(false);
  act(()=>result.current.redo());
  act(()=>result.current.change({...teal,theme:'classic'}));
  expect(result.current.canRedo).toBe(false);
  act(()=>result.current.discard());
  expect(result.current).toMatchObject({value:defaultAppearance,logoId:logo,dirty:false,canUndo:false});
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('saves a logo-free reusable theme without applying or losing the unsaved default',async()=>{
  const {client,rpc}=fixture();
  const editor=open(client);
  const {result}=editor;
  await waitFor(()=>expect(result.current.loading).toBe(false));
  act(()=>result.current.change(teal,logo));
  await act(async()=>result.current.saveTheme('  Lagoon  '));
  expect(rpc).toHaveBeenLastCalledWith(tenant,{revision:0,design:encodeAppearance(teal),name:'Lagoon'});
  expect(result.current).toMatchObject({value:teal,dirty:true,saved:false,logoId:logo,
    themes:[{name:'Lagoon',value:teal}],canUndo:true});
  await act(async()=>{expect(await result.current.save()).toBe(true);});
  expect(rpc).toHaveBeenLastCalledWith(tenant,{revision:1,design:encodeAppearance(teal,logo)});
  expect(result.current).toMatchObject({dirty:false,saved:true,logoId:logo});
  act(()=>result.current.undo());
  expect(result.current.dirty).toBe(true);
  act(()=>result.current.discard());
  expect(result.current.value).toEqual(teal);
  editor.unmount();
  const reopened=open(client);
  await waitFor(()=>expect(reopened.result.current.saved).toBe(true));
  expect(reopened.result.current).toMatchObject({dirty:false,value:teal,logoId:logo,themes:[{name:'Lagoon',value:teal}]});
});

it('refuses a second save, edits and reload while awaiting the first result',async()=>{
  const {client,rpc}=fixture(saved);
  const {result}=open(client);
  await waitFor(()=>expect(result.current.saved).toBe(true));
  act(()=>result.current.change(teal));
  const pending=deferred();
  rpc.mockReturnValueOnce(pending.promise);
  let task!:Promise<boolean>;
  await act(async()=>{
    task=result.current.save();
    expect(await result.current.save()).toBe(false);
    result.current.setLogo();
    result.current.undo();
    result.current.discard();
    await result.current.reload();
  });
  expect(result.current).toMatchObject({saving:true,logoId:logo,dirty:true,value:teal});
  expect(rpc).toHaveBeenCalledTimes(2);
  await act(async()=>{
    pending.done({...saved,revision:2,design:encodeAppearance(teal,logo)});
    expect(await task).toBe(true);
  });
  expect(result.current).toMatchObject({saving:false,dirty:false,saved:true,error:''});
});

it.each(['lost reply','different revision','wrong design'] as const)('keeps the draft locked after a %s until a fresh read',async mode=>{
  const {client,rpc}=fixture(saved);
  const {result}=open(client);
  await waitFor(()=>expect(result.current.saved).toBe(true));
  act(()=>result.current.change(teal));
  if(mode==='lost reply')rpc.mockRejectedValueOnce(Error('network'));
  else rpc.mockResolvedValueOnce(mode==='different revision'?{...saved,revision:3,design:encodeAppearance(teal,logo)}:
    {...saved,revision:2});
  await act(async()=>{expect(await result.current.save()).toBe(false);});
  expect(result.current).toMatchObject({dirty:true,value:teal,saving:false});
  expect(result.current.error).toMatch(/reload/i);
  await act(async()=>{expect(await result.current.save()).toBe(false);});
  expect(rpc).toHaveBeenCalledTimes(2);
  await act(async()=>result.current.reload());
  expect(result.current).toMatchObject({value:defaultAppearance,dirty:false,logoId:logo,error:'',canUndo:false});
  expect(rpc).toHaveBeenLastCalledWith(tenant);
});

it('rejects theme saves that also overwrite the default and never labels them saved',async()=>{
  const {client,rpc}=fixture(saved);
  const {result}=open(client);
  await waitFor(()=>expect(result.current.saved).toBe(true));
  act(()=>result.current.change(teal));
  rpc.mockResolvedValueOnce({revision:2,design:encodeAppearance(teal),themes:[{name:'Alt',design:encodeAppearance(teal)}]});
  await act(async()=>{await expect(result.current.saveTheme('Alt')).rejects.toThrow(/verify/i);});
  expect(result.current).toMatchObject({themes:[],dirty:true,logoId:logo,value:teal});
  expect(result.current.error).toMatch(/reload/i);
});

it('keeps a newer workspace visible after late responses and stale editor callbacks',async()=>{
  const {client,rpc}=fixture();
  const delayed=deferred();
  rpc.mockReturnValueOnce(delayed.promise);
  const {result,rerender}=open(client);
  const stale=result.current;
  rerender({account:client,id:other});
  await waitFor(()=>expect(result.current.loading).toBe(false));
  await act(async()=>{delayed.done(saved);await delayed.promise;});
  act(()=>stale.change(teal,logo));
  await act(async()=>{expect(await stale.save()).toBe(false);});
  expect(result.current).toMatchObject({dirty:false,value:defaultAppearance,saved:false,logoId:undefined});
  expect(rpc.mock.calls).toEqual([[tenant],[other]]);
});

it('clears private drafts immediately when auth changes and ignores a late write',async()=>{
  const {client,auth,rpc}=fixture(saved);
  const {result,rerender}=open(client);
  await waitFor(()=>expect(result.current.saved).toBe(true));
  const pending=deferred();
  rpc.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(empty);
  act(()=>result.current.change(teal));
  let task!:Promise<boolean>;
  act(()=>{task=result.current.save();});
  auth.mockReturnValue(2);
  rerender({account:client,id:tenant});
  expect(result.current.logoId).toBeUndefined();
  await act(async()=>{
    pending.done({revision:2,design:encodeAppearance(teal,logo),themes:[]});
    expect(await task).toBe(false);
  });
  expect(result.current).toMatchObject({value:defaultAppearance,saved:false,saving:false,dirty:false,error:''});
});

it.each([
  {...saved,design:'#bl5-invalid'},
  {...saved,design:null,themes:[{name:'Private',design:privateDesign}]},
  {...saved,design:null,themes:[{name:'Invalid',design:'#bl5-invalid'}]},
])('blocks edits if the saved design or theme fails strict decoding',async row=>{
  const {client,rpc}=fixture(row);
  const {result}=open(client);
  await waitFor(()=>expect(result.current.error).toMatch(/reload/i));
  act(()=>result.current.change(teal));
  await act(async()=>{expect(await result.current.save()).toBe(false);});
  expect(result.current).toMatchObject({saved:false,themes:[],dirty:false,logoId:undefined});
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('keeps unsupported clients read-only without using local demo storage',async()=>{
  const {result}=open({} as RuntimeClient);
  expect(result.current).toMatchObject({loading:false,saving:false,dirty:false,saved:false,value:defaultAppearance});
  expect(result.current.error).toMatch(/unavailable/i);
  act(()=>result.current.change(teal));
  expect(result.current.dirty).toBe(false);
  await act(async()=>{expect(await result.current.save()).toBe(false);});
});
