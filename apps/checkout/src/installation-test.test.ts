// @vitest-environment-options {"url":"https://booking-lumin-checkout-staging.netlify.app/installation-test.html"}
import {act,fireEvent} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {websiteFixture} from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import html from '../installation-test.html?raw';
import {bindTestWebsite} from './installation-test';
import {testWebsiteEnabled,testWebsiteOrigin} from './installation-test-gate';
import * as widget from './journey-embed';

const env={
  VITE_TEST_WEBSITE_ORIGIN:testWebsiteOrigin,VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',
  VITE_WEBSITE_ADAPTATION_STAGING:'true',VITE_CUSTOMER_RUNTIME_STAGING:'true',
  VITE_FLOW_API_URL:'https://booking-lumin-api-staging.onrender.com',
};
const fixture=websiteFixture();
const site={...fixture,profile:{...fixture.profile,origin:testWebsiteOrigin}};
const link=testWebsiteOrigin+'/installation-test.html#'+site.siteId;
const button=(id:string)=>document.getElementById(id) as HTMLButtonElement;
const click=(id:string)=>act(async()=>{fireEvent.click(button(id));});
const transport=vi.fn();
let release:(()=>void)|undefined;
const load=async()=>({
  mount:(...args:Parameters<typeof widget.mount>)=>release=widget.mount(...args),
  mountBooking:(...args:Parameters<typeof widget.mountBooking>)=>release=widget.mountBooking(...args),
});
beforeEach(()=>{
  Object.entries(env).forEach(([name,value])=>vi.stubEnv(name,value));
  vi.stubGlobal('fetch',transport);
  document.body.innerHTML=new DOMParser().parseFromString(html,'text/html').body.innerHTML;
});
afterEach(()=>{
  act(()=>release?.());
  release=undefined;sessionStorage.clear();document.body.replaceChildren();
  transport.mockReset();vi.unstubAllEnvs();vi.unstubAllGlobals();
});

it('emits the page only with all staging build settings and the explicit test origin',()=>{
  expect(testWebsiteEnabled(env)).toBe(true);
  for(const key of Object.keys(env))expect(testWebsiteEnabled({...env,[key]:'other'})).toBe(false);
  expect(testWebsiteEnabled({...env,VITE_RUNTIME_ENV:'production'})).toBe(false);
});
it.each([link.replace(testWebsiteOrigin,'https://other.example.test'),link.replace('#','?origin=other#'),
  link.replace(site.siteId,'invalid'),link.replace(site.siteId,site.siteId+'&token=unexpected')])(
  'does not mount unapproved sites, extra parameters or malformed identifiers %#',async url=>{
    bindTestWebsite(document,new URL(url),load);
    expect(document.getElementById('tools')).toHaveAttribute('hidden');
    await click('preview');
    expect(transport).not.toHaveBeenCalled();
  });

it('opens only the verified version and preserves the same validated photo through the embed and booking',async()=>{
  bindTestWebsite(document,new URL(link),load);
  const cover={src:'data:image/webp;base64,QUJD',alt:'Offering'};
  const design={calendar:'month',photos:[cover]};
  const state={website:site,phase:'CONFIGURE',options:[],answers:{},customer:{},quote:null,hold:null,
    minimumAge:null,paymentId:null,reference:null,now:'2030-01-01T10:00:00Z'};
  transport.mockResolvedValueOnce(Response.json({ok:true,data:site})).mockResolvedValueOnce(Response.json({ok:true,data:state}));
  const field=document.getElementById('design')!;
  fireEvent.change(field,{target:{files:[{size:128,text:async()=>JSON.stringify(design)}]}});
  expect(button('book')).toBeDisabled();
  expect(transport).not.toHaveBeenCalled();
  await click('preview');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0]).toBe(env.VITE_FLOW_API_URL+'/api/website-session');
  const shadow=document.getElementById('installation')!.shadowRoot!;
  expect(shadow.querySelector('img')).toHaveAttribute('src',cover.src);
  expect(button('book')).toBeEnabled();
  await click('book');
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1]![0]).toBe(env.VITE_FLOW_API_URL+'/api/website-booking');
  expect(JSON.parse(transport.mock.calls[1]![1].body)).toMatchObject({siteId:site.siteId,command:{action:'status'}});
  for(const [,init] of transport.mock.calls){
    expect(init.credentials).toBe('omit');
    expect(init.body).not.toContain(cover.src);
  }
  expect(shadow.querySelector('[data-phase=CONFIGURE]')).toHaveAttribute('data-version',site.versionId);
  expect(shadow.querySelector('img')).toHaveAttribute('src',cover.src);
});
it('does not enable booking when the API returns a different website origin',async()=>{
  bindTestWebsite(document,new URL(link),load);
  transport.mockResolvedValueOnce(Response.json({ok:true,data:fixture}));
  await click('preview');
  expect(button('book')).toBeDisabled();
  expect(transport).toHaveBeenCalledTimes(1);
});
it('rejects a design with a remote photo before loading the module',async()=>{
  const module=vi.fn(load);
  bindTestWebsite(document,new URL(link),module);
  const invalid={calendar:'month',photos:[{src:'https://other.example.test/image.png',alt:''}]};
  fireEvent.change(document.getElementById('design')!,{target:{files:[{size:100,text:async()=>JSON.stringify(invalid)}]}});
  await click('preview');
  expect(module).not.toHaveBeenCalled();
  expect(button('book')).toBeDisabled();
  expect(button('preview')).toBeEnabled();
});
