import {lazy,Suspense,useEffect,useRef,useState,type RefObject} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import type {AssistantPlace} from '@lumin/contracts';
import type {AssistantClient} from '@lumin/runtime-client';
import {PortalIcon} from '../components/icons';
import {assistantDraftKey} from './assistant-draft';
import {assistantPlace} from './assistant-place';
import type {useAssistantAccess} from './useAssistantAccess';
import './assistant-dock.css';

const ConnectedAssistant=lazy(()=>import('./ConnectedAssistant').then(m=>({default:m.ConnectedAssistant})));
const touch=()=>typeof matchMedia==='function'&&matchMedia('(pointer:coarse)').matches;
const isCard=(node:Node):node is Element=>node instanceof Element&&node.matches('.assistant-proposal');

/**
 * Keeps the newest words in sight while an answer is written, but never scrolls past the top of a new card: the owner has to see what
 * they decide about, also when the question field comes back below it. Whoever scrolls up to read is left alone.
 */
function useNewest(box:RefObject<HTMLElement>,active:boolean){
  useEffect(()=>{
    const panel=box.current;
    if(!panel||!active)return;
    let follow=true,first:Element|undefined;
    const toEnd=()=>{
      const top=first?.isConnected?panel.scrollTop+first.getBoundingClientRect().top-panel.getBoundingClientRect().top-(panel.querySelector('.assistant-bar')?.clientHeight??0)-8:Infinity;
      panel.scrollTop=Math.min(panel.scrollHeight,top);
    };
    const scrolled=()=>{follow=panel.scrollHeight-panel.scrollTop-panel.clientHeight<48;};
    const changes=new MutationObserver(records=>{
      const outside=records.filter(({target})=>!(target instanceof Element?target:target.parentElement)?.closest('.assistant-proposal'));
      const added=outside.flatMap(({addedNodes})=>[...addedNodes]);
      // The next question begins below the cards of the last one.
      if(added.some(node=>node instanceof Element&&!!node.querySelector('.assistant-request')))first=undefined;
      if(panel.querySelector('[data-answering]')&&!first?.isConnected)first=added.find(isCard);
      if(follow&&outside.length)toEnd();
    });
    changes.observe(panel,{childList:true,subtree:true,characterData:true});
    panel.addEventListener('scroll',scrolled,{passive:true});
    toEnd();
    return ()=>{changes.disconnect();panel.removeEventListener('scroll',scrolled);};
  },[box,active]);
}

/** A button that is gone after it was pressed takes the focus with it. Then the panel has it, so that Escape and Tab go on from there. */
function useKeptFocus(box:RefObject<HTMLElement>,active:boolean){
  useEffect(()=>{
    const panel=box.current;
    if(!panel||!active)return;
    let last:Element|null=null;
    const inside=(event:FocusEvent)=>{last=event.target as Element;};
    const outside=(event:Event)=>{if(!panel.contains(event.target as Node))last=null;};
    const changes=new MutationObserver(()=>{
      if(!last||last.isConnected||document.activeElement!==document.body)return;
      last=null;
      panel.focus({preventScroll:true});
    });
    changes.observe(panel,{childList:true,subtree:true});
    panel.addEventListener('focusin',inside);
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    return ()=>{changes.disconnect();panel.removeEventListener('focusin',inside);document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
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
  const used=useRef(false),panel=useRef<HTMLDivElement>(null),launcher=useRef<HTMLButtonElement>(null);
  used.current||=page||open;
  useNewest(panel,open&&!page);
  useKeptFocus(panel,open&&!page);
  // Leaving the full page forgets where the owner came from.
  useEffect(()=>{if(!page)keep(undefined);},[page]);
  useEffect(()=>setStale(false),[pathname,search]);
  function change(next:boolean){
    setOpen(next);
    try{if(memory){if(next)sessionStorage.setItem(memory,'1');else sessionStorage.removeItem(memory);}}catch{/* Only this page remembers it. */}
    requestAnimationFrame(()=>{
      const target=next?!touch()&&panel.current?.querySelector('textarea')||panel.current:launcher.current;
      target?.focus({preventScroll:true});
    });
  }
  const here=assistantPlace(pathname,search),waiting=access.data?.waitingProposals??0;
  return <>
    {!page&&!open&&<button ref={launcher} type="button" className="assistant-launcher" aria-haspopup="dialog" onClick={()=>change(true)}
      aria-label={'Open Operator AI'+(waiting?', '+waiting+(waiting===1?' proposal waits':' proposals wait')+' for your decision':'')}>
      <PortalIcon name="sparkles" size={20}/><span>Operator AI</span>{waiting>0&&<b aria-hidden="true">{waiting}</b>}
    </button>}
    {used.current&&<div ref={panel} hidden={!page&&!open} className={page?'assistant-page':'assistant-panel'} tabIndex={-1}
      {...(page?{}:{role:'dialog','aria-label':'Operator AI','data-assistant-panel':touch()?undefined:''})}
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
