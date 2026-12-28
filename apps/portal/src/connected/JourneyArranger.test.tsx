import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {type ComponentProps} from 'react';
import {defaultJourney} from '@lumin/workflow';
import {createStore} from '../data/mockTenant';
import {journeyOffering} from '../demo-onboarding/demoJourney';
import {JourneyArranger} from './JourneyArranger';

const demoService=createStore().services.find(s=>s.name==='Premium Detail Package')!;
const service=journeyOffering(demoService)!;
const document=defaultJourney(service);
const button=(name:string)=>screen.getByRole('button',{name});
function open(rank?:ComponentProps<typeof JourneyArranger>['rank']){
  const change=vi.fn(),showLive=vi.fn();
  const page=(revision=1)=><JourneyArranger {...{service,document,demoService,change,rank,revision,live:false,showLive}}>
    <span>Manual editor</span>
  </JourneyArranger>;
  const view=render(page());
  fireEvent.click(button('Arrange with AI'));
  fireEvent.change(screen.getByLabelText('Describe your booking journey'),{target:{value:'Compare arrangements. No add-ons.'}});
  fireEvent.click(button('Suggest arrangements'));
  return {change,showLive,update:()=>view.rerender(page(2))};
}
afterEach(cleanup);

it('ignores canceled, duplicate and late rankings without replacing the manual draft',async()=>{
  let resolve!:(value:unknown)=>void;
  const result=new Promise<unknown>(finish=>{resolve=finish;});
  const rank=vi.fn(()=>result);
  const {change}=open(rank);
  fireEvent.keyDown(screen.getByLabelText('Describe your booking journey'),{ctrlKey:true,key:'Enter'});
  expect(rank).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Cancel'));
  fireEvent.click(button('Edit manually in journey map'));
  await act(async()=>resolve({action:'publish'}));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Manual editor')).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});
it.each([false,true])('retains the instruction on refusal or transport failure (%s)',async fail=>{
  const {change}=open(async()=>{if(fail)throw Error('secret');return {refused:true};});
  expect(await screen.findByRole('alert')).not.toHaveTextContent('secret');
  expect(screen.getByLabelText('Describe your booking journey')).toHaveValue('Compare arrangements. No add-ons.');
  expect(button('Suggest arrangements')).toBeEnabled();
  expect(change).not.toHaveBeenCalled();
});
it('checks the same revision again on apply and rejects stale rankings',async()=>{
  const {change,update}=open(async({requestId,revision,serviceId})=>({requestId,revision,serviceId,layouts:['guided']}));
  await screen.findByRole('radio',{name:'Guided steps'});
  update();
  fireEvent.click(button('Use selected arrangement'));
  expect(screen.getByRole('alert')).toHaveTextContent('draft has changed');
  expect(change).not.toHaveBeenCalled();
});
it('shows local choices, honors no add-ons and never writes just from choosing a card',()=>{
  const {change,showLive}=open();
  expect(screen.getByText(/AI is unavailable/)).toBeVisible();
  fireEvent.click(screen.getByRole('radio',{name:'Guided steps'}));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button('Use selected arrangement'));
  expect(change).toHaveBeenCalledExactlyOnceWith({...document,arrangement:{layout:'guided',hideAddons:true}});
  expect(showLive).toHaveBeenCalledWith(true);
});

it('keeps the same service and required steps when restoring add-ons in a follow-up',()=>{
  const {change}=open();
  fireEvent.change(screen.getByLabelText('Refine arrangement'),{target:{value:'Guided steps with optional add-ons.'}});
  fireEvent.click(button('Update suggestions'));
  expect(screen.getByRole('radio',{name:'Guided steps'})).toBeChecked();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button('Use selected arrangement'));
  expect(change).toHaveBeenCalledExactlyOnceWith({...document,arrangement:{layout:'guided'}});
});

it('explains inquiry-only requests without changing or publishing the booking draft',()=>{
  const {change}=open();
  fireEvent.change(screen.getByLabelText('Refine arrangement'),{target:{value:'Inquiry only'}});
  fireEvent.click(button('Update suggestions'));
  expect(screen.getByRole('alert')).toHaveTextContent(/requires a reservation and checkout/);
  expect(button('Use selected arrangement')).toBeDisabled();
  expect(change).not.toHaveBeenCalled();
});
