import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PortalShell} from './Layout';
afterEach(cleanup);
it('keeps actual five destinations and route state in the shared owner shell',()=>{render(<MemoryRouter initialEntries={['/bookings/example']}><PortalShell mode="connected" tenantName="Synthetic business" roleLabel="Staff"><h1>Booking detail</h1></PortalShell></MemoryRouter>);const links=within(screen.getByRole('navigation',{name:'Portal sections'})).getAllByRole('link');expect(links.map(a=>a.textContent)).toEqual(['Home','Bookings','Booking Form','Services & Pricing','Settings']);expect(screen.getByRole('link',{name:'Bookings'})).toHaveAttribute('aria-current','page');expect(screen.getByText('Staff')).toBeTruthy();expect(screen.getByText('Connected workspace')).toBeVisible();expect(screen.queryByText(/providers remain inactive/)).toBeNull();});
it('mobile disclosure moves focus into navigation and Escape returns it',async()=>{render(<MemoryRouter><PortalShell mode="connected" tenantName="Synthetic business"><h1>Dashboard</h1></PortalShell></MemoryRouter>);const menu=screen.getByRole('button',{name:'Menu'});fireEvent.click(menu);expect(menu).toHaveAttribute('aria-expanded','true');await waitFor(()=>expect(screen.getByRole('link',{name:'Home'})).toHaveFocus());fireEvent.keyDown(screen.getByRole('link',{name:'Home'}),{key:'Escape'});expect(menu).toHaveAttribute('aria-expanded','false');expect(menu).toHaveFocus();});

it("mobile drawer has an explicit close control that restores focus",async()=>{render(<MemoryRouter><PortalShell mode="connected" tenantName="Synthetic business"><h1>Dashboard</h1></PortalShell></MemoryRouter>);const menu=screen.getByRole("button",{name:"Menu"});fireEvent.click(menu);fireEvent.click(screen.getByRole("button",{name:"Close menu"}));await new Promise(resolve=>requestAnimationFrame(resolve));expect(menu).toHaveAttribute("aria-expanded","false");expect(menu).toHaveFocus();});

it.each(["Bookings","Settings"])("mobile %s selection moves focus out of the hidden drawer",async label=>{render(<MemoryRouter><PortalShell mode="connected" tenantName="Synthetic business"><h1>Workspace</h1></PortalShell></MemoryRouter>);const menu=screen.getByRole("button",{name:"Menu"});fireEvent.click(menu);const link=screen.getByRole("link",{name:label});link.focus();fireEvent.click(link);await waitFor(()=>expect(screen.getByRole("main")).toHaveFocus());expect(menu).toHaveAttribute("aria-expanded","false");});

it('preserves the exact demo workspace notice',()=>{
 render(<MemoryRouter><PortalShell mode="demo" tenantName="Synthetic demo"><h1>Dashboard</h1></PortalShell></MemoryRouter>);
 expect(screen.getByRole('note').textContent).toBe('Demo workspace  -  sample data stays in this app and is not synchronized.');
 expect(screen.getByText('Demo')).toBeVisible();
});

it('shows only enabled connected owner routes and marks Resources instead of its parent as current',()=>{
 render(<MemoryRouter initialEntries={['/services/resources']}><PortalShell mode="connected" tenantName="Synthetic business" connectedCapabilities={{inventory:true,calendar:true,journey:true,operations:true,integrations:true}} showPayments><h1>Resources</h1></PortalShell></MemoryRouter>);
 const nav=within(screen.getByRole('navigation',{name:'Portal sections'}));
 for(const [name,path] of [['Calendar','/calendar'],['Availability','/calendar/availability'],['Resources','/services/resources'],['Booking Journey','/embed'],['Customers','/customers'],['Leads','/leads'],['Integrations','/integrations'],['Payments','/payments']])expect(nav.getByRole('link',{name})).toHaveAttribute('href',path);
 expect(nav.queryByRole('link',{name:'Booking Form'})).toBeNull();
 expect(nav.queryByRole('link',{name:'Media'})).toBeNull();
 expect(nav.queryByRole('link',{name:'Workforce'})).toBeNull();
 expect(nav.getByRole('link',{name:'Resources'})).toHaveAttribute('aria-current','page');
 expect(nav.getByRole('link',{name:'Services & Pricing'})).not.toHaveAttribute('aria-current');
});
