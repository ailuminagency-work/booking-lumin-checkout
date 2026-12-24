import type {UsageLimits} from './assistant-store';
import {assistantEnabled} from './capability-flags';

/**
 * The switches of the assistant. Everything is off unless it is switched on,
 * in every environment. A mistake is reported with the name of the variable and
 * never with its value.
 */
export interface AssistantConfiguration {
  /** Null: no AI connection yet. Reading, deciding, notes and settings work without it. */
  model:{kind:'claude';apiKey:string;name:string}|{kind:'simulated'}|null;
  limits:UsageLimits;
}
type Environment=Readonly<Record<string,string|undefined>>;
export function wholeNumber(env:Environment,name:string,fallback:number,max=Number.MAX_SAFE_INTEGER):number{
  const value=env[name]?.trim();
  if(!value)return fallback;
  if(!/^\d{1,16}$/.test(value)||Number(value)<1||Number(value)>max)throw new Error(name+' has to be a whole number above zero.');
  return Number(value);
}
export function assistantConfiguration(env:Environment):AssistantConfiguration|null{
  if(!assistantEnabled(env))return null;
  const apiKey=env.ANTHROPIC_API_KEY?.trim(),name=env.BOOKING_LUMIN_ASSISTANT_MODEL?.trim(),simulated=env.BOOKING_LUMIN_ASSISTANT_SIMULATED==='1';
  if(simulated&&env.BOOKING_LUMIN_ENV!=='staging')throw new Error('BOOKING_LUMIN_ASSISTANT_SIMULATED is for staging only.');
  if(!simulated&&apiKey&&!name)throw new Error('BOOKING_LUMIN_ASSISTANT_MODEL is missing.');
  if(!simulated&&name&&!apiKey)throw new Error('ANTHROPIC_API_KEY is missing.');
  if(name&&!/^[a-z0-9][a-z0-9.-]{2,59}$/.test(name))throw new Error('BOOKING_LUMIN_ASSISTANT_MODEL is not the name of a model.');
  return {
    model:simulated?{kind:'simulated'}:apiKey&&name?{kind:'claude',apiKey,name}:null,
    // One unit costs as much as one word piece read by the model. A long answer with look-ups takes some ten thousand.
    limits:{month:wholeNumber(env,'BOOKING_LUMIN_ASSISTANT_UNITS_PER_MONTH',5000000),day:wholeNumber(env,'BOOKING_LUMIN_ASSISTANT_UNITS_PER_DAY',100000000)},
  };
}
