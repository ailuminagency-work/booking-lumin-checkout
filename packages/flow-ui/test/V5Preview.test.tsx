// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {defaultAppearance as value} from '../src/v5-appearance';
import {V5Frame, V5Preview, type PreviewStep, type PreviewService, type V5PreviewProps} from '../src/V5Preview';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const service:PreviewService={id:'one',name:'Workshop',price:8500,currency:'USD',duration:60};
const make=(kind:PreviewStep['kind'],label:string=kind):PreviewStep=>({kind,id:kind,label});
const guided=[make('service'),make('schedule'),make('questions'),make('review'),make('payment'),make('confirmation')];

function Session(overrides:Partial<V5PreviewProps>) {
  const [index,onIndex]=useState(overrides.index??0);
  return <V5Preview value={value} services={[service]} serviceId="one" onService={()=>{}}
    steps={guided} testing {...overrides} index={index} onIndex={onIndex}/>;
}
const button=(name:string)=>screen.getByRole('button',{name}) as HTMLButtonElement;
function click(name='Continue') {fireEvent.click(button(name));}
function input(label:string,value:string) {fireEvent.change(screen.getByLabelText(label),{target:{value}});}
function contact() {input('Full name','Example');input('Email','sample@example.test');}

it('keeps the guided path entirely local and gates simulated confirmation on a successful retry',()=>{
  const fetcher=vi.fn();
  vi.stubGlobal('fetch',fetcher);
  const write=vi.spyOn(Storage.prototype,'setItem');
  const open=vi.spyOn(window,'open');
  render(<Session scenario="declined"/>);
  expect(screen.getByText('Step 1 of 6')).toBeTruthy();
  expect(screen.getByText('$85.00')).toBeTruthy();
  click();
  expect(button('Continue').disabled).toBe(true);
  click('10:00 AM');click();click();
  expect(document.activeElement).toBe(screen.getByLabelText('Full name'));
  input('Full name','Example');input('Email','invalid');click();
  expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  expect(screen.getByDisplayValue('Example')).toBeTruthy();
  input('Email','sample@example.test');click();click();
  expect(screen.getByRole('alert').textContent).toContain('failed');
  expect(screen.queryByText('Example confirmation')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  click('Retry test payment');
  expect(screen.getByText('Example confirmation')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('No booking');
  click('Start over');click();
  expect(button('Continue').disabled).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('uses keyboard calendar navigation and clears stale slots when another date is selected',()=>{
  render(<Session scenario="no-availability" steps={[make('schedule'),make('review')]}/>);
  expect(screen.getByRole('status').textContent).toContain('Choose another day');
  expect(button('Continue').disabled).toBe(true);
  const calendar=screen.getByRole('group',{name:'Appointment calendar'});
  const selected=within(calendar).getByRole('button',{pressed:true});
  fireEvent.keyDown(selected,{key:'ArrowRight'});
  const tomorrow=document.activeElement!;
  expect(tomorrow).not.toBe(selected);
  fireEvent.click(tomorrow);
  click('10:00 AM');
  expect(button('Continue').disabled).toBe(false);
  fireEvent.keyDown(tomorrow,{key:'ArrowRight'});
  fireEvent.click(document.activeElement!);
  expect(button('Continue').disabled).toBe(true);
});

it('on expiry returns to scheduling with no stale time, retaining the isolated contact',()=>{
  render(<Session scenario="expired" steps={[make('schedule'),make('questions'),make('review'),make('payment'),make('confirmation')]}/>);
  click('10:00 AM');click();contact();click();
  expect(screen.getByRole('alert').textContent).toContain('expired');
  click('Choose another time');
  expect(button('Continue').disabled).toBe(true);
  click('11:30 AM');click();
  expect(screen.getByDisplayValue('Example')).toBeTruthy();
  click();click();click('Simulate payment');
  expect(screen.getByText('Example confirmation')).toBeTruthy();
});

it('resolves repeated question stages by occurrence, clears hidden values and skips component samples',()=>{
  const steps:PreviewStep[]=[
    {...make('questions'),noContact:true,questions:[{id:'count',type:'number',label:'Seats',required:true,min:1,max:10}]},
    {...make('options'),sample:true},
    {...make('questions'),id:'details',noContact:true,when:{id:'count',op:'gt',value:1},
      questions:[{id:'extra',type:'text',label:'Group name',required:true}]},
    make('request')
  ];
  render(<Session steps={steps}/>);
  expect(screen.queryByRole('progressbar')).toBeNull();
  input('Seats','12');click();
  expect(screen.getByRole('alert').textContent).toContain('10');
  input('Seats','2');click();
  expect(screen.getByText('Step 2 of 3')).toBeTruthy();
  input('Group name','Example group');click('Back');
  input('Seats','1');click();
  expect(screen.getByText('Step 2 of 2')).toBeTruthy();
  click('Back');input('Seats','3');click();
  expect(screen.queryByDisplayValue('Example group')).toBeNull();
  input('Group name','New group');click();click('Simulate request');
  expect(screen.getByText('Request preview')).toBeTruthy();
  expect(screen.queryByText('Example confirmation')).toBeNull();
  expect(screen.queryByText('Card number')).toBeNull();
});

it('combines the saved package, vehicle, location and extra choices without a fabricated total',()=>{
  const choices=[{id:'base',label:'Basic'},{id:'extra',label:'Extended'}];
  const offer:PreviewService={...service,locations:[{id:'shop',label:'Studio'},{id:'guest',label:'On site'}],
    options:[{id:'upgrade',label:'Additional time',price:1500}],
    questions:[
      {id:'package',type:'select',label:'Package',choices,required:true},
      {id:'vehicle',type:'select',label:'Vehicle',choices,required:true},
      {id:'street',type:'text',label:'Street',required:true,when:{id:'location',value:'guest'}},
    ]};
  const steps=[make('service'),make('quote'),make('schedule'),make('questions'),make('review'),make('hold'),make('payment'),make('confirmation')];
  render(<Session services={[offer]} steps={steps}/>);
  expect(screen.queryByText('$85.00')).toBeNull();
  expect(screen.getByRole('checkbox',{name:/Additional time/})).toBeTruthy();
  input('Package','base');input('Vehicle','extra');input('Service location','guest');
  input('Street','Example road');input('Service location','shop');
  expect(screen.queryByLabelText('Street')).toBeNull();
  click();
  expect(screen.getByText('Step 2 of 8')).toBeTruthy();
  expect(screen.getByText('Studio')).toBeTruthy();
  expect(screen.queryByText('Preview subtotal')).toBeNull();
  expect(screen.queryByText('Example road')).toBeNull();
});

it('exposes inspector targets without advancing or calling service selection',()=>{
  const onInspect=vi.fn(),onIndex=vi.fn(),onService=vi.fn();
  const props={value,steps:guided,services:[{...service,image:'data:image/png;base64,AA=='}],
    serviceId:'one',onService,onIndex,onInspect,testing:false};
  const {rerender}=render(<V5Preview {...props} index={0}/>);
  click('Edit image appearance');click('Edit progress appearance');click();
  rerender(<V5Preview {...props} index={1}/>);
  click('Edit calendar appearance');
  rerender(<V5Preview {...props} index={2}/>);
  fireEvent.click(screen.getAllByRole('button',{name:'Edit field appearance'})[0]!);
  rerender(<V5Preview {...props} index={3}/>);
  click('Edit checkout appearance');
  expect(onInspect.mock.calls.map(c=>c[0])).toEqual(['image','progress','button','calendar','field','checkout']);
  expect(onIndex).not.toHaveBeenCalled();
  expect(onService).not.toHaveBeenCalled();
});

it('collapses a failed cover and resets local details when service or mode changes',()=>{
  const offer={...service,image:'data:image/png;base64,AA=='};
  const services=[offer,{...service,id:'two',name:'Second service'}];
  const {rerender,container}=render(<Session services={services}/>);
  fireEvent.error(screen.getByAltText('Workshop'));
  expect(container.querySelector('[data-v5=image]')).toBeNull();
  click();click('10:00 AM');click();contact();
  rerender(<Session services={services} serviceId="two"/>);
  expect(screen.queryByDisplayValue('Example')).toBeNull();
  contact();
  rerender(<Session services={services} serviceId="two" testing={false}/>);
  expect(screen.queryByDisplayValue('Example')).toBeNull();
});

it('does not silently skip unknown protected steps or display test success via an index jump',()=>{
  const steps=[make('unknown','External check'),make('payment'),make('confirmation')];
  const {unmount}=render(<Session steps={steps}/>);
  expect(screen.getByText(/no supported appearance/)).toBeTruthy();
  expect(button('Continue').disabled).toBe(true);
  unmount();
  render(<Session steps={steps} index={2}/>);
  expect(screen.queryByText('Example confirmation')).toBeNull();
  expect(screen.getByText('Confirmation unavailable')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText('Payment pending')).toBeTruthy();
});

it('retains combined request questions, contact and scheduling on the same screen',()=>{
  const steps:PreviewStep[]=[
    {...make('questions','Request details'),schedule:true,questions:[
      {id:'topic',type:'select',label:'Topic',choices:[{id:'custom',label:'Custom'}],required:true},
      {id:'note',type:'text',label:'Note',max:3,when:{id:'topic',value:'custom'},required:true},
    ]},
    make('request','Request status')
  ];
  render(<Session steps={steps}/>);
  expect(screen.getByRole('group',{name:'Appointment calendar'})).toBeTruthy();
  input('Topic','custom');input('Note','long');contact();click('10:00 AM');click();
  expect(screen.getByRole('alert').textContent).toContain('3 characters');
  input('Note','OK');click();
  expect(screen.getByText('Request status',{selector:'h2'})).toBeTruthy();
  expect(screen.queryByText('Card number')).toBeNull();
});

it('keeps request service questions even if their IDs match Detailing or contact fields',()=>{
  const offer:PreviewService={...service,questions:[
    {id:'vehicle',label:'Vehicle model',type:'text',required:true},
    {id:'name',label:'Company name',type:'text',required:true},
  ]};
  const steps=[make('questions'),make('request'),{...make('service'),sample:true}];
  render(<Session services={[offer]} steps={steps}/>);
  click();
  expect(document.activeElement).toBe(screen.getByLabelText('Vehicle model'));
  input('Vehicle model','Sample');input('Company name','Sample Company');click();
  expect(document.activeElement).toBe(screen.getByLabelText('Full name'));
  contact();click();
  expect(screen.getByText('Step 2 of 2')).toBeTruthy();
  click('Back');
  expect(screen.getByDisplayValue('Sample Company')).toBeTruthy();
  expect(screen.getByDisplayValue('Example')).toBeTruthy();
});

it('resets a later choice of time when an earlier option alters the service',()=>{
  const steps:PreviewStep[]=[
    {...make('options'),options:[{id:'a',label:'Add time',price:1000}]}, make('schedule'),
    {...make('review'),combinedPayment:true},make('confirmation')
  ];
  render(<Session steps={steps}/>);
  click();click('11:30 AM');click('Back');
  fireEvent.click(screen.getByRole('checkbox',{name:/Add time/}));
  expect(screen.getByText('$95.00')).toBeTruthy();
  click();expect(button('Continue').disabled).toBe(true);
  click('10:00 AM');click();click('Simulate payment');
  expect(screen.getByText('Example confirmation')).toBeTruthy();
});

it.each([1,3,6,8,11])('renders a %i-screen path with accurate progress and heading focus after each step',length=>{
  const steps:PreviewStep[]=Array.from({length},(_,index)=>({
    ...make(index===length-1?'request':'questions','Section '+(index+1)),
    id:'part-'+index,noContact:true,questions:[],
  }));
  render(<Session steps={steps}/>);
  const progress=screen.getByRole('progressbar');
  for(let i=0;i<length;i++){
    if(i>0) click();
    const title=screen.getByRole('heading',{name:'Section '+(i+1)});
    expect(progress.getAttribute('aria-valuenow')).toBe(String(i+1));
    expect(progress.getAttribute('aria-valuemax')).toBe(String(length));
    expect(screen.getByText('Step '+(i+1)+' of '+length)).toBeTruthy();
    if(i>0)expect(document.activeElement).toBe(title);
  }
  if(length>1){
    click('Back');
    expect(document.activeElement).toBe(screen.getByRole('heading',{name:'Section '+(length-1)}));
  }
});

it('uses the supplied single and multiple options and keeps disabled choices unavailable',()=>{
  const choices=[
    {id:'three',label:'Unavailable',disabled:true,price:300},
    {id:'one',label:'One',price:100},
    {id:'two',label:'Two',price:200},
  ];
  const steps:PreviewStep[]=[
    {...make('options','Package'),required:true,multiple:false,options:choices},
    {...make('options','Extras'),id:'extras',required:true,multiple:true,options:choices},
    make('request')
  ];
  render(<Session steps={steps}/>);
  const radio=(name:RegExp)=>screen.getByRole('radio',{name}) as HTMLInputElement;
  const check=(name:RegExp)=>screen.getByRole('checkbox',{name}) as HTMLInputElement;
  expect(radio(/Unavailable/).disabled).toBe(true);
  click();
  expect(document.activeElement).toBe(radio(/One/));
  fireEvent.click(radio(/One/));fireEvent.click(radio(/Two/));
  expect(radio(/One/).checked).toBe(false);
  expect(radio(/Two/).checked).toBe(true);
  click();
  expect(check(/Unavailable/).disabled).toBe(true);
  click();
  expect(document.activeElement).toBe(check(/One/));
  fireEvent.click(check(/One/));fireEvent.click(check(/Two/));
  expect(check(/One/).checked).toBe(true);
  expect(check(/Two/).checked).toBe(true);
  expect(screen.getByText('$90.00')).toBeTruthy();
  click('Back');
  expect(radio(/Two/).checked).toBe(true);
  click();
  expect(check(/One/).checked).toBe(true);
  expect(check(/Two/).checked).toBe(true);
});

it('shares the frame with a caller-supplied customer control and uses phase labels for unresolved paths',()=>{
  const {rerender}=render(<V5Frame value={value} steps={guided} index={2}><button>Customer action</button></V5Frame>);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('3');
  expect(button('Customer action')).toBeTruthy();
  rerender(<V5Frame value={value} steps={guided} index={2} variable><button>Customer action</button></V5Frame>);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText('Progress varies')).toBeTruthy();
});
