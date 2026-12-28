import {z} from 'zod';

/**
 * The look of the booking forms: every setting there is, the base themes and the form in which a design is saved. The Booking
 * Form page draws it, and the assistant proposes changes to it. Nothing here knows about styles, so the server can read it too.
 */
const px=(min:number,max:number)=>z.number().int().min(min).max(max);
const width=z.enum(['auto','compact','standard','wide']);
const device=z.strictObject({
  width:width.optional(), padding:px(8,32).optional(), gap:px(6,28).optional(),
  columns:z.enum(['one','two']).optional(), stack:z.boolean().optional(), balance:z.boolean().optional(),
});
export type ResponsiveStyle=z.infer<typeof device>;

// Only presentation choices may be saved as a theme. No customer content, service IDs,
// asset URLs, free-form CSS, payment options or journey operations are accepted.
export const appearanceSchema=z.strictObject({
  theme:z.enum(['glass','minimal','classic']), accent:z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  layout:z.enum(['centered','split','calendar','catalog']), width,
  font:z.enum(['Inter','System Sans','Manrope','Lato','Playfair Display']),
  titleWeight:z.enum(['600','700','800']), bodyWeight:z.enum(['400','500','600']),
  titleSize:px(18,40), descriptionSize:px(14,22), priceSize:px(16,40), labelSize:px(12,20),
  lineHeight:z.number().min(1.3).max(2),
  imageFit:z.enum(['cover','contain']), imagePosition:z.enum(['top','center','bottom']),
  imageRatio:z.enum(['auto','wide','landscape','square']), blur:px(0,60), softness:px(1,30),
  imageRadius:px(0,36), imageShadow:z.boolean(), radius:px(0,48), transparency:px(0,70), shadow:z.boolean(),
  buttonRadius:px(0,36), buttonHeight:px(44,68), buttonFill:z.enum(['gradient','solid','outline']),
  buttonWeight:z.enum(['500','600','700']), buttonShadow:px(0,60), hover:z.enum(['lift','shade','none']),
  fieldStyle:z.enum(['outlined','filled','underline']), fieldRadius:px(0,24), fieldHeight:px(44,68),
  fieldBorder:px(1,3), labelPosition:z.enum(['above','beside']), focusColor:z.enum(['accent','ink']),
  optionStyle:z.enum(['cards','rows']), selection:z.enum(['tint','border','solid']),
  choiceLayout:z.enum(['stacked','grid']), choiceRadius:px(0,30), choicePadding:px(8,24),
  choicePrice:z.enum(['right','below']), optionImage:z.boolean(),
  calendar:z.enum(['month','strip','native']), dayRadius:px(0,24), slots:z.enum(['grid','list']),
  selectedDate:z.enum(['accent','outline']), unavailableDate:z.enum(['muted','strike']), legend:z.boolean(),
  checkout:z.enum(['stacked','split']), summary:z.enum(['expanded','compact']), total:z.enum(['strong','normal']),
  paymentSurface:z.enum(['white','tint']), panelRadius:px(0,30),
  indicator:z.enum(['gloss','flat','thin']), progressLabel:z.enum(['auto','phase']),
  trackHeight:px(8,32), glow:px(0,60), motion:z.enum(['fade','slide','none']),
  intensity:px(0,100), duration:px(0,600),
  selectedBorder:px(1,4), focusOutline:px(2,5), disabledOpacity:px(55,90), error:z.enum(['red','berry','rust']),
  responsive:z.strictObject({mobile:device,tablet:device,desktop:device}),
});
export type Appearance=z.infer<typeof appearanceSchema>;
export const defaultAppearance:Appearance=appearanceSchema.parse({
  theme:'glass',accent:'#7A5CFF',layout:'centered',width:'auto',font:'Inter',
  titleWeight:'700',bodyWeight:'400',titleSize:27,descriptionSize:14,priceSize:28,labelSize:12,lineHeight:1.5,
  imageFit:'cover',imagePosition:'center',imageRatio:'auto',blur:24,softness:18,imageRadius:17,imageShadow:true,
  radius:24,transparency:42,shadow:true,buttonRadius:11,buttonHeight:46,buttonFill:'gradient',
  buttonWeight:'600',buttonShadow:18,hover:'lift',fieldStyle:'outlined',fieldRadius:8,fieldHeight:44,
  fieldBorder:1,labelPosition:'above',focusColor:'accent',optionStyle:'cards',selection:'tint',choiceLayout:'stacked',
  choiceRadius:10,choicePadding:12,choicePrice:'right',optionImage:true,calendar:'month',dayRadius:7,
  slots:'grid',selectedDate:'accent',unavailableDate:'muted',legend:true,
  checkout:'stacked',summary:'expanded',total:'strong',paymentSurface:'white',panelRadius:10,
  indicator:'gloss',progressLabel:'auto',trackHeight:25,glow:28,motion:'fade',intensity:35,duration:220,
  selectedBorder:1,focusOutline:2,disabledOpacity:55,error:'red',responsive:{mobile:{},tablet:{},desktop:{}},
});

