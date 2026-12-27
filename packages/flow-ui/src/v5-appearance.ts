import type {CSSProperties} from 'react';
import {z} from 'zod';
import {siteContrast} from '@lumin/workflow';
import './v5-appearance.css';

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

// Derive an accessible dark ink from even very pale accents. Preserve the original
// swatch for decoration. Secure fields and provider-owned styles are never targets.
function ink(color:string){
  for(let scale=1;scale>0;scale-=.025){
    const shade='#'+[1,3,5].map(i=>Math.round(parseInt(color.slice(i,i+2),16)*scale).toString(16).padStart(2,'0')).join('');
    if(siteContrast(shade,'#FFFFFF')>=5.5)return shade;
  }
  return '#19162C';
}
const fonts={
  Inter:'"V5 Inter", Arial, sans-serif','System Sans':'system-ui, sans-serif',
  Manrope:'"V5 Manrope", "Trebuchet MS", sans-serif',Lato:'"V5 Lato", Verdana, sans-serif',
  'Playfair Display':'"V5 Playfair", Georgia, serif',
};
export function appearanceProps(value:Appearance){
  const a=appearanceSchema.parse(value);
  const widths={auto:a.layout==='split'?'780px':'552px',compact:'390px',standard:'600px',wide:'840px'};
  const tone=ink(a.accent);
  const vars:Record<string,string>={
    '--v5-accent':a.accent,'--v5-ink':tone,'--v5-font':fonts[a.font],'--v5-line':String(a.lineHeight),
    '--v5-body-weight':a.bodyWeight,'--v5-title-weight':a.titleWeight,'--v5-button-weight':a.buttonWeight,
    '--v5-fit':a.imageFit,'--v5-position':a.imagePosition,
    '--v5-ratio':({auto:'2.54',wide:'16/9',landscape:'4/3',square:'1'})[a.imageRatio],
    '--v5-blur':a.blur+'%','--v5-glass':(100-a.transparency)+'%',
    '--v5-button-shadow':a.buttonShadow+'%','--v5-glow':a.glow+'%',
    '--v5-duration':a.duration+'ms','--v5-motion':String(a.intensity/100),
    '--v5-focus':a.focusColor==='accent'?tone:'#17142c','--v5-disabled':String(a.disabledOpacity/100),
    '--v5-error':({red:'#aa2029',berry:'#9b1259',rust:'#933c07'})[a.error],
  };
  for(const key of ['titleSize','descriptionSize','priceSize','labelSize','softness','imageRadius','radius',
    'buttonHeight','buttonRadius','fieldHeight','fieldRadius','fieldBorder','choiceRadius','choicePadding',
    'dayRadius','panelRadius','trackHeight','selectedBorder','focusOutline'] as const)vars['--v5-'+key]=a[key]+'px';
  for(const name of ['mobile','tablet','desktop'] as const){
    const d=a.responsive[name],prefix='--v5-'+name+'-';
    vars[prefix+'width']=widths[d.width??a.width];
    vars[prefix+'pad']=(d.padding??(name==='mobile'?12:16))+'px';
    vars[prefix+'gap']=(d.gap??12)+'px';
    vars[prefix+'cols']=(d.columns??(a.choiceLayout==='grid'?'two':'one'))==='two'?'2':'1';
    vars[prefix+'wrap']=d.balance===false?'wrap':'balance';
    vars[prefix+'split']=d.stack?'minmax(0,1fr)':'repeat(2,minmax(0,1fr))';
  }
  return {
    className:'v5-appearance',style:vars as CSSProperties,'data-theme':a.theme,'data-layout':a.layout,'data-width':a.width,
    'data-shadow':a.shadow,'data-image-shadow':a.imageShadow,'data-image-fit':a.imageFit,
    'data-fill':a.buttonFill,'data-hover':a.hover,'data-field':a.fieldStyle,'data-label':a.labelPosition,
    'data-choice':a.optionStyle,'data-selection':a.selection,'data-choice-price':a.choicePrice,'data-option-image':a.optionImage,
    'data-selected-date':a.selectedDate,'data-unavailable-date':a.unavailableDate,'data-slots':a.slots,
    'data-summary':a.summary,'data-checkout':a.checkout,'data-total':a.total,'data-payment-surface':a.paymentSurface,
    'data-indicator':a.indicator,'data-progress-label':a.progressLabel,'data-motion':a.motion,
  };
}
