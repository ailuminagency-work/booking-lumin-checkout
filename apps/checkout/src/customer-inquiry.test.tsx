// @vitest-environment-options {"url":"https://site.example.test/"}
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {BookingState} from '@lumin/workflow';
import {websiteFixture} from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import {BookingInstallation} from './customer-runtime';

const website=websiteFixture();
const api='https://api.example.test';
const state={website:{...website,contract:{...website.contract,inquiryOnly:true}},phase:'CONFIGURE',
  options:[],answers:{},customer:{},quote:null,hold:null,minimumAge:null,paymentId:null,reference:null,
  now:'2030-01-01T10:00:00Z'};
const received={...state,inquiryReceipt:'INQ-0123456789ABCDEF'};
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals();});

it('requires an inquiry publication and rejects mixed reservation or contact data on readback',()=>{
  expect(BookingState.safeParse(received).success).toBe(true);
  for(const invalid of [{website},{reference:'LMN-false'},{paymentId:website.siteId},{customer:{email:'guest@example.test'}},
    {phase:'CONFIRMED'},{inquiryReceipt:'unverified'},{answers:{guests:4}}])
    expect(BookingState.safeParse({...received,...invalid}).success).toBe(false);
});

it('handles a lost request acknowledgment with status alone and leaves guest preferences out of storage',async()=>{
  const transport=vi.fn().mockResolvedValueOnce(Response.json({ok:true,data:state}))
    .mockRejectedValueOnce(new Error('interrupted')).mockResolvedValueOnce(Response.json({ok:true,data:received}));
  vi.stubGlobal('fetch',transport);
  render(<BookingInstallation siteId={website.siteId} api={api}/>);
  const submit=await screen.findByRole('button',{name:'Request a quote'});
  expect(screen.queryByLabelText('Booking progress')).toBeNull();
  const fill=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fill('Your name','Test guest');fill('Email','request@example.test');
  fill('Maximum budget (USD)','3500');fill('Number of guests','4');
  fill('What would you like us to arrange?','Family vacation');
  fireEvent.click(submit);
  const check=await screen.findByRole('button',{name:'Check status'});
  expect(submit.matches(':disabled')).toBe(true);
  fireEvent.click(check);
  await screen.findByText(/Quote request received/);
  const commands=transport.mock.calls.map(([,o])=>JSON.parse(o.body).command);
  expect(commands.map(c=>c.action)).toEqual(['status','inquire','status']);
  expect(commands[1]).toMatchObject({versionId:website.versionId,details:{guests:4,budget:'3500'}});
  expect(screen.queryByRole('button',{name:'Request a quote'})).toBeNull();
  expect(document.body.textContent).not.toContain('Booking confirmed');
  expect(JSON.stringify(sessionStorage)).not.toMatch(/request@example|Family vacation|INQ-/);
});
