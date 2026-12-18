import {useEffect,useRef,useState} from 'react';
import {
  BusinessType,BusinessTypeLabels,OwnerSetupWebsite,OwnerSetupDocument,
  normalizedSetupZone,ownerSetupCapabilities,ownerSetupErrors,ownerSetupFactLabels,ownerSetupQuestions,
  type BusinessProfile,type OwnerSetupFact,type OwnerSetupState,type OwnerSetupRequest,
} from '@lumin/contracts';
import {OwnerSetupError,type createRuntimeClient} from '@lumin/runtime-client';
import {getBusinessTemplateDefaults} from '@lumin/templates';
import './owner-setup.css';

type Doc=OwnerSetupDocument;
type Step=Doc['step'];
type FactKey=OwnerSetupFact['key'];
type Props={
  client:ReturnType<typeof createRuntimeClient>;
  open:(profile:BusinessProfile)=>Promise<void>;
  signOut:()=>void;
};
const steps:Step[]=['source','type','facts','questions','review'];
const headings:Record<Step,string>={
  source:'Set up your business',type:'Choose your business type',facts:'Review business information',
  questions:'Operating details',review:'Review your business',
};
const blank:Doc={source:'manual',step:'source',websiteUrl:'',name:'',businessType:null,slug:'',timezone:'',currency:'',facts:[],answers:{}};
const infoKeys:FactKey[]=['location','contact','offerings','pricing','language','design'];
const labels={confirmed:'Owner confirmed',rejected:'Rejected',ambiguous:'Ambiguous',proposed:'Proposed'};
const zones=typeof Intl.supportedValuesOf==='function'?Intl.supportedValuesOf('timeZone'):[];
function withFact(d:Doc,key:FactKey,value:string,status:OwnerSetupFact['status']):Doc{
  const facts=d.facts.filter(f=>f.key!==key);
  if(value)facts.push({key,value,status});
  return {...d,facts,...(key==='name'?{name:status==='confirmed'?value:''}:{})};
}
function normalize(d:Doc):Doc{
  const entered=d.timezone.trim();
  const timezone=normalizedSetupZone(entered);
  return {...d,name:d.name.trim(),slug:d.slug.trim(),timezone,currency:d.currency.trim().toUpperCase(),
    facts:d.facts.map(f=>({...f,value:f.value.trim()})).filter(f=>f.value),
    answers:Object.fromEntries(Object.entries(d.answers).map(([k,v])=>[k,v.trim()]))};
}
function capabilityList(type:BusinessType){
  return <ul className="setup-chips" aria-label="Capabilities">{ownerSetupCapabilities(type).map(c=>
    <li key={c}>{c.replaceAll('_',' ').toLowerCase()}</li>)}</ul>;
}

function Summary({doc:d}:{doc:Doc}){
  const type=d.businessType!;
  return <>
    <dl className="setup-summary">
      <dt>Business</dt><dd>{d.name}</dd>
      <dt>Business slug</dt><dd>{d.slug}</dd>
      <dt>Business type</dt><dd>{BusinessTypeLabels[type]}</dd>
      <dt>Timezone</dt><dd>{d.timezone}</dd>
      <dt>Currency</dt><dd>{d.currency}</dd>
      <dt>Website source</dt><dd>{d.websiteUrl||'Manual setup'}</dd>
      {infoKeys.map(key=>{
        const fact=d.facts.find(f=>f.key===key);
        return <div key={key}><dt>{ownerSetupFactLabels[key]}</dt><dd>
          {fact?.status==='confirmed'?fact.value:fact?.status==='rejected'?'Rejected · optional':'Missing · optional'}
        </dd></div>;
      })}
      {ownerSetupQuestions(type,d.answers).map(q=><div key={q.key}><dt>{q.label}</dt>
        <dd>{q.key==='ageRule'&&!d.answers[q.key]?'Rental checkout disabled':d.answers[q.key]}</dd></div>)}
    </dl>
    <h2>Capabilities</h2>{capabilityList(type)}
    <p>Creating the business locks its type. Offerings and prices are setup notes only. No rates, schedules or payments go live.</p>
  </>;
}

