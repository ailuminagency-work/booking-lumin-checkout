import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type RefObject} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import type {AssistantPlace} from '@lumin/contracts';
import type {AssistantClient} from '@lumin/runtime-client';
import {PortalIcon} from '../components/icons';
import {assistantDraftKey} from './assistant-draft';
import {assistantPlace,chosenRecord,watchChosen} from './assistant-place';
import type {useAssistantAccess} from './useAssistantAccess';
import './assistant-dock.css';

const ConnectedAssistant=lazy(()=>import('./ConnectedAssistant').then(m=>({default:m.ConnectedAssistant})));
const touch=()=>typeof matchMedia==='function'&&matchMedia('(pointer:coarse)').matches;
const isCard=(node:Node):node is Element=>node instanceof Element&&node.matches('.assistant-proposal');
const inside=(node:Node,part:string)=>!!(node instanceof Element?node:node.parentElement)?.closest(part);

/**
 * Keeps the newest words in sight while an answer is written, but never scrolls past the top of a new card: the owner has to see what
 * they decide about, also when the question field comes back below it. Whoever scrolls up to read is left alone, and nobody is ever moved
 * back up. Beside a page the panel scrolls. On the full page the window does, and only for the conversation: the settings or the notes
 * never move by themselves.
 */
function useNewest(box:RefObject<HTMLElement>,active:boolean,page:boolean){
  useEffect(()=>{
    const panel=box.current,view=page?document.scrollingElement:panel,scrolls=page?window:panel;
    if(!panel||!view||!scrolls||!active)return;
    let follow=true,last=view.scrollTop,first:Element|undefined;
    const toEnd=()=>{
      if(page&&!panel.querySelector<HTMLElement>('.assistant-talk')?.offsetParent)return;
      const covered=(page?0:panel.getBoundingClientRect().top)+(panel.querySelector(page?'nav':'.assistant-bar')?.clientHeight??0)+8;
      const to=first?.isConnected?view.scrollTop+first.getBoundingClientRect().top-covered:Infinity;
      if(to>view.scrollTop)view.scrollTop=Math.min(view.scrollHeight,to);
    };
    // Only going up says that somebody wants to read. The page may have grown since it was moved down.
    const scrolled=()=>{
      const at=view.scrollTop;
      if(view.scrollHeight-at-view.clientHeight<48)follow=true;else if(at<last)follow=false;
      last=at;
    };
    const changes=new MutationObserver(records=>{
      const outside=records.filter(({target,type})=>type!=='attributes'&&!inside(target,'.assistant-proposal'));
      const added=outside.flatMap(({addedNodes})=>[...addedNodes]);
      // Another conversation, this one read again, or back from what waits: begin at the end.
      if(outside.some(({removedNodes})=>[...removedNodes].some(node=>node instanceof Element&&node.matches('article:not(.assistant-proposal)')))||
        records.some(({target,type})=>type==='attributes'&&target instanceof HTMLElement&&!target.hidden&&target.querySelector('.assistant-talk'))){follow=true;first=undefined;}
      // The next question begins below the cards of the last one.
      if(added.some(node=>node instanceof Element&&!!node.querySelector('.assistant-request')))first=undefined;
      if(panel.querySelector('[data-answering]')&&!first?.isConnected)first=added.find(isCard);
      if(follow&&(outside.length||records.some(({type})=>type==='attributes')))toEnd();
    });
    changes.observe(panel,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']});
    scrolls.addEventListener('scroll',scrolled,{passive:true});
    toEnd();
    // The menu of a phone goes to the top of the page it has opened, one frame later.
    const later=page?requestAnimationFrame(()=>requestAnimationFrame(()=>{follow=true;toEnd();})):0;
    return ()=>{cancelAnimationFrame(later);changes.disconnect();scrolls.removeEventListener('scroll',scrolled);};
  },[box,active,page]);
}

/** A button that is gone after it was pressed takes the focus with it. Then the panel has it, so that Escape and Tab go on from there. */
function useKeptFocus(box:RefObject<HTMLElement>,active:boolean){
  useEffect(()=>{
    const panel=box.current;
    if(!panel||!active)return;
    let last:Element|null=null;
    const entered=(event:FocusEvent)=>{last=event.target as Element;};
    const outside=(event:Event)=>{if(!panel.contains(event.target as Node))last=null;};
    const changes=new MutationObserver(()=>{
      if(!last||last.isConnected||document.activeElement!==document.body)return;
      last=null;
      panel.focus({preventScroll:true});
    });
    changes.observe(panel,{childList:true,subtree:true});
    panel.addEventListener('focusin',entered);
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    return ()=>{changes.disconnect();panel.removeEventListener('focusin',entered);document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
  },[box,active]);
}

/**
 * The one assistant of the workspace. It stays mounted while the owner moves
 * through the Portal, so a conversation, an answer that is being written and
 * unsent words are never lost. On /operator it is the page, on every other page
 * a panel beside it. It is loaded when it is opened for the first time.
 */
export function AssistantDock({assistant,tenant,actor,access,reloadPage}:{
  assistant:AssistantClient;tenant:string;actor?:string;access:ReturnType<typeof useAssistantAccess>;
  /** Reads the page again after an approval has changed what it shows. */
  reloadPage:()=>void;
}){
  const {pathname,search}=useLocation(),navigate=useNavigate();
  const page=pathname.replace(/\/+$/,'')==='/operator';
  // The same owner finds it open again after a reload. It goes with the drafts on sign-out.
  const draft=assistantDraftKey(actor,tenant),memory=draft&&draft+':open';
  const [open,setOpen]=useState(()=>{try{return !!memory&&sessionStorage.getItem(memory)==='1';}catch{return false;}});
  const [kept,keep]=useState<AssistantPlace>();
  const [stale,setStale]=useState(false);
  // It opens and closes softly by its own buttons, and never on the way to or from the full page.
  const used=useRef(false),soft=useRef(false),panel=useRef<HTMLDivElement>(null),launcher=useRef<HTMLButtonElement>(null);
  used.current||=page||open;
  soft.current&&=!page;
  useNewest(panel,open||page,page);
  useKeptFocus(panel,open&&!page);
  // Move focus with the toggle. Waiting for the next frame leaves Escape on
  // the body and can take focus back after the owner has moved elsewhere.
  useLayoutEffect(()=>{
    if(page||!soft.current)return;
    const field=open&&!touch()?panel.current?.querySelector<HTMLTextAreaElement>('textarea:enabled'):null;
    (open?field??panel.current:launcher.current)?.focus({preventScroll:true});
  },[open,page]);
  // Leaving the full page forgets where the owner came from.
  useEffect(()=>{if(!page)keep(undefined);},[page]);
  useEffect(()=>setStale(false),[pathname,search]);
  function change(next:boolean){
    soft.current=true;
    setOpen(next);
    try{if(memory){if(next)sessionStorage.setItem(memory,'1');else sessionStorage.removeItem(memory);}}catch{/* Only this page remembers it. */}
  }
  const here=assistantPlace(pathname,search,useSyncExternalStore(watchChosen,chosenRecord)),waiting=access.data?.waitingProposals??0;
  return <>
    {!page&&!open&&<button ref={launcher} type="button" className="assistant-launcher" aria-haspopup="dialog" onClick={()=>change(true)}
      aria-label={'Open Operator AI'+(waiting?', '+waiting+(waiting===1?' proposal waits':' proposals wait')+' for your decision':'')}>
      <PortalIcon name="sparkles" size={20}/><span>Operator AI</span>{waiting>0&&<b aria-hidden="true">{waiting}</b>}
    </button>}
    {used.current&&<div ref={panel} hidden={!page&&!open} className={page?'assistant-page':'assistant-panel'} tabIndex={-1}
      {...(page?{}:{role:'dialog','aria-label':'Operator AI','data-assistant-panel':touch()?undefined:'','data-soft':soft.current?'':undefined})}
      onKeyDown={event=>{if(!page&&event.key==='Escape'&&!event.defaultPrevented){event.stopPropagation();change(false);}}}>
      <Suspense fallback={<p role="status">Opening Operator AI…</p>}>
        <ConnectedAssistant assistant={assistant} tenant={tenant} actor={actor} access={access} compact={!page} place={page?kept:here}
          close={()=>change(false)} expand={()=>{keep(here);navigate('/operator');}} applied={()=>{if(!page)setStale(true);}}
          notice={!page&&stale?<p role="status" className="assistant-stale">The page behind may still show the state before this change.{' '}
            <button type="button" onClick={()=>{setStale(false);reloadPage();}}>Show the change</button> <small>What you have typed there and not saved is lost.</small></p>:null}/>
      </Suspense>
    </div>}
  </>;
}
