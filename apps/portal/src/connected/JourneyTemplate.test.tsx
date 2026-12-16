import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import type {InventoryService} from '@lumin/contracts';
import {defaultJourney,type JourneyStep} from '@lumin/workflow';
import {BookingJourneyComposerPage} from '../pages/platform/BookingJourneyComposer';
import {journeyTemplate,parseJourneyImport} from './JourneyTemplate';

const tour:InventoryService={id:'bc6fcddd-5866-45fe-9339-f103024d2403',mode:'SCHEDULED_CAPACITY',name:'Island adventure',
  description:'',active:true,price:14900,taxRateBp:0,durationMinutes:90,capacity:10,turnaroundMinutes:0,
  resourceId:'d26a4dd1-5360-4f8a-8605-f40ae2207b43',categoryId:null,locationId:null,addons:[],questions:[],rental:null,detailing:null};
const question:JourneyStep={id:'custom_aaabbbcccddd',kind:'question',label:'Where are you staying?',required:true,
  condition:{field:'guests',op:'gt',value:2}};
const initial=defaultJourney(tour);
const patch=journeyTemplate(tour,initial,{...initial,steps:initial.steps.flatMap(s=>s.kind==='review'?[question,s]:
  s.kind==='date'?[{...s,label:'Sailing date'}]:[s])})!;
const target={...tour,id:'00af08a6-d82d-4acd-b672-afa8fc6189eb',name:'Mangrove tour'};
const saved=defaultJourney(target);
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('transfers only changed labels and questions, preserving the offering, owner edits and step order',()=>{
  const owner={...saved,steps:saved.steps.flatMap(s=>s.kind==='review'?
    [{...question,id:'custom_0123456789ab',label:'Meeting point?'},s]:
    s.kind==='phone'?[{...s,required:true}]:[s])};
  expect(patch.steps).toEqual([expect.objectContaining({id:'date',label:'Sailing date'}),question]);
  expect(JSON.stringify(patch)).not.toContain(tour.id);
  expect(JSON.stringify(patch)).not.toContain(tour.resourceId);
  expect(JSON.stringify(patch)).not.toContain(tour.name);
  expect(parseJourneyImport(initial,target,owner)).toEqual({success:true,data:initial});
  const result=parseJourneyImport(JSON.parse(JSON.stringify(patch)),target,owner);
  expect(result.success).toBe(true);
  if(!result.success)return;
  expect(result.data.serviceId).toBe(target.id);
  expect(result.data.steps[0]?.label).toBe(target.name);
  expect(result.data.steps.find(s=>s.id==='date')?.label).toBe('Sailing date');
  expect(result.data.steps.find(s=>s.kind==='phone')?.required).toBe(true);
  expect(result.data.steps.filter(s=>s.kind==='question').map(s=>s.label)).toEqual(['Meeting point?',question.label]);
  expect(result.data.steps.findIndex(s=>s.id===question.id)+1).toBe(result.data.steps.findIndex(s=>s.id==='review'));
  expect(parseJourneyImport(patch,target,result.data)).toEqual(result);
  expect(owner.steps.find(s=>s.id==='date')?.label).toBe('Departure date');
});

it('rejects unsafe transfers and incompatible rules before validation',()=>{
  const payment=initial.steps.find(s=>s.kind==='payment')!;
  for(const value of [
    {...patch,serviceId:target.id},{...patch,format:'unknown'},{...patch,mode:'EXCLUSIVE_RESOURCE_SLOT'},
    {...patch,steps:[question,question]},{...patch,steps:[]},{...patch,steps:[{...payment,required:false}]},
    {...patch,steps:[{...payment,condition:question.condition}]},{...patch,steps:[{...payment,amount:1}]},
    {...patch,steps:[{...payment,kind:'email'}]},{...patch,steps:[{...question,label:''}]},
    {...patch,steps:[{...question,condition:{field:'guests',op:'gt',value:10}}]},
    {...patch,steps:[{...question,condition:{field:'location',op:'eq',value:'mobile'}}]},
    {...patch,steps:[{...question,condition:{field:'category',op:'eq',value:tour.id}}]},
    {...patch,steps:[{...payment,id:'catalog_deal',kind:'catalog'}]},
    {...patch,steps:[{...payment,id:'addons',kind:'addons'}]},
    {...saved,extra:true},null,
  ])expect(parseJourneyImport(value,target,saved).success).toBe(false);
  expect(parseJourneyImport(patch,target,initial).success).toBe(false);
  const collision={...saved,steps:saved.steps.flatMap(s=>s.kind==='review'?[{...question,label:'Other question'},s]:[s])};
  expect(parseJourneyImport(patch,target,collision).success).toBe(false);
  const full={...saved,steps:saved.steps.flatMap(s=>s.kind==='review'?
    [...Array.from({length:10},(_,i)=>({...question,id:'custom_0123456789a'+i})),s]:[s])};
  expect(parseJourneyImport(patch,target,full).success).toBe(false);
});

it('remembers separate local edits and downloads a shared tour template without calling a backend',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const create=vi.fn((_file:Blob)=>'blob:local-test');
  class TestURL extends URL{static override createObjectURL=create;static override revokeObjectURL=vi.fn();}
  vi.stubGlobal('URL',TestURL);
  const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  render(<BookingJourneyComposerPage/>);
  const button=(name:string)=>screen.getByRole('button',{name});
  const changeExample=(name:string)=>fireEvent.change(screen.getByLabelText('Example offering'),{
    target:{value:(screen.getByRole('option',{name}) as HTMLOptionElement).value},
  });
  const label=()=>within(screen.getByRole('region',{name:'Step inspector'})).getByLabelText('Label');
  expect(button('Download steps JSON')).toBeDisabled();
  fireEvent.change(label(),{target:{value:'Local service'}});
  changeExample('Example shared tour');
  expect(button('Download steps JSON')).toBeDisabled();
  fireEvent.click(button('Add question'));
  expect(button('Download steps JSON')).toBeDisabled();
  fireEvent.change(label(),{target:{value:'Where shall we meet?'}});
  fireEvent.change(screen.getByLabelText('Show when'),{target:{value:'guests'}});
  fireEvent.click(button('Download steps JSON'));
  expect(click).toHaveBeenCalledOnce();
  const text=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;
    reader.readAsText(create.mock.calls[0]![0]);
  });
  const result=parseJourneyImport(JSON.parse(text),target,saved);
  expect(result.success&&result.data.steps.find(s=>s.kind==='question')).toMatchObject({
    label:'Where shall we meet?',condition:{field:'guests',op:'gt',value:1},
  });
  changeExample('Example private tour');
  expect(label()).toHaveValue('Example private tour');
  changeExample('Example appointment');
  expect(label()).toHaveValue('Example appointment');
  changeExample('Example detailing service');
  expect(label()).toHaveValue('Local service');
  expect(fetch).not.toHaveBeenCalled();
});
