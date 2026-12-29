import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {OwnerInventory,SaveOwnerInventory,type InventoryService} from '@lumin/contracts';
import {createRuntimeClient} from '@lumin/runtime-client';
import type {OwnerJourney} from '@lumin/workflow';
import {OwnerInventoryPage} from './OwnerInventoryPage';
import {OwnerJourneyPage} from './OwnerJourneyPage';
import * as photos from './JourneyAppearanceEditor';

afterEach(()=>{cleanup();vi.restoreAllMocks();});

const id=(n:number)=>'41000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenantId=id(1),createdId=id(4);
const original:InventoryService={id:id(2),name:'Original offering',description:'',active:true,price:2900,taxRateBp:0,
  durationMinutes:45,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,
  resourceId:null,addons:[],questions:[],rental:null,detailing:null};
const notes='Prepare a customer notes question in Booking Journey';
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const toggle=(name:string)=>fireEvent.click(screen.getByRole('checkbox',{name}));
const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
const heading=(name:string)=>screen.findByRole('heading',{name});
type Fault='wrong tenant'|'wrong readback'|'wrong journey'|'lost response';

// Real portal routes and runtime reconciliation. Only the HTTP boundary is replaced.
// The first active service is deliberately different from the newly assigned ID.
async function start(fault?:Fault,journeyEnabled=true){
  let inventory:OwnerInventory={tenantId,businessType:'HOUSEKEEPING',revision:3,lastMutationId:id(3),
    lastObjectId:original.id,services:[original],currency:'USD',locations:[],categories:[],resources:[]};
  const trace:string[]=[],writes:SaveOwnerInventory[]=[];
  const ok=(data:unknown)=>Response.json({ok:true,data});
  const transport:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'owner-fixture'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:id(7)});
    trace.push(init?.method+' '+url.pathname+url.search);
    if(url.pathname==='/api/owner-inventory'){
      if(init?.method==='GET'){
        if(fault==='wrong tenant'&&writes.length)return ok({...inventory,tenantId:id(8)});
        if(fault==='wrong readback'&&writes.length)return ok({...inventory,
          services:inventory.services.map(s=>s.id===createdId?{...s,price:s.price+1}:s)});
        return ok(inventory);
      }
      const command=SaveOwnerInventory.parse(JSON.parse(String(init?.body)));
      writes.push(command);
      if(command.action!=='service'||command.revision!==inventory.revision)
        return new Response(null,{status:409});
      if(command.service.id===null){
        inventory=OwnerInventory.parse({...inventory,revision:inventory.revision+1,lastMutationId:command.idempotencyKey,
          lastObjectId:createdId,services:[...inventory.services,{...command.service,id:createdId}]});
      }else if(inventory.services.some(service=>service.id===command.service.id)){
        const savedId=command.service.id;
        inventory=OwnerInventory.parse({...inventory,revision:inventory.revision+1,lastMutationId:command.idempotencyKey,
          lastObjectId:savedId,services:inventory.services.map(service=>service.id===savedId?{...command.service,id:savedId}:service)});
      }else return new Response(null,{status:409});
      if(fault==='lost response')throw new Error('Transport closed after commit');
      return ok(inventory);
    }
    if(init?.method==='GET'&&url.pathname==='/api/owner-journey'){
      const workspace:OwnerJourney={tenantId,serviceId:fault==='wrong journey'?original.id:createdId,timezone:'UTC',
        inventoryRevision:inventory.revision,revision:0,calendarRevision:0,lastMutationId:null,
        checkoutOrigin:'https://booking-lumin-checkout-staging-staging.up.railway.app',draft:null,versions:[],
        activeVersionId:null,installationId:null,issues:[],publishedIssues:[]};
      return ok(workspace);
    }
    throw new Error('Unexpected fixture request');
  };
  const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',
    tenantId,bookingApiOrigin:'https://api.example.test'},transport);
  await client.signIn('owner@example.test','fixture');
  const common={role:'BUSINESS_OWNER',client:client.settings,tenantId};
  render(<MemoryRouter initialEntries={['/services']}><Routes>
    <Route path="/services/*" element={<OwnerInventoryPage {...common} journeyEnabled={journeyEnabled} legacy={()=>null}/>}/>
    <Route path="/booking-journey" element={<OwnerJourneyPage {...common} edits={new Map()}/>}/>
    <Route path="/embed" element={<h1>Booking Form fixture</h1>}/>
  </Routes></MemoryRouter>);
  await heading(original.name);
  click('Add service');
  expect(await heading('Service setup')).toBeVisible();
  return {writes,trace};
}
function details(){
  click('Continue to details');
  expect(screen.getByRole('heading',{name:'Fill in details'})).toBeVisible();
  set('Name','  Deep clean  ');set('Price','120.50');set('Duration (minutes)','90');
}
function review(){
  click('Review service');
  expect(screen.getByRole('heading',{name:'Review service'})).toBeVisible();
}
const read='GET /api/owner-inventory?tenantId='+tenantId;
const update='POST /api/owner-inventory?tenantId='+tenantId;
const journey='GET /api/owner-journey?tenantId='+tenantId+'&serviceId='+createdId;

