import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useState} from 'react';
import {type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {defaultJourney,JourneyDocument} from '@lumin/workflow';
import {JourneyEditor} from './JourneyEditor';

const id=crypto.randomUUID();
const service:InventoryService={id,name:'Test sunset',mode:'SCHEDULED_CAPACITY',active:true,description:'',
  capacity:8,price:12000,taxRateBp:0,durationMinutes:60,turnaroundMinutes:0,locationId:null,resourceId:crypto.randomUUID(),
  categoryId:null,addons:[],questions:[],detailing:null,rental:null};
const inventory:OwnerInventory={tenantId:crypto.randomUUID(),businessType:'TOURS_EXPERIENCES',currency:'USD',
  revision:1,lastMutationId:crypto.randomUUID(),lastObjectId:id,locations:[],services:[service],categories:[],resources:[]};
const tab=(name:string)=>fireEvent.click(screen.getByRole('tab',{name}));
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
function edit(name:string,value:string){fireEvent.change(screen.getByLabelText(name),{target:{value}});}
function start(initial:JourneyDocument,selected:InventoryService=service){
  const changed=vi.fn();
  function Editor(){
    const [document,update]=useState(initial);
    return <JourneyEditor document={document} inventory={{...inventory,services:[selected]}} service={selected} timezone="America/Aruba"
      change={next=>{const parsed=JourneyDocument.parse(next);changed(parsed);update(parsed);}}
      validate={vi.fn()} validationState="Ready" canValidate publicationState="Draft" settings={null} history={null}/>;
  }
  render(<Editor/>);
  tab('Settings');
  return changed;
}
afterEach(cleanup);

it('can remove a saved promotion after a change to date-range inventory',()=>{
  const initial=defaultJourney(service);
  const changed=start({...initial,promotion:{serviceId:id,currency:'USD',kind:'percentage',value:1250,
    enabled:true,startsOn:'2030-05-01',endsOn:'2030-05-05'}},{...service,mode:'DATE_RANGE_RESOURCE'});
  expect(screen.queryByRole('button',{name:'Apply promotion to draft'})).toBeNull();
  click('Remove promotion from draft');
  expect(changed).toHaveBeenCalledWith(initial);
  expect(screen.queryByText('Remove promotion from draft')).toBeNull();
});

it('adds, changes, disables and removes a discount in the selected tour draft only',()=>{
  const initial=defaultJourney(service);
  const changed=start(initial);
  edit('First departure date','2030-05-01');
  edit('Last departure date','2030-05-05');
  edit('Percentage off','12.50');
  click('Apply promotion to draft');
  expect(changed).toHaveBeenLastCalledWith({...initial,promotion:{
    serviceId:id,currency:'USD',kind:'percentage',value:1250,enabled:true,startsOn:'2030-05-01',endsOn:'2030-05-05',
  }});
  tab('Journey Builder');
  expect(screen.getByText(/12.5% off/)).toBeTruthy();
  tab('Settings');
  edit('Discount type','fixed');
  for(const invalid of ['12.345','120','-10','1e3']){
    edit('Amount off (USD)',invalid);
    click('Apply promotion to draft');
    expect(screen.getByRole('alert')).toBeTruthy();
  }
  expect(changed).toHaveBeenCalledTimes(1);
  edit('Amount off (USD)','15.75');
  fireEvent.click(screen.getByLabelText('Enable on publication'));
  click('Apply promotion to draft');
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({promotion:expect.objectContaining({
    kind:'fixed',value:1575,enabled:false,
  })}));
  click('Remove promotion from draft');
  expect(changed).toHaveBeenLastCalledWith(initial);
});

it('does not expose a price adjustment for an inquiry-only journey',()=>{
  const initial=defaultJourney(service);
  start({...initial,inquiryOnly:true});
  expect(screen.queryByRole('form',{name:'Seasonal promotion'})).toBeNull();
  tab('Journey Builder');
  expect(screen.getByRole('button',{name:'Check request form'})).toBeTruthy();
  expect(screen.queryByText('Arrange with AI')).toBeNull();
});
