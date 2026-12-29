import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {BookingAppearance,RuntimeClient} from '@lumin/runtime-client';
import {defaultAppearance,type Appearance} from '@lumin/flow-ui/src/v5-appearance';
import {decodeAppearance,encodeAppearance} from '@lumin/flow-ui/src/v5-codec';

type Frame={value:Appearance;logoId?:string;encoded:string};
type Scope={client:RuntimeClient;tenantId:string;auth?:number};
type State={
  scope:Scope; phase:'loading'|'ready'|'saving'|'blocked'; error:string;
  revision:number; saved:boolean; baseline:Frame; history:Frame[]; index:number;
  themes:{name:string;value:Appearance}[];
};
const defaultFrame:Frame={value:defaultAppearance,encoded:encodeAppearance(defaultAppearance)};
const unavailable='Appearance storage is unavailable. Reopen Booking Form when it is connected.';
const readError='Could not verify the saved appearance. Reload the design to try again.';
const conflict='The save could not be verified. Your edits are still here. Reload to check the saved version.';
const historyLimit=64;

function initial(scope:Scope):State{
  const available=typeof scope.client.bookingAppearance==='function';
  return {scope,phase:available?'loading':'blocked',error:available?'':unavailable,revision:0,saved:false,
    baseline:defaultFrame,history:[defaultFrame],index:0,themes:[]};
}

function decode(row:BookingAppearance){
  const stored=row.design===null?defaultFrame:decodeAppearance(row.design);
  if(!stored)throw Error(readError);
  const baseline:Frame={...stored,encoded:row.design??defaultFrame.encoded};
  const themes=row.themes.map(({name,design})=>{
    const decoded=decodeAppearance(design);
    if(!decoded||decoded.logoId)throw Error(readError);
    return {name,value:decoded.value};
  });
  return {baseline,themes,saved:row.design!==null,revision:row.revision};
}

export function useV5Appearance(client:RuntimeClient,tenantId:string){
  const auth=client.authContextRevision?.();
  const scope=useMemo(()=>({client,tenantId,auth}),[client,tenantId,auth]);
  const [snapshot,setSnapshot]=useState(()=>initial(scope));
  // Events can arrive twice before React renders. The ref locks immediately,
  // while the scope check keeps previous tenants out of even the first paint.
  const active=useRef<State>();
  const view=snapshot.scope===scope?snapshot:initial(scope);
  function update(next:State){active.current=next;setSnapshot(next);}
  function current(){
    if(active.current?.scope===scope&&client.authContextRevision?.()===auth)return active.current;
  }
  function completed(pending:State){
    if(active.current!==pending)return false;
    if(client.authContextRevision?.()===auth)return true;
    update({...initial(scope),phase:'blocked',error:unavailable});
    return false;
  }
  async function read(previous:State){
    if(typeof client.bookingAppearance!=='function'){update(initial(scope));return;}
    const pending:State={...previous,phase:'loading',error:''};
    update(pending);
    try{
      const row=await client.bookingAppearance(tenantId);
      if(!completed(pending))return;
      const saved=decode(row);
      update({...pending,...saved,history:[saved.baseline],index:0,phase:'ready'});
    }catch{
      if(completed(pending))update({...pending,phase:'blocked',error:readError});
    }
  }
  useLayoutEffect(()=>{
    void read(initial(scope));
    return ()=>{active.current=undefined;};
  },[scope]);
  async function reload(){
    const previous=current();
    if(previous&&previous.phase!=='loading'&&previous.phase!=='saving')await read(previous);
  }
  function edit(value:Appearance,logoId?:string){
    const previous=current();
    if(previous?.phase!=='ready')return;
    const encoded=encodeAppearance(value,logoId);
    if(encoded===previous.history[previous.index]!.encoded)return;
    const history=[...previous.history.slice(0,previous.index+1),{value,logoId,encoded}].slice(-historyLimit);
    update({...previous,history,index:history.length-1});
  }
  function change(value:Appearance,logoId?:string){
    const state=current();
    if(state)edit(value,logoId??state.history[state.index]!.logoId);
  }
  function setLogo(id?:string){
    const state=current();
    if(state)edit(state.history[state.index]!.value,id);
  }
  function move(by:number){
    const state=current();
    if(state?.phase==='ready'&&state.history[state.index+by])update({...state,index:state.index+by});
  }
  function discard(){
    const state=current();
    if(state&&state.phase!=='loading'&&state.phase!=='saving')update({...state,history:[state.baseline],index:0});
  }
  async function persist(name?:string){
    const state=current();
    if(state?.phase!=='ready')return false;
    const frame=state.history[state.index]!;
    if(!name&&state.saved&&frame.encoded===state.baseline.encoded)return true;
    // A reusable theme never includes a reference to private media. Retain
    // edits and the undo stack when it is saved independently of the default.
    const design=name?encodeAppearance(frame.value):frame.encoded;
    const pending:State={...state,phase:'saving'};
    update(pending);
    try{
      const row=await client.bookingAppearance(tenantId,{revision:state.revision,design,...(name?{name}:{})});
      if(!completed(pending))return false;
      const expectedDefault=name?(state.saved?state.baseline.encoded:null):design;
      if(row.revision!==state.revision+1||row.design!==expectedDefault||
        (name&&row.themes.find(theme=>theme.name===name)?.design!==design))throw Error(conflict);
      const saved=decode(row);
      update({...pending,...saved,phase:'ready'});
      return true;
    }catch{
      if(completed(pending))update({...pending,phase:'blocked',error:conflict});
      return false;
    }
  }
  async function saveTheme(input:string){
    const name=input.trim();
    if(!name||Array.from(name).length>64||/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(name))
      throw Error('Use a plain text name with 1 to 64 characters.');
    const state=current();
    if(!state||state.phase!=='ready')throw Error('Wait until the design is ready to save a theme.');
    if(state.themes.length>=24&&!state.themes.some(theme=>theme.name===name))throw Error('All 24 theme slots are in use.');
    if(!await persist(name))throw Error('Could not verify this theme. Reload to check the saved version.');
  }
  const frame=view.history[view.index]!;
  return {value:frame.value,logoId:frame.logoId,change,setLogo,undo:()=>move(-1),redo:()=>move(1),
    canUndo:view.phase==='ready'&&view.index>0,canRedo:view.phase==='ready'&&view.index+1<view.history.length,
    dirty:frame.encoded!==view.baseline.encoded,loading:view.phase==='loading',saving:view.phase==='saving',
    error:view.error,saved:view.saved,save:()=>persist(),discard,themes:view.themes,saveTheme,reload};
}
