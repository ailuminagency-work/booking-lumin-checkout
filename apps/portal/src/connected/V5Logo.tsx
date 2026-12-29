import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {safeImage} from '../pages/MediaAssets';
import {validateLibrary} from './OwnerMediaPage';
import './v5-inspector.css';

type Logo={id:string;name:string;src:string};
type Props={
  client:RuntimeClient;
  tenantId:string;
  id?:string;
  open:boolean;
  onSelect:(id?:string)=>void;
  close:()=>void;
  onResolve:(logo?:Logo)=>void;
};
type Images={logos:Logo[];unavailable:number};
type Result={client:RuntimeClient;scope:string;error?:string;images?:Images};

async function readImages(client:RuntimeClient,tenantId:string,current:()=>boolean,selected?:string):Promise<Images>{
  const library=await client.settings.media(tenantId);
  validateLibrary(library,tenantId);
  const logos:Logo[]=[];
  let unavailable=0;
  for(const [index,item] of library.assets.entries()){
    if(!current())break;
    if(selected&&selected!==item.id)continue;
    try{
      const content=await client.settings.mediaContent(tenantId,item.id);
      if(!current())break;
      if(content.tenantId!==tenantId||content.assetId!==item.id)throw new SettingsError('forbidden');
      const {mimeType,contentBase64}=content;
      if(mimeType!==item.mimeType||!safeImage(mimeType,contentBase64))throw new Error();
      const raw=atob(contentBase64);
      if(raw.length!==item.bytes||btoa(raw)!==contentBase64)throw new Error();
      if(typeof createImageBitmap==='function'){
        const bitmap=await createImageBitmap(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:mimeType}));
        bitmap.close();
      }
      logos.push({id:item.id,name:item.altText?.trim()||'Image '+(index+1),src:'data:'+mimeType+';base64,'+contentBase64});
    }catch(error){
      if(error instanceof SettingsError&&['session','forbidden'].includes(error.kind))throw error;
      unavailable++;
    }
  }
  return {logos,unavailable};
}

// This component lives inside the authorized owner media boundary. The workspace
// owns the asset reference. Private image bytes live only in this browser view.
export function V5Logo({client,tenantId,id,onSelect,open,close,onResolve}:Props){
  const [refresh,reload]=useState(0);
  const [result,set]=useState<Result>();
  const [picked,choose]=useState(id);
  const resolver=useRef(onResolve);
  resolver.current=onResolve;
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const auth=client.authContextRevision();
  const scope=JSON.stringify([tenantId,auth,id,open,refresh]);
  const current=result?.scope===scope&&result.client===client?result:undefined;
  useLayoutEffect(()=>{
    choose(id);
    set(undefined);
    resolver.current(undefined);
    if(!open&&!id)return;
    let active=true;
    const live=()=>active&&auth===client.authContextRevision();
    void readImages(client,tenantId,live,open?undefined:id).then(images=>{
      if(!live())return;
      set({client,scope,images});
      resolver.current(images.logos.find(item=>item.id===id));
    },error=>{
      if(!live())return;
      const restricted=error instanceof SettingsError&&['forbidden','session'].includes(error.kind);
      set({client,scope,error:restricted?'Your access changed. Sign in again to view business images.':
        'The media library could not be verified. Reload to try again.'});
    });
    return ()=>{active=false;};
  },[scope,client,tenantId,auth,id,open]);
  useEffect(()=>{
    const node=dialog.current;
    if(!node||!open)return;
    if(node.showModal)node.showModal();else node.setAttribute('open','');
    return ()=>node.close?.();
  },[open]);
  if(!open)return null;
  const logos=current?.images?.logos??[];
  const selected=logos.find(item=>item.id===picked);
  const canChoose=!!selected&&auth===client.authContextRevision();
  return <dialog className="vi-dialog vi-logo" ref={dialog} aria-labelledby={title}
    onCancel={event=>{event.preventDefault();close();}}>
    <h2 id={title}>Choose business logo</h2>
    <p>Choose a private image from your media library. The logo appears in your owner preview only. Public links, themes and embeds exclude it.</p>
    {!current&&<p role="status">Checking your business images…</p>}
    {current?.error&&<p role="alert">{current.error}</p>}
    {current?.images&&<>
      {!!current.images.unavailable&&<p role="status">Some images could not be verified and are unavailable.</p>}
      {!logos.length&&<p>No usable images found. Upload a PNG, JPEG or WebP in the media library, then reload.</p>}
      <div className="vi-logo-grid" role="group" aria-label="Business images">
        {logos.map(logo=><button key={logo.id} type="button" aria-pressed={picked===logo.id} onClick={()=>choose(logo.id)}>
          <img src={logo.src} alt=""/><span>{logo.name}</span>
        </button>)}
        <Link to="/media" target="_blank" rel="noopener noreferrer">
          <span aria-hidden="true">↑</span>Upload in Media<span className="vi-new">Opens a new tab</span>
        </Link>
      </div>
    </>}
    <div className="vi-logo-actions">
      {current&&<button type="button" onClick={()=>reload(n=>n+1)}>Reload library</button>}
      {id&&<button type="button" onClick={()=>{onSelect(undefined);close();}}>Remove logo</button>}
      <button type="button" onClick={close}>Cancel</button>
      <button type="button" className="vi-primary" disabled={!canChoose} onClick={()=>{
        if(selected&&auth===client.authContextRevision()){onSelect(selected.id);close();}
      }}>Use selected logo</button>
    </div>
  </dialog>;
}
