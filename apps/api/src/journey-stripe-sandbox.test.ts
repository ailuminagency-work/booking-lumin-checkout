import {describe,expect,it,vi} from 'vitest';
import {createJourneyStripeSandbox,journeyStripeSandboxPreflight,type JourneyStripeQuote} from './journey-stripe-sandbox';

const id=(n:number)=>'43210000-0000-4000-8000-'+String(n).padStart(12,'0');
const accountId='acct_Example1234';
const tenantId=id(1),bookingId=id(2),quoteId=id(3),holdId=id(4);
const intentId='pi_Intent12345',clientToken=intentId+'_secret_ExampleToken';
const future=()=>new Date(Date.now()+10*60_000).toISOString();
const past=()=>new Date(Date.now()-1000).toISOString();

function fixture(read=false,patch:Record<string,unknown>={}){
  const record:JourneyStripeQuote={
    accountId,tenantId,bookingId,hold:{id:holdId,expiresAt:future()},intentId:read?intentId:null,
    quote:{id:quoteId,option:{start:'2031-01-01T10:00:00.000Z',end:'2031-01-01T11:00:00.000Z',
      resourceId:null,resourceName:'Example',remaining:1},total:1050,tax:50,deposit:250,due:1300,currency:'USD',
      lines:[{label:'Test rate',amount:1000}],expiresAt:future(),location:'Example'},
  };
  const loadVerifiedQuote=vi.fn(async(_quoteId:string):Promise<JourneyStripeQuote|null>=>record);
  const fetchImpl=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit):Promise<Response>=>Response.json({
    object:'payment_intent',id:intentId,client_secret:clientToken,livemode:false,
    metadata:{tenantId,bookingId,quoteId,holdId},status:read?'succeeded':'requires_payment_method',
    amount:1300,currency:'usd',amount_received:read?1300:0,...patch,
  }));
  const options={environment:'staging',tenantId,accountId,secretKey:['sk','test','x'.repeat(24)].join('_'),
    webhookSecret:['whsec','y'.repeat(24)].join('_'),loadVerifiedQuote,fetchImpl};
  return {options,fetchImpl,record,loadVerifiedQuote,api:createJourneyStripeSandbox(options)};
}