describe('Services to Booking Journey',()=>{
  it('keeps optional fields on Back, removes discarded choices and reopens the server-assigned service by ID',async()=>{
    const {writes,trace}=await start();
    toggle('Add-ons');toggle('Customer questions');details();
    click('Add add-on');set('Add-on name 1','Windows');set('Add-on price 1','9.50');
    click('Add add-on');set('Add-on name 2','Discard me');click('Remove add-on 2');
    click('Add question');set('Question 1','How many rooms?');set('Question type 1','quantity');
    set('Unit price 1','2.25');set('Maximum quantity 1','8');toggle('Required question 1');
    review();
    expect(writes).toHaveLength(0);
    click('Back');
    expect(screen.getByLabelText('Add-on name 1')).toHaveValue('Windows');
    expect(screen.getByLabelText('Question 1')).toHaveValue('How many rooms?');
    expect(screen.queryByLabelText('Add-on name 2')).toBeNull();
    set('Price','123.45');review();click('Save service');
    expect(await screen.findByText('Saved and verified.')).toBeVisible();
    expect(trace).toEqual([read,update,read]);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({revision:3,service:{id:null,name:'Deep clean',price:12345,
      addons:[{name:'Windows',price:950}],questions:[{kind:'quantity',prompt:'How many rooms?',
        unitPrice:225,maxQty:8,required:false,choices:[]}]}});
    expect(screen.getByRole('link',{name:'Booking Journey'})).toHaveAttribute('href','/services/'+createdId+'?tab=journey');
    fireEvent.click(screen.getByRole('link',{name:'Back to offerings'}));
    const row=within((await heading('Deep clean')).closest('article')!);
    expect(row.getByText(/123\.45/)).toBeVisible();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    fireEvent.click(row.getByRole('link',{name:'Booking Journey'}));
    expect(await screen.findByRole('heading',{name:'How should customers book?'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Edit manually in journey map'}));
    const steps=await screen.findByRole('region',{name:'Journey steps'});
    expect(screen.getByRole('link',{name:'Booking Journey'})).toHaveAttribute('aria-current','page');
    expect(screen.getByLabelText('Offering')).toHaveValue(createdId);
    expect(steps).toHaveTextContent('Deep clean');
    expect(steps).toHaveTextContent('How many rooms?');
    expect(steps).toHaveTextContent('Add-ons');
    expect(steps).not.toHaveTextContent(original.name);
    expect(trace).toEqual([read,update,read,read,journey]);
  });
  it('turns off discarded sections and cancels without issuing a write',async()=>{
    const {writes,trace}=await start();
    toggle('Add-ons');details();click('Add add-on');set('Add-on name 1','Not included');
    click('Back');toggle('Add-ons');click('Continue to details');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value.trim()).toBe('Deep clean');
    expect(screen.queryByRole('button',{name:'Add add-on'})).toBeNull();
    review();click('Cancel');
    expect(await heading(original.name)).toBeVisible();
    expect(screen.queryByRole('heading',{name:'Deep clean'})).toBeNull();
    expect(writes).toHaveLength(0);
    expect(trace).toEqual([read]);
  });
  it('hands notes to the new service in an unsaved Journey after a lost acknowledgement reconciles exactly once',async()=>{
    const {trace,writes}=await start('lost response');
    toggle(notes);details();review();click('Save and open Booking Journey');
    const saveDraft=await screen.findByRole('button',{name:'Save draft'});
    saveDraft.focus();
    expect(saveDraft).toHaveFocus();
    expect(await screen.findByText(/Customer notes added to this draft/)).toBeVisible();
    expect(saveDraft).toHaveFocus();
    expect(screen.getByRole('heading',{name:'Deep clean'})).not.toHaveFocus();
    const steps=await screen.findByRole('region',{name:'Journey steps'});
    expect(steps).toHaveTextContent('Anything else we should know?');
    expect(screen.getByRole('button',{name:'Save draft'})).toBeEnabled();
    expect(screen.getByLabelText('Offering')).toHaveValue(createdId);
    expect(writes).toHaveLength(1);
    expect(trace).toEqual([read,update,read,read,journey]);
  });
  it.each(['wrong tenant','wrong readback'] as const)('refuses a successful POST with %s on the independent read',async fault=>{
    const {trace}=await start(fault);
    toggle(notes);details();review();click('Save and open Booking Journey');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
    expect(screen.queryByText('Saved and verified.')).toBeNull();
    expect(screen.queryByRole('link',{name:'Booking Journey'})).toBeNull();
    expect(trace).toEqual([read,update,read]);
  });
  it('rejects a mismatched Journey instead of opening another service in the same business',async()=>{
    const {trace}=await start('wrong journey');
    toggle(notes);details();review();click('Save and open Booking Journey');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not verify');
    expect(screen.queryByRole('region',{name:'Journey steps'})).toBeNull();
    expect(trace).toEqual([read,update,read,read,journey]);
  });
  it('retries only a failed browser cover and keeps each image on its own catalog row',async()=>{
    // Exercise the error/retry path without coupling a DOM test to a platform codec or IndexedDB.
    const cover={src:'data:image/webp;base64,Y292ZXI=',alt:'Clean room'};
    const store=new Map<string,typeof cover>();
    vi.spyOn(photos,'preparePhoto').mockResolvedValue(cover);
    vi.spyOn(photos,'readServiceCovers').mockImplementation(async(account,ids)=>{
      const found=new Map<string,typeof cover>();
      for(const key of ids){
        const image=store.get(account+'/'+key);if(image)found.set(key,image);
      }
      return found;
    });
    const save=vi.spyOn(photos,'saveServiceCover').mockRejectedValueOnce(new Error('Quota'))
      .mockImplementation(async(account,key,image)=>{store.set(account+'/'+key,image);});
    const {trace}=await start();
    details();
    fireEvent.change(screen.getByLabelText('Cover image file'),{target:{files:[new File(['test'],'cover.png',{type:'image/png'})]}});
    await screen.findByRole('button',{name:'Remove image'});
    review();click('Save service');
    const retry=await screen.findByRole('button',{name:'Retry photo'});
    expect(screen.getByText('Service saved and verified. Cover still needs attention.')).toBeVisible();
    expect(screen.queryByText('Saved and verified.')).toBeNull();
    expect(save).toHaveBeenCalledWith(tenantId,createdId,expect.objectContaining({src:cover.src}));
    expect(screen.queryByRole('button',{name:'Save service'})).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('img')).toHaveAttribute('src',cover.src);
    expect(save).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('link',{name:'Back to offerings'}));
    const row=within((await heading('Deep clean')).closest('article')!);
    expect(await row.findByRole('img')).toHaveAttribute('src',cover.src);
    expect(within((await heading(original.name)).closest('article')!).queryByRole('img')).toBeNull();
    expect(trace).toEqual([read,update,read]);
  });
  it('reopens a connected service, saves one changed field, and reads the same id back',async()=>{
    let inventory:OwnerInventory={tenantId,businessType:'HOUSEKEEPING',revision:3,lastMutationId:id(3),
      lastObjectId:original.id,services:[{...original,description:'Keep me',taxRateBp:250}],currency:'USD',
      locations:[],categories:[],resources:[]};
    const writes:SaveOwnerInventory[]=[];
    const ok=(data:unknown)=>Response.json({ok:true,data});
    const transport:typeof fetch=async(input,init)=>{
      const url=new URL(String(input));
      if(url.pathname==='/auth/v1/token')return Response.json({access_token:'owner-fixture'});
      if(url.pathname==='/auth/v1/user')return Response.json({id:id(7)});
      if(url.pathname!=='/api/owner-inventory')throw new Error('Unexpected fixture request');
      if(init?.method==='GET')return ok(inventory);
      const command=SaveOwnerInventory.parse(JSON.parse(String(init?.body)));
      writes.push(command);
      if(command.action!=='service'||command.service.id!==original.id||command.revision!==inventory.revision)
        return new Response(null,{status:409});
      inventory=OwnerInventory.parse({...inventory,revision:inventory.revision+1,lastMutationId:command.idempotencyKey,
        lastObjectId:original.id,services:[{...command.service,id:original.id}]});
      return ok(inventory);
    };
    const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',
      tenantId,bookingApiOrigin:'https://api.example.test'},transport);
    await client.signIn('owner@example.test','fixture');
    render(<MemoryRouter initialEntries={['/services/'+original.id+'/edit']}><Routes>
      <Route path="/services/*" element={<OwnerInventoryPage role="BUSINESS_OWNER" client={client.settings} tenantId={tenantId} legacy={()=>null}/>}/>
    </Routes></MemoryRouter>);
    expect(await heading('Setup')).toBeVisible();
    click('Continue to details');
    expect(screen.getByLabelText('Name')).toHaveValue(original.name);
    set('Name','Renamed offering');
    click('Review');
    click('Save service');
    expect(await screen.findByText('Saved and verified.')).toBeVisible();
    expect(screen.getByRole('heading',{level:1,name:'Renamed offering'})).toBeVisible();
    expect(screen.queryByRole('heading',{name:'Setup'})).toBeNull();
    expect(screen.getByText('Keep me')).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({action:'service',service:{id:original.id,name:'Renamed offering',description:'Keep me',
      price:2900,taxRateBp:250,durationMinutes:45}});
    expect(inventory.services).toEqual([expect.objectContaining({id:original.id,name:'Renamed offering',description:'Keep me'})]);
    expect(await client.settings.inventory(tenantId)).toMatchObject({
      lastObjectId:original.id,services:[{id:original.id,name:'Renamed offering'}]});
  });
  it('hides both notes handoff and the Journey link when the feature is unavailable',async()=>{
    const {trace}=await start(undefined,false);
    expect(screen.queryByRole('checkbox',{name:notes})).toBeNull();
    details();review();click('Save service');
    await screen.findByText('Saved and verified.');
    expect(screen.queryByRole('link',{name:'Booking Journey'})).toBeNull();
    expect(trace).toEqual([read,update,read]);
  });
});

