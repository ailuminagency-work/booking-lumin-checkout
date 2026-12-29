import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {CustomerDetails, formatMoney} from '@lumin/contracts';
import {JourneyCalendar} from './journey-calendar';
import {type Appearance, appearanceProps} from './v5-appearance';
import './v5-preview.css';

export type PreviewOption = {
  id:string; label:string; price?:number; description?:string; disabled?:boolean; image?:string;
};
type Condition = {id:string; value:string|number; op?:'eq'|'gt'};
export type PreviewQuestion = {
  id:string; label:string;
  type?:'text'|'email'|'tel'|'number'|'select'|'multi'|'radio'|'textarea'|'note'|'file'|'date'|'time';
  required?:boolean; choices?:PreviewOption[]; min?:number; max?:number; when?:Condition;
};
export type PreviewStep = {
  id:string; label:string;
  kind:'service'|'options'|'questions'|'schedule'|'quote'|'review'|'hold'|'payment'|'confirmation'|'request'|'unknown';
  questions?:PreviewQuestion[]; options?:PreviewOption[]; multiple?:boolean; required?:boolean;
  when?:Condition; sample?:boolean; noContact?:boolean; combinedPayment?:boolean; schedule?:boolean; calendarBefore?:string;
};
export type PreviewService = {
  id:string; name:string; description?:string; image?:string; duration?:number;
  price?:number; currency?:string; locations?:{id:string; label:string}[];
  questions?:PreviewQuestion[]; options?:PreviewOption[]; multiple?:boolean; timezone?:string;
};
export type V5PreviewProps = {
  value:Appearance; services:PreviewService[]; serviceId:string; onService:(id:string)=>void;
  steps:PreviewStep[]; index:number; onIndex:(n:number)=>void; testing:boolean;
  onInspect?:(context:string)=>void; variable?:boolean; logo?:string; scenario?:string;
};

type Answer = string|string[];
type AnswerMap = Record<string, Answer>;
type Inspect = V5PreviewProps['onInspect'];
type Field = PreviewQuestion & {key:string};
type Stage = {index:number; step:PreviewStep; fields:Field[]; dateKey:string; timeKey:string};
const contact:PreviewQuestion[] = [
  {id:'name',label:'Full name',type:'text',required:true,max:200},
  {id:'email',label:'Email',type:'email',required:true,max:254},
];
const day = 86400000;
const iso = (d:number) => new Date(d*day).toISOString().slice(0,10);
function localDay(timezone?:string) {
  try {
    const parts = new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const stamp = ['year','month','day'].map(key=>parts.find(p=>p.type===key)!.value).join('-');
    return Date.parse(stamp+'T00:00:00Z')/day;
  } catch {return Math.floor(Date.now()/day);}
}
function displayDate(date:string) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US',{weekday:'long',month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'));
}
function money(price?:number, currency?:string) {
  return price!==undefined && Number.isSafeInteger(price) && currency && /^[A-Z]{3}$/.test(currency)
    ? formatMoney({amount:price,currency}) : '';
}
function matches(condition:Condition|undefined, visible:Map<string,Answer>) {
  if (!condition) return true;
  const value = visible.get(condition.id);
  if (!value?.length) return false;
  if (condition.op==='gt') return Number(value)>Number(condition.value);
  return Array.isArray(value) ? value.includes(String(condition.value)) : value===String(condition.value);
}

function stepFields(step:PreviewStep, service:PreviewService|undefined, hasServiceStep:boolean):PreviewQuestion[] {
  const fields:PreviewQuestion[] = [];
  const composed=hasServiceStep&&!!(service?.locations?.length||service?.questions?.some(q=>q.id==='package'||q.id==='vehicle'));
  const options = step.options ?? (step.kind==='options'||(step.kind==='service'&&composed) ? service?.options : undefined);
  const optionGroup:PreviewQuestion|undefined=options?.length?{
    id:step.id, label:step.kind==='service'?'Add-ons':step.label,
    type:(step.multiple??service?.multiple??true)?'multi':'radio',
    required:step.required, choices:options
  }:undefined;
  const questions = step.questions ?? ((step.kind==='questions'&&!composed)||(step.kind==='service'&&composed)?service?.questions:undefined) ?? [];
  if (optionGroup && !composed) fields.push(optionGroup);
  // A combined request asks the service's own questions before its contact
  // fields. Its question IDs do not replace the separate customer record.
  const requestFields=step.kind==='questions' && !step.questions && !hasServiceStep;
  if (step.kind==='questions' && !step.noContact && !requestFields) {
    fields.push(...contact.filter(c=>!questions.some(q=>q.id===c.id)));
  }
  fields.push(...questions);
  if (requestFields&&!step.noContact) fields.push(...contact);
  if (step.kind==='service' && service?.locations?.length && !questions.some(q=>q.id==='location')) {
    const dependent=fields.findIndex(field=>field.when?.id==='location');
    fields.splice(dependent<0?fields.length:dependent,0,
      {id:'location',label:'Service location',type:'select',required:true,choices:service.locations});
  }
  if (optionGroup && composed) {
    const location=fields.findIndex(field=>field.id==='location');
    fields.splice(location<0?fields.length:location,0,optionGroup);
  }
  return fields;
}

