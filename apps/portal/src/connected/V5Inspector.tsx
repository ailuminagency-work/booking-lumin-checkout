import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {appearanceSchema,defaultAppearance,type Appearance,type ResponsiveStyle} from '@lumin/flow-ui/src/v5-appearance';
import './v5-inspector.css';

type Props={
  value:Appearance;
  onChange:(value:Appearance)=>void;
  context:string;
  onContext:(context:string)=>void;
  logoName?:string;
  logoSrc?:string;
  initials?:string;
  onLogo?:()=>void;
  coverSrc?:string;
  onOpenMedia?:()=>void;
  themes:{name:string;value:Appearance}[];
  onSaveTheme?:(name:string)=>Promise<void>;
  canCalendar:boolean;
  canCatalog:boolean;
};
const themes={glass:'Glass',minimal:'Minimal',classic:'Classic'};
const sections={
  cards:['Cards & images','image'],
  buttons:['Buttons & fields','button'],
  calendar:['Calendar & checkout','calendar'],
  motion:['Progress & motion','progress'],
} as const;
const contexts={
  image:'Service image',button:'Primary button',choice:'Choice cards',field:'Form fields',
  calendar:'Calendar appearance',checkout:'Checkout appearance',progress:'Progress & motion',
};
const advanced={
  typography:['Typography','Titles, labels, prices and supporting text'],
  responsive:['Responsive behavior','Width, spacing and wrapping by container size'],
  states:['Component states','Selected, focus, disabled and error styles'],
  themes:['Theme management','Save a reusable theme or reset styles'],
} as const;
type Section=keyof typeof sections;
type Context=keyof typeof contexts;
type Advanced=keyof typeof advanced;
const groupKeys={
  typography:['font','titleWeight','bodyWeight','titleSize','descriptionSize','priceSize','labelSize','lineHeight'],
  image:['imageFit','imagePosition','imageRatio','blur','softness','imageRadius','imageShadow'],
  button:['buttonRadius','buttonHeight','buttonFill','buttonWeight','buttonShadow','hover'],
  choice:['optionStyle','selection','choiceLayout','choicePrice','choiceRadius','choicePadding','optionImage','selectedBorder'],
  field:['fieldStyle','fieldRadius','fieldHeight','fieldBorder','labelPosition','focusColor'],
  calendar:['calendar','dayRadius','slots','selectedDate','unavailableDate','legend'],
  checkout:['checkout','summary','total','paymentSurface','panelRadius'],
  progress:['indicator','progressLabel','trackHeight','glow','motion','intensity','duration'],
  states:['focusOutline','focusColor','selection','selectedBorder','disabledOpacity','error'],
} as const satisfies Record<Context|'typography'|'states',readonly (keyof Appearance)[]>;
const widths={auto:'Auto',compact:'Compact',standard:'Standard',wide:'Wide'};
const devices={mobile:'Mobile',tablet:'Tablet',desktop:'Desktop'};
const fonts=Object.fromEntries(appearanceSchema.shape.font.options.map(name=>[name,name]));
const weights={'400':'Regular','500':'Medium','600':'Semibold','700':'Bold','800':'Extra bold'};
const keys=<T extends object>(items:T)=>Object.keys(items) as (keyof T & string)[];
function preset(theme:Appearance['theme']):Appearance{
  if(theme==='minimal')return {...defaultAppearance,theme,shadow:false,radius:14,imageRadius:10,imageShadow:false,blur:0,
    buttonFill:'solid',buttonShadow:0,indicator:'thin',glow:0,motion:'none'};
  if(theme==='classic')return {...defaultAppearance,theme,accent:'#665848',shadow:false,radius:5,imageRadius:5,imageShadow:false,blur:0,
    buttonFill:'solid',buttonRadius:4,buttonShadow:0,indicator:'flat',trackHeight:10,glow:0,motion:'none',fieldRadius:4};
  return defaultAppearance;
}
function Hint({children}:{children:ReactNode}){return <p className="vi-hint">{children}</p>;}
function Range({label,value,min,max,onChange,unit=' px',step=1}:{
  label:string;value:number;min:number;max:number;onChange:(value:number)=>void;unit?:string;step?:number;
}){
  return <label className="vi-range">
    <span>{label}<b>{value}{unit}</b></span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
      style={{backgroundImage:'linear-gradient(to right,#7351f6 '+(value-min)*100/(max-min)+'%,#e5e0f1 0)'}}
      aria-valuetext={value+unit} onChange={e=>onChange(e.currentTarget.valueAsNumber)}/>
  </label>;
}
function Toggle({label,value,change}:{label:string;value:boolean;change:(v:boolean)=>void}){
  return <label className="vi-toggle">{label}<input type="checkbox" role="switch" checked={value}
    onChange={event=>change(event.currentTarget.checked)}/></label>;
}
function Select({label,value,options,change,disabled=[]}:{
  label:string;value:string;options:Record<string,string>;change:(v:string)=>void;disabled?:string[];
}){
  return <label>{label}<select value={value} onChange={e=>change(e.currentTarget.value)}>
    {Object.entries(options).map(([key,title])=><option key={key} value={key} disabled={disabled.includes(key)}>{title}</option>)}
  </select></label>;
}

