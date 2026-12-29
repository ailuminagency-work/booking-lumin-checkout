import {useEffect, useId, useRef, useState, type CSSProperties} from 'react';
import {
  DetailingFulfillmentPublicationReceipt,
  DetailingPresentation,
  PublishDetailingDraftWithFulfillment,
  SaveDetailingDraft,
  type DetailingBookingFormWorkspace,
  type DetailingDraft,
} from '@lumin/contracts';
import {DetailingBookingFormError, type RuntimeClient} from '@lumin/runtime-client';
import {ConnectedBookingFormWorkspace} from './ConnectedBookingFormWorkspace';
import {detailingPath, useStudioSource} from './V5Sources';
import {DetailingPreview} from './DetailingPreview';
import {configuredStagingCheckoutOrigin, RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';

export type DetailingBookingFormClient = Pick<RuntimeClient, 'authContextRevision' | 'readDetailingBookingFormWorkspace' |
  'readDetailingBookingFormDraftWorkspace' | 'readDetailingBookingFormDraft' | 'saveDetailingBookingFormDraft' |
  'publishDetailingBookingForm' | 'readDetailingBookingFormPublication'>;

type Editor = Pick<DetailingDraft, 'flowId' | 'revision' | 'serviceId' | 'name' | 'presentation'>;
type Attempt =
  | {kind: 'save'; flowId: string; body: SaveDetailingDraft}
  | {kind: 'publish'; flowId: string; body: PublishDetailingDraftWithFulfillment};
type LinkReceipt = {receipt: DetailingFulfillmentPublicationReceipt; origin: string};
const retained = new WeakMap<DetailingBookingFormClient, Map<string, Attempt>>();
const defaultPresentation: DetailingDraft['presentation'] = {accentColor: '#2563eb', layout: 'stacked'};
const field: CSSProperties = {display: 'block', width: '100%', minWidth: 0, maxWidth: '100%'};
const palette = {'#4f46e5': 'Indigo', '#0e7490': 'Teal', '#0f766e': 'Green', '#2563eb': 'Blue', '#be123c': 'Rose'} as const;

function definitelyNoWrite(error: unknown) {
  return error instanceof DetailingBookingFormError && (error.delivery === 'not_sent' || error.delivery === 'rejected');
}

function matchesDraft(draft: DetailingDraft, flowId: string, input: SaveDetailingDraft) {
  return draft.flowId === flowId && draft.revision === input.expectedRevision + 1 && draft.serviceId === input.serviceId &&
    draft.name === input.name && draft.presentation.accentColor === input.presentation.accentColor &&
    draft.presentation.layout === input.presentation.layout;
}

function verifiedReceipt(receipt: unknown, flowId: string, revision: number) {
  const parsed = DetailingFulfillmentPublicationReceipt.safeParse(receipt);
  return parsed.success && parsed.data.flowId === flowId && parsed.data.draftRevision === revision ? parsed.data : undefined;
}

function mergeBy<T>(existing: T[], next: T[], itemKey: (entry: T) => string) {
  return Array.from(new Map([...existing, ...next].map(entry => [itemKey(entry), entry])).values());
}

export function ConnectedDetailingBookingForm({client, tenantId, checkoutOrigin = configuredStagingCheckoutOrigin}: {
  client: DetailingBookingFormClient;
  tenantId: string;
  checkoutOrigin?: string;
}) {
  const scope = tenantId + ':' + client.authContextRevision();
  return <DetailingEditor key={scope} client={client} tenantId={tenantId} scope={scope}
    checkoutOrigin={checkoutOrigin === RAILWAY_STAGING_CHECKOUT_ORIGIN ? checkoutOrigin : ''} />;
}

function DetailingEditor({client, tenantId, scope, checkoutOrigin}: {
  client: DetailingBookingFormClient;
  tenantId: string;
  scope: string;
  checkoutOrigin: string;
}) {
  const [workspace, setWorkspace] = useState<DetailingBookingFormWorkspace>();
  const [editor, setEditor] = useState<Editor>();
  const [modes, setModes] = useState<Record<string, 'shop' | 'mobile'>>({});
  const [review, setReview] = useState<PublishDetailingDraftWithFulfillment>();
  const [link, setLink] = useState<LinkReceipt>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(() => retained.get(client)?.get(scope));
  const [retryReady, setRetryReady] = useState<Attempt>();
  const [newerRevision, setNewerRevision] = useState<number>();
  const [retry, setRetry] = useState(0);
  const active = useRef(false);
  const lifecycle = useRef(0);
  const inFlight = useRef(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const fulfillmentLabelId = useId();

  function record(next?: Attempt) {
    const entries = retained.get(client) ?? new Map();
    if (next) entries.set(scope, next);
    else entries.delete(scope);
    retained.set(client, entries);
    if (active.current) {
      setAttempt(next);
      setRetryReady(undefined);
      setNewerRevision(undefined);
    }
  }

  useEffect(() => {
    active.current = true;
    const generation = ++lifecycle.current;
    const controller = new AbortController();
    const auth = client.authContextRevision();
    setWorkspace(undefined);
    setEditor(undefined);
    setLink(undefined);
    setModes({});
    setReview(undefined);
    setStatus('');
    setError('');
    setAttempt(retained.get(client)?.get(scope));
    setRetryReady(undefined);
    setNewerRevision(undefined);
    void client.readDetailingBookingFormWorkspace(tenantId, controller.signal).then(value => {
      if (controller.signal.aborted || auth !== client.authContextRevision() || value.tenantId !== tenantId) return;
      setWorkspace(value);
      const locked = retained.get(client)?.get(scope);
      const selected = locked ? value.drafts.find(draft => draft.flowId === locked.flowId) : value.drafts.length === 1 ? value.drafts[0] : undefined;
      setEditor(selected);
    }).catch(error => {
      if (!controller.signal.aborted && auth === client.authContextRevision()) {
        setError(error instanceof DetailingBookingFormError && error.code === 'UNSUPPORTED_CONFIG'
          ? 'Detailing Booking Form is unavailable in this workspace.'
          : 'The Detailing workspace could not be verified. Check the Booking Form again.');
      }
    });
    return () => {
      if (lifecycle.current === generation) {
        lifecycle.current++;
        active.current = false;
        inFlight.current = false;
      }
      controller.abort();
    };
  }, [client, tenantId, scope, retry]);

  useEffect(() => { if (review) confirm.current?.focus(); }, [review]);

  function select(next?: Editor) {
    if (busy || attempt) return;
    setEditor(next);
    setModes({});
    setLink(undefined);
    setReview(undefined);
    setStatus('');
    setError('');
  }

  function update(change: Partial<Editor>) {
    if (!editor || busy || attempt) return;
    setEditor({...editor, ...change});
    setReview(undefined);
    setLink(undefined);
    setStatus('');
    setError('');
  }

  async function action(run: (current: () => boolean) => Promise<void>, fail: (error: unknown) => void) {
    if (inFlight.current || !active.current) return;
    const auth = client.authContextRevision();
    const generation = lifecycle.current;
    const current = () => active.current && generation === lifecycle.current && auth === client.authContextRevision();
    inFlight.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await run(current);
    } catch (error) {
      if (current()) fail(error);
    } finally {
      if (current()) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  const saved = workspace?.drafts.find(draft => draft.flowId === editor?.flowId);
  const offer = workspace?.offers.find(offer => offer.serviceId === editor?.serviceId);
  const edited = !!editor && (!saved || saved.name !== editor.name.trim() || saved.serviceId !== editor.serviceId ||
    saved.presentation.accentColor !== editor.presentation.accentColor || saved.presentation.layout !== editor.presentation.layout);
  const readyForPublish = !busy && !attempt && !!saved && !!offer && !edited && !!checkoutOrigin;
  const existing = workspace?.installations.some(item => item.flowId === saved?.flowId && item.draftRevision === saved?.revision);
  useStudioSource('detailing',workspace?{
    services:workspace.offers.map(o=>({id:o.serviceId,name:o.name,locations:o.locations})),
    selected:editor?.serviceId,steps:detailingPath,flowId:editor?.flowId,
    revision:!edited&&offer?saved?.revision:undefined,pending:!!attempt||busy,
    url:!edited&&!attempt&&!busy&&offer&&saved&&link?.receipt.flowId===saved.flowId&&link.receipt.draftRevision===saved.revision
      ? link.origin+link.receipt.publication.hostedPath : undefined,
  }:undefined);

  function retainDraft(draft: DetailingDraft) {
    setEditor(draft);
    setWorkspace(value => value && {...value, drafts: [...value.drafts.filter(previous => previous.flowId !== draft.flowId), draft]});
    setStatus('Draft revision ' + draft.revision + ' is saved.');
  }

  function save() {
    if (!editor || !offer || !edited || attempt || inFlight.current) return;
    const parsed = SaveDetailingDraft.safeParse({
      expectedRevision: editor.revision,
      serviceId: editor.serviceId,
      name: editor.name.trim(),
      presentation: editor.presentation,
    });
    if (!parsed.success) {
      setError('Enter a valid form name and select a scheduled service.');
      return;
    }
    submitSave({kind: 'save', flowId: editor.flowId, body: parsed.data});
  }

  function submitSave(pending: Extract<Attempt, {kind: 'save'}>, retrying = false) {
    void action(async current => {
      record(pending);
      const draft = await client.saveDetailingBookingFormDraft(tenantId, pending.flowId, pending.body);
      if (!current() || !matchesDraft(draft, pending.flowId, pending.body)) return;
      record();
      retainDraft(draft);
    }, error => {
      if (!retrying && definitelyNoWrite(error)) record();
      setError(retrying ? 'The retry did not verify the draft save. Check the saved draft again.'
        : 'The draft save could not be verified. Check the saved draft before making another change.');
    });
  }

  function previewPublication() {
    if (!saved || !offer || !readyForPublish || existing || link) return;
    const result = PublishDetailingDraftWithFulfillment.safeParse({
      schemaVersion: 2, expectedDraftRevision: saved.revision, allowedOrigins: [checkoutOrigin],
      fulfillmentPolicy: {schemaVersion: 1, locations: offer.locations.map(location => ({locationId: location.id, mode: modes[location.id]}))},
    });
    if (result.success) setReview(result.data);
  }

  function publish() {
    if (!saved || !review || !readyForPublish || existing || link || inFlight.current) return;
    submitPublication({kind: 'publish', flowId: saved.flowId, body: review});
  }

  function submitPublication(pending: Extract<Attempt, {kind: 'publish'}>, retrying = false) {
    void action(async current => {
      record(pending);
      setReview(undefined);
      setLink(undefined);
      const response = await client.publishDetailingBookingForm(tenantId, pending.flowId, pending.body);
      const validated = verifiedReceipt(response, pending.flowId, pending.body.expectedDraftRevision);
      if (!current() || !validated) return;
      record();
      setLink({receipt: validated, origin: checkoutOrigin});
      setStatus('The published Booking Form link is available in Install & Health.');
    }, error => {
      if (!retrying && definitelyNoWrite(error)) record();
      setError(retrying ? 'The retry did not verify the publication. Check the saved link again.'
        : 'Publication could not be verified. Check the saved link before publishing again.');
    });
  }

  function retryWrite() {
    if (!retryReady || retryReady !== attempt || inFlight.current) return;
    if (retryReady.kind === 'save') submitSave(retryReady, true);
    else if (checkoutOrigin && retryReady.body.allowedOrigins.length === 1 &&
      retryReady.body.allowedOrigins[0] === checkoutOrigin) submitPublication(retryReady, true);
  }

  function recoverDraft() {
    if (attempt?.kind !== 'save') return;
    const original = attempt;
    const allowRetry = () => {
      setRetryReady(original);
      setStatus('The saved draft does not show this change. You can retry the same save without creating a replacement.');
    };
    void action(async current => {
      setRetryReady(undefined);
      setNewerRevision(undefined);
      const draft = await client.readDetailingBookingFormDraft(tenantId, original.flowId);
      if (!current()) return;
      if (!matchesDraft(draft, original.flowId, original.body)) {
        if (draft.flowId === original.flowId && draft.serviceId === original.body.serviceId &&
          draft.revision === original.body.expectedRevision) {
          allowRetry();
          return;
        }
        if (draft.flowId === original.flowId && draft.revision > original.body.expectedRevision) {
          setNewerRevision(draft.revision);
          setStatus('A newer saved revision is available. Reload it to continue without repeating the unverified save.');
          return;
        }
        setError('The exact saved revision has not been verified. No replacement draft was created.');
        return;
      }
      record();
      retainDraft(draft);
    }, error => {
      if (original.body.expectedRevision === 0 && error instanceof DetailingBookingFormError &&
        error.code === 'NOT_AVAILABLE' && error.delivery === 'rejected') {
        allowRetry();
      } else setError('The exact saved revision could not be verified. Check it again before making any changes.');
    });
  }

  function reloadNewerDraft() {
    if (!attempt || newerRevision === undefined) return;
    const {flowId, kind} = attempt;
    const minimumRevision = newerRevision;
    void action(async current => {
      const saved = await client.readDetailingBookingFormDraft(tenantId, flowId);
      if (!current()) return;
      if (saved.flowId !== flowId || saved.revision < minimumRevision) {
        setError('The newer saved revision could not be verified. No changes were made.');
        return;
      }
      record();
      setNewerRevision(undefined);
      retainDraft(saved);
      setStatus('Loaded saved draft revision ' + saved.revision + '. The earlier ' +
        (kind === 'save' ? 'save' : 'publication') + ' was not verified.');
    }, () => setError('The newer saved revision could not be loaded. Check it again.'));
  }

  function recoverPublication() {
    if (!checkoutOrigin || attempt?.kind === 'save' || (!saved && attempt?.kind !== 'publish')) return;
    const pending = attempt?.kind === 'publish' ? attempt : undefined;
    const flowId = pending?.flowId ?? saved!.flowId;
    const revision = pending?.body.expectedDraftRevision ?? saved!.revision;
    void action(async current => {
      setRetryReady(undefined);
      setNewerRevision(undefined);
      setLink(undefined);
      const response = await client.readDetailingBookingFormPublication(tenantId, flowId);
      if (!current()) return;
      const validated = verifiedReceipt(response, flowId, revision);
      if (!validated && !pending) {
        setError('The active publication for this draft has not been verified.');
        return;
      }
      const currentWorkspace = await client.readDetailingBookingFormDraftWorkspace(tenantId, flowId);
      if (!current() || currentWorkspace.tenantId !== tenantId) return;
      const bound = currentWorkspace.installations.find(item => item.flowId === flowId && item.draftRevision === revision);
      const currentDraft = currentWorkspace.drafts.find(draft => draft.flowId === flowId);
      if (pending && currentDraft && currentDraft.revision > revision) {
        setNewerRevision(currentDraft.revision);
        setStatus('A newer saved revision is available. Reload it to continue without repeating the unverified publication.');
        return;
      }
      const recoveredDraft = currentDraft?.revision === revision ? currentDraft : undefined;
      if (!validated) {
        if (pending && response === null && recoveredDraft && !bound && pending.body.allowedOrigins.length === 1 &&
          pending.body.allowedOrigins[0] === checkoutOrigin) {
          setRetryReady(pending);
          setStatus('No current publication was found for this saved revision. You can retry the same publication.');
        } else setError('The active publication for this draft has not been verified.');
        return;
      }
      if (!bound?.allowedOrigins.includes(checkoutOrigin)) {
        setError('A link for this revision and staging Checkout origin has not been verified.');
        return;
      }
      if (validated.publication.versionId !== bound.versionId || validated.publication.installationId !== bound.installationId) {
        setError('The active publication for this draft has not been verified.');
        return;
      }
      record();
      if (recoveredDraft) {
        setEditor(recoveredDraft);
        setWorkspace(previous => previous && {...previous,
          drafts: mergeBy(previous.drafts, [recoveredDraft], draft => draft.flowId),
          installations: mergeBy(previous.installations, [bound], item => item.flowId),
        });
      }
      setLink({receipt: validated, origin: checkoutOrigin});
      setStatus('The published Booking Form link has been verified.');
    }, () => setError('The saved link could not be verified. You can check the receipt again without publishing.'));
  }

  function loadMore() {
    const cursor = workspace?.nextCursor;
    if (!cursor || attempt) return;
    void action(async current => {
      const page = await client.readDetailingBookingFormWorkspace(tenantId, undefined, cursor);
      if (!current() || page.tenantId !== tenantId) return;
      if (page.nextCursor === cursor) {
        setError('The next page of Detailing forms could not be verified.');
        return;
      }
      setWorkspace(previous => previous && {...previous, nextCursor: page.nextCursor,
        offers: mergeBy(previous.offers, page.offers, offer => offer.serviceId),
        drafts: mergeBy(previous.drafts, page.drafts, draft => draft.flowId),
        installations: mergeBy(previous.installations, page.installations, item => item.flowId),
      });
    }, () => setError('More scheduled services and saved forms could not be loaded. Check again.'));
  }

  return <section style={{minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere'}}>
    <h1>Booking Form</h1>
    <h2>Auto Detailing</h2>
    <p>Staging form. Customer payments are simulated.</p>
    {!workspace && (error
      ? <><p role="alert">{error}</p><button type="button" onClick={() => setRetry(index => index + 1)}>Check Detailing Booking Form again</button></>
      : <p role="status">Checking scheduled services and saved forms…</p>)}
    {workspace && <>
      {!workspace.offers.length && !workspace.nextCursor && <p>No scheduled Detailing service is available for a Booking Form. Set up an eligible service and its availability first.</p>}
      {workspace.nextCursor && <button type="button" disabled={busy || !!attempt} onClick={loadMore}>Load more scheduled services and forms</button>}
      <label>Saved Detailing form<select style={field} disabled={busy || !!attempt} value={saved?.flowId ?? ''}
        onChange={event => select(workspace.drafts.find(draft => draft.flowId === event.target.value))}>
        <option value="">Choose a saved form</option>
        {workspace.drafts.map(draft => <option key={draft.flowId} value={draft.flowId}>{draft.name}</option>)}
      </select></label>
      <button type="button" disabled={!workspace.offers.length || busy || !!attempt}
        onClick={() => select({flowId: crypto.randomUUID(), revision: 0, name: '', serviceId: '', presentation: defaultPresentation})}>New Detailing form</button>
      <ConnectedBookingFormWorkspace client={client} tenantId={tenantId} status={goTo => <>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        {busy && <p role="status">Checking with the booking server…</p>}
        {attempt && !busy && <p role="alert">This {attempt.kind === 'save' ? 'draft save' : 'publication'} is unverified. Check the original attempt before making another change.</p>}
        {attempt?.kind === 'save' && <button type="button" disabled={busy} onClick={recoverDraft}>Check saved draft</button>}
        {retryReady?.kind === 'save' && retryReady === attempt &&
          <button type="button" disabled={busy} onClick={retryWrite}>Retry same draft save</button>}
        {attempt && newerRevision !== undefined &&
          <button type="button" disabled={busy} onClick={reloadNewerDraft}>Reload latest saved draft</button>}
        {(attempt?.kind === 'publish' || link) && <button type="button" onClick={() => goTo('Install & Health')}>Open publication link and recovery</button>}
      </>} panels={{
        Build: editor ? <fieldset style={{minWidth: 0}} disabled={busy || !!attempt}>
          <legend>Detailing form draft</legend>
          <label>Form name<input style={field} maxLength={200} value={editor.name} onChange={event => update({name: event.target.value})} /></label>
          <label>Scheduled Detailing service<select style={field} disabled={editor.revision > 0} value={editor.serviceId}
            onChange={event => {if (editor.revision === 0) {setModes({}); update({serviceId: event.target.value});}}}>
            <option value="">Choose a scheduled service</option>
            {!offer && editor.serviceId && <option value={editor.serviceId}>Previously selected service unavailable</option>}
            {workspace.offers.map(service => <option key={service.serviceId} value={service.serviceId}>{service.name}</option>)}
          </select></label>
          {editor.revision > 0 && <p>Start a new Detailing form to select another service.</p>}
          <button type="button" disabled={!editor.name.trim() || !offer || !edited} onClick={save}>Save Detailing draft</button>
        </fieldset> : <p>Choose a saved form or start a new Detailing form.</p>,
        Design: editor ? <fieldset style={{minWidth: 0}} disabled={busy || !!attempt}>
          <legend>Appearance</legend>
          <label>Accent colour<select style={field} value={editor.presentation.accentColor} onChange={event => {
            const result = DetailingPresentation.shape.accentColor.safeParse(event.target.value);
            if (result.success) update({presentation: {...editor.presentation, accentColor: result.data}});
          }}>{Object.entries(palette).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <fieldset className="detail-density">
            <legend>Card layout</legend>
            {DetailingPresentation.shape.layout.options.map(layout =>
              <label key={layout}>
                <input type="radio" name={fulfillmentLabelId + '-density'} checked={editor.presentation.layout === layout}
                  onChange={() => update({presentation: {...editor.presentation, layout}})} />
                {layout === 'stacked' ? 'Stacked' : 'Compact'}
                <span aria-hidden="true" className={'detail-swatch ' + layout} style={{color: editor.presentation.accentColor}}>
                  <span/><span/><span/>
                </span>
              </label>)}
          </fieldset>
          <button type="button" disabled={!editor.name.trim() || !offer || !edited} onClick={save}>Save Detailing draft</button>
        </fieldset> : <p>Open a Detailing draft to change its appearance.</p>,
        Preview: editor && offer ? <DetailingPreview key={editor.flowId + ':' + offer.serviceId}
          draft={editor} offer={offer} modes={modes} edited={edited} uncertain={!!attempt} />
          : <p>Choose an available scheduled service in Build to preview this form.</p>,
        Publish: <>
          {(existing || link) && !edited ? <p>This draft revision already has a publication. Open Install & Health to check its link.</p>
            : !checkoutOrigin ? <p>The approved staging Checkout origin is unavailable.</p>
              : !readyForPublish ? <p>Save a draft with a verified scheduled service before publishing.</p>
                : offer && <fieldset style={{minWidth: 0}} disabled={busy || !!attempt}>
                  <legend>Where each appointment takes place</legend>
                  {offer.locations.map(location => <div key={location.id}>
                    <label htmlFor={fulfillmentLabelId + '-' + location.id}>{location.label}</label>
                    <select id={fulfillmentLabelId + '-' + location.id} style={field} value={modes[location.id] ?? ''} onChange={event => {
                      const value = event.target.value;
                      setModes(previous => {
                        const next = {...previous};
                        if (value === 'mobile' || value === 'shop') next[location.id] = value;
                        else delete next[location.id];
                        return next;
                      });
                      setReview(undefined);
                    }}><option value="">Choose how you serve this location</option>
                      <option value="mobile">Mobile — customer enters a service address</option>
                      <option value="shop">Shop — customer brings the vehicle to you</option>
                    </select></div>)}
                  <button type="button" disabled={!offer.locations.length || !offer.locations.every(location => modes[location.id])}
                    onClick={previewPublication}>Review Detailing publication</button>
                </fieldset>}
          {review && saved && <section aria-label="Review Detailing publication">
            <h3>Publish {saved.name}?</h3>
            <p>This publishes saved revision {saved.revision} to staging Checkout.</p>
            <ul>{review.fulfillmentPolicy.locations.map(location => <li key={location.locationId}>
              {offer?.locations.find(choice => choice.id === location.locationId)?.label}: {location.mode === 'mobile'
                ? 'customer enters a service address' : 'customer brings the vehicle to the shop'}
            </li>)}</ul>
            <button type="button" onClick={() => setReview(undefined)}>Cancel publication</button>
            <button type="button" ref={confirm} onClick={publish}>Confirm Detailing publication</button>
          </section>}
        </>,
        'Install & Health': link ? <>
          <p>Published version <code>{link.receipt.publication.versionId}</code></p>
          <a href={link.origin + link.receipt.publication.hostedPath} target="_blank" rel="noopener noreferrer">Open published Detailing Booking Form</a>
          <p>The publication is verified. Open the customer form to check its current availability.</p>
        </> : <>
          <p>No verified customer link is shown for this draft.</p>
          {(saved && !edited || attempt?.kind === 'publish') && attempt?.kind !== 'save' &&
            <button type="button" disabled={busy || !checkoutOrigin} onClick={recoverPublication}>Recover published Detailing link</button>}
          {retryReady?.kind === 'publish' && retryReady === attempt &&
            <button type="button" disabled={busy} onClick={retryWrite}>Retry same publication</button>}
        </>,
      }} />
    </>}
  </section>;
}