describe('Optional business cover in the service wizard',()=>{
  it.each(['create','replace','local','older API','conflict','lost response','read failed','wrong bytes','wrong business'])(
    'verifies the service separately and never replays an upload after %s',async scenario=>{
    const creating=scenario==='create',serviceId=creating?createdId:original.id;
    const previous=id(8),fresh=id(9);
    const image='/9j/2Q==',photo={src:'data:image/jpeg;base64,'+image,alt:'Boat'};
    vi.spyOn(photos,'preparePhoto').mockResolvedValue(photo);
    vi.spyOn(photos,'readServiceCovers').mockResolvedValue(new Map());
    const local=vi.spyOn(photos,'saveServiceCover').mockResolvedValue();
    let inventory:OwnerInventory={tenantId,businessType:'HOUSEKEEPING',revision:3,lastMutationId:id(3),
      lastObjectId:original.id,services:[original],currency:'USD',locations:[],categories:[],resources:[]};
    const mediaWrites:unknown[]=[],inventoryWrites:SaveOwnerInventory[]=[];
    let reads=0,assigned=false,unavailable=scenario==='read failed';
    const library=()=>{
      const asset=(key:string)=>({id:key,mimeType:'image/jpeg',bytes:4,altText:'Boat'});
      return {tenantId,assets:assigned?[asset(fresh),asset(previous)]:[asset(previous)],
        covers:scenario==='older API'?undefined:assigned?[{serviceId,assetId:fresh}]:creating?[]:[{serviceId,assetId:previous}]};
    };
    const ok=(data:unknown)=>Response.json({ok:true,data});
    const transport:typeof fetch=async(input,init)=>{
      const url=new URL(String(input));
      if(url.pathname==='/auth/v1/token')return Response.json({access_token:'owner-fixture'});
      if(url.pathname==='/auth/v1/user')return Response.json({id:id(7)});
      if(url.searchParams.get('tenantId')!==tenantId)throw Error('Wrong scope');
      if(url.pathname==='/api/owner-inventory'){
        if(init?.method==='GET')return ok(inventory);
        const request=SaveOwnerInventory.parse(JSON.parse(String(init?.body)));
        inventoryWrites.push(request);
        if(request.action!=='service')throw Error('Wrong action');
        inventory=OwnerInventory.parse({...inventory,revision:4,lastMutationId:request.idempotencyKey,lastObjectId:serviceId,
          services:[...(creating?[original]:[]),{...request.service,id:serviceId}]});
        return ok(inventory);
      }
      if(url.pathname==='/api/owner-media/content'){
        const assetId=url.searchParams.get('assetId');
        if(assetId===fresh)reads++;
        return ok({tenantId:scenario==='wrong business'&&assigned?id(6):tenantId,assetId,mimeType:'image/jpeg',
          contentBase64:scenario==='wrong bytes'&&assigned?'/9j/AA==':image});
      }
      if(url.pathname!=='/api/owner-media')throw Error('Unexpected request');
      if(init?.method==='GET')return unavailable&&assigned?new Response(null,{status:503}):ok(library());
      mediaWrites.push(JSON.parse(String(init?.body)));
      if(scenario==='conflict')return new Response(null,{status:409});
      assigned=true;
      if(scenario==='lost response')throw Error('Connection lost after commit');
      return ok(library());
    };
    const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',
      tenantId,bookingApiOrigin:'https://api.example.test'},transport);
    await client.signIn('owner@example.test','fixture');
    render(<MemoryRouter initialEntries={[creating?'/services/new':'/services/'+serviceId+'/edit']}><Routes>
      <Route path="/services/*" element={<OwnerInventoryPage role="BUSINESS_OWNER" client={client.settings}
        mediaEnabled tenantId={tenantId} legacy={()=>null}/>}/>
    </Routes></MemoryRouter>);
    await heading(creating?'Service setup':'Setup');
    if(!creating)toggle('Cover image');
    details();
    fireEvent.change(screen.getByLabelText('Cover image file'),{target:{files:[new File(['test'],'cover.jpg',{type:'image/jpeg'})]}});
    await screen.findByRole('button',{name:'Remove image'});
    const enable='Save to business Media';
    if(scenario==='older API')expect(screen.queryByLabelText(enable)).toBeNull();
    else expect(await screen.findByLabelText(enable)).not.toBeChecked();
    const shared=scenario!=='local'&&scenario!=='older API';
    if(shared)toggle(enable);
    click(creating?'Review service':'Review');
    expect(screen.getByText(shared?'Business Media':'This browser only')).toBeVisible();
    click('Save service');
    if(['conflict','read failed','wrong bytes','wrong business'].includes(scenario)){
      expect(await screen.findByRole('alert')).toHaveTextContent('Deep clean is saved');
      expect(screen.getByRole('link',{name:'Review Media'})).toHaveAttribute('href','/media');
      if(scenario==='conflict')expect(screen.queryByRole('button',{name:'Check Media again'})).toBeNull();
      if(scenario==='read failed'){
        unavailable=false;
        click('Check Media again');
        expect(await screen.findByText('Saved and verified.')).toBeVisible();
      }
    }else{
      expect(await screen.findByText('Saved and verified.')).toBeVisible();
      if(shared)expect(reads).toBeGreaterThan(0);
    }
    expect(inventoryWrites).toHaveLength(1);
    expect(JSON.stringify(inventoryWrites)).not.toContain(image);
    expect(local).toHaveBeenCalledTimes(shared?0:1);
    expect(mediaWrites).toEqual(shared?[{action:'upload',mimeType:'image/jpeg',altText:'Boat',contentBase64:image,
      cover:{serviceId,expectedAssetId:creating?null:previous}}]:[]);
  });
});
