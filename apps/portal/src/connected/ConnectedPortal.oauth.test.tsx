import {StrictMode} from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedPortal} from './ConnectedPortal';
const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const state='bound-state-123456789',verifier='v'.repeat(64),json=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status});
beforeEach(()=>{window.history.replaceState(null,'','/');sessionStorage.clear();localStorage.clear();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();sessionStorage.clear();localStorage.clear();window.history.replaceState(null,'','/');});
function callback(query='?code=synthetic-code&state='+state){sessionStorage.setItem('booking-lumin-google-oauth-state',state);sessionStorage.setItem('booking-lumin-google-oauth-verifier',verifier);window.history.replaceState(null,'','/'+query);}
function renderPortal(props=config){return render(<StrictMode><MemoryRouter><ConnectedPortal config={props}/></MemoryRouter></StrictMode>);}
function fake(){return vi.fn<typeof fetch>(async(url)=>{const s=String(url);if(s.includes('grant_type=pkce'))return json({access_token:'synthetic-google-token-private'});if(s.endsWith('/user'))return json({id:user});if(s.includes('tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(s.includes('/bookings?')||s.includes('/services?'))return json([]);throw Error('unexpected')});}
it('completes one bound PKCE callback under StrictMode, consumes binding, and preserves connected design',async()=>{callback();const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByRole('heading',{name:'Dashboard'});expect(screen.getByText('Bookings loaded')).toBeTruthy();expect(f.mock.calls.filter(([u])=>String(u).includes('grant_type=pkce'))).toHaveLength(1);expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({auth_code:'synthetic-code',code_verifier:verifier});expect(sessionStorage.length).toBe(0);expect(location.search).toBe('');expect(document.body.textContent).not.toContain('synthetic-google-token-private');});
it('uses the app-owned redirect binding when Supabase replaces provider state',async()=>{callback('?code=synthetic-code&state=provider-generated-uuid&booking_lumin_google_oauth_state='+state);const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByRole('heading',{name:'Dashboard'});expect(f.mock.calls.filter(([u])=>String(u).includes('grant_type=pkce'))).toHaveLength(1);expect(location.search).toBe('');});
it.each(['state','verifier'])('rejects a callback with missing %s without exchange',async missing=>{callback();sessionStorage.removeItem('booking-lumin-google-oauth-'+missing);localStorage.removeItem('booking-lumin-google-oauth-'+missing);const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByText('Google sign-in could not be verified. Start again.');expect(f).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Continue with Google'})).toBeEnabled();});
it('retains pending binding for an unverified error and does not echo provider text',async()=>{callback('?error=access_denied&state=foreign&error_description=private-provider-text');const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByText('Google sign-in could not be verified. Start again.');expect(sessionStorage.getItem('booking-lumin-google-oauth-state')).toBe(state);expect(f).not.toHaveBeenCalled();expect(document.body.textContent).not.toContain('private-provider-text');});
it('consumes a verified error without exposing raw provider detail',async()=>{callback('?error=access_denied&state='+state+'&error_description=private-provider-text');const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByText('Google sign-in was cancelled or rejected.');expect(sessionStorage.length).toBe(0);expect(f).not.toHaveBeenCalled();expect(document.body.textContent).not.toContain('private-provider-text');});
it('replayed consumed callback cannot exchange again',async()=>{callback();const f=fake();vi.stubGlobal('fetch',f);const view=renderPortal();await screen.findByText('Sign out');view.unmount();window.history.replaceState(null,'','/?code=synthetic-code&state='+state);renderPortal();await screen.findByText('Google sign-in could not be verified. Start again.');expect(f.mock.calls.filter(([u])=>String(u).includes('grant_type=pkce'))).toHaveLength(1);});
it('accepts a callback when the browser returned in a separate tab and only localStorage retained the binding',async()=>{sessionStorage.clear();localStorage.setItem('booking-lumin-google-oauth-state',state);localStorage.setItem('booking-lumin-google-oauth-verifier',verifier);window.history.replaceState(null,'','/?code=synthetic-code&state='+state);const f=fake();vi.stubGlobal('fetch',f);renderPortal();await screen.findByRole('heading',{name:'Dashboard'});expect(f.mock.calls.filter(([u])=>String(u).includes('grant_type=pkce'))).toHaveLength(1);expect(localStorage.length).toBe(0);expect(sessionStorage.length).toBe(0);});
it('failed exchange returns usable email and Google controls, never membership reads',async()=>{callback();const f=vi.fn<typeof fetch>(async()=>json({error:'private-provider-text'},500));vi.stubGlobal('fetch',f);renderPortal();await screen.findByText('Google sign-in was not completed. Start again.');expect(screen.getByRole('button',{name:'Continue with Google'})).toBeEnabled();expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();expect(f).toHaveBeenCalledTimes(1);expect(document.body.textContent).not.toContain('private-provider-text');});
it('changed client config discards an in-flight callback without loading old tenant data',async()=>{callback();let finish!:(r:Response)=>void;const f=vi.fn<typeof fetch>(async()=>new Promise<Response>(r=>{finish=r}));vi.stubGlobal('fetch',f);const view=renderPortal();await waitFor(()=>expect(finish).toBeTypeOf('function'));view.rerender(<StrictMode><MemoryRouter><ConnectedPortal config={{...config,url:'https://replacement.supabase.co'}}/></MemoryRouter></StrictMode>);finish(json({access_token:'stale-private-token'}));await new Promise(r=>setTimeout(r,20));expect(f).toHaveBeenCalledTimes(1);expect(screen.getByRole('heading',{name:'Sign in to your business'})).toBeTruthy();expect(screen.queryByText('Bookings loaded')).toBeNull();});

it.each(['?code=synthetic-code&code=duplicate&state='+state,'?code=synthetic-code&state='+state+'&error=denied',
 '?code=synthetic-code&state=foreign','#access_token=untrusted&refresh_token=untrusted'])('scrubs and refuses ambiguous or unbound callbacks without cancelling the pending login %s',async query=>{
 callback(query); const f=fake();vi.stubGlobal('fetch',f);renderPortal();
 await screen.findByText('Google sign-in could not be verified. Start again.');
 expect(f).not.toHaveBeenCalled();
 expect(location.search+location.hash).toBe('');
 expect(sessionStorage.getItem('booking-lumin-google-oauth-state')).toBe(state);
});
it('does not consume another tab’s different pending verification on success',async()=>{
 callback();localStorage.setItem('booking-lumin-google-oauth-state','another-state');
 localStorage.setItem('booking-lumin-google-oauth-verifier','x'.repeat(64));
 vi.stubGlobal('fetch',fake());renderPortal();await screen.findByRole('heading',{name:'Dashboard'});
 expect(sessionStorage.length).toBe(0);expect(localStorage.getItem('booking-lumin-google-oauth-state')).toBe('another-state');
});
it('rejects a state and verifier split across unrelated sign-in attempts',async()=>{
 callback();sessionStorage.removeItem('booking-lumin-google-oauth-verifier');
 localStorage.setItem('booking-lumin-google-oauth-state','other-login');
 localStorage.setItem('booking-lumin-google-oauth-verifier',verifier);
 const f=fake();vi.stubGlobal('fetch',f);renderPortal();
 await screen.findByText('Google sign-in could not be verified. Start again.');
 expect(f).not.toHaveBeenCalled();
 expect(localStorage.getItem('booking-lumin-google-oauth-state')).toBe('other-login');
});
