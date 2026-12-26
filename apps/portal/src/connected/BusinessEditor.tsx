import {useRef,useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {BusinessTypeLabels, OperatingLocationType, SaveOperatingSettings, type OperatingSettings} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';

type EditorProps={client:RuntimeClient['settings'];initial:OperatingSettings;section:'business'|'locations'|'defaults';onIdentityVerified?:()=>void};
type Location=OperatingSettings['locations'][number];
const locationRoles:Record<OperatingLocationType,string>={
  shop:'Shop',pickup:'Pickup location',office:'Business address',departure:'Departure point',other:'Other',
};

function Details({entries}:{entries:Record<string,string|undefined>}){
  return <dl className="settings-facts">{Object.entries(entries).map(([key,value])=>
    <div key={key}><dt>{key}</dt><dd>{value||'Not set'}</dd></div>)}</dl>;
}

export function WebsiteSummary({business:s}:{business:OperatingSettings}){
  return <>
    <Details entries={{'Website':s.websiteUrl,'Setup source':s.setupSource==='website'?'Website review':s.setupSource==='manual'?'Manual entry':undefined,
      'Original source':s.setupWebsiteUrl}}/>
    <p>These are saved addresses. Domain verification and installation status have not been checked here.</p>
    <div className="settings-actions">
      <Link to="/settings/business">Manage business information</Link>
      <Link to="/embed">Open booking form</Link>
    </div>
  </>;
}

const validation:Record<string,string>={
  name:'Enter a name.',phone:'Use a phone number with a country code and 8–15 digits, starting with +.',
  email:'Enter a valid business email or leave it blank.',websiteUrl:'Use a public HTTPS address without parameters, or leave it blank.',
  locale:'Enter a supported language tag, such as en-US, or leave it blank.',timezone:'Enter a valid IANA timezone, such as America/Aruba.',
  address:'Enter a location address.',leadTimeMinutes:'Enter 0 to 10,080 minutes.',horizonDays:'Enter 1 to 30 days.',
  slotIntervalMinutes:'Choose a slot interval.',defaults:'Minimum notice must be shorter than the booking horizon.',
};
function errorCopy(error:unknown){
  if(error instanceof SettingsError)switch(error.kind){
    case 'stale':return 'These settings changed. Reload the latest version before editing again.';
    case 'forbidden':case 'session':return 'Owner access could not be verified. Sign in again with the business owner account.';
    case 'invalid':return 'The server rejected these settings. Check the values and current timezone restrictions.';
    case 'unknown':return 'Save could not be verified. Check the latest settings before submitting again.';
  }
  return 'Settings could not be verified. Try reading them again.';
}

export function BusinessEditor({client,initial,section,onIdentityVerified}:EditorProps){
  const [business,setBusiness]=useState(initial);
  const [edit,setEdit]=useState<Location|'new'|'identity'|'defaults'|null>(null);
  const [busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[warning,setWarning]=useState('');
  const [locked,setLocked]=useState(false);
  const [zone,setZone]=useState(initial.timezone);
  const flight=useRef(false);
  const location=typeof edit==='object'?edit:null;
  function open(next:typeof edit){
    if(flight.current)return;
    setZone(business.timezone);setEdit(next);setWarning('');setNotice('');
  }
  async function perform(body?:SaveOperatingSettings){
    if(flight.current)return;
    flight.current=true;
    setBusy(body?'Saving and verifying…':'Reading current settings…');setWarning('');setNotice('');
    try{
      const current=body?await client.save(business.tenantId,body):await client.read(business.tenantId);
      if(body?.action==='location'&&!body.location.id&&(
        current.locations.length!==business.locations.length+1||
        business.locations.some(l=>l.id===current.lastLocationId)))throw new SettingsError('unknown');
      setBusiness(current);setEdit(null);setLocked(false);
      if(section==='business')onIdentityVerified?.();
      setNotice(body?'Saved and verified.':'Current settings loaded.');
    }catch(error){
      setLocked(!(error instanceof SettingsError&&error.kind==='invalid'));
      setWarning(errorCopy(error));
    }finally{flight.current=false;setBusy('');}
  }
  function save(input:unknown,form?:HTMLFormElement){
    if(locked||flight.current)return;
    const request=SaveOperatingSettings.safeParse(input);
    if(!request.success){
      const key=String(request.error.issues[0]?.path.at(-1));
      setWarning(validation[key]??'Check the highlighted settings and try again.');
      const node=form?.elements.namedItem(key);
      if(node instanceof HTMLElement)node.focus();
      return;
    }
    void perform(request.data);
  }
  function base(){return {revision:business.revision,idempotencyKey:crypto.randomUUID()};}
  const zoneChanged=zone!==business.timezone;
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget,fields=new FormData(form);
    const get=(key:string)=>String(fields.get(key)??'').trim();
    const number=(key:string)=>get(key)?Number(get(key)):NaN;
    if(edit==='identity'){
      if(zoneChanged&&!fields.has('acknowledgeTimezone')){
        setWarning('Confirm the impact of changing your timezone.');
        form.querySelector<HTMLInputElement>('[name=acknowledgeTimezone]')?.focus();return;
      }
      save({...base(),action:'identity',name:get('name'),phone:get('phone'),email:get('email'),timezone:zone,
        locale:get('locale'),websiteUrl:get('websiteUrl'),acknowledgeTimezone:zoneChanged},form);
    }else if(edit==='defaults'){
      save({...base(),action:'defaults',defaults:{leadTimeMinutes:number('leadTimeMinutes'),horizonDays:number('horizonDays'),
        slotIntervalMinutes:number('slotIntervalMinutes')}},form);
    }else if(edit){
      save({...base(),action:'location',location:{id:location?.id??null,name:get('name'),address:get('address'),
        type:get('type'),active:location?.active??true}},form);
    }
  }
  const s=business;
  return <>
    {section==='business'&&<>
      <Details entries={{'Business type':s.businessType?BusinessTypeLabels[s.businessType]:undefined,'Business status':'Active',
        'Currency':s.currency}}/>
      <p>Currency is fixed. Existing prices and transactions keep their original currency.</p>
    </>}
    {section==='locations'&&<p>Active locations are available for setup. Adding a location does not open it for bookings.</p>}
    {section==='defaults'&&<p>Starting preferences for new schedules. Existing availability and bookings stay unchanged.</p>}
    {warning&&<div role="alert">{warning}</div>}
    {locked?<button className="btn btn-secondary" disabled={!!busy} onClick={()=>void perform()}>Reload settings</button>:
    edit?<form noValidate onSubmit={submit} onChange={()=>setWarning('')}>
      <fieldset disabled={!!busy}>
        <legend>{edit==='identity'?'Edit business':edit==='defaults'?'Edit defaults':location?'Edit location':'Add location'}</legend>
        <div className="settings-fields">
          {edit==='identity'?<>
            <label>Business name<input name="name" required autoFocus autoComplete="organization" maxLength={200} defaultValue={s.name}/></label>
            <label>Business phone<input name="phone" required type="tel" autoComplete="tel" maxLength={40} defaultValue={s.phone} aria-describedby="business-phone-info"/></label>
            <label>Business email<input name="email" type="email" autoComplete="email" maxLength={254} defaultValue={s.email}/></label>
            <label>Website<input name="websiteUrl" type="url" maxLength={2048} defaultValue={s.websiteUrl}/></label>
            <label>Locale<input name="locale" maxLength={35} defaultValue={s.locale} placeholder="en-US"/></label>
            <label>Timezone<input name="timezone" required list="business-zones" value={zone} readOnly={s.timezoneLocked}
              maxLength={100} onChange={event=>setZone(event.target.value)}/></label>
            <datalist id="business-zones">{['UTC',...Intl.supportedValuesOf?.('timeZone')??[]].map(value=><option key={value} value={value}/>)}</datalist>
          </>:edit==='defaults'?<>
            <label>Lead time (minutes)<input name="leadTimeMinutes" type="number" required autoFocus min="0" max="10080" defaultValue={s.defaults?.leadTimeMinutes}/></label>
            <label>Booking horizon (days)<input name="horizonDays" type="number" required min="1" max="30" defaultValue={s.defaults?.horizonDays}/></label>
            <label>Slot interval (minutes)<select name="slotIntervalMinutes" required defaultValue={s.defaults?.slotIntervalMinutes??''}>
              <option value="" disabled>Select interval</option>{[15,30,60].map(n=><option key={n} value={n}>{n}</option>)}
            </select></label>
          </>:<>
            <label>Location name<input name="name" required autoFocus maxLength={120} defaultValue={location?.name}/></label>
            <label>Address<input name="address" required maxLength={300} defaultValue={location?.address}/></label>
            <label>Location role<select name="type" defaultValue={location?.type??'office'}>
              {OperatingLocationType.options.map(type=><option key={type} value={type}>{locationRoles[type]}</option>)}
            </select></label>
          </>}
        </div>
        {edit==='identity'&&<>
          <p id="business-phone-info">Include + and your country code. Email, website and locale are optional.</p>
          {s.timezoneLocked?<p>The timezone is locked to protect your existing operating data.</p>:zoneChanged&&<>
            <p>Changing timezone affects local calendar times, future availability rules, reminders and reporting days. Stored UTC times stay unchanged.</p>
            <label key={zone} className="settings-check"><input type="checkbox" name="acknowledgeTimezone"/>Confirm timezone change to {zone}</label>
          </>}
        </>}
        <div className="settings-actions">
          <button className="btn btn-primary" type="submit">{edit==='identity'?'Save changes':edit==='defaults'?'Save defaults':'Save location'}</button>
          <button className="btn btn-secondary" type="button" onClick={()=>open(null)}>Cancel</button>
        </div>
      </fieldset>
    </form>:
    section==='business'?<>
      <Details entries={{'Business name':s.name,'Business phone':s.phone,'Business email':s.email,'Timezone':s.timezone,'Locale':s.locale,'Website':s.websiteUrl}}/>
      <button className="btn btn-primary" onClick={()=>open('identity')}>Edit business</button>
    </>:section==='defaults'?<>
      {s.defaults?<Details entries={{'Lead time':s.defaults.leadTimeMinutes+' minutes','Booking horizon':s.defaults.horizonDays+' days',
        'Slot interval':s.defaults.slotIntervalMinutes+' minutes'}}/>:<p>No booking defaults saved yet.</p>}
      <button className="btn btn-primary" onClick={()=>open('defaults')}>Edit defaults</button>
    </>:<>
      <button className="btn btn-primary" disabled={!!busy} onClick={()=>open('new')}>Add location</button>
      {!s.locations.length&&<p>No locations saved yet.</p>}
      {s.locations.map(row=><article className="settings-record" key={row.id}>
        <h2>{row.name}</h2><p>{row.address||'Address missing'}</p><small>{locationRoles[row.type]} · {row.active?'Active':'Inactive'}</small>
        <div className="settings-actions">
          <button className="btn btn-secondary" disabled={!!busy} onClick={()=>open(row)}>Edit location</button>
          <button className="btn btn-secondary" disabled={!!busy||!row.address} onClick={()=>save({...base(),action:'location',
            location:{...row,active:!row.active}})}>{row.active?'Deactivate':'Activate'}</button>
        </div>
        {!row.address&&<p>Add an address before changing the location status.</p>}
      </article>)}
    </>}
    <div role="status">{busy||notice}</div>
  </>;
}
