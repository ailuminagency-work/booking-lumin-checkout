import {useEffect,useRef,useState} from 'react';
import {JourneyCalendar} from '@lumin/flow-ui/src/journey-calendar';
import {basicAppearance,JourneyAppearance,JourneyPhotos,installationAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import '@lumin/flow-ui/src/journey-photos.css';
import '@lumin/flow-ui/src/journey-calendar.css';
import './journey-appearance.css';

type Photo=JourneyAppearance['photos'][number];
const types=['image/jpeg','image/webp','image/png'];
const designs=[['native','Date field','Compact picker'],['month','Month','Full calendar'],['strip','Week','Seven days']] as const;
const fileError='Choose a valid JPG, PNG or WebP photo up to 8 MB.';
export async function preparePhoto(file:File):Promise<Photo>{
  if(!types.includes(file.type)||!file.size||file.size>8*1024*1024)throw Error(fileError);
  const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const signature=String.fromCharCode(...head);
  const type=signature.startsWith('\xff\xd8\xff')?'image/jpeg':
    signature.startsWith('\x89PNG\r\n\x1a\n')?'image/png':
    signature.startsWith('RIFF')&&signature.slice(8,12)==='WEBP'?'image/webp':null;
  if(type!==file.type)throw Error(fileError);
  const bitmap=await createImageBitmap(file).catch(()=>{throw Error(fileError);});
  try{
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>40000000)throw Error('Use a photo under 40 megapixels.');
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('Your browser could not resize this photo.');
    for(const size of [1440,1080,820,600]){
      const factor=Math.min(1,size/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*factor));
      canvas.height=Math.max(1,Math.round(bitmap.height*factor));
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let src=canvas.toDataURL('image/webp',.83);
      if(!src.startsWith('data:image/webp;'))src=canvas.toDataURL('image/jpeg',.8);
      if(src.length<=310000&&/^data:image\/(webp|jpeg);base64,/.test(src))return {src,alt:''};
    }
    throw Error('Try a smaller photo.');
  }finally{bitmap.close();}
}


// Same bounded, presentation-only payload as the embedded widget. No merchant,
// workflow, customer or installation identifiers travel with a design.
const designLimit=1_300_000;
const invalidDesign='Choose a valid design JSON with a calendar and up to four distinct, readable photos. Your current design was kept.';
export async function readJourneyDesign(file:File):Promise<JourneyAppearance>{
  if(!/\.json$/i.test(file.name)||!file.size||file.size>designLimit)
    throw Error('Choose a design JSON file up to 1.3 MB.');
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    const decoded=JourneyAppearance.parse(JSON.parse(text));
    // JSON.parse normally accepts repeated object keys, keeping only the last.
    // After strict shape validation every non-string colon must belong to one
    // of the two root keys or the two keys of an image.
    let inString=false,keys=0;
    for(let i=0;i<text.length;i++){
      if(inString&&text[i]==='\\')i++;
      else if(text[i]==='"')inString=!inString;
      else if(!inString&&text[i]===':')keys++;
    }
    if(keys!==2+decoded.photos.length*2)throw Error(invalidDesign);
    if(new Set(decoded.photos.map(p=>p.src)).size!==decoded.photos.length)throw Error(invalidDesign);
    const photos:Photo[]=[];
    for(const {src,alt} of decoded.photos){
      // Reject noncanonical encoding. Never fetch a URL or put imported bytes
      // directly in the DOM. Decode pixels and reencode via the upload path.
      const data=src.slice(src.indexOf(',')+1);
      const binary=atob(data);
      if(btoa(binary)!==data)throw Error(invalidDesign);
      const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
      const type=src.startsWith('data:image/webp;')?'image/webp':'image/jpeg';
      const photo=await preparePhoto(new File([bytes],'design-photo',{type}));
      if(photos.some(p=>p.src===photo.src))throw Error(invalidDesign);
      photos.push({...photo,alt});
    }
    return JourneyAppearance.parse({calendar:decoded.calendar,photos});
  }catch{throw Error(invalidDesign);}
}
// Never store customer answers, credentials or booking state with public design assets.
function designTransaction<T>(write:boolean,run:(store:IDBObjectStore)=>()=>T):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const request=indexedDB.open('lumin-website-design',1);
    let blocked=false;
    request.onupgradeneeded=()=>request.result.createObjectStore('designs');
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{blocked=true;reject(new Error('Design storage unavailable.'));};
    request.onsuccess=()=>{
      const db=request.result;
      // A blocked open can succeed later. Never run an abandoned write.
      if(blocked){db.close();return;}
      try{
        const tx=db.transaction('designs',write?'readwrite':'readonly');
        tx.onabort=()=>{db.close();reject(tx.error);};
        const finish=run(tx.objectStore('designs'));
        tx.oncomplete=()=>{
          db.close();
          try{resolve(finish());}catch(error){reject(error);}
        };
      }catch(err){db.close();reject(err);}
    };
  });
}
function designStore(key:string,value?:JourneyAppearance){
  return designTransaction(!!value,store=>{
    if(value)store.put(value,key);
    const read=store.get(key);
    return ()=>JourneyAppearance.parse(read.result??basicAppearance);
  });
}