// Resolve from the supplied order on every answer change. A condition can only
// read preceding visible values. Index keys isolate repeated occurrences.
function resolve(steps:PreviewStep[], service:PreviewService|undefined, answers:AnswerMap) {
  const path:Stage[]=[];
  const hasServiceStep=steps.some(step=>!step.sample&&step.kind==='service');
  const visible = new Map<string,Answer>();
  const kept:AnswerMap = {};
  let variable=false;
  function shown(condition?:Condition) {
    if (condition && !visible.get(condition.id)?.length) variable=true;
    return matches(condition,visible);
  }
  steps.forEach((step,index)=>{
    if (step.sample || !shown(step.when)) return;
    const fields:Field[]=[];
    stepFields(step,service,hasServiceStep).forEach((question,i)=>{
      if (!shown(question.when)) return;
      const key=index+'-'+i;
      fields.push({...question,key});
      const value=answers[key];
      if (value!==undefined) {
        kept[key]=value;
        visible.set(question.id,value);
      }
    });
    const dateKey=index+'-date',timeKey=index+'-time';
    if (step.kind==='schedule'||step.schedule) for (const key of [dateKey,timeKey]) {
      if (answers[key]!==undefined) kept[key]=answers[key];
    }
    path.push({step,index,fields,dateKey,timeKey});
  });
  return {path,kept,variable};
}

function issueFor(field:Field, value?:Answer) {
  if (field.type==='note') return '';
  const text = Array.isArray(value)?value.join(''):value?.trim()??'';
  if (!text) {
    if (!field.required) return '';
    if (field.id==='name') return 'Enter your full name.';
    if (field.type==='select'||field.type==='multi'||field.type==='radio') return 'Choose an option to continue.';
    return 'Complete this required field.';
  }
  if (field.type==='email' && !CustomerDetails.shape.email.safeParse(text).success) return 'Enter a valid email address.';
  if (field.type==='tel' && !/^[+()0-9 .-]{7,32}$/.test(text)) return 'Enter a valid phone number.';
  if (field.type==='number' && !Number.isSafeInteger(Number(text))) return 'Enter a whole number.';
  if (['number','text','textarea','email','tel'].includes(field.type??'text')) {
    const size=field.type==='number'?Number(text):value?.length??0;
    if (field.min!==undefined && size<field.min) return 'Enter at least '+field.min+(field.type==='number'?'.':' characters.');
    if (field.max!==undefined && size>field.max) return 'Enter at most '+field.max+(field.type==='number'?'.':' characters.');
  }
  return '';
}

// Keyboard and pointer selection use the same inspector action. Controls in
// the visual sample cannot run while the inspector owns focus and clicks.
function Inspectable({inspect,part,children}:{inspect?:Inspect;part:string;children:ReactNode}) {
  if (!inspect) return <>{children}</>;
  return <div className="v5p-target">
    <div {...{inert:''}} aria-hidden="true">{children}</div>
    <button type="button" className="v5p-inspect" aria-label={'Edit '+part+' appearance'} onClick={()=>inspect(part)}/>
  </div>;
}

function Media({src,alt,className}:{src:string;alt:string;className?:string}) {
  const [failed,fail]=useState(false);
  return failed?null:<img src={src} className={className} alt={alt} referrerPolicy="no-referrer" onError={()=>fail(true)}/>;
}

