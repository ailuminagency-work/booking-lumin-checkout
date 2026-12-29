import {JourneyCalendar, dateBounds, dateAttributes, validReturnDate, type CalendarDesign} from '@lumin/flow-ui/src/journey-calendar';
import { formatMoney } from '@lumin/contracts';
import { journeyVisible, type JourneyContract } from '@lumin/workflow';
import type { BookingOption, BookingState } from '@lumin/runtime-client';

type Step = JourneyContract['steps'][number];

// Only use labels from the server-verified version pinned to this session.
// A default label can have a shorter equivalent on a transactional control.
export function authoredLabel(contract:JourneyContract,kind:Step['kind'],standard:string){
  const label=contract.steps.find(step=>step.kind===kind)?.label;
  return label&&label!==standard?label:undefined;
}
export type Configuration = Record<string, string | number | string[]>;
export type Customer = Record<string, string>;
export type Issue = {code: string; field?: string};

const customerKinds = ['name', 'email', 'phone', 'driver', 'question', 'note'];
const hourly = (contract: JourneyContract) => !!contract.periodMinutes && !!(contract.periodMinutes % 1440);
type Field = Pick<Step, 'id'|'kind'|'label'|'required'|'inputType'|'choices'|'min'|'max'>;
// Mirror the API text limits for helpful feedback. Never silently truncate a
// customer's pasted phone number or email into a different valid contact.
export function customerLimit(field: Field) {
  if (field.kind==='phone') return 32;
  if (field.kind==='email') return 254;
  if (field.kind==='name' || field.kind==='driver') return 120;
  return 400;
}
export function customerHint(field:Field) {
  if (field.kind==='phone') return 'Use 7 to 15 digits, with an optional + at the start. Include no more than 32 characters.';
  if (field.kind==='email') return 'Enter a complete email address of up to 254 characters.';
  if (field.kind==='name' || field.kind==='driver') return 'Enter a name that contains letters and is no longer than 120 characters.';
  return 'Enter a response of up to 400 characters.';
}
const plain = (id: string, label: string, kind: 'date'|'number', min: number|null = null, max: number|null = null): Field =>
  ({id, label, kind: 'date', inputType: kind, required: true, min, max, choices: []});

// Dates are requests in the business timezone. The API alone supplies
// available times, resource identifiers and the corresponding end instants.
export function configurationFields(contract: JourneyContract, answers: Configuration) {
  const fields: Field[] = [];
  for (const step of contract.steps) {
    if (step.kind==='addons' && !step.required && contract.arrangement?.hideAddons) continue;
    if (!journeyVisible(step, answers) || customerKinds.includes(step.kind) ||
        ['none', 'time'].includes(step.inputType) || ['availability', 'resource'].includes(step.kind)) continue;
    if (step.kind === 'return_date' && hourly(contract)) {
      // Hourly rentals are priced by a period count. Keep the unit explicit.
      fields.push(plain('periods', 'Rental periods', 'number', contract.minPeriods, contract.maxPeriods));
    } else if (step.kind === 'pickup_date') {
      fields.push({...step, id: 'date'});
    } else {
      fields.push(step.kind === 'guests' && step.label==='Guests' ? {...step, label:'Guest count'} : step);
    }
  }
  if (!fields.some(f => f.id === 'date')) fields.push(plain('date', 'Date', 'date'));
  return fields;
}

export function updatedConfiguration(state:BookingState, answers:Configuration, id:string, value:Configuration[string]) {
  const next = {...answers,[id]:value};
  if (id==='date' && next.return_date && !validReturnDate(state,value,next.return_date)) delete next.return_date;
  const visible = configurationFields(state.website.contract,next);
  for (const key of Object.keys(next))
    if (!visible.some(f=>f.id===key) || next[key]==='') delete next[key];
  return next;
}

export function initialConfiguration(state: Pick<BookingState,'answers'|'website'>) {
  const result: Configuration = {...state.answers};
  const {contract}=state.website;
  if(contract.arrangement?.hideAddons&&contract.steps.some(s=>s.kind==='addons'&&!s.required))
    delete result.addons;
  for (const s of configurationFields(state.website.contract, result)) {
    if (s.inputType === 'select' && s.required && s.choices.length === 1 && !Object.hasOwn(result, s.id))
      result[s.id] = s.choices[0]!.id;
  }
  return result;
}