// This is the same per-business, per-service browser design used by Journey.
// A catalog read is scoped to the service IDs returned by the current inventory.
export function readServiceCovers(tenantId:string,ids:string[]):Promise<Map<string,Photo>>{
  return designTransaction(false,store=>{
    const covers=new Map<string,Photo>();
    for(const id of ids){
      const read=store.get(tenantId+'/'+id);
      read.onsuccess=()=>{
        const design=JourneyAppearance.safeParse(read.result);
        const cover=design.success?design.data.photos[0]:undefined;
        if(cover)covers.set(id,cover);
      };
    }
    return ()=>covers;
  });
}

// Run the merge and its readback in a single transaction. A retry must never
// duplicate a cover, discard another tab's pictures or reset its calendar.
export function saveServiceCover(tenantId:string,serviceId:string,cover:Photo):Promise<void>{
  const key=tenantId+'/'+serviceId;
  return designTransaction<void>(true,store=>{
    const before=store.get(key);
    let verified=false;
    before.onsuccess=()=>{
      try{
        const current=JourneyAppearance.parse(before.result??basicAppearance);
        const previous=current.photos.find(photo=>photo.src===cover.src);
        const photos=[previous??cover,...current.photos.filter(photo=>photo.src!==cover.src)];
        // A full or invalid gallery must never be silently truncated.
        const merged=JourneyAppearance.parse({...current,photos});
        store.put(merged,key);
        const after=store.get(key);
        after.onsuccess=()=>{
          const stored=JourneyAppearance.safeParse(after.result);
          verified=stored.success&&JSON.stringify(stored.data)===JSON.stringify(merged);
          if(!verified)store.transaction.abort();
        };
      }catch{store.transaction.abort();}
    };
    return ()=>{if(!verified)throw Error('The cover could not be verified.');};
  });
}

