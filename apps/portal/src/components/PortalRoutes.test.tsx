import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {PortalRoutes} from './PortalRoutes';
const demo=vi.hoisted(()=>({mount:vi.fn(),load:vi.fn()}));
vi.mock('../pages/Settings',()=>{demo.load();return {SettingsPage:()=>{demo.mount();return <h1>Demo settings fixture</h1>;}};});
afterEach(()=>{cleanup();vi.clearAllMocks();});
it.each(['/settings','/settings/business','/settings/business-type','/settings/payments','/settings/security'])('connected %s uses only supplied connected shell and never mounts mock SettingsPage',path=>{render(<MemoryRouter initialEntries={[path]}><PortalRoutes mode="connected" settings={<section><h1>Verified connected settings fixture</h1></section>}/></MemoryRouter>);expect(screen.getByRole('heading',{name:'Verified connected settings fixture'})).toBeTruthy();expect(demo.mount).not.toHaveBeenCalled();expect(demo.load).not.toHaveBeenCalled();});
it('connected settings without an authenticated composition stay honestly unavailable',()=>{render(<MemoryRouter initialEntries={['/settings/business']}><PortalRoutes mode="connected"/></MemoryRouter>);expect(screen.getByRole('status')).toHaveTextContent('not available yet');expect(demo.mount).not.toHaveBeenCalled();expect(demo.load).not.toHaveBeenCalled();});
it('demo business settings retain their separate demo component and never consume connected shell',async()=>{render(<MemoryRouter initialEntries={['/settings/business']}><PortalRoutes mode="demo" settings={<p>Never connected</p>}/></MemoryRouter>);expect(screen.getByRole('status')).toHaveTextContent('Loading page');expect(await screen.findByRole('heading',{name:'Demo settings fixture'})).toBeTruthy();expect(screen.queryByText('Never connected')).toBeNull();expect(demo.mount).toHaveBeenCalledTimes(1);});

function JourneyRouteFixture(){const location=useLocation();return <h1>{location.pathname+location.search+location.hash}</h1>;}
it('opens the connected journey composer on the booking-journey alias and keeps Booking Form on embed',async()=>{
 render(<MemoryRouter initialEntries={['/booking-journey?service=fixture#composer']}><PortalRoutes mode="connected" journey={<JourneyRouteFixture/>} embed={<h1>Booking Form fixture</h1>}/></MemoryRouter>);
 expect(await screen.findByRole('heading',{name:'/booking-journey?service=fixture#composer'})).toBeVisible();
 cleanup();
 render(<MemoryRouter initialEntries={['/embed']}><PortalRoutes mode="connected" journey={<JourneyRouteFixture/>} embed={<h1>Booking Form fixture</h1>}/></MemoryRouter>);
 expect(await screen.findByRole('heading',{name:'Booking Form fixture'})).toBeVisible();
});
it('does not load a demo journey when connected capability is absent',()=>{
 render(<MemoryRouter initialEntries={['/booking-journey']}><PortalRoutes mode="connected"/></MemoryRouter>);
 expect(screen.getByRole('status')).toHaveTextContent('not available yet');
});

it('explains the missing connected media contract, with no pretend upload',()=>{
 render(<MemoryRouter initialEntries={['/media']}><PortalRoutes mode="connected"/></MemoryRouter>);
 expect(screen.getByText(/Connected file storage, uploads and asset usage/)).toBeVisible();
 expect(screen.queryByRole('button',{name:/upload/i})).toBeNull();
});
