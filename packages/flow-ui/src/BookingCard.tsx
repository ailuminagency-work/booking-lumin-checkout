import {useEffect,useRef,type CSSProperties,type ReactNode} from 'react';
import {z} from 'zod';
import './booking-card.css';

// Shared with the owner editor. Only finite presentation choices can travel
// in a link. No free text, runtime identifiers, money or booking decisions.
export const formSteps=['service','schedule','customer','review','payment','confirmation'] as const;
export type FormStep=typeof formSteps[number];
export const stepTitles={
  service:['Your service','Choose your experience','What you’re booking'],
  schedule:['Date & time','Find a time','Plan your visit'],
  customer:['Your details','Contact information','How can we reach you?'],
  review:['Review your request','Check your details','Your summary'],
  payment:['Test payment','Review & pay','Payment'],
  confirmation:['Booking confirmed','Your confirmation','Reservation details'],
} as const;
export const treatments=['plain','outline','raised'] as const;
const stepSetting=z.strictObject({title:z.union([z.literal(0),z.literal(1),z.literal(2)]),card:z.enum(treatments)});
export const formDesignSchema=z.strictObject({
  contactFirst:z.boolean(),motion:z.enum(['none','fade','slide']),
  button:z.enum(['square','round','pill']),progress:z.enum(['line','dots','count']),
  type:z.enum(['sans','serif']), corners:z.enum(['soft','crisp','wide']),
  steps:z.record(z.enum(formSteps),stepSetting),
});
export type FormDesign=z.infer<typeof formDesignSchema>;
export const defaultFormDesign:FormDesign=formDesignSchema.parse({
  contactFirst:false,motion:'slide',button:'round',progress:'line',type:'sans',corners:'soft',
  steps:Object.fromEntries(formSteps.map(step=>[step,{title:0,card:'raised'}])),
});
export function orderedSteps(design:FormDesign):readonly FormStep[]{
  return design.contactFirst?['service','customer','schedule','review','payment','confirmation']:formSteps;
}
const motions=['none','fade','slide'] as const;
const buttons=['square','round','pill'] as const;
const indicators=['line','dots','count'] as const;
const radii=['soft','crisp','wide'] as const;
export function formDesignHash(value:FormDesign){
  const d=formDesignSchema.parse(value);
  return '#bl1-'+[+d.contactFirst,motions.indexOf(d.motion),buttons.indexOf(d.button),
    indicators.indexOf(d.progress),+(d.type==='serif'),radii.indexOf(d.corners),
    ...formSteps.flatMap(s=>[d.steps[s].title,treatments.indexOf(d.steps[s].card)])].join('');
}
export function readFormDesign(hash:string):FormDesign|null{
  if(hash.length!==23||!/^#bl1-[01][012]{3}[01][012]{13}$/.test(hash))return null;
  const n=Array.from(hash.slice(5),Number);
  const parsed=formDesignSchema.safeParse({
    contactFirst:n[0]===1,motion:motions[n[1]!],button:buttons[n[2]!],
    progress:indicators[n[3]!],type:n[4]===1?'serif':'sans',corners:radii[n[5]!],
    steps:Object.fromEntries(formSteps.map((s,i)=>[s,{title:n[6+i*2],card:treatments[n[7+i*2]!]}])),
  });
  return parsed.success?parsed.data:null;
}
type CardProps={design:FormDesign;step:FormStep;accent:string;compact:boolean;preview?:boolean;children:ReactNode};
export function BookingCard({design,step,accent,compact,preview,children}:CardProps){
  const index=orderedSteps(design).indexOf(step);
  const heading=useRef<HTMLHeadingElement>(null);
  const previous=useRef(step);
  useEffect(()=>{
    if(!preview&&previous.current!==step)heading.current?.focus();
    previous.current=step;
  },[step,preview]);
  const setting=design.steps[step];
  return <article className="bl-booking" data-card={setting.card} data-button={design.button} data-type={design.type}
    data-corners={design.corners} data-compact={compact} style={{'--bl-accent':accent} as CSSProperties}>
    <header className="bl-step-head">
      <span>Step {index+1} of {formSteps.length}</span>
      {design.progress!=='count'&&<span className="bl-meter" data-mode={design.progress} aria-hidden="true">
        {formSteps.map((s,i)=><i key={s} data-filled={i<=index}/>)}
      </span>}
    </header>
    <div className="bl-panel" data-motion={design.motion} key={step+design.motion}>
      <h2 tabIndex={-1} ref={heading}>{stepTitles[step][setting.title]}</h2>
      {children}
    </div>
  </article>;
}