export function customerFields(state: BookingState): Field[] {
  const fields: Field[] = [];
  for (const step of state.website.contract.steps) {
    if (!customerKinds.includes(step.kind) || !journeyVisible(step, state.answers)) continue;
    fields.push(step);
    if (step.kind === 'driver' && state.minimumAge != null)
      fields.push(plain('driver_age', 'Driver age', 'number', state.minimumAge, 120));
  }
  return fields;
}

export function BookingFields({state, fields, values, update, issue, calendar='native'}: {
  calendar?:CalendarDesign;
  state: BookingState; fields: Field[]; values: Configuration;
  update: (key: string, value: Configuration[string]) => void; issue?: Issue;
}) {
  const contract = state.website.contract;
  return <>{fields.map(f => {
    if (f.kind === 'note') return <p key={f.id}>{f.label}</p>;
    const value = values[f.id];
    const invalid = issue?.field === f.id;
    const bounds = f.inputType==='date'
      ? dateBounds(state,f.kind==='return_date',values.date) : null;
    const hint = f.kind==='mobile_address' && contract.serviceArea
      ? 'Include the street and service area, separated by a comma. Service area · '+contract.serviceArea
      : f.id==='driver_age' ? 'Minimum age · '+f.min
      : f.id==='periods' ? [authoredLabel(contract,'return_date','Return date'),
        f.min+'–'+f.max+' periods of '+contract.periodMinutes+' minutes each'].filter(Boolean).join(' · ') : undefined;
    const hintId = 'booking-hint-'+f.id;
    const selected = Array.isArray(value) ? value : [];
    const label = <>{f.label}{!f.required && <small> (optional)</small>}</>;
    const control = {'aria-label':f.label, 'aria-invalid':invalid || undefined,
      'aria-describedby':[invalid && 'runtime-problem',hint && hintId].filter(Boolean).join(' ') || undefined, required:f.required};
    return <div className="booking-field" data-field={f.id} key={f.id}>
      {f.inputType === 'multi' ? <fieldset aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'runtime-problem' : undefined}>
        <legend>{label}</legend>
        {f.choices.map(o => <label key={o.id}>
          <input type="checkbox" checked={selected.includes(o.id)}
            required={f.required && !selected.length && o === f.choices[0]}
            onChange={e=>update(f.id,e.target.checked ? [...selected,o.id] : selected.filter(id=>id!==o.id))}/>
          {o.label}
        </label>)}
      </fieldset> : <label className="booking-control">
        <span>{label}</span>
        {f.inputType === 'select' ?
          <select {...control} value={String(value ?? '')} onChange={e=>update(f.id,e.target.value)}>
            <option value="">Choose an option</option>
            {f.choices.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}
          </select> :
          <input {...control} value={String(value ?? '')} {...(bounds?dateAttributes(bounds):{min:f.min??undefined,max:f.max??undefined})}
            maxLength={f.inputType==='address' ? 400 : undefined} autoComplete="off"
            type={f.inputType === 'address' ? 'text' : f.inputType === 'phone' ? 'tel' : f.inputType}
            onChange={e=>update(f.id, f.inputType==='number' && Number.isFinite(e.target.valueAsNumber)
              ? e.target.valueAsNumber : e.target.value)}/>}
      </label>}
      {bounds && calendar!=='native' && <JourneyCalendar design={calendar} bounds={bounds}
        label={f.label} value={String(value ?? '')} choose={iso=>update(f.id,iso)}/>}
      {hint && <small id={hintId}>{hint}</small>}
    </div>;
  })}</>;
}

function when(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {timeZone, dateStyle:'medium', timeStyle:'short'}).format(new Date(value));
}

function interval(option: Pick<BookingOption,'start'|'end'>, zone: string) {
  return when(option.start, zone) + ' – ' + when(option.end, zone);
}

