import {useEffect, useState, type ComponentProps} from 'react';
import {ConnectedDetailingBookingForm, type DetailingBookingFormClient} from './ConnectedDetailingBookingForm';
import {PaidSimplePublisher} from './PaidSimplePublisher';

import {RequestFormEditor} from './RequestFormEditor';
import type {RuntimeClient} from '@lumin/runtime-client';

type Props = ComponentProps<typeof PaidSimplePublisher>;
type Profile = 'checking' | 'other' | 'detailing' | 'unavailable';

function detailingClient(client: Props['client']): client is Props['client'] & DetailingBookingFormClient {
  const methods = [
    'authContextRevision', 'readDetailingBookingFormWorkspace', 'readDetailingBookingFormDraftWorkspace', 'readDetailingBookingFormDraft',
    'saveDetailingBookingFormDraft', 'publishDetailingBookingForm', 'readDetailingBookingFormPublication',
  ] as const;
  return methods.every(method => method in client && typeof (client as unknown as Record<string, unknown>)[method] === 'function');
}

function BookingTypes(props: Props) {
  const [mode, choose] = useState<'paid'|'request'>('paid');
  const [visited, open] = useState(false);
  const {client, tenantId} = props;
  const requests = !!client.requestForms && !!client.authContextRevision;
  const active = requests && mode === 'request';
  return <>
    {requests && <div className="bs-mode" role="group" aria-label="Booking type">
      <button type="button" aria-pressed={!active} onClick={()=>choose('paid')}>Booking with payment</button>
      <button type="button" aria-pressed={active} onClick={()=>{open(true);choose('request');}}>Request only</button>
    </div>}
    <div className="bs-workspace" hidden={active}>
      <PaidSimplePublisher {...props} guided />
    </div>
    {visited && requests && <section hidden={!active} className="portal-form-editor bs-request">
      <h1>Booking Form</h1>
      <RequestFormEditor client={client as RuntimeClient} tenantId={tenantId}/>
    </section>}
  </>;
}

export function ConnectedOwnerBookingForm(props: Props) {
  const {client, tenantId, role, staging} = props;
  const currentAuth = client.authContextRevision?.();
  const [state, setState] = useState<{client: Props['client']; tenantId: string; auth?: number; profile: Profile}>();
  const [retry, setRetry] = useState(0);
  const profile = state?.client === client && state.tenantId === tenantId && state.auth === currentAuth ? state.profile : 'checking';

  useEffect(() => {
    if (!staging || role !== 'BUSINESS_OWNER') return;
    const abort = new AbortController();
    const auth = client.authContextRevision?.();
    const current = () => !abort.signal.aborted && auth === client.authContextRevision?.();
    const set = (profile: Profile) => { if (current()) setState({client, tenantId, auth, profile}); };
    set('checking');
    if (!client.businessProfile) set('other');
    else {
      void client.businessProfile(tenantId, abort.signal).then(result => set(
        result.status === 'initialized' && result.profile.businessType === 'AUTO_DETAILING' ? 'detailing' : 'other',
      ), () => set('unavailable'));
    }
    return () => abort.abort();
  }, [client, tenantId, currentAuth, role, staging, retry]);

  if (!staging || role !== 'BUSINESS_OWNER') return <PaidSimplePublisher {...props} />;
  if (profile === 'other') return <BookingTypes {...props} key={tenantId+':'+currentAuth}/>;
  if (profile === 'detailing' && detailingClient(client)) return <ConnectedDetailingBookingForm client={client} tenantId={tenantId} />;
  return <section aria-label="Booking Form status">
    <h1>Booking Form</h1>
    {profile === 'checking' ? <p role="status">Checking this business type…</p> : <>
      <p role="alert">{profile === 'detailing' ? 'Detailing Booking Form is unavailable in this workspace.' : 'The active business type could not be verified.'}</p>
      {profile === 'unavailable' && <button type="button" onClick={() => setRetry(value => value + 1)}>Check business type again</button>}
    </>}
  </section>;
}
