import {describe,expect,it} from 'vitest';
import {siteContrast} from '@lumin/workflow';
import {appearanceProps,appearanceSchema,defaultAppearance} from '../src/v5-appearance';

describe('shared booking appearance',()=>{
  it('accepts only bounded appearance values, excluding asset data, workflow and payment settings',()=>{
    for(const invalid of [
      {accent:'#fff'},{accent:'url(https://invalid.test)'},{accent:'#000000\n'},
      {font:'arbitrary;display:none'},{font:'Inter, serif'},{imageFit:'fill'},{motion:'spin'},
      {duration:-10},{buttonHeight:14},{fieldHeight:18},{focusOutline:0},{labelSize:7},
      {descriptionSize:NaN},{lineHeight:3},{disabledOpacity:10},{calendar:'sold-out'},
      {photos:['data:image/png;base64,...']},{serviceId:'123'},{contactFirst:true},{paymentRequired:false},
      {responsive:{...defaultAppearance.responsive,mobile:{width:500}}},
      {responsive:{...defaultAppearance.responsive,tablet:{customCSS:'*{}'}}},
    ]){
      expect(appearanceSchema.safeParse({...defaultAppearance,...invalid}).success,JSON.stringify(invalid)).toBe(false);
    }
    expect(appearanceSchema.parse(defaultAppearance)).toEqual(defaultAppearance);
  });
  it('derives contrast-safe text for pale accents without changing the original accent',()=>{
    for(const accent of ['#FFFFFF','#FEFE00','#7A5CFF','#0F766E','#010203']){
      const props=appearanceProps({...defaultAppearance,accent});
      const css=props.style as Record<string,string>;
      expect(css['--v5-accent']).toBe(accent);
      expect(siteContrast(css['--v5-ink']!,'#FFFFFF')).toBeGreaterThanOrEqual(5.5);
    }
  });
  it('resolves responsive overrides against inherited values independently for every size',()=>{
    const a=appearanceProps({...defaultAppearance,width:'wide',choiceLayout:'grid',
      responsive:{mobile:{width:'compact',columns:'one',padding:20,stack:true},tablet:{gap:18},desktop:{}}});
    expect(a.className).toBe('v5-appearance');
    expect(a.style).toMatchObject({
      '--v5-mobile-width':'390px','--v5-tablet-width':'840px','--v5-desktop-width':'840px',
      '--v5-mobile-cols':'1','--v5-tablet-cols':'2','--v5-mobile-pad':'20px','--v5-tablet-gap':'18px',
      '--v5-mobile-split':'minmax(0,1fr)','--v5-desktop-gap':'12px',
    });
    expect(defaultAppearance.responsive).toEqual({mobile:{},tablet:{},desktop:{}});
  });
});
