import {z} from 'zod';
import {appearanceSchema,decodeAppearance,defaultAppearance,encodeAppearance,themeAppearance,withTheme,type Appearance,type ResponsiveStyle} from '@lumin/workflow';
import {describeChanges,effective,same,touched,type Description} from '../changes';
import {defineKind,type AreaModule} from '../kinds';
import {waitingFor} from '../results';
import {CannotPropose,defineTool,type FormLook,type Json,type ReadPort,type StepDraft} from '../types';
import {fold,quoted} from './catalog-core';

/**
 * The look of the booking forms: one saved design for the whole business, the
 * same that the Booking Form page edits. Only its own settings with their own
 * limits exist here. There is no way to write styles, code or an address.
 */
type Key=Exclude<keyof Appearance,'theme'|'responsive'>;
interface Setting {label:string;unit?:'px'|'%'|'ms';words?:Readonly<Record<string,string>>}
const WIDTHS={auto:'Auto',compact:'Compact',standard:'Standard',wide:'Wide'},WEIGHTS={'400':'Regular','500':'Medium','600':'Semibold','700':'Bold','800':'Extra bold'};
/** In the words of the page, by the part of it where they stand. A test compares them with the page. */
export const SETTINGS:Readonly<Record<string,Partial<Record<Key,Setting>>>>={
  Appearance:{
    accent:{label:'Accent color'},font:{label:'Font'},width:{label:'Card width',words:WIDTHS},
    layout:{label:'Layout',words:{centered:'Centered card',split:'Split layout',calendar:'Calendar first',catalog:'Service catalog'}},
  },
  Typography:{
    titleWeight:{label:'Title weight',words:WEIGHTS},bodyWeight:{label:'Body weight',words:WEIGHTS},titleSize:{label:'Service title',unit:'px'},
    descriptionSize:{label:'Description',unit:'px'},priceSize:{label:'Price',unit:'px'},labelSize:{label:'Field label',unit:'px'},lineHeight:{label:'Line height'},
  },
  'Cards & images':{radius:{label:'Card corner radius',unit:'px'},transparency:{label:'Glass transparency',unit:'%'},shadow:{label:'Soft shadow'}},
  'Service image':{
    imageFit:{label:'Image fit',words:{cover:'Cover',contain:'Contain'}},imagePosition:{label:'Position',words:{top:'Top',center:'Center',bottom:'Bottom'}},
    imageRatio:{label:'Image ratio',words:{auto:'Automatic',wide:'16 × 9',landscape:'4 × 3',square:'Square'}},blur:{label:'Lower-edge blur',unit:'%'},
    softness:{label:'Blur softness',unit:'px'},imageRadius:{label:'Image corner radius',unit:'px'},imageShadow:{label:'Use soft shadow'},
  },
  'Primary button':{
    buttonFill:{label:'Fill',words:{gradient:'Accent gradient',solid:'Solid accent',outline:'Outline'}},buttonWeight:{label:'Text weight',words:WEIGHTS},
    buttonHeight:{label:'Button height',unit:'px'},buttonRadius:{label:'Corner radius',unit:'px'},buttonShadow:{label:'Shadow intensity',unit:'%'},
    hover:{label:'Hover effect',words:{lift:'Subtle lift',shade:'Darken',none:'None'}},
  },
  'Form fields':{
    fieldStyle:{label:'Field style',words:{outlined:'Outlined',filled:'Filled',underline:'Underline'}},labelPosition:{label:'Label position',words:{above:'Above',beside:'Beside'}},
    focusColor:{label:'Focus color',words:{accent:'Accent',ink:'Dark ink'}},fieldHeight:{label:'Height',unit:'px'},fieldRadius:{label:'Field radius',unit:'px'},fieldBorder:{label:'Border width',unit:'px'},
  },
  'Choice cards':{
    optionStyle:{label:'Option style',words:{cards:'Cards',rows:'Rows'}},selection:{label:'Selection state',words:{tint:'Tint + border',border:'Border',solid:'Solid'}},
    choiceLayout:{label:'Layout',words:{stacked:'Stacked',grid:'Grid'}},choicePrice:{label:'Price position',words:{right:'Right',below:'Below'}},
    choiceRadius:{label:'Radius',unit:'px'},choicePadding:{label:'Padding',unit:'px'},optionImage:{label:'Show option images when available'},selectedBorder:{label:'Border width',unit:'px'},
  },
  'Calendar appearance':{
    calendar:{label:'Calendar layout',words:{month:'Month',strip:'Week',native:'Date field'}},slots:{label:'Time slots',words:{grid:'Grid',list:'List'}},dayRadius:{label:'Day radius',unit:'px'},
    selectedDate:{label:'Selected date',words:{accent:'Accent color',outline:'Outline'}},unavailableDate:{label:'Unavailable date',words:{muted:'Muted',strike:'Strike through'}},
    legend:{label:'Show availability legend'},
  },
  'Checkout appearance':{
    checkout:{label:'Checkout layout',words:{stacked:'Stacked',split:'Split'}},summary:{label:'Order summary',words:{expanded:'Expanded',compact:'Compact'}},
    total:{label:'Total emphasis',words:{strong:'Strong',normal:'Normal'}},paymentSurface:{label:'Payment surface',words:{white:'White',tint:'Tinted'}},panelRadius:{label:'Panel radius',unit:'px'},
  },
  'Progress & motion':{
    indicator:{label:'Indicator',words:{gloss:'Glossy bar',flat:'Flat bar',thin:'Thin line'}},progressLabel:{label:'Progress label',words:{auto:'Automatic',phase:'Phase only'}},
    trackHeight:{label:'Track height',unit:'px'},glow:{label:'Edge glow',unit:'%'},motion:{label:'Transition',words:{fade:'Soft fade',slide:'Slide',none:'None'}},
    intensity:{label:'Motion intensity',unit:'%'},duration:{label:'Transition duration',unit:'ms'},
  },
  'Component states':{
    focusOutline:{label:'Focus outline',unit:'px'},disabledOpacity:{label:'Disabled opacity',unit:'%'},error:{label:'Error color',words:{red:'Theme red',berry:'Berry',rust:'Rust'}},
  },
};
export const THEMES={glass:'Glass',minimal:'Minimal',classic:'Classic'} as const;
export const DEVICES={mobile:'Mobile',tablet:'Tablet',desktop:'Desktop'} as const;
type Device=keyof typeof DEVICES;
/** What can differ on a narrow or wide space. Without a value it is like everywhere. */
export const RESPONSIVE:Readonly<Record<keyof ResponsiveStyle,Setting>>={
  width:{label:'Card width',words:WIDTHS},columns:{label:'Choice columns',words:{one:'1',two:'2'}},padding:{label:'Horizontal padding',unit:'px'},gap:{label:'Element gap',unit:'px'},
  stack:{label:'Stack split image above details'},balance:{label:'Balance long titles'},
};
const LISTED=Object.entries(SETTINGS).flatMap(([part,settings])=>Object.entries(settings).map(([key,setting])=>({part,key:key as Key,setting:setting as Setting}))),INHERIT='Inherit';
const rowName=(part:string,label:string)=>part==='Appearance'?label:part+': '+label;
const words=(value:unknown,{unit,words:named}:Setting):string=>typeof value==='boolean'?value?'On':'Off':typeof value==='number'?value+(unit==='%'?'%':unit?' '+unit:''):named?.[String(value)]??String(value);
const described=(value:Appearance):Description=>[['Base theme',THEMES[value.theme]],
  ...LISTED.map(({part,key,setting})=>[rowName(part,setting.label),words(value[key],setting)] as const),
  ...(Object.keys(DEVICES) as Device[]).flatMap(device=>(Object.keys(RESPONSIVE) as (keyof ResponsiveStyle)[]).map(key=>
    [DEVICES[device]+': '+RESPONSIVE[key].label,value.responsive[device][key]===undefined?INHERIT:words(value.responsive[device][key],RESPONSIVE[key])] as const))];

