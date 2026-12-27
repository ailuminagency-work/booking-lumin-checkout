import {useState, type CSSProperties} from 'react';
import type {DetailingBookingFormWorkspace, DetailingDraft} from '@lumin/contracts';
import '../../../../packages/flow-ui/src/detailing-cards.css';
import './detailing-preview.css';

type Props = {
  draft: Pick<DetailingDraft, 'name' | 'revision' | 'presentation'>;
  offer: DetailingBookingFormWorkspace['offers'][number];
  modes: Record<string, 'shop' | 'mobile'>;
  edited: boolean;
  uncertain: boolean;
};

const steps = ['Service', 'Quote', 'Schedule', 'Customer', 'Review', 'Reservation', 'Payment', 'Confirmation'];

// Intentionally has no checkout client. Only the published session has package
// prices, real slots, hold credentials or a verified payment and confirmation.
export function DetailingPreview({draft, offer, modes, edited, uncertain}: Props) {
  const [step, jump] = useState(0);
  const [locationId, choose] = useState('');
  const [phone, compactFrame] = useState(false);
  const location = offer.locations.find(item => item.id === locationId) ?? offer.locations[0];
  const mode = location && modes[location.id];
  const {layout, accentColor} = draft.presentation;
  return <section className="detail-tour" aria-label="Detailing walkthrough">
    <div className="detail-tour-toolbar">
      <strong>{uncertain ? 'Unverified changes' : edited ? 'Unsaved preview' : 'Saved revision ' + draft.revision}</strong>
      <button type="button" aria-pressed={phone} onClick={() => compactFrame(!phone)}>Phone width</button>
    </div>
    <div className="detail-tour-body">
      <label className="detail-tour-picker">Preview a step
        <select value={step} onChange={event => jump(Number(event.target.value))}>
          {steps.map((label,index) => <option key={label} value={index}>{index + 1} · {label}</option>)}
        </select>
      </label>
      <div className="detail-tour-steps" role="group" aria-label="Preview a step">
        {steps.map((label, index) => <button type="button" key={label} aria-current={index === step ? 'step' : undefined}
          onClick={() => jump(index)}><span aria-hidden="true">{index + 1}</span>{label}</button>)}
      </div>
      <div className="detail-tour-frame" data-phone={phone}>
        <article className="detailing-cards" data-layout={layout} style={{'--accent':accentColor} as CSSProperties}>
          <h3>{draft.name.trim() || offer.name}</h3>
          <p>{offer.name}</p>
          <section key={step} className="detail-tour-scene">
            <h4 aria-live="polite">{steps[step]}</h4>
            {step === 0 && <>
              <label>Detail package<select disabled><option>Choose a package</option></select></label>
              <label>Vehicle type<select disabled><option>Choose a vehicle</option></select></label>
              <small>Packages, vehicles and extras load from your service in Checkout.</small>
              <strong>Service location</strong>
              <ul className="detail-tour-locations">{offer.locations.map(item =>
                <li key={item.id}>{item.label}
                  <button type="button" aria-label={'Preview ' + item.label} aria-pressed={location?.id === item.id}
                    onClick={() => choose(item.id)}>{location?.id === item.id ? '✓' : '○'}</button>
                </li>)}</ul>
            </>}
            {step === 1 && <><strong>Server quote</strong><p>Checkout itemizes the package and extras for the selected vehicle at {location?.label}. Prices come from the service catalog.</p></>}
            {step === 2 && <>
              <label>Availability date (UTC)<input type="date" disabled /></label>
              <label>Available time<select disabled><option>Choose a time</option></select></label>
              <small>Checkout shows available times after verifying the date and location.</small>
            </>}
            {step === 3 && <>
              <label>Your name<input disabled /></label><label>Email<input type="email" disabled /></label>
              <strong>{location?.label}</strong>
              {mode === 'mobile' ? <><strong>Mobile service address</strong>
                <label>Street address<input disabled /></label><label>Apartment or unit<input disabled /></label>
                <label>City<input disabled /></label><label>State or region<input disabled /></label>
                <label>Postal code<input disabled /></label><label>Two-letter country code<input disabled /></label></>
                : <p>{mode === 'shop' ? 'Shop visit. No service address needed.' : 'The Mobile or Shop choice in Publish determines whether customers enter a service address.'}</p>}
            </>}
            {step === 4 && <><strong>Review your request</strong><p>{location?.label}</p><p>Customers review their details, choices, requested time and quoted total before sending the request.</p></>}
            {step === 5 && <><strong>Reserve requested time</strong><p>Checkout checks the time again and shows when the temporary reservation expires.</p></>}
            {step === 6 && <><strong>Test payment required</strong><p>Customers can complete a test payment only with a valid reservation. No real money is taken.</p></>}
            {step === 7 && <><strong>Booking receipt</strong><p>The reference, scheduled time and total appear after the booking server confirms the reservation.</p></>}
          </section>
        </article>
        <div className="detail-tour-toolbar">
          <button type="button" disabled={step === 0} onClick={() => jump(step - 1)}>Back</button>
          <span aria-live="polite">{step + 1} / {steps.length}</span>
          <button type="button" onClick={() => jump((step + 1) % steps.length)}>{step === steps.length - 1 ? 'Restart' : 'Next'}</button>
        </div>
        <small>Preview only. No appointment or payment is created.</small>
      </div>
    </div>
  </section>;
}
