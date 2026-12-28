import type {CSSProperties} from 'react';
import {appearanceSchema,siteContrast,type Appearance} from '@lumin/workflow';
import './v5-appearance.css';

// The settings themselves are shared with the server, which has no styles.
export {appearanceSchema,defaultAppearance,type Appearance,type ResponsiveStyle} from '@lumin/workflow';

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
