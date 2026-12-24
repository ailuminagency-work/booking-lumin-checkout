import {createHash} from 'node:crypto';
import {z} from 'zod';
import {maskContact} from '@lumin/assistant';
import type {AssistantConnectionStatus} from '@lumin/contracts';
import type {Messaging} from './assistant-approvals';
import {wholeNumber} from './assistant-configuration';
import {messagingEnabled} from './capability-flags';

/**
 * How emails and texts leave: through one account of the platform for all
 * businesses. Off unless it is switched on, and a mistake is reported with the
 * name of the variable, never with its value.
 */
export interface MessagingConfiguration extends Messaging {
  email:{kind:'resend';apiKey:string;from:string}|{kind:'simulated';from:string}|null;
  sms:{kind:'twilio';accountSid:string;authToken:string;from:string}|{kind:'simulated';from:string}|null;
  /** At most this many in 24 hours. Checked by the database when a message is handed out. */
  limits:{perAddress:number;perBusiness:number;platform:number};
}
type Environment=Readonly<Record<string,string|undefined>>;

/**
 * Countries that share +1 with the United States and Canada. Texts there cost
 * many times more and are a common target of fraud, so `+1` does not include
 * them. Each needs its own entry, for example `+1721`.
 */
const NOT_US_OR_CANADA=new Set(['242','246','264','268','284','340','345','441','473','649','658','664','670','671','684','721','758','767','784','787','809','829','849','868','869','876','939']);
export function smsAllowed(prefixes:readonly string[],number:string):boolean{
  if(!/^\+[1-9]\d{6,14}$/.test(number))return false;
  const special=number.startsWith('+1')&&NOT_US_OR_CANADA.has(number.slice(2,5));
  return prefixes.some(prefix=>number.startsWith(prefix)&&(!special||prefix.length>=5));
}
/** The same person has the same hash, however the address is written. */
export const hashAddress=(_channel:'email'|'sms',address:string)=>createHash('sha256').update(address.trim().toLowerCase()).digest('hex');

export function messagingConfiguration(env:Environment,options:{staging:boolean}):MessagingConfiguration|null{
  if(!messagingEnabled(env))return null;
  const value=(name:string)=>env[name]?.trim()||null;
  const needed=(name:string,pattern:RegExp|((text:string)=>boolean))=>{
    const text=value(name);
    if(!text)throw new Error(name+' is missing.');
    if(!(pattern instanceof RegExp?pattern.test(text):pattern(text)))throw new Error(name+' does not look right.');
    return text;
  };
  const isEmail=(text:string)=>z.email().max(254).safeParse(text).success,SECRET=/^\S{8,300}$/;
  // A number, a short code, or a name of up to eleven letters and digits.
  const isSender=(text:string)=>/^\+[1-9]\d{6,14}$|^\d{3,8}$|^(?=.*[A-Za-z])[A-Za-z0-9 ]{2,11}$/.test(text);

  const simulated=env.BOOKING_LUMIN_MESSAGING_SIMULATED==='1';
  if(simulated&&!options.staging)throw new Error('BOOKING_LUMIN_MESSAGING_SIMULATED is for staging only.');
  const wantsEmail=!!(value('RESEND_API_KEY')??value('BOOKING_LUMIN_EMAIL_FROM')),wantsSms=!!(value('TWILIO_ACCOUNT_SID')??value('TWILIO_AUTH_TOKEN')??value('BOOKING_LUMIN_SMS_FROM'));
  if(!simulated&&!wantsEmail&&!wantsSms)throw new Error('BOOKING_LUMIN_MESSAGING needs RESEND_API_KEY or TWILIO_ACCOUNT_SID.');
  const email:MessagingConfiguration['email']=simulated?{kind:'simulated',from:'test@booking-lumin.invalid'}
    :wantsEmail?{kind:'resend',apiKey:needed('RESEND_API_KEY',SECRET),from:needed('BOOKING_LUMIN_EMAIL_FROM',isEmail)}:null;
  const sms:MessagingConfiguration['sms']=simulated?{kind:'simulated',from:'+15005550006'}
    :wantsSms?{kind:'twilio',accountSid:needed('TWILIO_ACCOUNT_SID',/^AC[0-9a-fA-F]{32}$/),authToken:needed('TWILIO_AUTH_TOKEN',SECRET),from:needed('BOOKING_LUMIN_SMS_FROM',isSender)}:null;
  const countries=simulated&&!value('BOOKING_LUMIN_SMS_COUNTRIES')?['+1']
    :sms?needed('BOOKING_LUMIN_SMS_COUNTRIES',/^\+[1-9]\d{0,5}(\s*,\s*\+[1-9]\d{0,5})*$/).split(',').map(prefix=>prefix.trim()):[];

  const status=(channel:{kind:string}|null):AssistantConnectionStatus=>!channel?'not_connected':channel.kind==='simulated'?'simulated':'connected';
  return {
    email,sms,
    limits:{perAddress:wholeNumber(env,'BOOKING_LUMIN_MESSAGES_PER_ADDRESS_DAY',5,1000),perBusiness:wholeNumber(env,'BOOKING_LUMIN_MESSAGES_PER_BUSINESS_DAY',200,100000),
      platform:wholeNumber(env,'BOOKING_LUMIN_MESSAGES_PER_DAY',2000,1000000)},
    status:()=>({email:status(email),sms:status(sms)}),
    sender:()=>({email:email?.from??null,sms:sms?.from??null}),
    smsAllowed:number=>smsAllowed(countries,number),
    hash:hashAddress,hint:maskContact,
  };
}