const UNREADABLE='The saved look cannot be read, so nothing about it can be changed. Only Booking Lumin support can repair it.';
/** The saved design, or the one that forms have before anybody has saved one. Null when it cannot be read, which the page refuses as well. */
const lookOf=({design}:FormLook)=>design===null?{value:defaultAppearance}:decodeAppearance(design);
const valueOf=(look:FormLook):Appearance=>lookOf(look)?.value??defaultAppearance;
const merged=(look:FormLook,changes:Partial<Appearance>):string=>{const now=lookOf(look)!;return encodeAppearance({...now.value,...changes},'logoId' in now?now.logoId:undefined);};
/** Like the page: one line of plain text that is not taken yet. */
function nameProblem(name:string,{themes}:FormLook):string|null{
  if(!name||name!==name.trim()||Array.from(name).length>64||/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(name))return 'A theme needs a plain name of up to 64 characters.';
  if(themes.some(theme=>fold(theme.name)===fold(name)))return 'There is already a theme called '+quoted(name)+'. Choose another name.';
  return themes.length>=24?'All 24 places for saved themes are in use.':null;
}

/** Either the settings of the business's look that change, or a name under which the look as it is then is kept as a theme. */
const LookCommand=z.union([z.strictObject({changes:appearanceSchema.partial().refine(changes=>Object.keys(changes).length>0)}),z.strictObject({theme:z.string()})]);
type LookCommand=z.output<typeof LookCommand>;
const saveLook=defineKind<LookCommand,Json>({
  kind:'appearance.save',area:'booking_form',object:'form_look',command:LookCommand,
  writes:command=>['theme' in command?'theme:'+fold(command.theme):'look'],reads:command=>'theme' in command?['look']:[],
  async facts(view,command){
    const look=await view.appearance();
    return 'theme' in command?{look:look.design,taken:look.themes.some(item=>fold(item.name)===fold(command.theme))}:touched(valueOf(look),command.changes);
  },
  async show(command,_facts,view){
    const look=await view.appearance(),now=valueOf(look),target={id:look.tenantId,name:'Look of the booking forms'};
    if('theme' in command)return {target,changes:describeChanges(null,[['Saved theme',command.theme]])};
    return {target,changes:describeChanges(described(now),described({...now,...command.changes})),...(lookOf(look)?{look:{before:look.design,after:merged(look,command.changes)}}:{})};
  },
  async refusal(view,command){
    const look=await view.appearance();
    return !lookOf(look)?UNREADABLE:'theme' in command?nameProblem(command.theme,look):null;
  },
  project:{appearance:(look,command)=>!lookOf(look)?look:'theme' in command
    ?{...look,themes:[...look.themes,{name:command.theme,design:encodeAppearance(valueOf(look))}]}:{...look,design:merged(look,command.changes)}},
  async apply({port,view,command,key}){
    const look=await view.appearance(),name='theme' in command?command.theme:null;
    const saved=await port.appearance!.write({revision:look.revision,design:'theme' in command?encodeAppearance(valueOf(look)):merged(look,command.changes),name,key});
    return {object:{type:'form_look',id:saved.tenantId,name:'Look of the booking forms'},
      lines:[name===null?'The new look of the booking forms is saved.':'The look is kept as the theme '+quoted(name)+'.']};
  },
});

