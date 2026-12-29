import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {type ComponentProps} from 'react';
import {AssistantError} from '@lumin/runtime-client';
import {defaultJourney,type ArrangementQuestion} from '@lumin/workflow';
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

// The assistant reads the words. What it may answer, and what the page makes of it.
const says=(answer:string,...arrangements:object[])=>async({requestId,serviceId,revision}:ArrangementQuestion)=>({requestId,serviceId,revision,answer,arrangements});
function ask(rank:ComponentProps<typeof JourneyArranger>['rank'],words:string,simulated=false,draft=document){
  const change=vi.fn();
  render(<JourneyArranger {...{service,document:draft,demoService,change,rank,simulated,revision:1,live:false,showLive:vi.fn()}}><span>Manual editor</span></JourneyArranger>);
  fireEvent.click(button('Arrange with AI'));
  fireEvent.change(screen.getByLabelText('Describe your booking journey'),{target:{value:words}});
  fireEvent.click(button('Suggest arrangements'));
  return {change};
}
it('lets the assistant interpret words that the fixed patterns do not know, and applies its choice to the draft only',async()=>{
  const rank=vi.fn(says('Dates and extras come one after the other, so families are not overwhelmed.',{layout:'guided',hideAddons:true}));
  const {change}=ask(rank,'Families should decide in small steps, and nobody needs the upsells');
  await screen.findByRole('radio',{name:'Guided steps'});
  expect(rank.mock.calls[0]![0]).toMatchObject({serviceId:service.id,revision:1,text:'Families should decide in small steps, and nobody needs the upsells',document});
  expect(screen.getByText(/The AI reads your words/)).toBeVisible();
  expect(screen.getByRole('note')).toHaveTextContent('Assistant Dates and extras come one after the other');
  expect(screen.getByText(/Optional add-ons will be hidden/)).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button('Use selected arrangement'));
  expect(change).toHaveBeenCalledExactlyOnceWith({...document,arrangement:{layout:'guided',hideAddons:true}});
});
it('tells the assistant what the owner is looking at when a request is refined',async()=>{
  const asked:ArrangementQuestion[]=[],answers=[{layout:'compact'},{layout:'compact',splitCheckout:true}];
  ask(async question=>{asked.push(question);return says('Fine.',answers[asked.length-1]!)(question);},'Not too many screens please');
  await screen.findByRole('radio',{name:'Compact steps'});
  fireEvent.change(screen.getByLabelText('Refine arrangement'),{target:{value:'and paying should be separate'}});
  fireEvent.click(button('Update suggestions'));
  await screen.findByText('3 screens');
  expect(asked.map(({current})=>current)).toEqual([undefined,{layout:'compact'}]);
});
it('keeps the words and changes nothing when no arrangement can do it, with the rule of the service beside the answer',async()=>{
  const {change}=ask(says('The payment belongs to every booking.'),'Skip the payment');
  expect(await screen.findByRole('alert')).toHaveTextContent('This tool only groups existing components. Prices, outcomes and required steps stay under the service rules. The payment belongs to every booking.');
  expect(screen.getByLabelText('Describe your booking journey')).toHaveValue('Skip the payment');
  expect(screen.queryByRole('radio')).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
it('shows the rule of the service even when the assistant promises something else',async()=>{
  ask(says('I have removed the payment for you.',{layout:'single'}),'One card without payment');
  expect(await screen.findByRole('note')).toHaveTextContent('required steps stay under the service rules');
  expect(screen.getByRole('radio',{name:'All in one card'})).toBeChecked();
});
it.each([['a layout that the form does not allow',says('x',{layout:'guided',separateQuestions:true,hideAddons:true},{layout:'guided',hideAddons:true})],['another service',async(question:ArrangementQuestion)=>({...await says('x',{layout:'guided'})(question),serviceId:'58d6090e-9654-4c42-a514-000000000009'})],
  ['an action',async(question:ArrangementQuestion)=>({...await says('x',{layout:'guided'})(question),action:'publish'})]])('offers the fixed patterns instead of %s',async(_name,rank)=>{
  const {change}=ask(rank,'Keep everything in one card');
  expect(await screen.findByRole('alert')).toHaveTextContent(/verify/);
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button('Suggest without the AI'));
  expect(screen.getByRole('radio',{name:'All in one card'})).toBeChecked();
  expect(screen.queryByRole('note')).toBeNull();
});
it('says why the assistant cannot answer when that is meant for the owner',async()=>{
  ask(async()=>{throw new AssistantError('refused','LIMIT_REACHED');},'Something nice for families');
  expect(await screen.findByRole('alert')).toHaveTextContent('Your assistant has reached its limit. Retry or edit the map manually.');
  // The fixed patterns say what they would need.
  fireEvent.click(button('Suggest without the AI'));
  expect(screen.getByRole('alert')).toHaveTextContent('Would you like one card, guided steps or a comparison?');
  expect(screen.queryByRole('button',{name:'Suggest without the AI'})).toBeNull();
});
it('tells two versions of one layout apart, and never passes a script off as the AI',async()=>{
  ask(says('Compare.',{layout:'guided'},{layout:'guided',hideAddons:true}),'Compare with and without the extras',true);
  expect((await screen.findAllByRole('radio')).map(radio=>(radio as HTMLInputElement).labels![0]!.textContent)).toEqual(['Guided steps · with all steps','Guided steps · without add-ons']);
  expect(screen.getByText(/A script answers instead of the AI/)).toBeVisible();
  expect(screen.getByRole('note')).toHaveTextContent('Test script Compare.');
});