export function useJourneyAppearance(key:string){
  const [appearance,set]=useState<JourneyAppearance>(basicAppearance);
  const [ready,loaded]=useState(false);
  const [pendingDraft,edit]=useState<JourneyAppearance>();
  const [busy,lock]=useState(false);
  const draft=pendingDraft??appearance;
  const changed=draft!==appearance;
  const pending=busy||changed;
  useEffect(()=>{
    if(!pending)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[pending]);
  const [storageError,warn]=useState(false);
  useEffect(()=>{
    let active=true;
    designStore(key).then(result=>{if(active)set(result);})
      .catch(()=>{if(active)warn(true);}).finally(()=>{if(active)loaded(true);});
    return ()=>{active=false;};
  },[key]);
  async function save(value:JourneyAppearance){
    try{const saved=await designStore(key,value);set(saved);warn(false);return true;}
    catch{set(value);warn(true);return false;}
  }
  return {appearance,ready,storageError,save,draft,edit,busy,lock,changed,pending};
}

// In the browser-only editor dates demonstrate the picker, never inventory.
function LocalCustomerView({draft,name}:{draft:JourneyAppearance;name:string}){
  const [date,pick]=useState('');
  const now=new Date();
  const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000;
  const min=new Date(today*86400000).toISOString().slice(0,10);
  return <aside className="appearance-customer adapted-journey journey-design-preview" aria-label="Customer design preview">
    <div className="appearance-caption"><strong>Customer preview</strong><span>Local only</span></div>
    <JourneyPhotos appearance={draft} name={name}/>
    <div className="journey-surface">
      <label>Choose a date<input type="date" value={date} min={min} max={new Date((today+3650)*86400000).toISOString().slice(0,10)} onChange={e=>pick(e.target.value)} /></label>
      {draft.calendar!=='native'&&<JourneyCalendar previewOnly design={draft.calendar} label="Preview date" value={date}
        bounds={{min:today,max:today+3650,today,step:1}} choose={pick}/>}
    </div>
    <p>Try a date to see how selection works. This preview does not check availability or reserve a time.</p>
  </aside>;
}

export function AppearanceEditor({model,name,demo=false}:{model:ReturnType<typeof useJourneyAppearance>; name:string;demo?:boolean}){
  const {appearance,ready,storageError,save,draft,edit,busy,lock,changed}=model;
  const [error,fail]=useState('');
  const [feedback,report]=useState('');
  const photos=draft.photos;
  function update(next:JourneyAppearance){edit(next===appearance?undefined:next);report('');fail('');}
  async function add(files:File[]){
    if(!files.length||busy)return;
    fail('');report('');
    if(photos.length+files.length>4)return fail('Choose up to four photos in total.');
    lock(true);
    try{
      const next=photos.slice();
      for(const file of files){
        const photo=await preparePhoto(file);
        if(next.some(p=>p.src===photo.src))throw Error('That photo is already included.');
        next.push(photo);
      }
      update({...draft,photos:next});
    }catch(e){fail(e instanceof Error?e.message:fileError);}
    finally{lock(false);}
  }
  async function importDesign(file?:File){
    if(!file||!ready||busy||changed)return;
    fail('');report('');lock(true);
    try{
      const next=await readJourneyDesign(file);
      update(next);
      report('Design imported for review. Choose Apply design to keep it or Undo changes to restore your previous design.');
    }catch(error){fail(error instanceof Error?error.message:invalidDesign);}
    finally{lock(false);}
  }
  function downloadDesign(){
    if(!ready||busy||changed)return;
    fail('');report('');
    try{
      const file=new Blob([installationAppearance(appearance)],{type:'application/json'});
      const url=URL.createObjectURL(file);
      const link=document.createElement('a');
      try{
        link.href=url;
        link.download='booking-lumin-design.json';
        document.body.append(link);
        link.click();
        report('Design file prepared. Use Import design JSON in the other editor.');
      }finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}
    }catch{fail('Unable to prepare the design file. Check your browser download settings and retry.');}
  }
  async function apply(){
    if(busy||!changed)return;
    lock(true);fail('');
    const saved=await save(draft);
    edit(undefined);
    report(demo?(saved?'Design saved in this browser for the local demo.':'Applied in this tab only.'):
      saved?'Design saved on this device. Copy the updated installation code to your website.':
      'Applied in this tab only. Copy the updated code before leaving.');
    lock(false);
  }
  return <details className="journey-look jc-panel" open={demo||undefined}>
    <summary>Photos &amp; calendar <span>{photos.length} / 4 photos · {designs.find(d=>d[0]===draft.calendar)?.[1]}{changed?' · Unsaved':''}</span></summary>
    <div className={demo?'appearance-studio':undefined}>
    <fieldset disabled={!ready||busy}>
      <legend>Customer calendar</legend>
      <div className="appearance-choices">{designs.map(([key,title,caption])=>
        <button key={key} type="button" onClick={()=>update({...draft,calendar:key})} aria-pressed={draft.calendar===key}>
          <strong>{title}</strong><small>{caption}</small>
        </button>)}</div>
      <p>{demo?'Choose a layout to try it in the customer preview.':<>Choose a style for {name}. Dates are checked against your business schedule when a customer requests availability.</>}</p>
      <div className="appearance-media">
        <div>
          <strong>Experience photos</strong>
          <p>Up to four JPG, PNG or WebP files, 8 MB each. The first photo is the cover. Use public photos only.</p>
          <label className="appearance-picker">Add photos
            <input type="file" aria-label="Add photos" multiple accept="image/jpeg,image/png,image/webp"
              disabled={photos.length===4} onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void add(files);}}/>
          </label>
        </div>
        {!demo&&!!photos.length&&<JourneyPhotos name={name} appearance={draft}/>}
      </div>
      {photos.map((photo,i)=><div className="appearance-row" key={photo.src.slice(-90)+i}>
        <img alt="" src={photo.src}/>
        <label>Photo {i+1} description<input maxLength={160} placeholder={name} value={photo.alt}
          onChange={e=>update({...draft,photos:photos.map((p,j)=>i===j?{...p,alt:e.target.value}:p)})}/></label>
        {i>0&&<button type="button" onClick={()=>update({...draft,photos:[photo,...photos.filter((_,j)=>j!==i)]})}
          aria-label={'Make photo '+(i+1)+' the cover'}>Make cover</button>}
        <button type="button" aria-label={'Remove photo '+(i+1)} onClick={()=>update({...draft,photos:photos.filter((_,j)=>i!==j)})}>Remove</button>
      </div>)}
      <p>{demo?'Apply design saves photos and the calendar style in this browser only. The date selection is temporary.':
        'Saved in this browser for this offering. Your photos are resized and embedded in the website code. They are not uploaded to a shared media library. Replace the code after a design change.'}</p>
      <div className="appearance-buttons">
        <button type="button" disabled={!changed} className="journey-primary" onClick={()=>void apply()}>Apply design</button>
        <button type="button" disabled={!changed} onClick={()=>update(appearance)}>Undo changes</button>
        <button type="button" disabled={draft.calendar==='native'&&!photos.length} onClick={()=>update(basicAppearance)}>Reset design</button>
      </div>
      <div>
        <strong>Transfer design</strong>
        <p>Move your applied calendar layout and public photos between editors. This file excludes booking steps, dates and business settings.</p>
        <div className="appearance-buttons">
          <button type="button" disabled={changed} onClick={downloadDesign}>Download design JSON</button>
          <label className="appearance-picker">Import design JSON
            <input type="file" aria-label="Import design JSON" accept=".json,application/json" disabled={changed}
              onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void importDesign(file);}}/>
          </label>
        </div>
        <p>{changed?'Apply or undo your edits to transfer a design.':'Up to 1.3 MB. Review imported photos before applying them.'}</p>
      </div>
    </fieldset>
    {demo&&<LocalCustomerView draft={draft} name={name}/>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {storageError&&<p>This browser could not access design storage. Changes only last in this tab.</p>}
    <p role="status">{busy?'Preparing your design…':feedback||(changed?(demo?'Apply or undo your changes before leaving.':'Apply or undo your changes before leaving this screen or copying the website code.'):'')}</p>
  </details>;
}

export function FramerAppearance({appearance}:{appearance:JourneyAppearance}){
  const [message,report]=useState('');
  const field=useRef<HTMLTextAreaElement>(null);
  async function copy(){
    const target=field.current;
    if(!target)return;
    try{await navigator.clipboard.writeText(target.value);report('Design copied.');}
    catch{target.focus();target.select();report('Use Copy on the selected design.');}
  }
  return <details className="journey-look"><summary>Framer component design</summary>
    <p>In the Booking Lumin component, set Site ID and paste this value into Design JSON. Use one component per booking form.</p>
    <textarea aria-label="Framer design JSON" readOnly rows={3} value={installationAppearance(appearance)} onFocus={e=>e.currentTarget.select()}/>
    <button type="button" onClick={()=>void copy()}>Copy Framer design</button>
    <span role="status">{message}</span>
  </details>;
}
