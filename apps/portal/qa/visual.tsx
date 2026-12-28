// Standalone Vite development entry. Never imported by the app or published build.
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { ConnectedEditorsPreview } from './ConnectedEditorsPreview';
import { DemoPortal } from '../src/demo-onboarding/DemoPortal';
import { PortalShell } from '../src/components/Layout';
import { ConnectedSignIn } from '../src/connected/ConnectedSignIn';
import { PortalStart } from '../src/components/PortalStart';
import '../src/styles.css';
import '../src/lumin-theme.css';
import '../src/workspace-layout.css';

if (!import.meta.env.DEV || import.meta.env.VITE_RUNTIME_MODE || import.meta.env.VITE_RUNTIME_ENV) {
  throw Error('Visual fixture requires an unconfigured development server');
}

const state = new URLSearchParams(location.search).get('view');
const root = document.getElementById('root')!;
// Inspect the real presentation without accepting credentials, OAuth clicks or submissions.
if (state === 'signin' || state === 'busy' || state === 'error') root.inert = true;
const inactive = () => {};
createRoot(root).render(<HashRouter>
  {state === 'loading' ? <PortalStart label="Loading portal…" /> : root.inert ?
    <PortalShell tenantName="" mode="connected" showNavigation={false}>
      <ConnectedSignIn staging busy={state === 'busy'} email="" password=""
        error={state === 'error' ? 'Unable to sign in. Please try again.' : ''}
        onEmailChange={inactive} onPasswordChange={inactive} onEmailSignIn={event => event.preventDefault()} onGoogleSignIn={inactive} />
    </PortalShell> : state === 'legacy-visual' ? <DemoPortal preview /> : <ConnectedEditorsPreview operations={state === 'operations'} />}
</HashRouter>);