function QuestionView({field,value,change,issue,currency,inspect,showImage,standalone}:{
  field:Field; value?:Answer; change:(v:Answer)=>void; issue:string; currency?:string;
  inspect?:Inspect; showImage:boolean; standalone?:boolean;
}) {
  const id=useId();
  const type=field.type??'text';
  const selected=Array.isArray(value)?value:value?[value]:[];
  const raw=Array.isArray(value)?'':value??'';
  const common={
    'aria-label':field.label,'aria-required':field.required||undefined,
    'aria-invalid':!!issue||undefined,'aria-describedby':issue?id:undefined,
  };
  const caption=field.label+(field.required?' *':'');
  const choices=field.choices??[];
  const group=type==='radio'||type==='multi';
  if (type==='note') return <p data-v5="description">{field.label}</p>;
  return <div className="v5p-field">
    {group?<div role="group" aria-label={field.label} data-v5="options">
      {!standalone&&<strong>{caption}</strong>}
      {choices.map(option=>{
        const checked=selected.includes(option.id);
        const amount=money(option.price,currency);
        return <Inspectable key={option.id} inspect={inspect} part="choice">
          <label data-v5="choice" data-selected={checked} aria-disabled={option.disabled}>
            <input type={type==='multi'?'checkbox':'radio'} name={id} checked={checked} disabled={option.disabled}
              aria-invalid={!!issue||undefined} aria-describedby={issue?id:undefined}
              onChange={()=>{if(!option.disabled)change(type==='radio'?option.id:checked?selected.filter(item=>item!==option.id):[...selected,option.id]);}}/>
            {showImage&&option.image&&<Media key={option.image} src={option.image} alt="" className="v5p-thumb"/>}
            <span className="v5p-choice-copy"><strong>{option.label}</strong>
              {option.description&&<small>{option.description}</small>}</span>
            {amount&&<strong data-v5="choice-price">{(option.price??0)>0?'+':''}{amount}</strong>}
          </label>
        </Inspectable>;
      })}
      {!choices.length&&<small>Choices are unavailable for this field.</small>}
    </div>:<Inspectable inspect={inspect} part="field">
      <label data-v5="field">
        <span>{caption}</span>
        {type==='select'?<select {...common} value={raw} onChange={e=>change(e.target.value)}>
          <option value="">Choose an option</option>
          {choices.map(option=><option key={option.id} value={option.id} disabled={option.disabled}>{option.label}</option>)}
        </select>:type==='file'?<button {...common} type="button" className="v5p-file" aria-pressed={!!raw}
          onClick={()=>change(raw?'':'sample')}>{raw?'Remove sample attachment':'Simulate an attachment'}</button>:
          type==='textarea'?<textarea rows={2} {...common} autoComplete="off" value={raw} onChange={e=>change(e.target.value)}/>:
          <input {...common} type={type} autoComplete="off" value={raw}
            min={type==='number'?field.min:undefined} max={type==='number'?field.max:undefined}
            placeholder={type==='email'?'Email address':field.id==='name'?'Enter full name':undefined}
            onChange={e=>change(e.target.value)}/>}
      </label>
    </Inspectable>}
    {issue&&<span role="alert" data-v5="error" id={id}>{issue}</span>}
  </div>;
}

// Both the interactive checkout and the isolated preview render this shell.
// The controller owns validation, payment authority and visible step order.
export function V5Frame({value,index,steps,variable,children,logo,onInspect,phaseText}:{
  value:Appearance; index:number; steps:PreviewStep[]; variable?:boolean;
  children:ReactNode; logo?:string; onInspect?:Inspect; phaseText?:string;
}) {
  const step=steps[index];
  const sample=step?.sample || !step;
  const phase=sample||phaseText||variable;
  const caption=phaseText?step?.label:sample?'Component sample':variable?'Progress varies':'Step '+(index+1)+' of '+steps.length;
  return <div {...appearanceProps(value)}>
    <div data-v5="shell">
      {logo&&<Media key={logo} src={logo} alt="Business logo" className="v5p-logo"/>}
      <Inspectable inspect={onInspect} part="progress">
        <div className="v5p-progress">
          <div className="v5p-line" aria-live="polite" aria-atomic="true">
            <strong data-v5={phase?undefined:'progress-label'}>{caption}</strong>
            {!phaseText&&<span data-v5="phase">{step?.label}</span>}
          </div>
          {phase?<div className="v5p-phase">{phaseText|| (sample?'Outside this journey':variable?'Answers determine the next step':step?.label)}</div>:
            <div role="progressbar" data-v5="progress" aria-label="Booking progress"
              aria-valuemin={0} aria-valuenow={index+1} aria-valuemax={steps.length} aria-valuetext={caption}>
              <span data-v5="fill" style={{width:((index+1)*100/steps.length)+'%'}}/>
            </div>}
        </div>
      </Inspectable>
      <div key={step?.id+':'+index} data-v5="card">{children}</div>
    </div>
  </div>;
}