function Accent({value,apply}:{value:string;apply:(v:string)=>void}){
  const [open,show]=useState(false);
  const [color,set]=useState(value);
  const button=useRef<HTMLButtonElement>(null);
  const valid=appearanceSchema.shape.accent.safeParse(color).success;
  const close=()=>{show(false);button.current?.focus();};
  return <div className="vi-accent" onKeyDown={e=>{if(open&&e.key==='Escape'){e.stopPropagation();close();}}}
    onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))show(false);}}>
    <span>Accent color</span>
    <button ref={button} type="button" aria-label={'Accent color '+value} aria-expanded={open}
      onClick={()=>{set(value);show(!open);}}><i style={{background:value}}/>{value.toUpperCase()}</button>
    {open&&<div className="vi-pop" role="group" aria-label="Accent color picker">
      <strong>Accent color</strong>
      <input type="color" aria-label="Pick color" value={valid?color:value} onChange={e=>set(e.target.value.toUpperCase())}/>
      <div className="vi-palette">{['#7A5CFF','#0F766E','#2563EB','#BE123C','#C25C02','#191733'].map(swatch=>
        <button key={swatch} type="button" aria-label={'Choose '+swatch} style={{background:swatch}} onClick={()=>set(swatch)}/>)}</div>
      <label>HEX<input type="text" value={color} spellCheck={false} aria-invalid={!valid} onChange={e=>set(e.target.value.trim())}
        onKeyDown={e=>{if(e.key==='Enter'&&valid){e.preventDefault();apply(color.toUpperCase());close();}}}/></label>
      {!valid&&<small role="alert">Use a six-digit color such as #0F766E.</small>}
      <button type="button" className="vi-primary" disabled={!valid} onClick={()=>{apply(color.toUpperCase());close();}}>Apply color</button>
      <button type="button" onClick={close}>Cancel</button>
    </div>}
  </div>;
}
function ThemeDialog({save,names,close,reset}:{
  save?:Props['onSaveTheme'];names:string[];close:()=>void;reset:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const duplicate=names.some(n=>n.toLowerCase()===name.trim().toLowerCase());
  const invalid=/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(name);
  useEffect(()=>{
    const node=dialog.current;
    if(!node)return;
    if(node.showModal)node.showModal();else node.setAttribute('open','');
    return ()=>node.close?.();
  },[]);
  async function submit(){
    if(busy)return;
    if(!save){reset();close();return;}
    if(!name.trim()||duplicate||invalid)return;
    setBusy(true);
    fail('');
    try{await save(name.trim());close();}
    catch(e){fail(e instanceof Error?e.message:'Could not verify this theme. Try again.');setBusy(false);}
  }
  return <dialog ref={dialog} className="vi-dialog" aria-labelledby={title} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <form onSubmit={e=>{e.preventDefault();void submit();}}>
      <h2 id={title}>{save?'Save reusable theme':'Reset appearance draft?'}</h2>
      <p>{save?'Only appearance settings are included. Services, questions, logos and transactions stay separate.':
        'Restore the selected theme defaults. Services, journeys, prices, availability and published versions stay unchanged.'}</p>
      {save&&<label>Theme name<input autoFocus type="text" required maxLength={64} value={name} disabled={busy}
        onChange={e=>setName(e.currentTarget.value)}/></label>}
      {(duplicate||invalid||error)&&<p role="alert">{duplicate?'Choose a name that is not already in use.':invalid?'Use a plain text name.':error}</p>}
      <div><button type="button" autoFocus={!save} onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" className="vi-primary" disabled={busy||!!save&&(!name.trim()||duplicate||invalid)}>
          {busy?'Saving…':save?'Save theme':'Reset draft'}
        </button>
      </div>
    </form>
  </dialog>;
}
function Responsive({value,change}:{value:Appearance['responsive'];change:(next:Appearance['responsive'])=>void}){
  const [device,choose]=useState<keyof typeof devices>('mobile');
  const current=value[device];
  const edit=(settings:ResponsiveStyle)=>change({...value,[device]:settings});
  function set<K extends keyof ResponsiveStyle>(key:K,v:ResponsiveStyle[K]){
    const next={...current};
    if(v===undefined)delete next[key];else next[key]=v;
    edit(next);
  }
  return <>
    <div className="vi-device" role="group" aria-label="Container size">{keys(devices).map(k=>
      <button type="button" key={k} aria-pressed={device===k} onClick={()=>choose(k)}>{devices[k]}</button>)}</div>
    <Select label="Card width" value={current.width??''} options={{'':'Inherit',...widths}}
      change={v=>set('width',(v||undefined) as ResponsiveStyle['width'])}/>
    <div className="vi-grid">
      <Select label="Choice columns" value={current.columns??''} options={{'':'Inherit',one:'1',two:'2'}}
        change={v=>set('columns',(v||undefined) as ResponsiveStyle['columns'])}/>
      <Select label="Horizontal padding" value={String(current.padding??'')} options={{'':'Inherit','8':'8 px','12':'12 px','16':'16 px','24':'24 px','32':'32 px'}}
        change={v=>set('padding',v?Number(v):undefined)}/>
    </div>
    <Range label="Element gap" value={current.gap??12} min={6} max={28} onChange={v=>set('gap',v)}/>
    <Toggle label="Stack split image above details" value={current.stack??false} change={v=>set('stack',v)}/>
    <Toggle label="Balance long titles" value={current.balance??true} change={v=>set('balance',v)}/>
    <Hint>{device==='mobile'?'Below 560 px':device==='tablet'?'560–759 px':'760 px and wider'} of available space. Narrow cards always wrap long text. Split images stack when space is limited.</Hint>
    <button type="button" disabled={!Object.keys(current).length} onClick={()=>edit({})}>Reset {devices[device].toLowerCase()} overrides</button>
  </>;
}

export function V5Inspector({value:a,onChange,context,onContext,logoName,logoSrc,initials,onLogo,coverSrc,onOpenMedia,
  themes:saved,onSaveTheme,canCalendar,canCatalog}:Props){
  const [section,expand]=useState<Section>();
  const [view,navigate]=useState<Advanced|'advanced'|''>('');
  const [modal,open]=useState<'save'|'reset'>();
  const [feedback,notify]=useState('');
  const back=useRef<HTMLButtonElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const advancedLink=useRef<HTMLButtonElement>(null);
  const optionId=useId();
  const showing=keys(contexts).find(k=>k===context);
  const selected=preset(a.theme);
  const disabled=[...(!canCalendar?['calendar']:[]),...(!canCatalog?['catalog']:[])];
  const edit=(patch:Partial<Appearance>)=>{notify('');onChange(appearanceSchema.parse({...a,...patch}));};
  const setTheme=(theme:Appearance['theme'])=>{
    if(theme===a.theme)return;
    const updates=preset(theme);
    // Retain deliberate component edits when changing the base theme.
    edit(Object.fromEntries(keys(updates).map(key=>[key,key==='theme'||a[key]===selected[key]?updates[key]:a[key]])));
  };
  const reset=(key:keyof typeof groupKeys)=>edit(Object.fromEntries(groupKeys[key].map(k=>[k,selected[k]])));
  useEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=0;
    if(showing||view)back.current?.focus();
  },[view,showing]);
  const select=(key:keyof Appearance,label:string,options:Record<string,string>,unavailable?:string[])=>
    <Select label={label} value={String(a[key])} options={options} disabled={unavailable} change={v=>edit({[key]:v})}/>;
  const range=(key:keyof Appearance,label:string,min:number,max:number,unit?:string,step?:number)=>
    <Range label={label} value={Number(a[key])} min={min} max={max} unit={unit} step={step} onChange={v=>edit({[key]:v})}/>;
  const toggle=(key:keyof Appearance,label:string)=>
    <Toggle label={label} value={Boolean(a[key])} change={v=>edit({[key]:v})}/>;
  const pair=(a:ReactNode,b:ReactNode)=><div className="vi-grid">{a}{b}</div>;
  const fit=select('imageFit','Image fit',{cover:'Cover',contain:'Contain'});
  const ratio=select('imageRatio','Image ratio',{auto:'Automatic',wide:'16 × 9',landscape:'4 × 3',square:'Square'});
  const blur=range('blur','Lower-edge blur',0,60,'%');
  const buttonHeight=range('buttonHeight','Button height',44,68);
  const fieldStyle=select('fieldStyle','Field style',{outlined:'Outlined',filled:'Filled',underline:'Underline'});
  const fieldRadius=range('fieldRadius','Field radius',0,24);
  const focusColor=select('focusColor','Focus color',{accent:'Accent',ink:'Dark ink'});
  const selection=select('selection','Selection state',{tint:'Tint + border',border:'Border',solid:'Solid'});
  const optionStyle=select('optionStyle','Option style',{cards:'Cards',rows:'Rows'});
  const calendar=select('calendar','Calendar layout',{month:'Month',strip:'Week',native:'Date field'});
  const slots=select('slots','Time slots',{grid:'Grid',list:'List'});
  const days=pair(select('selectedDate','Selected date',{accent:'Accent color',outline:'Outline'}),
    select('unavailableDate','Unavailable date',{muted:'Muted',strike:'Strike through'}));
  const checkout=pair(select('checkout','Checkout layout',{stacked:'Stacked',split:'Split'}),
    select('summary','Order summary',{expanded:'Expanded',compact:'Compact'}));
  const indicator=pair(select('indicator','Indicator',{gloss:'Glossy bar',flat:'Flat bar',thin:'Thin line'}),
    select('progressLabel','Progress label',{auto:'Automatic',phase:'Phase only'}));
  const motion=select('motion','Transition',{fade:'Soft fade',slide:'Slide',none:'None'});
  const glow=range('glow','Edge glow',0,60,'%');
  const timing=a.motion!=='none'?<>{range('intensity','Motion intensity',0,100,'%')}{range('duration','Transition duration',0,600,' ms',10)}</>:null;
  const reduced=<Hint>The customer’s reduced motion setting always takes priority. Progress follows the visible journey. A branch with no known total uses a phase label.</Hint>;
  function group(key:Section){
    switch(key){
      case 'cards':return <>{pair(fit,ratio)}{blur}{range('radius','Card corner radius',0,48)}
        {a.theme==='glass'&&range('transparency','Glass transparency',0,70,'%')}{toggle('shadow','Soft shadow')}
        <Hint>Service images stay in Services and Resources. Select the preview image for more styles.</Hint></>;
      case 'buttons':return <>{pair(<Select label="Button shape" options={{square:'Square',rounded:'Rounded',pill:'Pill',...(a.buttonRadius>0&&a.buttonRadius<30&&a.buttonRadius!==11?{custom:'Custom'}:{})}}
        value={a.buttonRadius===0?'square':a.buttonRadius>=30?'pill':a.buttonRadius===11?'rounded':'custom'}
        change={v=>edit({buttonRadius:v==='pill'?36:v==='rounded'?11:0})}/>,fieldStyle)}
        {buttonHeight}{fieldRadius}{pair(optionStyle,selection)}
        <Hint>Styles apply to all compatible inputs and choices.</Hint></>;
      case 'calendar':return <>{pair(calendar,slots)}{a.calendar!=='native'&&days}{checkout}
        <Hint>Scheduling controls availability. Checkout uses the saved payment rules and prices.</Hint></>;
      case 'motion':return <>{indicator}{glow}{motion}{timing}{reduced}</>;
    }
  }
  function component(key:Context){
    switch(key){
      case 'image':return <>
        {coverSrc&&<img className="vi-cover" src={coverSrc} alt="Saved service cover"/>}
        <Hint>{coverSrc?'Saved service cover':'This style applies when a service image is available.'}</Hint>
        {onOpenMedia&&<button type="button" onClick={onOpenMedia}>Open service media</button>}
        {pair(fit,select('imagePosition','Position',{top:'Top',center:'Center',bottom:'Bottom'}))}{ratio}{blur}
        {a.blur>0&&range('softness','Blur softness',1,30)}{range('imageRadius','Image corner radius',0,36)}
        {toggle('imageShadow','Use soft shadow')}</>;
      case 'button':return <>
        {pair(select('buttonFill','Fill',{gradient:'Accent gradient',solid:'Solid accent',outline:'Outline'}),
          select('buttonWeight','Text weight',{'500':weights[500],'600':weights[600],'700':weights[700]}))}
        {buttonHeight}{range('buttonRadius','Corner radius',0,36)}{range('buttonShadow','Shadow intensity',0,60,'%')}
        {select('hover','Hover effect',{lift:'Subtle lift',shade:'Darken',none:'None'})}
        <Hint>Text color adjusts for contrast. Buttons keep their original actions.</Hint></>;
      case 'choice':return <>{pair(optionStyle,selection)}
        {pair(select('choiceLayout','Layout',{stacked:'Stacked',grid:'Grid'}),select('choicePrice','Price position',{right:'Right',below:'Below'}))}
        {range('choiceRadius','Radius',0,30)}{range('choicePadding','Padding',8,24)}{toggle('optionImage','Show option images when available')}
        <Hint>Services and Booking Journey control choice limits, required fields and price changes.</Hint></>;
      case 'field':return <>{fieldStyle}{pair(select('labelPosition','Label position',{above:'Above',beside:'Beside'}),focusColor)}
        {range('fieldHeight','Height',44,68)}{fieldRadius}{range('fieldBorder','Border width',1,3)}
        <Hint>Shared across compatible fields. Question options and validation rules stay unchanged.</Hint></>;
      case 'calendar':return <>{pair(calendar,slots)}
        {a.calendar!=='native'&&<>{range('dayRadius','Day radius',0,24)}{days}{toggle('legend','Show availability legend')}</>}
        <Hint>Scheduling and capacity rules determine availability. A date field uses the customer’s native picker.</Hint></>;
      case 'checkout':return <>{checkout}{pair(select('total','Total emphasis',{strong:'Strong',normal:'Normal'}),
        select('paymentSurface','Payment surface',{white:'White',tint:'Tinted'}))}{range('panelRadius','Panel radius',0,30)}
        <Hint>These styles affect the surrounding panel only. Secure fields, charges and totals stay under provider and server control.</Hint></>;
      case 'progress':return <>{indicator}{a.indicator!=='thin'&&range('trackHeight','Track height',8,32)}{glow}{motion}{timing}{reduced}</>;
    }
  }
  function more(){
    switch(view){
      case 'advanced':return <>
        <Hint>Adjust shared visual settings. Booking operations stay in their existing editors.</Hint>
        {keys(advanced).map(k=><button type="button" className="vi-menu" key={k} onClick={()=>navigate(k)}>
          <span>{advanced[k][0]}<small>{advanced[k][1]}</small></span><span aria-hidden="true">+</span></button>)}</>;
      case 'typography':return <>{select('font','Font family',fonts)}
        {pair(select('titleWeight','Title weight',{'600':weights[600],'700':weights[700],'800':weights[800]}),
          select('bodyWeight','Body weight',{'400':weights[400],'500':weights[500],'600':weights[600]}))}
        {range('titleSize','Service title',18,40)}{range('descriptionSize','Description',14,22)}
        {range('priceSize','Price',16,40)}{range('labelSize','Field label',12,20)}{range('lineHeight','Line height',1.3,2,'',.1)}
        <button type="button" onClick={()=>reset('typography')}>Reset typography</button></>;
      case 'responsive':return <Responsive value={a.responsive} change={responsive=>edit({responsive})}/>;
      case 'states':return <>
        <h4>Selected choices</h4>{selection}{range('selectedBorder','Border width',1,4)}
        <h4>Keyboard focus</h4>{focusColor}{range('focusOutline','Focus outline',2,5)}
        <h4>Disabled and error states</h4>{range('disabledOpacity','Disabled opacity',55,90,'%')}
        {select('error','Error color',{red:'Theme red',berry:'Berry',rust:'Rust'})}
        <Hint>Keyboard focus and error messages remain visible. Required checks cannot be disabled.</Hint>
        <button type="button" onClick={()=>reset('states')}>Reset states</button></>;
      case 'themes':return <>
        <strong>Active theme</strong><span>{themes[a.theme]}{JSON.stringify(a)!==JSON.stringify(selected)?' · modified':''}</span>
        <Hint>A theme saves appearance settings only. It does not include logos, services, booking steps or transactions.</Hint>
        {onSaveTheme&&<button type="button" className="vi-primary" disabled={saved.length>=24} onClick={()=>open('save')}>Save as reusable theme</button>}
        {saved.length>=24&&<Hint>All 24 theme slots are in use.</Hint>}
        {!!saved.length&&<><h4>Saved themes</h4>{saved.map(item=>
          <button type="button" key={item.name} onClick={()=>{
            const incompatible=disabled.includes(item.value.layout);
            edit({...item.value,layout:incompatible?'centered':item.value.layout});
            if(incompatible)notify('Applied with a centered card because the saved layout is unavailable for this journey.');
          }}>Apply {item.name}</button>)}</>}
        <button type="button" onClick={()=>open('reset')}>Reset to {themes[a.theme]} defaults</button>
        <Hint>Reset changes the appearance draft. Published versions stay unchanged.</Hint></>;
    }
  }
  const heading=showing?contexts[showing]:!view?'':view==='advanced'?'Advanced appearance':advanced[view][0];
  return <section aria-label="Appearance inspector" className="vi-inspector">
    <h2>{!showing&&view?'Advanced settings':'Appearance'}</h2>
    <div ref={scroll} className="vi-scroll">
      {showing||view?<div className="vi-detail">
        <button type="button" className="vi-return" ref={back} onClick={()=>{
          if(showing){onContext('');return;}
          if(view==='advanced'){navigate('');requestAnimationFrame(()=>advancedLink.current?.focus());}
          else navigate('advanced');
        }}>← {showing&&view?view==='advanced'?'Advanced appearance':advanced[view][0]:showing||view==='advanced'?'Appearance':'Advanced appearance'}</button>
        <h3>{heading}</h3>
        {showing?<>{component(showing)}
          <button type="button" onClick={()=>reset(showing)}>Reset {showing} styles</button></>:more()}
      </div>:<>
        <div className="vi-brand">
          <span>{logoSrc?<img src={logoSrc} alt="Business logo"/>:initials||
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.6"/>
              <path d="m4 18 5-5 3 3 4-5 5 6" strokeLinejoin="round"/>
            </svg>}</span>
          <div><strong>Business logo</strong><small>{logoName||'No logo selected'}</small></div>
          {onLogo&&<button type="button" onClick={onLogo}>Change</button>}
        </div>
        <div className="vi-presets" role="group" aria-label="Base theme">
          {keys(themes).map(theme=><button type="button" key={theme} data-theme={theme} aria-pressed={a.theme===theme}
            onClick={()=>setTheme(theme)}><i aria-hidden="true"/>{themes[theme]}</button>)}
        </div>
        {pair(<Accent value={a.accent} apply={accent=>edit({accent})}/>,select('font','Font',fonts))}
        <h3 className="vi-layout">Card structure</h3>
        {pair(select('layout','Layout',{centered:'Centered card',split:'Split layout',calendar:'Calendar first',catalog:'Service catalog'},disabled),
          select('width','Card width',widths))}
        {disabled.length>0&&<details className="vi-reason"><summary>Why are some layouts unavailable?</summary>
          {!canCalendar&&'Calendar first needs availability before any other choice. '}
          {!canCatalog&&'Catalog needs a journey that supports choosing services from one category.'}</details>}
        <div className="vi-groups">{keys(sections).map(key=><div key={key}>
          <button className="vi-group" type="button" aria-expanded={key===section} aria-controls={optionId+key}
            onClick={()=>expand(key===section?undefined:key)}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
              {key==='cards'?<path d="M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 12h6v6h-6z"/>:
              key==='buttons'?<path d="M2 3h16v6H2zM2 13h10v4H2zM15 13h3v4h-3z"/>:
              key==='calendar'?<path d="M2 4h16v14H2zM2 8h16M6 1v6M14 1v6"/>:
              <path d="M1 7h18v6H1zM3 10h8"/>}
            </svg>
            {sections[key][0]}<span aria-hidden="true">{key===section?'−':'+'}</span></button>
          <div id={optionId+key} hidden={section!==key}>{section===key&&<div className="vi-options">{group(key)}</div>}</div>
        </div>)}</div>
        <button type="button" className="vi-advanced" ref={advancedLink} onClick={()=>navigate('advanced')}>Advanced appearance <span aria-hidden="true">↗</span></button>
      </>}
      {feedback&&<p role="status">{feedback}</p>}
    </div>
    {modal&&<ThemeDialog names={saved.map(item=>item.name)} save={modal==='save'?onSaveTheme:undefined}
      close={()=>open(undefined)} reset={()=>edit(selected)}/>}
  </section>;
}
