import { Component, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { readPublicRuntimeConfig, readWebsiteSession, WEBSITE_PREVIEW_TIMEOUT_MS } from '@lumin/runtime-client';
import { WebsiteOrigin, type SiteVariant, type WebsiteSession } from '@lumin/workflow';
import { AdaptedJourney } from '@lumin/flow-ui';
import css from '@lumin/flow-ui/src/adapted-journey.css?inline';
import {readAppearance,type JourneyAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import photoCss from '@lumin/flow-ui/src/journey-photos.css?inline';
import { BookingInstallation } from './customer-runtime';
import bookingCss from './customer-runtime.css?inline';
import calendarCss from '@lumin/flow-ui/src/journey-calendar.css?inline';

// Only these public build settings can reach the standalone website module.
function previewOrigin() {
  if (import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING !== 'true') return;
  try {
    const config = readPublicRuntimeConfig({
      VITE_RUNTIME_ENV: import.meta.env.VITE_RUNTIME_ENV,
      VITE_RUNTIME_MODE: import.meta.env.VITE_RUNTIME_MODE,
      VITE_API_ORIGIN: import.meta.env.VITE_API_ORIGIN,
      VITE_FLOW_API_URL: import.meta.env.VITE_FLOW_API_URL,
    });
    if (config.environment === 'staging' && config.mode === 'supabase'
        && WebsiteOrigin.safeParse(window.location.origin).success) return config.flowApiOrigin;
  } catch {
    return;
  }
}

function Notice({retry}: {retry?: () => void}) {
  return <div className="journey-start" role="alert">
    <strong>Staging preview unavailable</strong>
    <p>We could not verify the form for this site. No reservation or payment was made.</p>
    {retry && <button type="button" onClick={retry}>Retry</button>}
  </div>;
}

class PreviewBoundary extends Component<{children: ReactNode; retry: () => void}> {
  override state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  override render() {
    return this.state.failed ? <Notice retry={this.props.retry}/> : this.props.children;
  }
}

type PreviewProps={siteId:string;appearance:JourneyAppearance;onVerified?:(versionId:string)=>void};
function Reader({siteId, api, retry,appearance,onVerified}:PreviewProps & {api:string; retry:()=>void}) {
  const [session, setSession] = useState<WebsiteSession | 'failed'>();
  const [waiting, setWaiting] = useState(false);
  const [variant, change] = useState<SiteVariant>('READY');
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    // Keep one read in flight when the staging server is starting. Never
    // advance to booking until the existing site and contract checks pass.
    const slow = window.setTimeout(() => setWaiting(true), 12_000);
    const timeout = window.setTimeout(() => {
      controller.abort();
      setSession('failed');
    }, WEBSITE_PREVIEW_TIMEOUT_MS);
    const clearTimers = () => {
      window.clearTimeout(slow);
      window.clearTimeout(timeout);
    };
    const transport: typeof fetch = (input, init) => fetch(input, {
      ...init, credentials: 'omit', referrerPolicy: 'no-referrer', signal,
    });
    void readWebsiteSession(api, siteId, transport).then(value => {
      if (signal.aborted) return;
      if (value.profile.origin !== window.location.origin || value.siteId !== siteId ||
          value.contract.runtimeScope !== 'preview_only') {
        setSession('failed');
        return;
      }
      setSession(value);
    }).catch(() => {
      if (!signal.aborted) setSession('failed');
    }).finally(clearTimers);
    return () => {
      clearTimers();
      controller.abort();
    };
  }, [api, siteId]);
  useEffect(()=>{
    if(session&&session!=='failed')onVerified?.(session.versionId);
  },[session,onVerified]);
  if (session === 'failed') return <Notice retry={retry}/>;
  if (!session) return <div className="journey-start" role="status">
    {waiting ? 'Still checking the staging preview. This can take up to a minute. No booking or payment has been made.' : 'Checking the staging preview…'}
  </div>;
  return <AdaptedJourney appearance={appearance} contract={session.contract} versionId={session.versionId} profile={session.profile}
    variant={variant} onVariantChange={change}/>;
}

function Installation(props:PreviewProps) {
  const [attempt, next] = useState(0);
  const api = previewOrigin();
  if (!api) return <Notice/>;
  const retry = () => next(n => n + 1);
  return <PreviewBoundary key={attempt} retry={retry}>
    <Reader {...props} api={api} retry={retry}/>
  </PreviewBoundary>;
}

// Scope state, form values and styles to this installation. Builder remounts
// replace only roots owned by this module. Late cleanup never removes a newer mount.
const owned = new WeakMap<HTMLElement, {shadow: ShadowRoot; dispose?: () => void}>();
function attach(target: HTMLElement, content: ReactNode): () => void {
  if (!(target instanceof HTMLElement) || target.ownerDocument !== document)
    throw new TypeError('Use a local booking container.');
  const owner = owned.get(target) ?? {shadow: target.attachShadow({mode: 'open'})};
  owner.dispose?.();
  owned.set(target, owner);
  const root = createRoot(owner.shadow);
  const dispose = () => {
    if (owner.dispose !== dispose) return;
    delete owner.dispose;
    root.unmount();
  };
  owner.dispose = dispose;
  root.render(<><style>{css+calendarCss+photoCss}</style>{content}</>);
  return dispose;
}

export function mount(target: HTMLElement, siteId: string, appearance?:unknown, onVerified?:PreviewProps['onVerified']): () => void {
  return attach(target, <Installation siteId={siteId} appearance={readAppearance(appearance)} onVerified={onVerified}/>);
}

export function mountBooking(target: HTMLElement, siteId: string, appearance?:unknown, simulatedVersion?:string): () => void {
  const api = import.meta.env.VITE_CUSTOMER_RUNTIME_STAGING === 'true' && previewOrigin();
  if (!api) return attach(target, <div className="journey-start" role="alert">Staging reservations are unavailable.</div>);
  return attach(target, <><style>{bookingCss}</style><BookingInstallation siteId={siteId} api={api} appearance={readAppearance(appearance)} simulatedVersion={simulatedVersion}/></>);
}

// Framer can load this module once using a module script and render the
// element declaratively. Attribute changes never reuse the prior form state.
function register(tag: string, render:(target:HTMLElement, siteId:string, appearance?:unknown)=>()=>void) {
  if (customElements.get(tag)) return;
  customElements.define(tag, class extends HTMLElement {
    static observedAttributes = ['site-id','calendar-design','presentation'];
    private release?: () => void;
    connectedCallback() {
      if (this.isConnected && this.ownerDocument === document) {
        let appearance:unknown={calendar:this.getAttribute('calendar-design')||'native',photos:[]};
        const encoded=this.getAttribute('presentation');
        if(encoded&&encoded.length<1300000){
          try{appearance=JSON.parse(encoded);}catch{/* Invalid presentation cannot override the site. */}
        }
        this.release = render(this, this.getAttribute('site-id') ?? '',appearance);
      }
    }
    disconnectedCallback() {
      this.release?.();
      this.release = undefined;
    }
    attributeChangedCallback(_name: string, before: string | null, after: string | null) {
      // Upgrading an already connected tag fires observed attributes first.
      // The initial connection below that upgrade owns the first read.
      if (before !== after && this.release && this.isConnected) this.connectedCallback();
    }
  });
}

if (typeof window !== 'undefined' && window.customElements && previewOrigin()) {
  register('lumin-journey-preview', mount);
  if (import.meta.env.VITE_CUSTOMER_RUNTIME_STAGING === 'true') register('lumin-journey-booking', mountBooking);
}
