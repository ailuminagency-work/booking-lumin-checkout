import {useState} from 'react';
import {it, expect, vi} from 'vitest';
import {render, fireEvent} from '@testing-library/react';
import type {BookingState} from '@lumin/runtime-client';
import {websiteFixture} from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import {JourneySurface} from '@lumin/flow-ui/src/JourneySurface';
import {BookingFields, type Configuration, configurationFields, updatedConfiguration} from './customer-runtime-form';
import type {CalendarDesign} from '@lumin/flow-ui/src/journey-calendar';

const website=websiteFixture();
// The clock has reached March in UTC, but it is still leap day in Aruba.
const state:BookingState={website,phase:'CONFIGURE',options:[],answers:{},customer:{},quote:null,
  hold:null,minimumAge:null,paymentId:null,reference:null,now:'2028-03-01T01:00:00Z'};

function mount(design?:CalendarDesign, source=state, initial:Configuration={}) {
  const change=vi.fn(),submit=vi.fn();
  function Form() {
    const [answers,setAnswers]=useState(initial);
    const fields=configurationFields(source.website.contract,answers).filter(f=>f.inputType==='date');
    return <form onSubmit={e=>{e.preventDefault();submit();}}>
      <BookingFields state={source} fields={fields} values={answers} calendar={design}
        update={(key,value)=>{change(key,value);setAnswers(old=>updatedConfiguration(source,old,key,value));}}/>
    </form>;
  }
  const view=render(<Form/>);
  const button=(name:string)=>view.getByRole('button',{name});
  const input=(label='Date')=>view.getByLabelText(label,{exact:true}) as HTMLInputElement;
  return {button,change,submit,input,view};
}

it('keeps the native input alone by default',()=>{
  const {view,input,change}=mount();
  expect(view.queryByRole('button')).toBeNull();
  expect(input().type).toBe('date');
  expect(input().min).toBe('2028-02-29');
  fireEvent.change(input(),{target:{value:'2028-03-04'}});
  expect(change).toHaveBeenCalledWith('date','2028-03-04');
});