const available=(port:ReadPort)=>!!port.appearance;
/** `24%, from 0 to 60`, or `cover, or contain`. */
function choices(value:unknown,schema:z.ZodType,setting:Setting):string{
  const {minValue,maxValue,options}=schema as unknown as {minValue?:number|null;maxValue?:number|null;options?:readonly string[]};
  return typeof value==='boolean'?(value?'on':'off'):typeof value==='number'?words(value,setting)+', from '+minValue+' to '+maxValue
    :options?String(value)+', or '+options.filter(option=>option!==value).join(', '):String(value);
}
const getFormLook=defineTool({
  name:'get_form_look',area:'booking_form',access:'read',available,
  description:'Returns the look of the booking forms, one for the whole business: the base theme, every setting with its name for propose_form_look, its present value and what it can be, '+
    'what differs on narrow and wide screens, and the saved themes. For the steps and questions of a form use get_booking_form.',
  input:z.strictObject({}),label:()=>'Looking at the design of the booking forms',
  async run(_input,context){
    const look=await context.business.appearance(),now=lookOf(look);
    if(!now)return {kind:'refused',message:UNREADABLE};
    const {value}=now,theme=themeAppearance(value.theme),shape=appearanceSchema.shape;
    return {kind:'result',data:{
      base_theme:value.theme+', or '+shape.theme.options.filter(option=>option!==value.theme).join(', '),
      ...(look.design===null?{note:'Nothing is saved yet. This is how forms look at first.'}:{changed_by_the_owner:LISTED.filter(({key})=>value[key]!==theme[key]).map(({key})=>key)}),
      settings:Object.fromEntries(Object.entries(SETTINGS).map(([part,settings])=>[part,Object.fromEntries(Object.entries(settings).map(([key,setting])=>
        [key,(setting as Setting).label+': '+choices(value[key as Key],shape[key as Key],setting as Setting)]))])),
      by_device:{can_be_set:Object.fromEntries(Object.entries(RESPONSIVE).map(([key,{label}])=>[key,label])),...value.responsive},
      saved_themes:look.themes.map(theme=>theme.name),has_logo:'logoId' in now&&now.logoId!==undefined,
      used_for:'All booking forms in the preview of "Booking Form". Published forms and websites keep their look until the owner takes it over under "Website & installation", "Use saved Booking Form style".',
      ...waitingFor(context,'appearance.')}};
  },
});

