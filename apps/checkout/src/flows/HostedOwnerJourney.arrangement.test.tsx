// @vitest-environment-options {"url":"https://site.example.test/"}
import {act,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {JourneyContract} from '@lumin/workflow';
import {websiteFixture} from '../../../../packages/flow-ui/test/adaptedJourneyFixture';
import {configurationFields,initialConfiguration} from '../customer-runtime-form';
import {mount} from '../journey-embed';
import HostedOwnerJourney from './HostedOwnerJourney';

const apiOrigin='https://api.example.test';
const site=websiteFixture();
const {installationId,versionId}=site;
const single=JourneyContract.parse({...site.contract,arrangement:{layout:'single',hideAddons:true}});
const stub=(data:unknown)=>{
  const transport=vi.fn(async()=>Response.json({ok:true,data}));
  vi.stubGlobal('fetch',transport);
  return transport;
};
afterEach(()=>{
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.removeItem('lumin:journey:'+apiOrigin+':'+installationId);
});

it('reads a pinned guided journey and navigates only in the preview, without a fabricated confirmation',async()=>{
  const contract={...site.contract,arrangement:{layout:'guided'}};
  const transport=stub({installationId,versionId,contract,token:'a'.repeat(64),expiresAt:new Date(Date.now()+300000).toISOString()});
  render(<HostedOwnerJourney apiOrigin={apiOrigin} installationId={installationId}/>);
  expect(await screen.findByTestId('journey-surface')).toHaveAttribute('data-version',versionId);
  expect(screen.getByLabelText('Extra service')).toBeVisible();
  expect(screen.queryByLabelText('Full name')).toBeNull();
  const next=()=>fireEvent.click(screen.getByRole('button',{name:'Next screen'}));
  next();
  expect(screen.getByLabelText('Date')).toBeVisible();
  next();
  expect(screen.getByLabelText('Full name')).toBeRequired();
  next();
  expect(screen.getByText('Review booking')).toBeVisible();
  expect(screen.queryByText('Confirmation')).toBeNull();
  expect(screen.queryByRole('button',{name:'Next screen'})).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith(apiOrigin+'/api/journey-session',expect.objectContaining({credentials:'omit'}));
});

it('mounts one card in the real preview embed with no hidden add-ons, artificial progress or booking calls',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  vi.stubEnv('VITE_RUNTIME_ENV','staging');
  vi.stubEnv('VITE_RUNTIME_MODE','supabase');
  vi.stubEnv('VITE_FLOW_API_URL',apiOrigin);
  vi.stubEnv('VITE_API_ORIGIN','');
  const transport=stub({...site,contract:single});
  const target=document.createElement('div');
  document.body.append(target);
  let dispose:undefined|(()=>void);
  try{
    await act(async()=>{dispose=mount(target,site.siteId);});
    const surface=target.shadowRoot!.querySelector('.journey-surface')!;
    expect(surface).toHaveAttribute('data-version',versionId);
    for(const id of ['package','date','name','email','review','payment'])expect(surface.querySelector('[data-field="'+id+'"]')).toBeTruthy();
    expect(surface.querySelector('[data-field=addons],[data-field=confirmation],progress,.journey-screen-actions')).toBeNull();
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(apiOrigin+'/api/website-session',expect.objectContaining({credentials:'omit'}));
  }finally{
    act(()=>dispose?.());
    target.remove();
  }
});

it('filters only optional add-ons in transactional configuration, preserving legacy and required choices',()=>{
  const ids=(c:JourneyContract)=>configurationFields(c,{}).map(field=>field.id);
  const previous=ids(site.contract);
  expect(previous).toContain('addons');
  expect(ids(single)).toEqual(previous.filter(id=>id!=='addons'));
  const answers={addons:['extra']};
  expect(initialConfiguration({website:{...site,contract:single},answers})).not.toHaveProperty('addons');
  expect(initialConfiguration({website:site,answers}).addons).toEqual(['extra']);
  expect(ids({...single,steps:single.steps.map(s=>s.kind==='addons'?{...s,required:true}:s)})).toEqual(previous);
  expect(ids({...single,arrangement:{layout:'guided'}})).toEqual(previous);
});
