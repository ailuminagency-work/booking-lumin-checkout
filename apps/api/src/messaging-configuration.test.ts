import {describe,expect,it} from 'vitest';
import {hashAddress,messagingConfiguration} from './messaging-configuration';

const ON={BOOKING_LUMIN_MESSAGING:'1'},EMAIL={RESEND_API_KEY:'re_secret_value',BOOKING_LUMIN_EMAIL_FROM:'bookings@platform.example'};
const SMS={TWILIO_ACCOUNT_SID:'AC'+'0a'.repeat(16),TWILIO_AUTH_TOKEN:'secret_token_value',BOOKING_LUMIN_SMS_FROM:'+13055550199',BOOKING_LUMIN_SMS_COUNTRIES:'+1, +297'};
const read=(env:Record<string,string>,staging=false)=>messagingConfiguration(env,{staging});

describe('the switches for sending messages',()=>{
  it('are off unless switched on, and email and texts do not need each other',()=>{
    expect(read({...EMAIL,...SMS})).toBeNull();
    const email=read({...ON,...EMAIL})!,sms=read({...ON,...SMS})!,both=read({...ON,...EMAIL,...SMS})!;
    expect([email.status(),sms.status(),both.status()]).toEqual([{email:'connected',sms:'not_connected'},{email:'not_connected',sms:'connected'},{email:'connected',sms:'connected'}]);
    expect(both.sender()).toEqual({email:'bookings@platform.example',sms:'+13055550199'});
    expect(both.limits).toEqual({perAddress:5,perBusiness:200,platform:2000});
    expect(read({...ON,...EMAIL,BOOKING_LUMIN_MESSAGES_PER_ADDRESS_DAY:'2'})!.limits.perAddress).toBe(2);
  });
  it('name the mistake and never show a value',()=>{
    for(const [env,problem] of [[ON,'BOOKING_LUMIN_MESSAGING needs'],[{...ON,RESEND_API_KEY:'re_secret_value'},'BOOKING_LUMIN_EMAIL_FROM is missing.'],
      [{...ON,BOOKING_LUMIN_EMAIL_FROM:'a@b.example'},'RESEND_API_KEY is missing.'],[{...ON,...EMAIL,BOOKING_LUMIN_EMAIL_FROM:'secret address'},'BOOKING_LUMIN_EMAIL_FROM does not look right.'],
      [{...ON,...SMS,TWILIO_ACCOUNT_SID:'secret'},'TWILIO_ACCOUNT_SID does not look right.'],[{...ON,...SMS,BOOKING_LUMIN_SMS_COUNTRIES:''},'BOOKING_LUMIN_SMS_COUNTRIES is missing.'],
      [{...ON,...SMS,BOOKING_LUMIN_SMS_COUNTRIES:'secret'},'BOOKING_LUMIN_SMS_COUNTRIES does not look right.'],[{...ON,...SMS,TWILIO_AUTH_TOKEN:''},'TWILIO_AUTH_TOKEN is missing.'],
      // A test switch that is not understood must never mean that real people are written to.
      ...['true','yes','on','TRUE','1.0'].map(value=>[{...ON,...EMAIL,BOOKING_LUMIN_MESSAGING_SIMULATED:value},'BOOKING_LUMIN_MESSAGING_SIMULATED has to be 1, or empty.']),
      [{BOOKING_LUMIN_MESSAGING:'on',...EMAIL},'BOOKING_LUMIN_MESSAGING has to be 1, or empty.'],
      [{...ON,...EMAIL,BOOKING_LUMIN_MESSAGES_PER_DAY:'9999999'},'BOOKING_LUMIN_MESSAGES_PER_DAY has to be a whole number from 1 to 1000000.'],
      [{...ON,BOOKING_LUMIN_MESSAGING_SIMULATED:' 1 '},'BOOKING_LUMIN_MESSAGING_SIMULATED is for staging only.']] as [Record<string,string>,string][]){
      let message='';
      try{read(env);}catch(error){message=(error as Error).message;}
      expect(message).toContain(problem);
      expect(message).not.toContain('secret');
    }
  });
  it('contact nobody when simulated, even with real keys',()=>{
    const test=read({...ON,...EMAIL,...SMS,BOOKING_LUMIN_MESSAGING_SIMULATED:'1'},true)!;
    expect(test.status()).toEqual({email:'simulated',sms:'simulated'});
    expect(JSON.stringify([test.email,test.sms])).not.toMatch(/secret|platform\.example/);
  });
  it('allow texts only to the chosen countries, and +1 means the United States and Canada',()=>{
    const {smsAllowed}=read({...ON,...SMS})!;
    expect(['+13055550111','+14165550111','+2975551234'].map(smsAllowed)).toEqual([true,true,true]);
    expect(['+17215550111','+18095550111','+18765550111','+31612345678','13055550111','+1305','',"+1305555011a"].map(smsAllowed)).toEqual(Array(8).fill(false));
    expect(read({...ON,...SMS,BOOKING_LUMIN_SMS_COUNTRIES:'+1721'})!.smsAllowed('+17215550111')).toBe(true);
    expect(read({...ON,...SMS,BOOKING_LUMIN_SMS_COUNTRIES:'+1721'})!.smsAllowed('+13055550111')).toBe(false);
  });
  it('recognise a person however the address is written',()=>{
    expect(hashAddress('email',' Maria@Guest.example ')).toBe(hashAddress('email','maria@guest.example'));
    expect(hashAddress('sms','+13055550111')).toMatch(/^[a-f0-9]{64}$/);
  });
});