const isDevice=(value:string|undefined):value is Device=>value!==undefined&&Object.hasOwn(DEVICES,value);
/** The value of a setting from what the model wrote, or what it can be. */
function read(text:string,present:unknown,schema:z.ZodType,setting:Setting,name:string):unknown{
  const said=text.trim(),plain=fold(said),{minValue,maxValue,options}=schema as unknown as {minValue?:number|null;maxValue?:number|null;options?:readonly string[]};
  const wrong=(what:string)=>new CannotPropose(quoted(name)+' ('+setting.label+') takes '+what+'.');
  if(options){
    const option=options.find(item=>item.toLowerCase()===plain)??options.find(item=>setting.words?.[item]?.toLowerCase()===plain);
    if(!option)throw wrong('one of these: '+options.join(', '));
    return option;
  }
  if(typeof present==='boolean'){
    if(!['on','off','true','false'].includes(plain))throw wrong('on or off');
    return plain==='on'||plain==='true';
  }
  if(typeof present==='number'){
    const number=Number(said.replace(/\s*(?:px|%|ms)$/i,''));
    if(!said||!schema.safeParse(number).success)throw wrong('a '+(Number.isInteger(maxValue)&&name!=='lineHeight'?'whole ':'')+'number from '+minValue+' to '+maxValue);
    return number;
  }
  const color=said.toUpperCase();
  if(!schema.safeParse(color).success)throw wrong('a color like #0F766E');
  return color;
}
const proposeFormLook=defineTool({
  name:'propose_form_look',area:'booking_form',access:'propose',available,
  description:'Proposes a new look for all booking forms of the business: another base theme, a saved theme, or single settings such as color, font, corners, buttons, fields, calendar, progress bar and motion. '+
    'Everything else stays as it is. Read get_form_look first: it has the names, the present values and what they can be. The card shows the owner a preview. Steps, prices, published forms and websites do not change.',
  input:z.strictObject({
    saved_theme:z.string().max(64).optional().describe('Takes over the look that is saved under this name.'),
    base_theme:z.enum(['glass','minimal','classic']).optional().describe('What the owner has changed by hand stays.'),
    settings:z.array(z.strictObject({
      name:z.string().max(40).describe('The name from get_form_look, e.g. "accent" or "buttonRadius".'),
      value:z.string().max(40).describe('e.g. "#0F766E", "36", "on" or "outline". With device also "inherit".'),
      device:z.enum(['mobile','tablet','desktop']).optional().describe('Only for this width of the form: width, columns, padding, gap, stack or balance.'),
    })).max(40).optional().describe('Single settings. They come after the theme.'),
    save_as:z.string().max(64).optional().describe('Also keeps the new look under this name, to use it again later.'),
  }),
  label:()=>'Drafting a look for the booking forms',
  async run({saved_theme,base_theme,settings=[],save_as},context){
    const look=await context.planned.appearance(),now=lookOf(look),warnings:string[]=[];
    if(!now)throw new CannotPropose(UNREADABLE);
    if(!saved_theme&&!base_theme&&!settings.length&&!save_as)throw new CannotPropose('Say what should change.');
    let next=now.value;
    if(saved_theme){
      const theme=look.themes.find(item=>item.name===saved_theme)??look.themes.find(item=>fold(item.name)===fold(saved_theme)),value=theme&&decodeAppearance(theme.design)?.value;
      if(!value)throw new CannotPropose('There is no saved theme '+quoted(saved_theme)+'. '+(look.themes.length?'There is '+look.themes.map(item=>quoted(item.name)).join(', ')+'.':'None has been saved yet.'));
      const fits=value.layout==='centered'||value.layout==='split';
      next=fits?value:{...value,layout:'centered'};
      if(!fits)warnings.push('The theme '+quoted(theme.name)+' has a layout that fits none of the forms of today, so the centered card is used instead.');
    }
    if(base_theme)next=withTheme(next,base_theme);
    const responsive:Record<Device,ResponsiveStyle>=structuredClone(next.responsive);
    for(const {name,value,device} of settings){
      if(isDevice(device)){
        const key=name as keyof ResponsiveStyle,setting=Object.hasOwn(RESPONSIVE,name)?RESPONSIVE[key]:undefined;
        if(!setting)throw new CannotPropose('For one width only these can be set: '+Object.keys(RESPONSIVE).join(', ')+'. Leave out device for '+quoted(name)+'.');
        if(fold(value)==='inherit'){delete responsive[device][key];continue;}
        const schema=appearanceSchema.shape.responsive.shape[device].shape[key].unwrap() as z.ZodType,sample={width:'auto',columns:'one',padding:0,gap:0,stack:true,balance:true}[key];
        Object.assign(responsive[device],{[key]:read(value,sample,schema,setting,name)});
        continue;
      }
      const found=LISTED.find(({key})=>key===name);
      if(!found)throw new CannotPropose('There is no setting '+quoted(name)+'. '+(name==='theme'?'Use base_theme.':Object.hasOwn(RESPONSIVE,name)?'It needs device.':'These exist: '+LISTED.map(({key})=>key).join(', ')+'.'));
      next={...next,[found.key]:read(value,next[found.key],appearanceSchema.shape[found.key],found.setting,name)};
    }
    next={...next,responsive};
    if(next.layout!==now.value.layout&&next.layout!=='centered'&&next.layout!=='split')throw new CannotPropose('"Calendar first" and "Service catalog" fit none of the booking forms of today. "Centered card" and "Split layout" fit all of them.');
    const changes=effective(now.value,next),steps:StepDraft[]=[],names=describeChanges(described(now.value),described(next)).map(({field})=>field);
    if(Object.keys(changes).length)steps.push({kind:'appearance.save',command:{changes} as unknown as Json});
    else if(saved_theme||base_theme||settings.length)throw new CannotPropose('The booking forms already look like this.');
    if(save_as!==undefined)steps.push({kind:'appearance.save',command:{theme:save_as.trim()}});
    return {kind:'proposal',draft:{
      area:'booking_form',risk:'low',steps,warnings,
      title:!names.length?'Keep the look of the booking forms as '+quoted(save_as!.trim()):'New look for the booking forms: '+names.slice(0,3).join(', ')+(names.length>3?' and '+(names.length-3)+' more':''),
      consequences:[...(names.length?['It is the look of all your booking forms in "Booking Form". Published forms and websites keep theirs until you take it over there.',
        'Steps, questions, prices and times stay as they are.']:[]),...(save_as!==undefined?['The look is kept as the theme '+quoted(save_as.trim())+' and can be used again later.']:[])],
    },next:'To bring it to a website, the owner opens "Booking Journey", the service, "Website & installation" and "Use saved Booking Form style".'};
  },
});

export const look:AreaModule={kinds:[saveLook],tools:[getFormLook,proposeFormLook]};
/** For tests: whether every setting has its place. */
export const covered=():boolean=>same([...LISTED.map(({key})=>key),'theme','responsive'].sort(),Object.keys(appearanceSchema.shape).sort());
