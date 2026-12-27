import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import type {RuntimeClient} from '@lumin/runtime-client';
import {defaultAppearance} from '@lumin/flow-ui/src/v5-appearance';
import {defaultFormDesign,formDesignHash} from '@lumin/flow-ui/src/BookingCard';
import {installationAppearance} from '@lumin/flow-ui/src/v5-codec';
import {guidedPath,orderedPath,requestPath,type StudioSource,useStudioSource} from './V5Sources';
import {screenChoices,verifiedLink} from './V5Presentation';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';
import {V5Studio} from './V5Studio';

const tenant='11111111-1111-4111-8111-111111111111',service='22222222-2222-4222-8222-222222222222';
const installation='33333333-3333-4333-8333-333333333333';
const url=RAILWAY_STAGING_CHECKOUT_ORIGIN+'/checkout/flow/'+installation;
const legacy=formDesignHash({...defaultFormDesign,contactFirst:true});
const source:StudioSource={
  kind:'guided',services:[{id:service,name:'Studio verification',currency:'USD',price:5000,duration:90},
    {id:'44444444-4444-4444-8444-444444444444',name:'Alternate service',currency:'USD',price:2500,duration:45}],
  selected:service,steps:guidedPath(defaultFormDesign),revision:3,url,legacy,
};
function Source(){
  useStudioSource('guided',source);
  return <h2>Original setup</h2>;
}
function fixture(){
  const rpc=vi.fn<RuntimeClient['bookingAppearance']>(async(_t,write)=>({revision:write?1:0,design:write?.design??null,themes:[]}));
  const client={bookingAppearance:rpc,authContextRevision:()=>1} as unknown as RuntimeClient;
  render(<V5Studio initial="guided" client={client} tenantId={tenant}><Source/></V5Studio>);
  return rpc;
}
afterEach(cleanup);
it('fails closed when the selected service or verified publication no longer matches',()=>{
  const link=verifiedLink(source,service,defaultAppearance);
  expect(link.startsWith(url+'#bl5-')).toBe(true);
  expect(installationAppearance(new URL(link).hash)?.guided?.contactFirst).toBe(true);
  expect(verifiedLink(source,tenant,defaultAppearance)).toBe('');
  for(const unsafe of [url+'?redirect=other',url+'#unknown',url.replace('https://','https://me@'),url.replace('https://','http://'),url.replace('checkout/flow','checkout/detailing/flow'),url+'/','https://invalid.example/checkout/flow/'+installation]){
    expect(verifiedLink({...source,url:unsafe},service,defaultAppearance)).toBe('');
  }
  expect(verifiedLink({...source,pending:true},service,defaultAppearance)).toBe('');
  expect(verifiedLink({...source,revision:undefined},service,defaultAppearance)).toBe('');
});
it('preserves occurrences, merged forms and protected unknown operations. Samples stay out of the active path',()=>{
  const path=orderedPath(['information','schedule','informational','review_payment','protected'].map((kind,i)=>({kind,id:String(i),enabled:true,label:kind})));
  expect(path.map(s=>s.id)).toEqual(['0','1','2','3','4']);
  expect(path[3]?.combinedPayment).toBe(true);
  expect(path[4]?.kind).toBe('unknown');
  expect(screenChoices(path).filter(s=>s.sample).map(s=>s.kind)).toEqual(['service','options','confirmation']);
  expect(screenChoices(requestPath).some(s=>s.kind==='schedule')).toBe(false);
  expect(requestPath.at(-1)?.kind).toBe('request');
});
it('keeps the sample disclosure in both test and full preview for an alternate service',async()=>{
  const rpc=fixture();
  const get=(name:string|RegExp)=>screen.getByRole('button',{name});
  await waitFor(()=>expect(get(/Save design/)).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Service'),{target:{value:source.services[1]!.id}});
  expect(screen.getByText(/Service sample/)).toBeVisible();
  fireEvent.click(get(/Test journey/));
  expect(screen.getByText(/Service sample/)).toHaveTextContent(/No real booking/);
  fireEvent.click(get('Preview'));
  expect(screen.getByRole('dialog')).toHaveTextContent(/Service sample/);
  expect(rpc).toHaveBeenCalledTimes(1);
});
it('keeps design, test mode, unpublished copy gates and the existing editor separate',async()=>{
  const rpc=fixture();
  const get=(name:string|RegExp)=>screen.getByRole('button',{name});
  await waitFor(()=>expect(get(/Save design/)).toBeEnabled());
  fireEvent.click(get('Form setup'));
  expect(screen.getByRole('heading',{name:'Original setup'})).toBeVisible();
  fireEvent.click(get('Back to design'));
  fireEvent.click(get('Minimal'));
  fireEvent.click(get('Undo'));
  fireEvent.click(get('Redo'));
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(get(/Test journey/));
  expect(screen.getByLabelText('Preview screen')).toBeDisabled();
  fireEvent.click(get('Exit test'));
  fireEvent.click(screen.getByRole('tab',{name:'Install & share'}));
  expect(get('Copy link')).toBeDisabled();
  expect(get('Copy embed code')).toBeDisabled();
  expect(rpc).toHaveBeenCalledTimes(1);
  fireEvent.click(get(/Save design/));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Save design'}));
  await waitFor(()=>expect(get('Copy embed code')).toBeEnabled());
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(installationAppearance(new URL((screen.getByLabelText('Public booking link') as HTMLInputElement).value).hash)?.value.theme).toBe('minimal');
});