export function AvailableOptions({state, select}: {state:BookingState; select:(option:BookingOption)=>void}) {
  const {contract} = state.website;
  return <section data-field="availability" className="booking-options">
    <h3 tabIndex={-1}>{authoredLabel(contract,'time','Departure time')??'Available times'}</h3>
    {(['pickup_time','return_time','resource'] as const).map(kind=>{
      const label=authoredLabel(contract,kind,kind==='resource'?'Choose an available unit':kind==='pickup_time'?'Pickup time':'Return time');
      return label?<p key={kind}>{label}</p>:null;
    })}
    <p>Choose a time to see your quote. Availability is checked again when you place a hold.</p>
    <div className="booking-times">
      {state.options.map(option=><button type="button" data-testid="booking-option"
        key={JSON.stringify([option.start,option.end,option.resourceId])} onClick={()=>select(option)}>
        <strong>{option.resourceName}</strong>
        <span>{interval(option, contract.timezone)}</span>
        {contract.mode==='SCHEDULED_CAPACITY' && <span>{option.remaining} seats remaining</span>}
      </button>)}
    </div>
  </section>;
}

// Read-only rows for the reservation summary. Only values the business already
// returned are shown; nothing is recalculated or inferred in the browser.
function answerRows(state: BookingState) {
  const fields = [...configurationFields(state.website.contract,state.answers), ...customerFields(state)];
  const values: Configuration = {...state.answers,...state.customer};
  return fields.flatMap(field=>{
    const value = values[field.id];
    if (value == null || value === '' || field.id === 'date' || field.id === 'return_date' ||
        (field.id === 'periods' && state.currentAssignment) ||
        (field.id === 'mobile_address' && value === state.quote?.location)) return [];
    const summary = (Array.isArray(value) ? value : [value]).map(item=>
      field.choices.find(c=>c.id===item)?.label ?? String(item)).join(', ');
    return summary ? [{id: field.id, label: field.label, summary}] : [];
  });
}

export function bookingDeadline(state?: BookingState) {
  if (!state?.quote) return;
  if (state.phase==='QUOTED') return state.quote.expiresAt;
  if (state.hold && (state.phase==='HELD' || state.phase==='REVIEW'))
    return Date.parse(state.quote.expiresAt)<Date.parse(state.hold.expiresAt) ? state.quote.expiresAt : state.hold.expiresAt;
}

export function BookingSummary({state}: {state: BookingState}) {
  const {contract} = state.website;
  const q = state.quote;
  if (!q) return null;
  const price = (amount: number) => formatMoney({amount,currency:q.currency},'en-US','code');
  const deadline = bookingDeadline(state);
  const rows = answerRows(state);
  return <section data-field="quote" className="booking-summary">
    <h3>{state.reference ? 'Booking details' : (authoredLabel(contract,'quote','Review your quote')??'Your quote')}</h3>
    <p>{interval(state.currentAssignment??q.option,contract.timezone)}</p>
    <strong>{(state.currentAssignment??q.option).resourceName}</strong>
    {q.location && <p>{q.location}</p>}
    {rows.length > 0 && <>
      <h4 className="summary-group">Your selection</h4>
      <dl className="booking-details">
        {rows.map(row=><div key={row.id}><dt>{row.label}</dt><dd>{row.summary}</dd></div>)}
      </dl>
    </>}
    <h4 className="summary-group">Price</h4>
    <dl className="booking-prices">
      {q.lines.map((line,i)=><div key={i}><dt>{line.label}</dt><dd>{price(line.amount)}</dd></div>)}
      <div><dt>Tax</dt><dd>{price(q.tax)}</dd></div>
      <div><dt>Total</dt><dd data-testid="quote-total">{price(q.total)}</dd></div>
      {q.deposit > 0 && <div><dt>Deposit</dt><dd>{price(q.deposit)}</dd></div>}
      <div><dt>{state.reference ? 'Test payment' : 'Due at checkout'}</dt>
        <dd data-testid="quote-due">{price(q.due)}</dd></div>
    </dl>
    {state.phase==='QUOTED' && <p>Quote valid until {when(q.expiresAt,contract.timezone)}.</p>}
    {deadline && state.hold && <p>{deadline === state.hold.expiresAt ? 'Held until ' : 'Confirm before the quote expires at '}
      <time data-testid="hold-expiry" dateTime={deadline}>{when(deadline,contract.timezone)}</time>.</p>}
    {state.paymentId && <p>Payment ID · <span data-testid="payment-id">{state.paymentId}</span></p>}
  </section>;
}
