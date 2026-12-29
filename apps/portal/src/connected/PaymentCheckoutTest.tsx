import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { InventoryService, Service } from '@lumin/contracts';
import { journeyStructureIssues, type JourneyDocument } from '@lumin/workflow';
import { V5Preview, type PreviewQuestion, type PreviewService, type PreviewStep } from '@lumin/flow-ui/src/V5Preview';
import { defaultAppearance } from '@lumin/flow-ui/src/v5-appearance';
import { JourneyArrangementPreview } from './JourneyArrangementPreview';
import { serviceQuestion, step } from './V5Sources';
import './payment-checkout-test.css';

type Close = { onClose: () => void };
type Props = Close & { demo: boolean; canPreviewBookingForm?: boolean; canReadRecords?: boolean };

export function PaymentCheckoutTest({ demo, onClose, canPreviewBookingForm, canReadRecords }: Props) {
  return <div className="pay-test">
    {demo ? <Suspense fallback={<p role="status">Reading saved services…</p>}>
      <DemoCheckout onClose={onClose} />
    </Suspense> : <>
      <strong>Provider test unavailable</strong>
      <p>This workspace has no isolated checkout runner in Payments. No test has started.</p>
      {canPreviewBookingForm && <>
        <p>Use Test journey in Booking Form to preview a service without a charge or reservation.</p>
        <Link to="/embed" onClick={onClose}>Open Booking Form</Link>
      </>}
      <div className="pay-test-note">
        <strong>Waiting for a payment result?</strong>
        <p>Keep the booking unconfirmed. Avoid submitting the payment again while its status is unknown.</p>
        {canReadRecords ? <Link to="/payments?tab=transactions" onClick={onClose}>Check existing transactions</Link>
          : <p>Ask an authorized owner to check the original payment record.</p>}
      </div>
      <button type="button" onClick={onClose}>Close</button>
    </>}
  </div>;
}