// Service facts are always supplied by the selected source. In a customer
// checkout the caller supplies the already formatted, published price.
export function V5ServiceTitle({title,price,description,duration,level='h2'}:{
  title:string; price?:string; description?:string; duration?:number; level?:'h2'|'h3';
}) {
  const Heading=level;
  return <div className="v5p-title">
    <div className="v5p-line">
      <Heading data-v5="title" tabIndex={-1}>{title}</Heading>
      {price&&<strong data-v5="price">{price}</strong>}
    </div>
    {description&&<p data-v5="description">{description}</p>}
    {duration?<div className="v5p-meta"><span>{duration} min</span></div>:null}
  </div>;
}

function Calendar({value,today,date,time,zone,unavailable,inspect,chooseDate,chooseTime}:{
  value:Appearance; today:number; date:string; time:string; zone?:string; unavailable:boolean;
  inspect?:Inspect; chooseDate:(date:string)=>void; chooseTime:(time:string)=>void;
}) {
  const min=today+1,max=today+366;
  return <Inspectable part="calendar" inspect={inspect}>
    <div className="v5p-dates">
      <div data-v5="calendar">
        {value.calendar==='native'?<label data-v5="field"><span>Appointment date</span>
          <input type="date" min={iso(min)} max={iso(max)} value={date}
            onChange={e=>chooseDate(e.currentTarget.validity.valid?e.currentTarget.value:'')}/></label>:
         <JourneyCalendar design={value.calendar} label="Appointment" value={date}
           bounds={{today,min,max,step:1}} choose={chooseDate} previewOnly/>}
      </div>
      {unavailable?<p role="status" className="v5p-notice" data-caution="">No appointments available on this date. Choose another day.</p>:
        date&&<>
          <div className="v5p-line"><strong>{displayDate(date)}</strong><small>{zone??'Example times'}</small></div>
          <div data-v5="slots" role="group" aria-label="Sample appointment times">
            {['9:00 AM','10:00 AM','11:30 AM'].map((stamp,i)=>
              <button key={stamp} type="button" disabled={i===0} aria-pressed={time===stamp} onClick={()=>chooseTime(stamp)}>
                {stamp}
              </button>)}
          </div>
          {value.legend&&<small className="v5p-legend">Muted times are unavailable.</small>}
        </>}
    </div>
  </Inspectable>;
}

function SelectionSummary({path,answers,service,compact,inspect}:{
  path:Stage[]; answers:AnswerMap; service?:PreviewService; compact:boolean; inspect?:Inspect;
}) {
  const items:PreviewOption[]=[];
  for (const {fields} of path) {
    for (const field of fields) {
      const answer=answers[field.key];
      if (!answer) continue;
      for (const option of field.choices??[]) {
        if (Array.isArray(answer)?answer.includes(option.id):answer===option.id) items.push(option);
      }
    }
  }
  const configurable=!!service?.locations?.length || path.some(s=>s.fields.some(q=>q.id==='package'||q.id==='vehicle'));
  const price=configurable?undefined:service?.price;
  const currency=service?.currency;
  const subtotal=price!==undefined && items.every(item=>item.price!==undefined)
    ? money(items.reduce((sum,item)=>sum+item.price!,price),currency) : '';
  return <Inspectable inspect={inspect} part="checkout">
    <div data-v5="summary" className="v5p-summary">
      {service&&<div className="v5p-line"><span>{service.name}</span><strong>{money(price,currency)}</strong></div>}
      {!compact&&items.map((item,i)=><div key={i} className="v5p-line">
        <span>{item.label}</span><span>{configurable?'':money(item.price,currency)}</span>
      </div>)}
      {subtotal?<div className="v5p-line" data-v5="total"><span>Preview subtotal</span><strong>{subtotal}</strong></div>:
        <small>Checkout verifies the price for this selection.</small>}
    </div>
  </Inspectable>;
}

