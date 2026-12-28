import {JourneyCalendar,dateBounds,dateAttributes,validReturnDate,type CalendarDesign} from './journey-calendar';
import {Fragment,useRef,useState} from 'react';
import {InquiryFields} from './InquiryFields';
import {journeyScreens,journeyVisible,type JourneyDisplay,type Answers} from '@lumin/workflow';

const explanations:Record<string,string>={
  availability:'Dates and times require a fresh availability check.',
  resource:'Only units returned by the availability check can be selected.',
  quote:'The booking server calculates the price for the current selection.',
  hold:'The selection needs a valid, unexpired reservation hold.',
  review:'Review the current quote and customer details before payment.',
  payment:'Payment requires a verified quote and hold. An uncertain payment must be checked before retrying.',
  confirmation:'Confirmation requires a committed booking from Booking Lumin.',
};

// Both owner preview and the published staging reader exercise the very same
// conditional form. This surface never generates slots, quotes or receipts.
export function JourneySurface({contract,versionId,showProgress=false,calendar='native'}:{calendar?:CalendarDesign;contract:JourneyDisplay;versionId?:string;showProgress?:boolean}){
  const [screen,selectScreen]=useState(0);
  const heading=useRef<HTMLParagraphElement>(null);
  const [answers,setAnswers]=useState<Answers>(()=>Object.fromEntries(
    contract.steps.filter(s=>s.required&&s.inputType==='select'&&s.choices.length===1&&
      ['package','category','pickup_location','location'].includes(s.kind)).map(s=>[s.id,s.choices[0]!.id])));
  if(contract.inquiryOnly)return <div className="journey-surface" data-testid="journey-surface" data-version={versionId}>
    <h2>{contract.serviceName}</h2>
    <p>Quote request preview · Sending is disabled.</p>
    <InquiryFields currency={contract.currency} preview/>
  </div>;
  const clock={website:{contract},now:new Date().toISOString()};
  const update=(id:string,value:Answers[string])=>setAnswers(previous=>{
    const next={...previous,[id]:value};
    if (id==='pickup_date' && next.return_date && !validReturnDate(clock,value,next.return_date)) {
      delete next.return_date;
      delete next.return_time;
    }
    for(const s of contract.steps)if(!journeyVisible(s,next))delete next[s.id];
    return next;
  });
  const visible=contract.steps.filter(s=>journeyVisible(s,answers));
  const {arrangement}=contract;
  const screens=arrangement?journeyScreens(visible,arrangement):[visible];
  const index=Math.min(screen,screens.length-1);
  const current=screens[index]??[];
  const variable=contract.steps.some(s=>s.condition);
  function navigate(to:number){
    selectScreen(to);
    heading.current?.focus();
  }
  const fallback=visible.some(s=>s.inputType==='date')?null:dateBounds(clock,false,undefined);
  const fields=showProgress&&!arrangement?visible.filter(s=>s.required&&s.inputType!=='none'&&(s.inputType!=='select'||s.choices.length)).map(s=>s.id):[];
  if (showProgress && !arrangement && fallback) fields.push('date');
  const filled=fields.filter(id=>{
    const value=answers[id];
    return Array.isArray(value)?value.length>0:String(value??'').trim().length>0;
  }).length;
  const date=fallback&&<section data-field="date">
      <h3>Choose a date</h3>
      <input aria-label="Date" type="date" value={String(answers.date??'')} required
        {...dateAttributes(fallback)} onChange={e=>update('date',e.target.value)}/>
      {calendar!=='native'&&<JourneyCalendar design={calendar} label="Date"
        value={String(answers.date??'')} bounds={fallback} choose={value=>update('date',value)}/>}
      <small>Required</small>
    </section>;
  return <div className="journey-surface" data-testid="journey-surface" data-version={versionId}>
    <h2>{contract.serviceName}</h2>
    <p>{contract.timezone??'Device time'} · {contract.currency} · {contract.periodMinutes?
      contract.minPeriods+'–'+contract.maxPeriods+' rental periods':contract.durationMinutes+' min'}</p>
    <p>Test form · Use fictional details. No booking, payment or submission is made here.</p>
    {fields.length>0&&<label className="journey-progress">
      {filled} of {fields.length} required preview fields filled
      <progress value={filled} max={fields.length}/>
    </label>}
    {screens.length>1&&<p ref={heading} tabIndex={-1} aria-live="polite">Screen {index+1}{!variable&&' of '+screens.length}</p>}
    {!arrangement&&date}
    {current.map(s=>{
      if(arrangement&&s.kind==='service'&&s.inputType==='none'&&s.label===contract.serviceName)return null;
      const v=answers[s.id],selected=Array.isArray(v)?v:[];
      const label=s.kind==='guests'&&s.label==='Guests'?'Guest count':s.label;
      const bounds=s.inputType==='date'?dateBounds(clock,s.kind==='return_date',answers.pickup_date):null;
      return <Fragment key={s.id}>{arrangement&&s.kind==='availability'&&date}<section data-field={s.id}>
        <h3>{s.label}</h3>
        {s.kind==='mobile_address'&&contract.serviceArea&&<p>Service area · {contract.serviceArea}</p>}
        {s.inputType==='select'&&s.choices.length>0&&
          <select aria-label={label} required={s.required} value={String(v??'')} onChange={e=>update(s.id,e.target.value)}>
            <option value="">Choose an option</option>
            {s.choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>}
        {s.inputType==='multi'&&<div role="group" aria-label={label}>
          {s.choices.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.id)}
            onChange={e=>update(s.id,e.target.checked?[...selected,c.id]:selected.filter(x=>x!==c.id))}/>{c.label}</label>)}
        </div>}
        {!['none','multi','select'].includes(s.inputType)&&
          <input aria-label={label} autoComplete="off" type={s.inputType==='address'?'text':s.inputType==='phone'?'tel':s.inputType}
            {...(bounds?dateAttributes(bounds):{min:s.min??undefined,max:s.max??undefined})} maxLength={200} required={s.required} value={String(v??'')}
            onChange={e=>update(s.id,s.inputType==='number'&&e.target.value!==''?e.target.valueAsNumber:e.target.value)}/>}
        {bounds&&calendar!=='native'&&<JourneyCalendar design={calendar} bounds={bounds} label={label}
          value={String(v??'')} choose={iso=>update(s.id,iso)}/>}
        {explanations[s.kind]?<p>{explanations[s.kind]}</p>:
          s.inputType!=='none'&&<small>{s.required?'Required':'Optional'}{s.max!==null?' · Up to '+s.max:''}</small>}
      </section></Fragment>;
    })}
    {screens.length>1&&<div className="journey-screen-actions">
      {index>0&&<button type="button" onClick={()=>navigate(index-1)}>Previous screen</button>}
      {index<screens.length-1&&<button type="button" onClick={()=>navigate(index+1)}>Next screen</button>}
    </div>}
  </div>;
}
