import {it,expect,vi} from 'vitest';
import {ProcessorId,PaymentProcessors,isProcessorHandoff} from '@lumin/contracts';
import {createSettingsClient} from './settings';

const tenant='aaaaaaaa-bbbb-4000-8000-000000000001';
const authorizationUrl='https://connect.stripe.com/setup/synthetic';
const command={id:'stripe',action:'begin',revision:0} as const;
const fresh={
  tenantId:tenant,mode:'SANDBOX',processors:ProcessorId.options.map(id=>id==='stripe'
    ?{id,status:'AUTHORIZING',revision:10,actions:['begin','refresh'],checkedAt:null}
    :{id,status:'NOT_CONNECTED',revision:0,actions:[],checkedAt:null}),
};
function harness(ack:unknown,read:unknown=fresh){
  const actor={token:'test',generation:1};
  const transport=vi.fn(async(_url:RequestInfo|URL,opts?:RequestInit)=>{
    if(opts?.method==='POST'&&ack===null)throw new Error('lost reply');
    return Response.json({ok:true,data:opts?.method==='POST'?ack:read});
  });
  const client=createSettingsClient('https://api.example.test',transport,()=>actor,()=>{});
  return {actor,client,transport};
}
it('permits a single provider link only after matching tenant, revision and status on independent readback',async()=>{
  const h=harness({...fresh,authorizationUrl});
  await expect(h.client.changePaymentProcessor(tenant,command)).resolves.toEqual({...fresh,authorizationUrl});
  expect(h.transport.mock.calls.map(c=>c[1]?.method)).toEqual(['POST','GET']);
});
it('does not issue a second POST or accept a stale acknowledgement on loss, malformed link, or a newer setup',async()=>{
  const changed=structuredClone(fresh);
  changed.processors[0]!.revision++;
  for(const h of [harness(null),harness({...fresh,authorizationUrl:'https://other.test/setup/a'}),
    harness({...fresh,authorizationUrl},changed),harness({...fresh,authorizationUrl},{...fresh,authorizationUrl})]){
    await expect(h.client.changePaymentProcessor(tenant,command)).rejects.toMatchObject({kind:'unknown'});
    expect(h.transport.mock.calls.map(c=>c[1]?.method)).toEqual(['POST','GET']);
  }
});
it('never follows an old account handoff when the session changes',async()=>{
  const h=harness({...fresh,authorizationUrl});
  const pending=h.client.changePaymentProcessor(tenant,command);
  h.actor.generation++;
  await expect(pending).rejects.toMatchObject({kind:'session'});
  expect(h.transport).toHaveBeenCalledTimes(1);
});
it('blocks duplicate tokens, injected redirects, credentials, unregistered gateways and untrusted targets',()=>{
  const link='https://www.sandbox.paypal.com/bizsignup/partner/entry?referralToken=opaque';
  expect(isProcessorHandoff('paypal',link)).toBe(true);
  for(const bad of [link+'&referralToken=extra',link+'&returnToPartnerUrl=extra',link+'#extra',
    link.replace('https:','http:'),link.replace('www','a@www'),link.replace('.com','.com.example.test')])
    expect(isProcessorHandoff('paypal',bad)).toBe(false);
  expect(isProcessorHandoff('stripe',link)).toBe(false);
  expect(isProcessorHandoff('stripe','https://connect.stripe.com/redirect?to=example')).toBe(false);
  expect(isProcessorHandoff('mollie',authorizationUrl)).toBe(false);
});
it('cannot represent a false active processor or mismatched last observation',()=>{
  for(const id of ['stripe','airwallex']){
    const data=structuredClone(fresh);
    Object.assign(data.processors.find(p=>p.id===id)!,{status:'CONNECTED',actions:['refresh'],
      checkedAt:new Date(150).toISOString(),revision:id==='stripe'?100:150});
    expect(PaymentProcessors.safeParse(data).success).toBe(false);
  }
});