function PaymentSample({inspect}:{inspect?:Inspect}) {
  return <Inspectable inspect={inspect} part="checkout">
    <div data-v5="payment" className="v5p-payment">
      <div className="v5p-line"><strong>Payment</strong><small>Example only</small></div>
      <div aria-hidden="true"><span>Card number</span><span>MM / YY</span><span>CVC</span></div>
      <small>No payment details are collected.</small>
    </div>
  </Inspectable>;
}

function Catalog({services,serviceId,onService,inspect}:Pick<V5PreviewProps,'services'|'serviceId'|'onService'>&{inspect?:Inspect}) {
  const id=useId();
  return <div data-v5="options" role="group" aria-label="Services">
    {services.map(service=><Inspectable key={service.id} inspect={inspect} part="choice">
      <label data-v5="choice" data-selected={service.id===serviceId}>
        <input type="radio" name={id} checked={service.id===serviceId} onChange={()=>onService(service.id)}/>
        <span className="v5p-choice-copy"><strong>{service.name}</strong>
          <small>{[service.duration?service.duration+' min':'',service.description].filter(Boolean).join(' · ')}</small>
        </span>
        <strong data-v5="choice-price">{money(service.price,service.currency)}</strong>
      </label>
    </Inspectable>)}
  </div>;
}

// All state below is scoped to one preview. There is intentionally no session,
// storage, network client, provider SDK or submission form in this controller.
export function V5Preview(props:V5PreviewProps) {
  const selected=props.services.find(s=>s.id===props.serviceId);
  const key=JSON.stringify([props.testing,props.serviceId,props.steps,selected?.questions,selected?.options]);
  return <PreviewSession {...props} key={key}/>;
}

