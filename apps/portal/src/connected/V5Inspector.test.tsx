import {useState,type ComponentProps} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {appearanceProps,defaultAppearance,type Appearance} from '@lumin/flow-ui/src/v5-appearance';
import {V5Inspector} from './V5Inspector';

afterEach(()=>{cleanup();vi.restoreAllMocks();});
function Studio(props:Partial<ComponentProps<typeof V5Inspector>>){
  const [value,update]=useState<Appearance>(defaultAppearance);
  const [context,show]=useState('');
  return <>
    <V5Inspector value={value} onChange={update} context={context} onContext={show}
      themes={[]} canCatalog={false} canCalendar={false} {...props}/>
    <div {...appearanceProps(value)} data-testid="guest">
      {['image','button','choice','field','calendar','checkout','progress'].map(key=>
        <button type="button" key={key} onClick={()=>show(key)}>Inspect {key}</button>)}
    </div>
    <output data-testid="current">{JSON.stringify(value)}</output>
  </>;
}
function current():Appearance{return JSON.parse(screen.getByTestId('current').textContent!);}
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const choose=(name:string,value:string)=>fireEvent.change(screen.getByRole('combobox',{name}),{target:{value}});
const slide=(name:string,value:number)=>fireEvent.change(screen.getByRole('slider',{name}),{target:{value}});
const advanced=()=>click('Advanced appearance');

it('uses the approved warm Classic palette and restores the violet Glass palette',()=>{
  render(<Studio/>);
  click('Classic');expect(current().accent).toBe('#665848');
  click('Glass');expect(current().accent).toBe('#7A5CFF');
});
it('keeps presentation changes out of saved service and layout rules',()=>{
  const onLogo=vi.fn();
  render(<Studio onLogo={onLogo} initials="BL"/>);
  expect(screen.getByText('No logo selected')).toBeVisible();
  click('Change');expect(onLogo).toHaveBeenCalledTimes(1);
  for(const name of ['Calendar first','Service catalog'])expect(screen.getByRole('option',{name})).toBeDisabled();
  choose('Layout','split');choose('Card width','compact');choose('Font','Playfair Display');
  click('Accent color #7A5CFF');
  fireEvent.change(screen.getByLabelText('HEX'),{target:{value:'javascript:bad'}});
  expect(screen.getByRole('button',{name:'Apply color'})).toBeDisabled();
  click('Choose #0F766E');click('Apply color');
  click('Minimal');expect(current().indicator).toBe('thin');
  click('Classic');expect(current().radius).toBe(5);
  click('Glass');
  expect(current()).toEqual({...defaultAppearance,accent:'#0F766E',layout:'split',width:'compact',font:'Playfair Display'});
  expect(screen.getByTestId('guest').style.getPropertyValue('--v5-accent')).toBe('#0F766E');
});
it('shows the same settings in the overview and every contextual inspector, including local reset',()=>{
  render(<Studio/>);
  click('Cards & images');slide('Lower-edge blur',40);
  click('Inspect image');
  expect(screen.getByRole('button',{name:'← Appearance'})).toHaveFocus();
  expect(screen.getByRole('slider',{name:'Lower-edge blur'})).toHaveValue('40');
  slide('Image corner radius',9);click('← Appearance');
  expect(current().imageRadius).toBe(9);
  click('Buttons & fields');slide('Button height',52);choose('Selection state','border');choose('Field style','filled');
  click('Inspect button');expect(screen.getByRole('slider',{name:'Button height'})).toHaveValue('52');
  click('Reset button styles');expect(current().buttonHeight).toBe(46);
  click('Inspect choice');expect(screen.getByRole('combobox',{name:'Selection state'})).toHaveValue('border');
  click('Inspect field');expect(screen.getByRole('combobox',{name:'Field style'})).toHaveValue('filled');
  click('← Appearance');click('Calendar & checkout');choose('Calendar layout','strip');choose('Order summary','compact');
  click('Inspect calendar');expect(screen.getByRole('combobox',{name:'Calendar layout'})).toHaveValue('strip');
  click('Inspect checkout');expect(screen.getByRole('combobox',{name:'Order summary'})).toHaveValue('compact');
  click('← Appearance');click('Progress & motion');choose('Progress label','phase');slide('Edge glow',36);
  click('Inspect progress');expect(screen.getByRole('slider',{name:'Edge glow'})).toHaveValue('36');
  click('Reset progress styles');expect(current().progressLabel).toBe('auto');expect(current().imageRadius).toBe(9);
});
it('limits a responsive reset to the selected container and retains state and typography edits',()=>{
  render(<Studio/>);
  advanced();click('Typography Titles, labels, prices and supporting text');
  slide('Service title',34);
  click('← Advanced appearance');click('Responsive behavior Width, spacing and wrapping by container size');
  choose('Card width','compact');click('Tablet');slide('Element gap',17);
  click('Mobile');click('Reset mobile overrides');
  expect(current().responsive).toEqual({mobile:{},tablet:{gap:17},desktop:{}});
  click('← Advanced appearance');click('Component states Selected, focus, disabled and error styles');
  slide('Focus outline',4);choose('Error color','berry');
  click('Inspect button');click('← Component states');
  expect(current()).toMatchObject({error:'berry',titleSize:34,focusOutline:4});
  expect(screen.getByRole('heading',{name:'Component states'})).toBeVisible();
});
it('waits for verified theme saving and confines reset to an explicitly confirmed draft change',async()=>{
  const save=vi.fn().mockRejectedValueOnce(new Error('Please reload before saving.')).mockResolvedValueOnce(undefined);
  render(<Studio onSaveTheme={save} themes={[{name:'Saved',value:{...defaultAppearance,accent:'#2563EB',layout:'calendar'}}]}/>);
  advanced();click('Theme management Save a reusable theme or reset styles');
  click('Apply Saved');
  expect(current()).toMatchObject({layout:'centered',accent:'#2563EB'});
  click('Save as reusable theme');
  const dialog=within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Theme name'),{target:{value:'saved'}});
  expect(dialog.getByRole('button',{name:'Save theme'})).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Theme name'),{target:{value:'  Sky  '}});
  click('Save theme');expect(await dialog.findByText('Please reload before saving.')).toBeVisible();
  expect(save).toHaveBeenCalledWith('Sky');click('Save theme');
  expect(await screen.findByRole('button',{name:'Reset to Glass defaults'})).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  click('Reset to Glass defaults');click('Cancel');
  expect(current().accent).toBe('#2563EB');
  click('Reset to Glass defaults');click('Reset draft');expect(current()).toEqual(defaultAppearance);
});
