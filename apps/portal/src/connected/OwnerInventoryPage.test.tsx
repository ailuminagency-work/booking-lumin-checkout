import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {type OwnerInventory,type SaveOwnerInventory} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {OwnerInventoryPage} from './OwnerInventoryPage';

afterEach(cleanup);
const tenant='41000000-0000-4000-8000-000000000001',id='41000000-0000-4000-8000-000000000002';
const empty:OwnerInventory={tenantId:tenant,businessType:'HOUSEKEEPING',revision:0,currency:'USD',lastMutationId:null,
  lastObjectId:null,services:[],resources:[],categories:[],locations:[]};
function start(data=empty,role='BUSINESS_OWNER',path='/services/new'){
  const inventory=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(data);
  const saveInventory=vi.fn<RuntimeClient['settings']['saveInventory']>().mockRejectedValue(new SettingsError('unknown'));
  render(<MemoryRouter initialEntries={[path]}>
    <OwnerInventoryPage client={{inventory,saveInventory} as unknown as RuntimeClient['settings']}
      role={role} tenantId={tenant} legacy={()=>null}/>
  </MemoryRouter>);
  return {inventory,saveInventory};
}
const button=(name:string)=>screen.getByRole('button',{name});
const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
async function fill(price:string){
  await screen.findByLabelText('Name');
  set('Name','  Office clean  ');
  set('Description','Grüße 🌿');
  set('Price',price);
  set('Duration (minutes)','90');
}
describe('owner inventory controls',()=>{
  it.each([['HOUSEKEEPING','JPY','800',800],['JUNK_REMOVAL','KWD','3.507',3507]] as const)(
    'uses the operating profile and currency scale for %s',async(businessType,currency,price,amount)=>{
      const {saveInventory}=start({...empty,businessType,currency});
      await fill(price);
      expect(screen.queryByLabelText('Vehicle type 1')).toBeNull();
      expect(screen.queryByLabelText('Guest limit')).toBeNull();
      expect(screen.queryByLabelText('Pricing period')).toBeNull();
      fireEvent.click(button('Add question'));
      set('Question 1','Choose extras');
      set('Question type 1','multi_choice');
      set('Choice 1.1','First');
      set('Choice 1.2','Discard');
      fireEvent.click(button('Add choice 1'));
      set('Choice 1.3','Second');
      fireEvent.click(button('Remove choice 1.2'));
      fireEvent.click(button('Save service'));
      expect(saveInventory).toHaveBeenCalledOnce();
      const input:SaveOwnerInventory=saveInventory.mock.calls[0]![1];
      expect(input).toMatchObject({action:'service',revision:0,service:{id:null,name:'Office clean',description:'Grüße 🌿',
        price:amount,mode:'TIME_SLOT_SERVICE',durationMinutes:90,questions:[{kind:'multi_choice',choices:[{label:'First'},{label:'Second'}]}]}});
      await screen.findByRole('alert');
      expect(screen.queryByText('Saved and verified.')).toBeNull();
      expect(screen.queryByText('Save service')).toBeNull();
      expect(button('Reload catalog')).toBeEnabled();
    });
  it.each(['3.001','-1','1e2','0x05','3,50','9999999999999'])('does not send unsupported USD price %s',async price=>{
    const {saveInventory}=start();
    await fill(price);
    fireEvent.click(button('Save service'));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(saveInventory).not.toHaveBeenCalled();
  });
  it('keeps one request in flight and rejects an existing ID as a creation receipt',async()=>{
    const data={...empty,categories:[{id,name:'Pool',description:'',active:true}]};
    const {saveInventory}=start(data);
    await fill('123.45');
    let finish!:(state:OwnerInventory)=>void;
    saveInventory.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
    const submit=button('Save service');
    fireEvent.click(submit);fireEvent.click(submit);
    expect(saveInventory).toHaveBeenCalledOnce();
    expect(submit).toBeDisabled();
    finish({...data,lastObjectId:id});
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
    expect(screen.queryByText('Saved and verified.')).toBeNull();
  });
  it('retains independent prices for ambiguous hyphenated external question and choice IDs',async()=>{
    const questions=[['a-b','c','First',50],['a','b-c','Second',150]] as const;
    const service={id,name:'Test',description:'',active:true,price:500,taxRateBp:0,durationMinutes:30,
      mode:'TIME_SLOT_SERVICE' as const,addons:[],capacity:1,turnaroundMinutes:0,resourceId:null,locationId:null,
      categoryId:null,detailing:null,rental:null,questions:questions.map(([key,child,label,priceDelta])=>({
        id:key,prompt:label,kind:'single_choice' as const,required:true,minQty:0,maxQty:1,unitPrice:0,
        choices:[{id:child,label,priceDelta}]}))};
    const {saveInventory}=start({...empty,services:[service]},'BUSINESS_OWNER','/services/'+id);
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    set('Added price 2.1','3.15');
    fireEvent.click(button('Save service'));
    await screen.findByRole('alert');
    expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({service:{questions:[
      {choices:[{label:'First',priceDelta:50}]},{choices:[{label:'Second',priceDelta:315}]}]}});
  });
  it('blocks staff before reading owner records',()=>{
    const {inventory}=start(empty,'BUSINESS_STAFF');
    expect(screen.getByRole('alert')).toHaveTextContent('Only a business owner');
    expect(inventory).not.toHaveBeenCalled();
  });
  it('keeps a bounded route for missing records',async()=>{
    const {inventory}=start(empty,'BUSINESS_OWNER','/services/'+id);
    await waitFor(()=>expect(inventory).toHaveBeenCalledOnce());
    expect(await screen.findByRole('alert')).toHaveTextContent('not found');
    expect(screen.getByRole('link',{name:'Back to offerings'})).toBeVisible();
    expect(screen.queryByText('Edit')).toBeNull();
  });
});