function PreviewSession({value,services,serviceId,onService,steps,index,onIndex,testing,onInspect,variable,logo,scenario='default'}:V5PreviewProps) {
  const service=services.find(row=>row.id===serviceId);
  const inspect=testing?undefined:onInspect;
  const [today]=useState(()=>localDay(service?.timezone));
  const [answers,answer]=useState<AnswerMap>({});
  const [issues,setIssues]=useState<Record<string,string>>({});
  const [broken,markBroken]=useState('');
  const [recovered,recover]=useState(false);
  const [finished,finish]=useState(false);
  const [paid,setPaid]=useState(false);
  const stageRef=useRef<HTMLDivElement>(null);
  const focusStep=useRef(false);
  const {path,variable:unresolved}=resolve(steps,service,answers);
  const position=path.findIndex(stage=>stage.index===index);
  const supplied=steps[index];
  const stage=path[position];
  const sample=!stage || !service;
  const step=stage?.step??supplied;
  const kind=step?.kind;
  const fields=stage?.fields??(step?stepFields(step,service,true).map((field,i)=>({...field,key:'sample-'+i})):[]);
  const next=path[position+1];
  const previous=position>0?path[position-1]:undefined;
  const scheduling=kind==='schedule'||!!step?.schedule;
  const schedules=path.filter(row=>row.step.kind==='schedule'||row.step.schedule);
  const schedule=schedules.filter(row=>row.index<=index).at(-1);
  const date=String(answers[schedule?.dateKey??'']??iso(today+1));
  const time=String(answers[schedule?.timeKey??'']??'');
  const unavailable=scenario==='no-availability' && date===iso(today+1);
  const checkout=kind==='payment'||kind==='review'||kind==='hold'||kind==='quote'||kind==='request'||!!step?.combinedPayment;
  const hasPayment=path.some(row=>row.step.kind==='payment'||row.step.combinedPayment);
  const request=kind==='request'||path.some(row=>row.step.kind==='request')&&!hasPayment&&!sample;
  const payment=kind==='payment'||!!step?.combinedPayment||(sample&&kind==='review'&&hasPayment);
  const declined=scenario==='declined'&&!recovered&&(payment||(kind==='review'&&!hasPayment&&!request));
  const expired=scenario==='expired'&&!recovered&&(kind==='review'||kind==='hold'||payment);
  const catalog=value.layout==='catalog' && kind==='service';
  const image=kind==='service'&&!catalog&&service?.image&&scenario!=='no-image'&&service.image!==broken?service.image:undefined;
  const split=!!image&&value.layout==='split';
  const errorField=scenario==='required'?fields.find(field=>field.required&&!answers[field.key]?.length):undefined;
  const unverified=kind==='confirmation'&&testing&&hasPayment&&!paid;
  const missingOptions=kind==='options'&&step?.required&&!fields.length;
  const blocked=kind==='unknown'||(testing&&(sample||missingOptions))||unverified;
  const terminal=kind==='confirmation'||finished;
  const summary=checkout||terminal;
  const stamp=[time?displayDate(date)+' · '+time:'',service?.duration?service.duration+' min':''].filter(Boolean).join(' · ');
  const action=terminal?'Start over':expired?'Choose another time':declined?'Retry test payment':
    payment?'Simulate payment':kind==='request'?'Simulate request':kind==='hold'?'Simulate hold':
    !next&&testing?'Finish test':'Continue';
  const title=terminal?(unverified?'Confirmation unavailable':request?'Request preview':kind==='confirmation'?'Example confirmation':'Test complete'):
    catalog?'Choose your service':kind==='service'?service?.name??'Choose a service':
    kind==='schedule'?'Choose your appointment':kind==='options'?'Make it yours':
    kind==='questions'&&!step?.noContact?'Tell us a little more':step?.label??'No screen selected';

  useEffect(()=>{recover(false);},[scenario]);
  useEffect(()=>{
    if (focusStep.current) stageRef.current?.querySelector<HTMLElement>('[data-v5="title"]')?.focus();
    focusStep.current=false;
  },[index,finished]);
  useEffect(()=>{
    if (Object.keys(issues).length) stageRef.current?.querySelector<HTMLElement>('[aria-invalid=true]:not(:disabled)')?.focus();
  },[issues]);

  function update(changes:AnswerMap) {
    const current={...answers,...changes};
    const clean=resolve(steps,service,current).kept;
    // A service change or an option affecting duration invalidates later selections.
    if ((!scheduling&&(kind==='service'||kind==='options'))||fields.some(field=>field.key in changes&&['number','multi','select','radio'].includes(field.type??''))) {
      for (const row of schedules) if (row.index>=index) delete clean[row.timeKey];
    }
    answer(clean);
    setPaid(false);
    setIssues(existing=>Object.fromEntries(Object.entries(existing).filter(([key])=>!(key in changes)&&fields.some(f=>f.key===key))));
  }
  function go(row:Stage|undefined) {
    if (!row) return;
    setIssues({});
    focusStep.current=true;
    onIndex(row.index);
  }
  function reset() {
    answer({});
    setIssues({});
    setPaid(false);
    finish(false);
    recover(false);
    go(resolve(steps,service,{}).path[0]);
  }
  function advance() {
    if (inspect) return inspect('button');
    if (terminal) return reset();
    if (blocked||!stage) return;
    if (expired) {
      if (!schedule) return;
      update({[schedule.timeKey]:''});
      recover(true);
      go(schedule);
      return;
    }
    if (testing) {
      const errors:Record<string,string>={};
      for (const field of fields) {
        const issue=issueFor(field,answers[field.key]);
        if (issue) errors[field.key]=issue;
      }
      if (Object.keys(errors).length) {setIssues(errors);return;}
      if (scheduling&&(unavailable||!date||!time)) return;
      if (declined) recover(true);
      if (payment) setPaid(true);
    }
    if (next) go(next);
    else {focusStep.current=true;finish(true);}
  }

  const fieldViews=fields.map((field,i)=><QuestionView key={field.key} field={field}
    value={answers[field.key]} issue={issues[field.key]??(errorField===field?issueFor(field):'')}
    change={v=>update({[field.key]:v})} inspect={inspect} currency={service?.currency}
    standalone={kind==='options'&&i===0&&field.id===step?.id} showImage={value.optionImage}/>);
  const calendarAt=fields.findIndex(field=>field.id===step?.calendarBefore);
  const beforeCalendar=calendarAt<0?fieldViews.length:calendarAt;
  const hint=kind==='service'&&!catalog?service?.description:kind==='questions'&&testing?'Use fictional details in this test.':
    kind==='options'?'Choose the options for your service.':kind==='schedule'?'Sample dates and times only. No appointment is reserved.':
    summary?stamp:'';
  const showPrice=kind==='service'&&!catalog&&!service?.locations?.length&&!fields.some(field=>field.id==='package'||field.id==='vehicle');
  const price=showPrice?money(service?.price,service?.currency):'';
  const viewSteps=sample?[{...(step??{id:'sample',kind:'unknown' as const,label:'Preview'}),sample:true}]:path.map(row=>row.step);
  const titleBlock=<V5ServiceTitle title={title} price={price} description={hint}
    duration={kind==='service'&&!catalog?service?.duration:undefined}/>;
  const timeBlocked=scheduling&&(unavailable||testing&&(!date||!time));
  const disabled=!inspect&&!terminal&&(blocked||timeBlocked||(expired&&!schedule));
  return <V5Frame value={value} index={sample?0:position} steps={viewSteps} onInspect={inspect} logo={logo}
    phaseText={unverified?'Payment pending':undefined}
    variable={!terminal&&(variable||unresolved||scenario==='conditional')}>
    <div ref={stageRef} className="v5p-view" data-kind={terminal?'confirmation':kind} data-split={split}
      data-image={!!image} data-catalog={catalog} onKeyDown={event=>{
        if (event.key==='Enter'&&event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (!disabled&&!event.nativeEvent.isComposing) advance();
        }
      }}>
      {image&&<div className="v5p-cover">
        <Inspectable inspect={inspect} part="image">
          <div data-v5="image">
            <img src={image} alt={service?.name??''} referrerPolicy="no-referrer" onError={()=>markBroken(image)}/>
          </div>
        </Inspectable>
      </div>}
      <div className="v5p-body">
        {terminal&&!request&&!unverified&&<div className="v5p-check" aria-hidden="true">✓</div>}
        {titleBlock}
        {!service&&<p className="v5p-notice">Select a saved service to preview its details.</p>}
        {kind==='unknown'&&<p className="v5p-notice" role="status">
          This step has no supported appearance preview. Its saved behavior is unchanged.
        </p>}
        {terminal?<div className="v5p-stack">
          {!unverified&&<SelectionSummary service={service} path={path} answers={answers} compact={value.summary==='compact'} inspect={inspect}/>}
          <p role="status" className="v5p-notice">{unverified?'Complete the simulated payment before continuing.':
            request?'An inquiry requires confirmation by the business. Nothing was sent.':
            'Example only. No booking, payment or notification was created.'}</p>
        </div>:<>
          {catalog&&<Catalog services={services} serviceId={serviceId} onService={onService} inspect={inspect}/>}
          {kind==='service'&&!fields.length&&!catalog&&next&&<p className="v5p-next">Continue to {next.step.label}.</p>}
          {fieldViews.slice(0,beforeCalendar)}
          {kind==='options'&&!fields.length&&<div className="v5p-stack">
            <p className="v5p-notice">Component sample · No saved options are available here.</p>
            <Inspectable inspect={inspect} part="choice">
              <label data-v5="choice"><input type="checkbox" disabled/>Example option</label>
            </Inspectable>
          </div>}
          {kind==='options'&&fields.length>0&&<SelectionSummary service={service} path={path} answers={answers} compact inspect={inspect}/>}
          {scheduling&&kind!=='schedule'&&<p data-v5="description">Sample times only. No appointment is reserved.</p>}
          {scheduling&&<Calendar value={value} today={today} date={date} time={time}
            zone={service?.timezone} unavailable={unavailable} inspect={inspect}
            chooseDate={stamp=>stage&&update({[stage.dateKey]:stamp,[stage.timeKey]:''})}
            chooseTime={stamp=>stage&&update({[stage.timeKey]:stamp})}/>}
          {fieldViews.slice(beforeCalendar)}
          {checkout&&<div data-v5="checkout">
            <SelectionSummary service={service} path={path} answers={answers} compact={value.summary==='compact'} inspect={inspect}/>
            {expired?<p role="alert" className="v5p-notice" data-caution="">The example hold expired. Choose another appointment time. No payment or booking was made.</p>:<>
              {declined&&<p role="alert" className="v5p-notice" data-v5="error">Test payment failed. No booking was confirmed. Retry the simulated payment.</p>}
              {payment&&<PaymentSample inspect={inspect}/>}
              {request&&<p className="v5p-notice">The business must confirm this request. No payment is collected.</p>}
              {kind==='hold'&&<p className="v5p-notice">This test simulates holding a time without reserving it.</p>}
            </>}
          </div>}
        </>}
      </div>
      <div className="v5p-actions">
        {previous&&!terminal&&<button type="button" data-v5="back" onClick={()=>inspect?inspect('button'):go(previous)}>
          <span aria-hidden="true">← </span>Back
        </button>}
        <button type="button" data-v5="button" disabled={disabled} onClick={advance}>
          {action}{action==='Continue'&&<span aria-hidden="true"> →</span>}
        </button>
      </div>
    </div>
  </V5Frame>;
}