describe('isolated Journey Stripe sandbox',()=>{
  it('preflights server inputs without disclosing credentials or calling Stripe',()=>{
    const {options,fetchImpl}=fixture();
    expect(journeyStripeSandboxPreflight(options)).toEqual({configured:true,missing:[]});
    expect(journeyStripeSandboxPreflight({})).toEqual({configured:false,missing:[
      'STAGING_ONLY','TENANT','CONNECTED_ACCOUNT','TEST_SECRET_KEY','WEBHOOK_SECRET','SERVER_QUOTE_LOADER']});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([{environment:'production'},{accountId:'other'},{tenantId:'invalid'},
    {secretKey:['sk','live','x'.repeat(24)].join('_')},{secretKey:'pk_test_invalid'},{webhookSecret:''}])(
    'rejects invalid credentials or configuration before creating a provider',patch=>{
      const {options,fetchImpl}=fixture();
      expect(()=>createJourneyStripeSandbox({...options,...patch})).toThrow('STRIPE_SANDBOX_CONFIGURATION');
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  it('uses server USD cents including deposit and pins metadata, account and one stable retry key',async()=>{
    const {api,fetchImpl,options}=fixture();
    options.accountId='acct_Different';
    expect(await api.createIntent(quoteId)).toEqual({intentId,clientToken});
    await api.createIntent(quoteId);
    const [[url,first],[,retry]]=fetchImpl.mock.calls as [[string,RequestInit],[string,RequestInit]];
    expect(url).toBe('https://api.stripe.com/v1/payment_intents');
    expect(first.method).toBe('POST');
    expect(first.redirect).toBe('error');
    const headers=new Headers(first.headers);
    expect(headers.get('Stripe-Account')).toBe(accountId);
    expect(headers.get('Idempotency-Key')).toMatch(/^journey-test-[a-f0-9]{64}$/);
    expect(new Headers(retry.headers).get('Idempotency-Key')).toBe(headers.get('Idempotency-Key'));
    expect(retry.body).toBe(first.body);
    expect(Object.fromEntries(new URLSearchParams(String(first.body)))).toEqual({
      amount:'1300',currency:'usd','automatic_payment_methods[enabled]':'true',
      'metadata[tenantId]':tenantId,'metadata[bookingId]':bookingId,'metadata[holdId]':holdId,'metadata[quoteId]':quoteId});
  });
  it('never accepts a browser price object, missing quote or existing attempt on create',async()=>{
    const {api,fetchImpl,loadVerifiedQuote}=fixture(true);
    await expect(api.createIntent({quoteId,due:1} as never)).rejects.toThrow('INVALID_BINDING');
    expect(loadVerifiedQuote).not.toHaveBeenCalled();
    loadVerifiedQuote.mockResolvedValueOnce(null);
    await expect(api.createIntent(quoteId)).rejects.toThrow('INVALID_BINDING');
    await expect(api.createIntent(quoteId)).rejects.toThrow('INVALID_BINDING');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([{id:id(5)},{currency:'EUR'},{due:1},{expiresAt:past()},
    {total:0,tax:0,due:49,deposit:49,lines:[]},{total:0,tax:0,due:100_000_000,deposit:100_000_000,lines:[]}])(
    'rejects invalid, expired, foreign or unsupported quotes before any network request',async patch=>{
      const {api,fetchImpl,record}=fixture();
      Object.assign(record.quote,patch);
      await expect(api.createIntent(quoteId)).rejects.toThrow('INVALID_BINDING');
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  it.each([{tenantId:id(99)},{accountId:'acct_Outside1234'},{bookingId:null},{hold:{id:holdId,expiresAt:past()}}])(
    'rejects cross-account or invalid reservation scope',async patch=>{
      const {api,fetchImpl,record}=fixture();
      Object.assign(record,patch);
      await expect(api.createIntent(quoteId)).rejects.toThrow('INVALID_BINDING');
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  it('reads only a pinned payment intent and returns no client token or booking result',async()=>{
    const {api,fetchImpl}=fixture(true);
    expect(await api.verifyIntent(quoteId)).toEqual({intentId,tenantId,quoteId,accountId,livemode:false,
      amount:{amount:1300,currency:'USD'},status:'stripe_test_payment_verified'});
    const [url,init]=fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.stripe.com/v1/payment_intents/'+intentId);
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Stripe-Account')).toBe(accountId);
  });
  it.each([null,'staging_mock:'+bookingId,'pi_other/intent'])('refuses an unbound intent',async bad=>{
    const {api,fetchImpl,record}=fixture(true);
    Object.assign(record,{intentId:bad});
    await expect(api.verifyIntent(quoteId)).rejects.toThrow('INVALID_BINDING');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([{amount_received:1299},{amount:1400},{currency:'eur'},{livemode:true},{livemode:undefined},
    {status:'requires_capture'},{id:'pi_Another1234'},{object:'charge'},{metadata:undefined},
    ...Object.keys({tenantId,bookingId,quoteId,holdId}).map(key=>({metadata:{tenantId,bookingId,quoteId,holdId,[key]:id(9)}}))])(
    'rejects incomplete or differently scoped provider evidence',async patch=>{
      await expect(fixture(true,patch).api.verifyIntent(quoteId)).rejects.toThrow('UNVERIFIED');
    });
  it.each([['processing','processing'],['requires_action','requires_action'],['canceled','canceled']])(
    'preserves a non-success observation for %s',async(status,expected)=>{
      const {api}=fixture(true,{status,amount_received:0});
      expect((await api.verifyIntent(quoteId)).status).toBe(expected);
    });
  it('never reports a late success as current payment authority',async()=>{
    const {api,record}=fixture(true);
    record.hold.expiresAt=past();
    expect((await api.verifyIntent(quoteId)).status).toBe('reconciliation_required');
  });
  it.each([{client_secret:'wrong'},{livemode:true},{amount:1301},{status:'succeeded',amount_received:1300}])(
    'rejects unusable or unauthorized creation evidence',async patch=>{
      await expect(fixture(false,patch).api.createIntent(quoteId)).rejects.toThrow('UNVERIFIED');
    });
  it('does not leak errors or retry a failed transport',async()=>{
    const {api,fetchImpl}=fixture(true);
    fetchImpl.mockRejectedValueOnce(new Error('private upstream diagnostic'));
    await expect(api.verifyIntent(quoteId)).rejects.toEqual(new Error('STRIPE_SANDBOX_UNVERIFIED'));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
