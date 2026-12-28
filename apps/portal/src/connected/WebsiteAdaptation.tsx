import {useEffect,useRef,useState} from 'react';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {SiteProfile,SiteVariant,WebsiteOrigin,siteContrast,type OwnerJourney,type JourneyVersion,type WebsiteWorkspace} from '@lumin/workflow';
import {AppearanceEditor,FramerAppearance,type useJourneyAppearance} from './JourneyAppearanceEditor';
import {installationAppearance,type JourneyAppearance,basicAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import {AdaptedJourney} from '@lumin/flow-ui';
import {decodeAppearance} from '@lumin/flow-ui/src/v5-codec';
import '@lumin/flow-ui/src/adapted-journey.css';
import './website-adaptation.css';

const initial:SiteProfile={
  origin:'',platform:'generic',headingFont:'Arial',bodyFont:'Arial',
  primary:'#203451',secondary:'#152340',surface:'#ffffff',text:'#171921',
  radius:16,spacing:16,button:'rounded',input:'outlined',card:'flat',motion:'none',
  mobile:390,tablet:768,desktop:1280,componentRefs:[],
};
const errors={
  invalid:'Review the style fields and website origin.',
  session:'Your session expired. Sign in again.',
  forbidden:'Only the business owner can manage this website.',
  stale:'This configuration changed. Reload the website and review the published form.',
  unsupported:'This operation is unavailable for this installation.',
  dependency:'Website settings are unavailable. Check your connection and retry.',
  unknown:'Save could not be verified. Check the current profile before trying again.',
};
type Props={design?:ReturnType<typeof useJourneyAppearance>;client:RuntimeClient['settings'];journey:OwnerJourney;version:JourneyVersion;close:()=>void;reload:()=>void};
const proposed='Review the proposed style before saving.';
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

// Project only fields the existing website runtime understands. A V5 design is
// private to the business. Neither its serialized token nor its private logo
// reference belongs in an installation, and photos stay scoped to the offering.
function websiteStyle(encoded:string):Partial<SiteProfile>|undefined{
  const style=decodeAppearance(encoded)?.value;
  if(!style)return;
  const font=style.font==='System Sans'?'system-ui':style.font;
  return {
    primary:style.accent,headingFont:font,bodyFont:font,radius:style.radius,
    button:style.buttonRadius===0?'solid':style.buttonRadius*2>=style.buttonHeight?'pill':'rounded',
    ...(style.fieldStyle==='underline'?{}:{input:style.fieldStyle}),
    card:style.shadow?'raised':'flat',motion:style.motion==='none'?'none':'subtle',
  };
}

function snippet(checkout:string,siteId:string,mode:'preview'|'test-booking'='preview',design:JourneyAppearance=basicAppearance){
  const options=design.photos.length||design.calendar!=='native' ? ','+installationAppearance(design):'';
  const entry=mode==='test-booking'?'mountBooking':'mount';
  const unavailable=mode==='test-booking'?'Staging reservations unavailable. Refresh to retry. No reservation was made.':
    'Preview unavailable. Refresh to retry. No reservation was made.';
  return [
    '<div id="journey-'+siteId+'">'+(mode==='test-booking'?'Loading staging test booking…':'Loading booking preview…')+'</div>',
    '<script type="module">',
    'const host = document.getElementById("journey-'+siteId+'");',
    'try {',
    '  const {'+entry+'} = await Promise.race([',
    '    import("'+checkout+'/journey-embed.js"),',
    '    new Promise((_,reject) => setTimeout(reject,12000))',
    '  ]);',
    '  '+entry+'(host,"'+siteId+'"'+options+');',
    '} catch { host.textContent = "'+unavailable+'"; }',
    '</script>',
  ].join('\n');
}

function InstallationCode({value,test=false}:{value:string;test?:boolean}){
  const field=useRef<HTMLTextAreaElement>(null);
  const [feedback,report]=useState('');
  const [copying,setCopying]=useState(false);
  useEffect(()=>report(''),[value]);
  function download(){
    const url=URL.createObjectURL(new Blob([value],{type:'text/html;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=test?'lumin-test-booking.html':'lumin-preview.html';
    document.body.append(link);
    link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    report('HTML prepared. Install this block on the approved website.');
  }
  async function copy(){
    const target=field.current;
    if(!target||copying)return;
    setCopying(true);report('');
    try{
      await navigator.clipboard.writeText(value);
      if(target.isConnected&&target.value===value)report(test?'Test booking code copied.':'Preview code copied.');
    }catch{
      if(target.isConnected&&target.value===value){
        target.focus();target.select();
        report('Clipboard access is unavailable. Use Copy on the selected code.');
      }
    }finally{setCopying(false);}
  }
  return <div className="site-code">
    <label>{test?'Test booking installation code':'Installation code'}<textarea ref={field} readOnly rows={7}
      value={value} onFocus={e=>e.target.select()}/></label>
    <div className="site-code-actions">
      <button type="button" disabled={copying} onClick={()=>void copy()}>{test?'Copy test booking code':'Copy preview code'}</button>
      <button type="button" onClick={download}>{test?'Download test booking HTML':'Download preview HTML'}</button>
      <span role="status">{feedback}</span>
    </div>
  </div>;
}

export function WebsiteAdaptation({client,journey,version,close,reload,design}:Props){
  const appearance=design?.appearance??basicAppearance;
  const pendingDesign=design?.pending??false;
  const {tenantId,serviceId,checkoutOrigin,installationId}=journey;
  const [current,setCurrent]=useState<WebsiteWorkspace>();
  const [draft,setDraft]=useState(initial);
  const [busy,setBusy]=useState('Loading website…');
  const [error,fail]=useState('');
  const [message,notify]=useState('');
  const [locked,lock]=useState(false);
  const [drift,setDrift]=useState(false);
  const [variant,show]=useState<SiteVariant>('READY');
  const [width,resize]=useState<'mobile'|'tablet'|'desktop'>('desktop');
  const notice=useRef<HTMLDivElement>(null);
  const pending=useRef(false);
  const site=current?.installation;
  const valid=SiteProfile.safeParse(draft);
  const dirty=!same(draft,current?.profile??initial);
  const installed=site&&site.origin===current?.profile?.origin&&site.versionId===version.versionId&&
    site.installationId===installationId&&current?.health!=='BROKEN'&&current?.health!=='UPDATE_REQUIRED';
  const urlOK=WebsiteOrigin.safeParse(draft.origin).success;

  const testBookingAvailable=installed&&current?.testBookingAvailable===true&&current.health==='HEALTHY'&&!journey.publishedIssues.length;
  const canInstall=!!installationId&&!!current?.profile&&!dirty&&!installed&&
    !journey.publishedIssues.length&&current.health!=='BROKEN';
  function apply(next:WebsiteWorkspace,fresh?:OwnerJourney){
    const changed=!!fresh&&(fresh.activeVersionId!==version.versionId||fresh.installationId!==installationId||
      fresh.checkoutOrigin!==checkoutOrigin||!same(fresh.publishedIssues,journey.publishedIssues));
    setCurrent(next);setDraft(next.profile??initial);lock(changed);setDrift(changed);
    if(changed)fail(errors.stale);
    return !changed;
  }
  useEffect(()=>{
    let live=true;
    client.website(tenantId,serviceId).then(async next=>{
      const fresh=await client.journey(tenantId,serviceId);
      if(live)apply(next,fresh);
    }).catch(e=>{
      if(live)fail(errors[e instanceof SettingsError?e.kind:'dependency']);
    }).finally(()=>{if(live)setBusy('');});
    return ()=>{live=false;};
  },[client,tenantId,serviceId,journey]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    function warn(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,busy]);
  function edit(fields:Partial<SiteProfile>){
    setDraft({...draft,...fields});notify('');fail('');
  }
  function exportStyle(){
    if(!valid.success||valid.data.platform!=='framer'||locked||pending.current)return;
    const {origin:_origin,...presentation}=valid.data;
    const blob=new Blob([JSON.stringify(presentation,null,2)+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download='booking-lumin-framer-style.json';
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    notify('Framer style prepared for download. The website origin is excluded.');
  }
  async function execute(action:'save'|'install'|'analyze'|'import'|'refresh'|'bookingStyle',file?:File){
    if(pending.current||!current||locked)return;
    pending.current=true;fail('');notify('');
    setBusy(({save:'Verifying saved style…',install:'Verifying installation…',analyze:'Analyzing website…',
      import:'Reading style…',refresh:'Checking status…',bookingStyle:'Reading the saved Booking Form style…'})[action]);
    try{
      if(action==='bookingStyle'){
        const encoded=await client.savedBookingAppearance(tenantId);
        if(encoded===null){fail('Save a design in Booking Form first. Your website style is unchanged.');return;}
        const proposal=websiteStyle(encoded);
        if(!proposal)throw new Error();
        edit(proposal);
        notify('Review the proposed color, fonts, corners, supported field style, shadow and motion. Save style to apply them. Photos and calendar stay with this offering.');
        return;
      }
      if(action==='refresh'){
        const next=await client.website(tenantId,serviceId);
        if(apply(next,await client.journey(tenantId,serviceId)))notify('Status refreshed.');
        return;
      }
      if(action==='analyze'){
        const proposal=await client.discoverStyle(tenantId,serviceId,draft.origin);
        edit(proposal);notify(proposed);return;
      }
      if(action==='import'){
        if(!file||file.size>16384)throw new Error();
        const data=JSON.parse(await file.text());
        if(!data||data.platform!=='framer'||'origin' in data)throw new Error();
        const checked=SiteProfile.parse({...data,origin:draft.origin});
        setDraft(checked);notify(proposed);return;
      }
      const base={revision:current.revision,serviceId,idempotencyKey:crypto.randomUUID()};
      if(action==='save'&&dirty&&valid.success){
        apply(await client.changeWebsite(tenantId,{...base,action,profile:valid.data}));
        notify('Style saved.');
      }else if(action==='install'&&canInstall&&installationId){
        const result=await client.changeWebsite(tenantId,{...base,action,versionId:version.versionId,installationId});
        if(!same(result.profile,current.profile))throw new SettingsError('unknown');
        apply(result);notify('Preview installed. Add the code to the approved website to verify a load.');
      }
    }catch(e){
      const kind=e instanceof SettingsError?e.kind:'dependency';
      if(action==='bookingStyle')fail('Could not verify the saved Booking Form style. Your website style is unchanged.');
      else if(action==='import')fail('Choose a valid Framer style JSON file with presentation fields only.');
      else if(action==='analyze'&&!['forbidden','session'].includes(kind))
        fail('No usable website styles were found. Enter them manually or try again.');
      else{
        fail(errors[kind]);
        if(kind!=='invalid')lock(true);
      }
    }finally{
      pending.current=false;setBusy('');requestAnimationFrame(()=>notice.current?.focus());
    }
  }
  const warning=!urlOK?'Enter an HTTPS website origin without a path or trailing slash.':
    siteContrast(draft.text,draft.surface)<4.5?'Increase text contrast against the surface.':
    siteContrast(draft.primary,draft.surface)<3?'Increase primary color contrast against the surface.':
    !(draft.mobile<draft.tablet&&draft.tablet<draft.desktop)?'Use increasing widths from mobile to desktop.':
    'Check font names, colors, spacing and breakpoint ranges.';
  return <section aria-label="Website adaptation" className="site-config">
    <header className="catalog-heading"><div><h2>Website &amp; installation</h2>
      <p>Published preview · {version.contract.serviceName}</p></div>
      <button disabled={!!busy||(!locked&&(dirty||pendingDesign))} onClick={close}>Back to journey</button>
    </header>
    <div className="journey-notice" tabIndex={-1} ref={notice}>
      {(busy||message)&&<p role="status">{busy||message}</p>}
      {error&&<p role="alert">{error}</p>}
      {!busy&&(!current||locked)&&<button onClick={reload}>Reload website</button>}
    </div>
    {current&&<>
      <div className="journey-summary">
        <strong>Preview health · {drift?'UPDATE_REQUIRED':locked?'UNKNOWN':current.health}</strong>
        {!locked&&current.health==='UPDATE_REQUIRED'&&canInstall&&<p role="status">
          This website needs a new installation. Choose <strong>Install preview</strong>, then replace the old code or Framer site ID.
          Open the website and choose <strong>Refresh status</strong> here to verify the new preview.
          Test bookings require authorization for the new site ID.
        </p>}
        {dirty&&<p>Health applies to the saved style. Changes below are unsaved.</p>}
        <p>Revision {current.revision} · Health reflects a verified server request in the 15 minutes before the last check.
          Open the site to check its appearance. The preview itself does not book or collect payment.</p>
        {!locked&&current.issues.map(issue=><p key={issue}>{issue}</p>)}
        <button disabled={!!busy||dirty||locked||pendingDesign} onClick={()=>void execute('refresh')}>Refresh status</button>
      </div>
      {design&&!locked&&<AppearanceEditor model={design} name={version.contract.serviceName}/>}
      <fieldset disabled={!!busy||locked||pendingDesign} className="journey-controls">
        <div className="journey-row">
          <label>Website origin<input type="url" placeholder="https://example.com" value={draft.origin}
            onChange={e=>edit({origin:e.target.value})}/></label>
          <label>Platform<select value={draft.platform} onChange={e=>edit({platform:e.target.value==='framer'?'framer':'generic',componentRefs:[]})}>
            <option value="generic">Website</option><option value="framer">Framer</option>
          </select></label>
          {typeof client.savedBookingAppearance==='function'&&
            <button type="button" onClick={()=>void execute('bookingStyle')}>Use saved Booking Form style</button>}
          {draft.platform==='generic'?<button disabled={!urlOK} onClick={()=>void execute('analyze')}>Analyze website</button>:
            <><label>Import Framer style<input type="file" accept=".json" disabled={!urlOK} onChange={e=>{
              const file=e.target.files?.[0];e.target.value='';if(file)void execute('import',file);
            }}/></label>
            <button type="button" disabled={!valid.success} onClick={exportStyle}>Export Framer style</button></>}
        </div>
        <p className="catalog-result">{draft.platform==='generic'?'Public page styles are approximations. Review the proposed values.':
          'Import a Framer style JSON file up to 16 KB, or edit the fields and export a reusable style. Native layers stay in Framer.'}
          {' '}Fonts must be available on the host site.</p>
        {draft.componentRefs.length>0&&<p className="catalog-result">{draft.componentRefs.join(' · ')}</p>}
        <div className="journey-row">
          {([['headingFont','Heading font'],['bodyFont','Body font']] as const).map(([key,label])=>
            <label key={key}>{label}<input value={draft[key]} maxLength={64} onChange={e=>edit({[key]:e.target.value})}/></label>)}
        </div>
        <div className="journey-row">
          {([['primary','Primary color'],['secondary','Secondary color'],['surface','Surface color'],['text','Text color']] as const).map(([key,label])=>
            <label key={key}>{label}<input value={draft[key]} maxLength={7} onChange={e=>edit({[key]:e.target.value})}/></label>)}
        </div>
        <div className="journey-row">
          {([['button','Button',['solid','rounded','pill']],['input','Input',['outlined','filled']],['card','Card',['flat','raised']],
            ['motion','Motion',['none','subtle']]] as const).map(([key,label,options])=>
            <label key={key}>{label}<select value={draft[key]} onChange={e=>edit({[key]:e.target.value})}>
              {options.map(o=><option value={o} key={o}>{o}</option>)}</select></label>)}
        </div>
        <div className="journey-row">
          {([['radius','Card radius',0,48],['spacing','Spacing',8,32],['mobile','Mobile width',320,600],
            ['tablet','Tablet width',600,1100],['desktop','Desktop width',960,2400]] as const).map(([key,label,min,max])=>
            <label key={key}>{label}<input aria-label={label} type="number" min={min} max={max} value={Number.isFinite(draft[key])?draft[key]:''}
              onChange={e=>edit({[key]:e.target.valueAsNumber})}/><small>{min}–{max} px</small></label>)}
        </div>
        {dirty&&!valid.success&&<p role="alert" className="catalog-result">{warning}</p>}
        <div className="catalog-tools journey-tools">
          <button className="journey-primary" disabled={!dirty||!valid.success} onClick={()=>void execute('save')}>Save style</button>
          <button disabled={!dirty} onClick={()=>{apply(current);fail('');notify('');}}>Discard style changes</button>
          {!installed&&<button disabled={!canInstall} onClick={()=>void execute('install')}>Install preview</button>}
        </div>
        {installed&&site&&!dirty&&!locked&&!pendingDesign&&(!design||design.ready)&&<div className="journey-summary">
          <h3>Inline preview</h3>
          <p>Allow {site.origin} on the Checkout host. Paste this block once where the form belongs. For Framer, use the site ID in the preview component.</p>
          <p>Site ID · {site.siteId}<br/>Version · {site.versionId}</p>
          <InstallationCode key={site.siteId} value={snippet(checkoutOrigin,site.siteId,'preview',appearance)}/>
          {draft.platform==='framer'&&<FramerAppearance appearance={appearance}/>}
          {testBookingAvailable?<section className="site-test-entry" aria-label="Staging test booking">
            <h3>Staging test booking</h3>
            <p className="site-test-warning">Authorized for this exact site. This code runs the existing staging booking flow with a simulated payment provider.
              Use fictional details only. It creates test reservation records; it does not collect real money.</p>
            <p>Replace the preview block with this test block on the approved site. Do not place both blocks on the same page.
              In Framer, use the same site ID with the test booking option.</p>
            <InstallationCode key={site.siteId} test value={snippet(checkoutOrigin,site.siteId,'test-booking',appearance)}/>
          </section>:<p className="site-test-status">Test booking code is unavailable. The existing server must authorize this installation and verify a recent preview load.</p>}
        </div>}
        <div className="catalog-tools journey-tools">
          <label>Customer state<select value={variant} onChange={e=>show(SiteVariant.parse(e.target.value))}>
            {SiteVariant.options.map(s=><option value={s} key={s}>{s.replaceAll('_',' ')}</option>)}
          </select></label>
          {(['mobile','tablet','desktop'] as const).map(size=><button aria-pressed={size===width} key={size}
            onClick={()=>resize(size)}>{size[0]!.toUpperCase()+size.slice(1)}</button>)}
        </div>
      </fieldset>
      {valid.success&&!locked&&<div className="site-frame" style={{width:valid.data[width]}}>
        <AdaptedJourney appearance={design?.draft??appearance} contract={version.contract} versionId={version.versionId} profile={valid.data} variant={variant}/>
      </div>}
    </>}
  </section>;
}