export function OwnerSetup({client,open,signOut}:Props){
  const [state,setState]=useState<OwnerSetupState|null>(null);
  const [doc,setDoc]=useState<Doc>(blank);
  const [url,setUrl]=useState(''),[website,setWebsite]=useState(false);
  const [pending,setPending]=useState('Loading your setup…'),[notice,setNotice]=useState('');
  const [errors,setErrors]=useState<string[]>([]);
  const [blocked,setBlocked]=useState(false);
  const [attempt,setAttempt]=useState<OwnerSetupRequest|null>(null);
  const heading=useRef<HTMLHeadingElement>(null),alert=useRef<HTMLDivElement>(null);
  const working=useRef(false),epoch=useRef(0);
  const step=doc.step;
  const type=doc.businessType;
  const profile=state?.profile;
  const fact=(key:FactKey)=>doc.facts.find(f=>f.key===key);
  function accept(saved:OwnerSetupState){
    setState(saved);setDoc(saved.document??blank);setUrl(saved.document?.websiteUrl??'');
    setWebsite(false);setBlocked(false);setAttempt(null);
  }
  async function run(label:string,task:()=>Promise<void>,request?:OwnerSetupRequest){
    if(working.current)return;
    const at=epoch.current;
    working.current=true;setPending(label);setErrors([]);setNotice('');
    try{await task();}
    catch(error){
      if(at!==epoch.current)return;
      const kind=error instanceof OwnerSetupError?error.kind:'dependency';
      if(kind==='unknown'){
        if(request)setAttempt(request);
        setBlocked(true);
        setErrors(['We couldn’t verify the result. Check your saved setup or retry the same request.']);
      }else if(kind==='stale'){
        setBlocked(true);setAttempt(null);
        setErrors(['This version changed or the business slug is taken. Reload the saved setup. If unchanged, go back and choose a different slug.']);
      }else if(kind==='forbidden'||kind==='session'){
        setBlocked(true);setAttempt(null);setErrors(['This account could not be verified for setup. Sign out and sign in again.']);
      }else if(kind==='invalid')setErrors(['Check the information you entered and try again.']);
      else setErrors([label.startsWith('Analyzing')?'We couldn’t read that website. Check the public URL, try again or configure manually.':
        'We couldn’t verify your setup. Check your connection and try again.']);
    }finally{if(at===epoch.current){working.current=false;setPending('');}}
  }
  function reload(signal?:AbortSignal){
    void run('Loading your setup…',async()=>{
      const saved=await client.ownerSetup.read(signal);
      if(!signal?.aborted)accept(saved);
    });
  }
  useEffect(()=>{
    const controller=new AbortController();
    reload(controller.signal);
    return ()=>{epoch.current++;working.current=false;controller.abort();};
  },[client]);
  useEffect(()=>{if(!pending){if(errors.length)alert.current?.focus();else heading.current?.focus();}},[step,!!profile,!!state,errors.length,website]);
  function save(next:Doc,action:OwnerSetupRequest['action']='save'){
    if(!state||working.current)return;
    const parsed=OwnerSetupDocument.safeParse(normalize(next));
    if(!parsed.success){setErrors(['Check the field lengths and remove invalid characters.']);return;}
    const request={revision:state.revision,document:parsed.data,action};
    submit(request);
  }
  function submit(request:OwnerSetupRequest){
    void run(request.action==='create'?'Creating and verifying your business…':'Saving your setup…',async()=>{
      const saved=await client.ownerSetup.save(request);
      accept(saved);
      if(!saved.profile)setNotice('Draft saved.');
    },request);
  }
  function change(next:Doc){setDoc(next);setNotice('Unsaved changes');setErrors([]);}
  function analyze(){
    const address=OwnerSetupWebsite.safeParse(url.trim());
    if(!address.success){setErrors(['Enter a public HTTPS website URL without credentials, a custom port, query or fragment.']);return;}
    void run('Analyzing your website…',async()=>{
      const result=await client.ownerSetup.discover(address.data);
      const document:Doc={...blank,source:'website',websiteUrl:result.websiteUrl,facts:result.facts,step:'type'};
      const request:OwnerSetupRequest={revision:state!.revision,document,action:'save'};
      try{accept(await client.ownerSetup.save(request));}
      catch(error){if(error instanceof OwnerSetupError&&error.kind==='unknown')setAttempt(request);throw error;}
    });
  }
  function next(){
    if(step==='source'){if(website)analyze();return;}
    const data=normalize(doc);
    if(step==='review'){save(data,'create');return;}
    const problems=ownerSetupErrors(data,step);
    if(problems.length){setErrors(problems);return;}
    save({...data,step:steps[steps.indexOf(step)+1]!});
  }
  function updateAnswer(key:string,value:string){
    const answers={...doc.answers,[key]:value};
    const allowed=ownerSetupQuestions(type!,answers);
    change({...doc,answers:Object.fromEntries(Object.entries(answers).filter(([k])=>allowed.some(q=>q.key===k)))});
  }
  function reviewField(key:FactKey){
    const f=fact(key), label=ownerSetupFactLabels[key];
    const text=key==='name'?doc.name:f?.status==='confirmed'?f.value:'';
    const proposal=f&&(f.status==='proposed'||f.status==='ambiguous');
    return <div className="setup-field" key={key}>
      <div className="setup-label"><label htmlFor={'setup-'+key}>{label}</label>
        <small>{f?labels[f.status]:text?'Owner confirmed':'Missing'}</small></div>
      {proposal&&<div className="setup-proposal">
        <span>{f.value}</span>
        {f.status==='proposed'&&<button type="button" aria-label={'Accept '+label} onClick={()=>save(withFact(doc,key,f.value,'confirmed'))}>Accept</button>}
        <button type="button" aria-label={'Reject '+label} onClick={()=>save(withFact(doc,key,f.value,'rejected'))}>Reject</button>
      </div>}
      <input id={'setup-'+key} maxLength={key==='name'?200:400} value={text}
        placeholder={proposal?'Enter a correction':key==='name'?'Required':'Optional'}
        aria-required={key==='name'} onChange={e=>change(withFact(doc,key,e.target.value,'confirmed'))}/>
      {f?.status==='confirmed'&&doc.source==='website'&&
        <button type="button" className="setup-reject" aria-label={'Reject '+label} onClick={()=>save(withFact(doc,key,f.value,'rejected'))}>Reject</button>}
    </div>;
  }
  const suggestion=fact('type');
  const title=profile?'Business created':website?'Analyze website URL':headings[step];
  return <div className="owner-setup">
    <div className="setup-context">
      <div className="portal-signin-brand">Booking Lumin<span aria-hidden="true">.</span></div>
      <p>Business setup</p>
      <ol>{['Start','Business type','Business information','Operating details','Review'].map((label,i)=>
        <li key={label} aria-current={!profile&&steps[i]===step?'step':undefined}>
          <span>{profile||i<steps.indexOf(step)?'✓':i+1}</span>{label}
        </li>)}</ol>
      <button className="btn btn-secondary" onClick={signOut}>Sign out</button>
    </div>
    <div className="setup-main" aria-busy={!!pending}>
      <p className="setup-progress">{profile?'Setup complete':'Step '+(steps.indexOf(step)+1)+' of 5'} · Staging</p>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      <div role="status">{pending||notice}</div>
      {!!errors.length&&<div role="alert" tabIndex={-1} ref={alert}>{errors.map(e=><p key={e}>{e}</p>)}</div>}
      {(!state||blocked)&&!pending&&<div className="setup-actions">
        <button className="btn btn-primary" onClick={()=>reload()}>{state?'Reload saved setup':'Retry'}</button>
        {attempt&&<button className="btn" onClick={()=>submit(attempt)}>Retry same request</button>}
      </div>}
      {profile&&<><p>{doc.name} is configured for {BusinessTypeLabels[profile.businessType]}. Your owner access and saved profile were verified.</p>
        <p>{getBusinessTemplateDefaults(profile).catalog.plural} · {getBusinessTemplateDefaults(profile).context.resourceLabel}</p>
        <button className="btn btn-primary" disabled={!!pending} onClick={()=>void run('Opening your dashboard…',()=>open(profile))}>Continue to Dashboard</button></>}
      {state&&!profile&&<form noValidate onSubmit={e=>{e.preventDefault();if(!pending&&!blocked)next();}}>
        <fieldset disabled={!!pending||blocked}>
          {step==='source'&&<>
            {website?<label>Website URL<input type="url" value={url} maxLength={2048} autoComplete="url" onChange={e=>setUrl(e.target.value)} placeholder="https://"/></label>:
              <p>Start with your business details. You’ll review everything before creating a workspace.</p>}
            {doc.businessType&&<p>Starting again replaces this saved draft. Choose Resume setup to keep your details.</p>}
            <div className="setup-actions">
              {state.discoveryEnabled&&(!website?<button type="button" className="btn btn-primary" onClick={()=>{setWebsite(true);setErrors([]);}}>Analyze website URL</button>:
                <button type="submit" className="btn btn-primary">Analyze website</button>)}
              <button type="button" className="btn" onClick={()=>save({...blank,step:'type'})}>Configure manually</button>
              {website&&<button type="button" onClick={()=>{setWebsite(false);setErrors([]);}}>Back</button>}
              {(doc.businessType||doc.websiteUrl)&&<button type="button" onClick={()=>save({...doc,step:'type'})}>Resume setup</button>}
            </div>
          </>}
          {step==='type'&&<>
            <p>Choose how this business takes reservations. You can change this choice until you create the business.</p>
            {suggestion&&<div className="setup-proposal"><span>{labels[suggestion.status]} · {suggestion.value}</span>
              {suggestion.status==='proposed'&&BusinessType.safeParse(suggestion.value).success&&
                <button type="button" onClick={()=>save({...withFact(doc,'type',suggestion.value,'confirmed'),businessType:BusinessType.parse(suggestion.value),answers:{}})}>Accept business type</button>}
              {suggestion.status!=='rejected'&&<button type="button" onClick={()=>save({...withFact(doc,'type',suggestion.value,'rejected'),businessType:null,answers:{}})}>Reject business type</button>}
            </div>}
            <label>Business type<select value={type??''} onChange={e=>{
              const selected=BusinessType.safeParse(e.target.value);
              const businessType=selected.success?selected.data:null;
              change({...withFact(doc,'type',businessType??'','confirmed'),businessType,answers:type===businessType?doc.answers:{}});
            }}><option value="">Choose a business type</option>
              {BusinessType.options.map(t=><option key={t} value={t}>{BusinessTypeLabels[t]}</option>)}</select></label>
            {type&&<><h2>Capabilities</h2>{capabilityList(type)}</>}
          </>}
          {step==='facts'&&<>
            <p>Review each suggestion. Edit a value to replace it, or reject it. Only the name, slug, timezone and currency are required.</p>
            <div className="setup-grid">
              {reviewField('name')}
              <label>Business slug<input value={doc.slug} maxLength={100} autoCapitalize="none" placeholder="your-business" aria-describedby="slug-help" onChange={e=>change({...doc,slug:e.target.value})}/></label>
              <label>Timezone<input value={doc.timezone} list="setup-zones" maxLength={100} placeholder="Search by city or region" onChange={e=>change({...doc,timezone:e.target.value})}/></label>
              <datalist id="setup-zones">{['UTC',...zones].map(z=><option key={z} value={z}/>)}</datalist>
              <label>Currency<input value={doc.currency} autoCapitalize="characters" maxLength={3} placeholder="Three-letter code" onChange={e=>change({...doc,currency:e.target.value.toUpperCase()})}/></label>
              {infoKeys.filter(k=>doc.source==='website'||(k!=='design'&&k!=='language')).map(reviewField)}
            </div>
            <p id="slug-help">Your slug identifies the business in links. Use lowercase letters, numbers and hyphens.</p>
            <p>Prices here are reference notes. They won’t change the amounts customers pay.</p>
          </>}
          {step==='questions'&&type&&<>
            <p>{BusinessTypeLabels[type]} · Answer the remaining questions for your operating profile.</p>
            <div className="setup-grid">
              {ownerSetupQuestions(type,doc.answers).map(q=><label key={q.key}>{q.label}
                {q.options?<select value={doc.answers[q.key]??''} onChange={e=>updateAnswer(q.key,e.target.value)}>
                  <option value="">Choose an option</option>{q.options.map(option=><option key={option}>{option}</option>)}</select>:
                  <input value={doc.answers[q.key]??''} maxLength={200} inputMode={q.range?'numeric':'text'}
                    placeholder={q.range?q.range.join(' – '):undefined} onChange={e=>updateAnswer(q.key,e.target.value)}/>}
              </label>)}
            </div>
          </>}
          {step==='review'&&<Summary doc={doc}/>}
          {step!=='source'&&<div className="setup-actions">
            <button type="button" onClick={()=>save({...doc,step:steps[steps.indexOf(step)-1]!})}>Back</button>
            {step!=='review'&&<button type="button" onClick={()=>save(doc)}>Save draft</button>}
            <button type="submit" className="btn btn-primary">{step==='review'?'Create business':'Continue'}</button>
          </div>}
        </fieldset>
      </form>}
    </div>
  </div>;
}
