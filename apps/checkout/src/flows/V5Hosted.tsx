import {useEffect,useRef,type ReactNode} from 'react';
import {V5Frame,type PreviewStep} from '@lumin/flow-ui/src/V5Preview';
import {orderedSteps,stepTitles,type FormDesign,type FormStep} from '@lumin/flow-ui/src/BookingCard';
import {JourneyCalendar} from '@lumin/flow-ui/src/journey-calendar';
import type {Appearance} from '@lumin/flow-ui/src/v5-appearance';
import './v5-hosted.css';

type FrameProps={value:Appearance;steps:PreviewStep[];index:number;children:ReactNode;phaseText?:string};

// The booking controller supplies all inputs and actions. No preview or test
// controller is mounted on customer routes, including during recovery.
export function InstalledFrame({value,steps,index,children,phaseText}:FrameProps){
  return <div className="checkout-root v5-installed">
    <main><V5Frame value={value} steps={steps} index={index} phaseText={phaseText}>
      <div className="v5-live">{children}</div>
    </V5Frame></main>
  </div>;
}

// Keep the legacy DOM intact. Separate the receipt and payment surfaces
// only when the installed controller has actually reached a payment phase.
export function InstalledPanel({part,children}:{part?:'summary'|'payment';children:ReactNode}){
  return part?<div data-v5={part}>{children}</div>:<>{children}</>;
}

export function InstalledGuided({value,design,name,step,children}:{
  value:Appearance;design:FormDesign;name:string;step:FormStep;children:ReactNode;
}){
  const title=useRef<HTMLHeadingElement>(null);
  const previous=useRef(step);
  useEffect(()=>{
    if(previous.current!==step) title.current?.focus();
    previous.current=step;
  },[step]);
  const order=orderedSteps(design);
  const steps=order.map((id):PreviewStep=>({
    id,kind:id==='customer'?'questions':id,
    label:({service:'Service selection',schedule:'Scheduling',customer:'Questions & forms',
      review:'Review',payment:'Payment',confirmation:'Confirmation'})[id]
  }));
  return <InstalledFrame value={value} index={order.indexOf(step)} steps={steps}>
    <h1 className="v5-form-name">{name}</h1>
    <h2 data-v5="title" tabIndex={-1} ref={title}>{stepTitles[step][design.steps[step].title]}</h2>
    {children}
  </InstalledFrame>;
}

// Selecting a day only updates the original controller's date input. The
// calendar never infers availability and the slot buttons mirror server rows.
export function InstalledCalendar({value,date,today,choose}:{
  value:Appearance;date:string;today:string;choose:(stamp:string)=>void;
}){
  if(value.calendar==='native')return null;
  const min=Date.parse(today+'T00:00:00Z')/86400000;
  return <div className="v5p-dates">
    <div data-v5="calendar"><JourneyCalendar design={value.calendar} label="Appointment" value={date}
      bounds={{today:min,min,max:Date.parse('9998-12-31T00:00:00Z')/86400000,step:1}}
      choose={choose} previewOnly/></div>
    {value.legend&&<small>Choose a date to check times. Only the returned times are available.</small>}
  </div>;
}
export function InstalledSlots({slots,selected,choose,format}:{
  slots:readonly {start:string}[];selected:string;choose:(stamp:string)=>void;format:(stamp:string)=>string;
}){
  if(!slots.length)return null;
  return <div data-v5="slots" role="group" aria-label="Time choices">
    {slots.map(({start})=><button type="button" key={start} aria-pressed={start===selected}
      onClick={()=>choose(start)}>{format(start)}</button>)}
  </div>;
}