/** What a base theme looks like before anybody has changed something. */
export function themeAppearance(theme:Appearance['theme']):Appearance{
  if(theme==='minimal')return {...defaultAppearance,theme,shadow:false,radius:14,imageRadius:10,imageShadow:false,blur:0,
    buttonFill:'solid',buttonShadow:0,indicator:'thin',glow:0,motion:'none'};
  if(theme==='classic')return {...defaultAppearance,theme,accent:'#665848',shadow:false,radius:5,imageRadius:5,imageShadow:false,blur:0,
    buttonFill:'solid',buttonRadius:4,buttonShadow:0,indicator:'flat',trackHeight:10,glow:0,motion:'none',fieldRadius:4};
  return defaultAppearance;
}
/** Another base theme. What was changed by hand stays. */
export function withTheme(value:Appearance,theme:Appearance['theme']):Appearance{
  const old=themeAppearance(value.theme),next=themeAppearance(theme);
  return appearanceSchema.parse(Object.fromEntries((Object.keys(next) as (keyof Appearance)[]).map(key=>[key,key==='theme'||value[key]===old[key]?next[key]:value[key]])));
}

// This order is a wire format. New properties require an explicit format version.
// Public links are snapshots, never pointers to a mutable private draft.
const keys = [
  'theme','accent','layout','width','font','titleWeight','bodyWeight','titleSize','descriptionSize','priceSize','labelSize','lineHeight',
  'imageFit','imagePosition','imageRatio','blur','softness','imageRadius','imageShadow','radius','transparency','shadow',
  'buttonRadius','buttonHeight','buttonFill','buttonWeight','buttonShadow','hover',
  'fieldStyle','fieldRadius','fieldHeight','fieldBorder','labelPosition','focusColor',
  'optionStyle','selection','choiceLayout','choiceRadius','choicePadding','choicePrice','optionImage',
  'calendar','dayRadius','slots','selectedDate','unavailableDate','legend',
  'checkout','summary','total','paymentSurface','panelRadius','indicator','progressLabel',
  'trackHeight','glow','motion','intensity','duration','selectedBorder','focusOutline','disabledOpacity','error','responsive',
] as const satisfies readonly (keyof Appearance)[];
const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function encodeAppearance(input: Appearance, logoId?: string) {
  const value=appearanceSchema.parse(input);
  if (logoId!==undefined&&!id.test(logoId)) throw Error('Invalid media reference');
  // All supported choices are ASCII. Encoding removes quotes and markup delimiters from links.
  const payload=JSON.stringify([1,...keys.map(key=>value[key]),logoId??null]);
  const hash='#bl5-'+btoa(payload).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  if(hash.length>1800)throw Error('Appearance is too large');
  return hash;
}

export function decodeAppearance(raw:string):{value:Appearance;logoId?:string}|null{
  if(typeof raw!=='string'||raw.length>1800||!/^#bl5-[a-zA-Z0-9_-]+$/.test(raw))return null;
  try{
    const fields:unknown=JSON.parse(atob(raw.slice(5).replaceAll('-','+').replaceAll('_','/')));
    if(!Array.isArray(fields)||fields[0]!==1||fields.length!==keys.length+2)return null;
    const logoId=fields.at(-1);
    if(logoId!==null&&(typeof logoId!=='string'||!id.test(logoId)))return null;
    const value=appearanceSchema.parse(Object.fromEntries(keys.map((key,i)=>[key,fields[i+1]])));
    if(encodeAppearance(value,logoId??undefined)!==raw)return null;
    return {value,...(logoId?{logoId}:{})};
  }catch{return null;}
}
