import {useState} from 'react';
import {journeyVisible,type JourneyContract,type Answers} from '@lumin/workflow';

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
export function JourneySurface({contract,versionId,showProgress=false}:{contract:JourneyContract;versionId?:string;showProgress?:boolean}){
  const [answers,setAnswers]=useState<Answers>(()=>Object.fromEntries(
    contract.steps.filter(s=>s.required&&s.inputType==='select'&&s.choices.length===1&&
      ['package','category','pickup_location','location'].includes(s.kind)).map(s=>[s.id,s.choices[0]!.id])));
  const update=(id:string,value:Answers[string])=>setAnswers(previous=>{
    const next={...previous,[id]:value};
    for(const s of contract.steps)if(!journeyVisible(s,next))delete next[s.id];
    return next;
  });
  const visible=contract.steps.filter(s=>journeyVisible(s,answers));
  const fields=showProgress?visible.filter(s=>s.required&&s.inputType!=='none'&&(s.inputType!=='select'||s.choices.length)):[];
  const filled=fields.filter(s=>{
    const value=answers[s.id];
    return Array.isArray(value)?value.length>0:String(value??'').trim().length>0;
  }).length;
  return <div className="journey-surface" data-testid="journey-surface" data-version={versionId}>
    <h2>{contract.serviceName}</h2>
    <p>{contract.timezone} · {contract.currency} · {contract.periodMinutes?
      contract.minPeriods+'–'+contract.maxPeriods+' rental periods':contract.durationMinutes+' min'}</p>
    <p>Test form · Use fictional details. No booking, payment or submission is made here.</p>
    {fields.length>0&&<label className="journey-progress">
      {filled} of {fields.length} required preview fields filled
      <progress value={filled} max={fields.length}/>
    </label>}
    {visible.map(s=>{
      const v=answers[s.id],selected=Array.isArray(v)?v:[];
      const label=s.kind==='guests'?'Guest count':s.label;
      return <section key={s.id} data-field={s.id}>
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
            min={s.min??undefined} max={s.max??undefined} maxLength={200} required={s.required} value={String(v??'')}
            onChange={e=>update(s.id,s.inputType==='number'&&e.target.value!==''?e.target.valueAsNumber:e.target.value)}/>}
        {explanations[s.kind]?<p>{explanations[s.kind]}</p>:
          s.inputType!=='none'&&<small>{s.required?'Required':'Optional'}{s.max!==null?' · Up to '+s.max:''}</small>}
      </section>;
    })}
  </div>;
}
