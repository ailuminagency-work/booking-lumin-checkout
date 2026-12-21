import {useEffect,useRef,useState} from 'react';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';

type Asset={id:string;mimeType:string;bytes:number;altText:string|null};
type Props={client:Pick<RuntimeClient['settings'],'media'|'mediaContent'|'saveMedia'>;tenantId:string;role?:string};

const messages={
  invalid:'Choose a PNG, JPEG, or WebP image under 1.5 MB.',
  forbidden:'Only a current business owner can manage media.',
  session:'Your session expired. Sign in again to review media.',
  unsupported:'Connected media is unavailable for this business.',
  dependency:'Media could not be loaded. Try again.',
  unknown:'The media change could not be verified. Reload and check the library.',
  stale:'The media library changed. Reload and try again.',
};

export function OwnerMediaPage({client,tenantId,role}:Props){
  const [assets,setAssets]=useState<Asset[]>([]);
  const [previews,setPreviews]=useState<Record<string,string>>({});
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const loadSeq=useRef(0);
  async function load(){
    const seq=++loadSeq.current;
    const library=await client.media(tenantId);
    const next:Record<string,string>={};
    for(const asset of library.assets){
      const content=await client.mediaContent(tenantId,asset.id);
      next[asset.id]=`data:${content.mimeType};base64,${content.contentBase64}`;
    }
    if(seq!==loadSeq.current)return;
    setAssets(library.assets);
    setPreviews(next);
  }
  useEffect(()=>{
    let cancelled=false;
    setBusy(true);
    load().catch(e=>{if(!cancelled)setError(messages[e instanceof SettingsError?e.kind:'dependency']);})
      .finally(()=>{if(!cancelled)setBusy(false);});
    return()=>{cancelled=true;loadSeq.current+=1;};
  },[client,tenantId]);
  if(role!=='BUSINESS_OWNER')return <p role="alert">{messages.forbidden}</p>;
  async function onFile(file:File|undefined,replaceId?:string){
    if(!file||busy)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>1_500_000){setError(messages.invalid);return;}
    setBusy(true);setError('');
    try{
      const contentBase64=await fileToBase64(file);
      await client.saveMedia(tenantId,replaceId
        ?{action:'replace',assetId:replaceId,mimeType:file.type,contentBase64}
        :{action:'upload',mimeType:file.type,altText:file.name.slice(0,200),contentBase64});
      await load();
    }catch(e){setError(messages[e instanceof SettingsError?e.kind:'unknown']);}
    finally{setBusy(false);}
  }
  async function onDelete(assetId:string){
    if(busy)return;
    setBusy(true);setError('');
    try{
      await client.saveMedia(tenantId,{action:'delete',assetId});
      await load();
    }catch(e){setError(messages[e instanceof SettingsError?e.kind:'unknown']);}
    finally{setBusy(false);}
  }
  return <section>
    <h1>Media library</h1>
    <p>Images stay on this business. No hosted bucket is used.</p>
    {error&&<p role="alert">{error}</p>}
    <label>Upload image<input aria-label="Upload image" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>void onFile(e.target.files?.[0])}/></label>
    {busy&&<p role="status">Loading media…</p>}
    {!busy&&assets.length===0&&<p role="status">No images yet.</p>}
    <ul>{assets.map(asset=><li key={asset.id}>
      {previews[asset.id]?<img src={previews[asset.id]} alt={asset.altText??'Uploaded image'} width={160}/>:null}
      <p>{asset.altText??asset.mimeType} · {asset.bytes} bytes</p>
      <label>Replace<input aria-label={`Replace ${asset.altText??asset.id}`} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>void onFile(e.target.files?.[0],asset.id)}/></label>
      <button type="button" disabled={busy} onClick={()=>void onDelete(asset.id)}>Delete</button>
    </li>)}</ul>
  </section>;
}

function fileToBase64(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new SettingsError('invalid'));
    reader.onload=()=>{
      const result=String(reader.result??'');
      const comma=result.indexOf(',');
      resolve(comma>=0?result.slice(comma+1):result);
    };
    reader.readAsDataURL(file);
  });
}
