import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {OwnerInventoryPage} from './OwnerInventoryPage';

// The offering editor keeps its save bar stuck to the bottom of the screen. A control that takes keyboard focus is
// scrolled into view by the browser, which honours the control's scroll-margin-bottom: that margin is what keeps a
// focused field clear of the bar. jsdom has no layout, so this checks, with the page's own stylesheet applied, that
// every control of the editor carries the margin and the bar's own buttons do not. Chromium measurements of the
// covered controls before and after are in the change's report.
beforeAll(()=>{
  const style=document.createElement('style');
  style.textContent=['inventory.css','service-wizard.css'].map(file=>readFileSync(join(import.meta.dirname,file),'utf8')).join('\n');
  document.head.appendChild(style);
});
afterEach(cleanup);

const tenant='41000000-0000-4000-8000-000000000001',bay='41000000-0000-4000-8000-000000000003';
const catalog:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:0,currency:'USD',lastMutationId:null,
  lastObjectId:null,services:[],categories:[],locations:[],resources:[{id:bay,name:'North bay',kind:'bay',mode:'exclusive',
    active:true,maintenance:false,capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}]};
const clearOfTheBar='calc(var(--inventory-bar-height) + 10px)';

describe('offering editor and its sticky save bar',()=>{
  it.each(['create','edit'])('keeps every focusable control clear of the sticky bar on %s',async flow=>{
    const id='41000000-0000-4000-8000-000000000002';
    const service:OwnerInventory['services'][number]={id,name:'Focus test',description:'',active:true,price:800,
      taxRateBp:0,durationMinutes:30,mode:'CONFIGURABLE_PACKAGE',addons:[],questions:[],capacity:1,turnaroundMinutes:0,
      resourceId:bay,locationId:null,categoryId:null,detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,
        vehicles:[{id:'car',label:'Car',multiplierBp:10000}]},rental:null};
    const inventory=vi.fn().mockResolvedValue(flow==='create'?catalog:{...catalog,services:[service]});
    render(<MemoryRouter initialEntries={[flow==='create'?'/services/new':'/services/'+id]}>
      <OwnerInventoryPage client={{inventory} as unknown as RuntimeClient['settings']} role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null}/>
    </MemoryRouter>);
    if(flow==='create'){
      await screen.findByRole('heading',{name:'Service setup'});
      for(const name of ['Add-ons','Customer questions'])fireEvent.click(screen.getByRole('checkbox',{name}));
      fireEvent.click(screen.getByRole('button',{name:'Continue to details'}));
    }else{
      fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
      fireEvent.click(await screen.findByRole('button',{name:'Continue to details'}));
    }
    expect(screen.getByLabelText('Name')).toBeVisible();
    // The longest editor: mobile service area and surcharge, a second vehicle type, an add-on and a question.
    fireEvent.change(screen.getByLabelText('Service mode'),{target:{value:'Both'}});
    for(const name of ['Add vehicle type','Add add-on','Add question'])fireEvent.click(screen.getByRole('button',{name}));
    const form=screen.getByRole('button',{name:flow==='create'?'Review service':'Review'}).closest('form')!;
    const bar=form.querySelector<HTMLElement>('.inventory-actions')!;
    expect(getComputedStyle(bar).position).toBe('sticky');
    expect(getComputedStyle(form).getPropertyValue('--inventory-bar-height')).not.toBe('');
    const controls=[...form.querySelectorAll<HTMLElement>('a,button,input:not([type=hidden]),select,textarea,[tabindex]')];
    const inBar=controls.filter(control=>bar.contains(control));
    const editor=controls.filter(control=>!bar.contains(control));
    expect(inBar.map(control=>control.textContent)).toEqual(flow==='create'?['Back','Review service','Cancel']:['Back','Review','Cancel']);
    expect(editor.length).toBeGreaterThan(30);
    for(const control of editor){
      expect([control.getAttribute('aria-label')??control.textContent,getComputedStyle(control).scrollMarginBottom])
        .toEqual([control.getAttribute('aria-label')??control.textContent,clearOfTheBar]);
    }
    for(const control of inBar)expect(getComputedStyle(control).scrollMarginBottom).toBe('0');
  });
});
