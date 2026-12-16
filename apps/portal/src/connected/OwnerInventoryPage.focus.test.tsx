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
  style.textContent=readFileSync(join(import.meta.dirname,'inventory.css'),'utf8');
  document.head.appendChild(style);
});
afterEach(cleanup);

const tenant='41000000-0000-4000-8000-000000000001',bay='41000000-0000-4000-8000-000000000003';
const catalog:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:0,currency:'USD',lastMutationId:null,
  lastObjectId:null,services:[],categories:[],locations:[],resources:[{id:bay,name:'North bay',kind:'bay',mode:'exclusive',
    active:true,maintenance:false,capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}]};
const clearOfTheBar='calc(var(--inventory-bar-height) + 10px)';

describe('offering editor and its sticky save bar',()=>{
  it('keeps every focusable control of the editor clear of the bar when it is scrolled into view',async()=>{
    const inventory=vi.fn().mockResolvedValue(catalog);
    render(<MemoryRouter initialEntries={['/services/new']}>
      <OwnerInventoryPage client={{inventory} as unknown as RuntimeClient['settings']} role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null}/>
    </MemoryRouter>);
    await screen.findByLabelText('Name');
    // The longest editor: mobile service area and surcharge, a second vehicle type, an add-on and a question.
    fireEvent.change(screen.getByLabelText('Service mode'),{target:{value:'Both'}});
    for(const name of ['Add vehicle type','Add add-on','Add question'])fireEvent.click(screen.getByRole('button',{name}));
    const form=screen.getByRole('button',{name:'Save service'}).closest('form')!;
    const bar=form.querySelector<HTMLElement>('.inventory-actions')!;
    expect(getComputedStyle(bar).position).toBe('sticky');
    expect(getComputedStyle(form).getPropertyValue('--inventory-bar-height')).not.toBe('');
    const controls=[...form.querySelectorAll<HTMLElement>('a,button,input:not([type=hidden]),select,textarea,[tabindex]')];
    const inBar=controls.filter(control=>bar.contains(control));
    const editor=controls.filter(control=>!bar.contains(control));
    expect(inBar.map(control=>control.textContent)).toEqual(['Save service','Cancel']);
    expect(editor.length).toBeGreaterThan(30);
    for(const control of editor){
      expect([control.getAttribute('aria-label')??control.textContent,getComputedStyle(control).scrollMarginBottom])
        .toEqual([control.getAttribute('aria-label')??control.textContent,clearOfTheBar]);
    }
    for(const control of inBar)expect(getComputedStyle(control).scrollMarginBottom).toBe('0');
  });
});