it('uses business today for month bounds and leap day, never infers availability and never submits a date click',()=>{
  const {button,change,input,submit}=mount('month');
  expect(input().min).toBe('2028-02-29');
  expect(button('Previous month')).toBeDisabled();
  expect(button('Monday, February 28, 2028')).toBeDisabled();
  const today=button('Tuesday, February 29, 2028');
  expect(today.getAttribute('aria-current')).toBe('date');
  fireEvent.click(today);
  expect(change).toHaveBeenCalledWith('date','2028-02-29');
  expect(today.getAttribute('aria-pressed')).toBe('true');
  expect(input().value).toBe('2028-02-29');
  fireEvent.click(button('Next month'));
  expect(change).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it('moves one keyboard tab stop across months without committing dates until selected',()=>{
  const {button,change,view}=mount('month');
  const today=button('Tuesday, February 29, 2028');
  today.focus();
  fireEvent.keyDown(today,{key:'ArrowRight'});
  const march=button('Wednesday, March 1, 2028');
  expect(march).toHaveFocus();
  fireEvent.keyDown(march,{key:'End'});
  const end=button('Friday, March 31, 2028');
  expect(end).toHaveFocus();
  fireEvent.keyDown(end,{key:'PageDown'});
  expect(button('Sunday, April 30, 2028')).toHaveFocus();
  expect(view.container.querySelectorAll('.calendar-date[tabindex="0"]')).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
});

it('lets guests page the week strip, type a date, or pick another date in the business timezone',()=>{
  const {button,change,view,input}=mount('strip');
  expect(view.container.querySelectorAll('.calendar-date')).toHaveLength(7);
  expect(button('Previous week')).toBeDisabled();
  fireEvent.click(button('Next week'));
  fireEvent.click(button('Tuesday, March 7, 2028'));
  expect(change).toHaveBeenCalledWith('date','2028-03-07');
  fireEvent.change(input(),{target:{value:'2028-12-31'}});
  expect(button('Sunday, December 31, 2028').getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(button('Sunday, December 31, 2028'),{key:'ArrowRight'});
  expect(button('Monday, January 1, 2029')).toHaveFocus();
  expect(input().value).toBe('2028-12-31');
});

it('keeps return selections subject to the current pickup, period count and duration',()=>{
  const step=website.contract.steps[0]!;
  const rental:BookingState={...state,website:{...website,contract:{...website.contract,
    periodMinutes:2880,minPeriods:1,maxPeriods:3,steps:[
      {...step,id:'pickup_date',kind:'pickup_date',inputType:'date',label:'Pickup'},
      {...step,id:'return_date',kind:'return_date',inputType:'date',label:'Return'},
    ]}}};
  const {input,view,change}=mount('month',rental,{date:'2028-03-01'});
  const end=input('Return');
  expect([end.min,end.max,end.step]).toEqual(['2028-03-03','2028-03-07','2']);
  const controls=view.getByRole('group',{name:'Return calendar'});
  const available=()=>[...controls.querySelectorAll<HTMLButtonElement>('.calendar-date:enabled')];
  expect(available().map(el=>el.textContent)).toEqual(['3','5','7']);
  fireEvent.click(available()[1]!);
  expect(change).toHaveBeenCalledWith('return_date','2028-03-05');
  fireEvent.change(input('Pickup'),{target:{value:'2028-03-06'}});
  expect([end.min,end.max]).toEqual(['2028-03-08','2028-03-12']);
  expect(end.value).toBe('');
  expect(end.validity.valueMissing).toBe(true);
  expect(available().map(el=>el.textContent)).toEqual(['8','10','12']);
});

it.each(['native','strip','month'] as const)('counts the fallback date in %s preview progress',design=>{
  const view=render(<JourneySurface contract={website.contract} calendar={design} showProgress/>);
  const date=view.getByLabelText('Date',{exact:true}) as HTMLInputElement;
  expect(date.required).toBe(true);
  expect(date.min).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const progress=view.getByRole('progressbar') as HTMLProgressElement;
  const initial=progress.value;
  expect(progress.max).toBe(view.container.querySelectorAll('input:required, select:required').length);
  fireEvent.change(date,{target:{value:date.min}});
  expect(progress.value).toBe(initial+1);
  fireEvent.change(date,{target:{value:''}});
  expect(progress.value).toBe(initial);
});

it('preserves a valid return but clears an off-period return and any return after pickup removal',()=>{
  const step=website.contract.steps[0]!;
  const rental:BookingState={...state,website:{...website,contract:{...website.contract,
    periodMinutes:2880,minPeriods:1,maxPeriods:3,steps:[
      {...step,id:'pickup_date',kind:'pickup_date',inputType:'date',label:'Pickup'},
      {...step,id:'return_date',kind:'return_date',inputType:'date',label:'Return'},
    ]}}};
  const {input}=mount('native',rental,{date:'2028-03-01',return_date:'2028-03-05'});
  expect(input('Return').step).toBe('2');
  fireEvent.change(input('Pickup'),{target:{value:'2028-03-03'}});
  expect(input('Return').value).toBe('2028-03-05');
  fireEvent.change(input('Pickup'),{target:{value:'2028-03-02'}});
  expect(input('Return').value).toBe('');
  fireEvent.change(input('Return'),{target:{value:'2028-03-06'}});
  fireEvent.change(input('Pickup'),{target:{value:''}});
  expect(input('Return').value).toBe('');
});

it('removes stale dependent dates in a rental preview, with no additional fallback control',()=>{
  const step=website.contract.steps[0]!;
  const view=render(<JourneySurface contract={{...website.contract,
    periodMinutes:1440,minPeriods:1,maxPeriods:3,steps:[
      {...step,id:'pickup_date',kind:'pickup_date',inputType:'date',label:'Pickup'},
      {...step,id:'return_date',kind:'return_date',inputType:'date',label:'Return'},
    ]}} calendar="native" showProgress/>);
  const date=view.getByLabelText('Pickup',{exact:true});
  const end=view.getByLabelText('Return',{exact:true}) as HTMLInputElement;
  expect(view.queryByLabelText('Date',{exact:true})).toBeNull();
  fireEvent.change(date,{target:{value:'2052-01-31'}});
  expect([end.min,end.max]).toEqual(['2052-02-01','2052-02-03']);
  fireEvent.change(end,{target:{value:'2052-02-03'}});
  fireEvent.change(date,{target:{value:'2052-02-01'}});
  expect(end.value).toBe('2052-02-03');
  fireEvent.change(date,{target:{value:'2052-02-03'}});
  expect(end.value).toBe('');
  expect((view.getByRole('progressbar') as HTMLProgressElement).value).toBe(1);
});