// Only a demo workspace may load the browser catalog and draft storage.
const DemoCheckout = lazy(async () => {
  const [{ usePortal }, { listServices, getTenant }, { journeyOffering, defaultJourneyFor, readSavedJourney }] =
    await Promise.all([import('../components/PortalProvider'), import('../data/api'), import('../demo-onboarding/demoJourney')]);
  function DemoCheckoutPanel({ onClose }: Close) {
    const { ctx, store } = usePortal();
    const [id, setId] = useState('');
    const services = listServices(ctx, store).filter(s => s.active);
    const selected = id ? services.find(s => s.id === id) : services[0];
    const offering = selected && journeyOffering(selected);
    const saved = selected && readSavedJourney(selected.id);
    const document = saved || (selected && defaultJourneyFor(selected));
    return <>
      <div className="pay-test-note"><strong>Demo · Simulation only</strong>
        <p>Use fictional details. No provider is contacted, no time is reserved and no payment is taken.</p>
      </div>
      <label>Service
        <select value={selected?.id ?? ''} disabled={!services.length} onChange={e => setId(e.target.value)}>
          {!selected && <option value="">{services.length ? 'Choose a service' : 'No active services'}</option>}
          {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {!selected ? <p role="status">Choose an active saved service to preview its checkout.</p>
        : !offering || !document || journeyStructureIssues(offering, document).length ?
          <p role="alert">Check the service and its Booking Journey before starting a test.</p>
          : <TestPlan key={JSON.stringify([selected, document])} service={selected} offering={offering} document={document}
              timezone={getTenant(ctx, store).timezone} saved={!!saved} />}
      <button type="button" onClick={onClose}>Close</button>
    </>;
  }
  return { default: DemoCheckoutPanel };
});

type Plan = { service: Service; offering: InventoryService; document: JourneyDocument; timezone: string; saved: boolean };
function TestPlan({ service, offering, document, timezone, saved }: Plan) {
  const [mode, setMode] = useState<'setup' | 'layout' | 'run'>('setup');
  const [scenario, setScenario] = useState('default');
  const firstAction = useRef<HTMLButtonElement>(null);
  const previousMode = useRef(mode);
  useEffect(() => {
    if (mode !== previousMode.current) firstAction.current?.focus();
    previousMode.current = mode;
  }, [mode]);
  // The glass preview only models appointment slots. Never substitute them for
  // inventory units, cart quantities or a rental period.
  const supported = offering.mode === 'TIME_SLOT_SERVICE' && !service.items.length;
  return <>
    <div className="pay-test-source">
      <span>Booking Journey</span><strong>{saved ? 'Saved demo draft' : 'Default service journey'}</strong>
      <span>Payment provider</span><strong>None · Local preview</strong>
    </div>
    {mode === 'setup' ? <>
      <button type="button" ref={firstAction} onClick={() => setMode('layout')}>Preview journey layout</button>
      {supported ? <>
        <label>Checkout scenario
          <select value={scenario} onChange={e => setScenario(e.target.value)}>
            <option value="default">Successful simulation</option>
            <option value="declined">Declined payment</option>
            <option value="pending">Unknown payment outcome</option>
            <option value="expired">Expired hold</option>
            <option value="no-availability">No availability</option>
          </select>
        </label>
        <p>Test the fields one step at a time with sample dates and the glass Booking Form. The layout preview shows the original grouping.</p>
        <button type="button" className="pay-test-primary" onClick={() => setMode('run')}>Run test</button>
      </> : <p role="status">Preview the journey layout for this service. The checkout simulation only supports appointment services without cart items.</p>}
    </> : <>
      <button type="button" ref={firstAction} onClick={() => setMode('setup')}>Back to test setup</button>
      {mode === 'layout' ? <JourneyArrangementPreview service={offering} document={document} demoService={service} timezone={timezone} />
        : <Simulation service={service} offering={offering} document={document} timezone={timezone} scenario={scenario} />}
    </>}
  </>;
}

// Use the existing Booking Form controller for all answers, field validation,
// sample schedules and checkout. This projection has no execution handlers.
function simulationSteps(offering: InventoryService, document: JourneyDocument): PreviewStep[] {
  const fields: PreviewQuestion[] = [];
  const path: PreviewStep[] = [];
  for (const row of document.steps) {
    const { id, label, kind, required } = row;
    switch (kind) {
      case 'service':
        path.push({ ...step(kind, label), questions: offering.questions.map(q => ({
          ...serviceQuestion(q), label: document.steps.find(s => s.id === 'catalog_' + q.id)?.label ?? q.prompt,
        })) });
        break;
      case 'addons':
        if (!document.arrangement?.hideAddons || required) {
          path.push({ ...step('options', label, id), required, multiple: true,
            options: offering.addons.map(a => ({ id: a.id, label: a.name, price: a.price })) });
        }
        break;
      case 'availability':
        path.push(step('schedule', label, id));
        break;
      case 'name': case 'email': case 'phone': case 'question': case 'note':
        fields.push({ id, label, required, type: kind === 'phone' ? 'tel' : kind === 'email' ? 'email' : kind === 'note' ? 'note' : 'text' });
        break;
      case 'review':
        path.push({ ...step('questions', 'Customer details'), noContact: true, questions: fields }, step(kind, label));
        break;
      case 'quote': case 'hold': case 'payment': case 'confirmation':
        path.push(step(kind, label));
        break;
    }
  }
  return path;
}

function Simulation({ service, offering, document, timezone, scenario }: Omit<Plan, 'saved'> & {scenario: string}) {
  const [index, setIndex] = useState(0);
  const steps = simulationSteps(offering, document);
  const preview: PreviewService = {
    id: service.id, name: service.name, description: service.description, duration: service.durationMinutes,
    currency: service.currency, timezone,
    // V5's preview subtotal cannot express quantity pricing or multipliers.
    price: service.questions.some(q => q.kind === 'quantity' || q.choices.some(c => (c.priceMultiplierBp ?? 10000) !== 10000))
      ? undefined : service.basePrice,
  };
  const atResult = steps[index]?.kind === 'confirmation';
  const unknown = atResult && scenario === 'pending';
  const warning = useRef<HTMLDivElement>(null);
  useEffect(() => { if (unknown) warning.current?.focus(); }, [unknown]);
  return <>
    {unknown ? <div className="pay-test-warning" role="alert" tabIndex={-1} ref={warning}>
      <strong>Simulation stopped · Payment outcome unknown</strong>
      <p>The booking is unconfirmed. In a connected checkout, check the original payment record before taking further action. Never resubmit an uncertain payment.</p>
    </div> : <div className="pay-test-stage">
      <V5Preview serviceId={service.id} services={[preview]} onService={() => {}} steps={steps} index={index} onIndex={setIndex}
        value={defaultAppearance} testing scenario={scenario} />
    </div>}
    <div className="pay-test-note">
      <strong>{atResult ? unknown ? 'Test incomplete' : 'Simulation complete' : 'Test in progress'}</strong>
      <ol className="pay-test-progress">
        {steps.map((s, i) => <li key={s.id} aria-current={index === i && !atResult ? 'step' : undefined}>
          <span>{s.label}</span>
          <span>{unknown && s.kind === 'payment' ? 'Unknown' : unknown && s.kind === 'confirmation' ? 'Blocked'
            : i < index || atResult ? 'Simulated' : index === i ? 'In preview' : 'Waiting'}</span>
        </li>)}
        <li><span>Provider event</span><span>Unavailable</span></li>
      </ol>
      <p>This preview cannot verify inventory, provider events or a booking. It creates no transaction or booking record.</p>
    </div>
  </>;
}
