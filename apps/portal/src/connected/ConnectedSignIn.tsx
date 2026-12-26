import {useId,useState,type FormEvent} from 'react';
import {LuminMark,useSlowStart} from '../components/PortalStart';
import {stagingPortal} from '../base44-staging';

type Props = {
  editor?: boolean;
  resumeEnabled?: boolean;
  email: string;
  password: string;
  busy: boolean;
  error: string;
  staging: boolean;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onEmailSignIn: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  onGoogleSignIn: () => void | Promise<void>;
};

export function ConnectedSignIn({
  editor = false,
  resumeEnabled,
  email, password, busy, error, staging, onEmailChange, onPasswordChange, onEmailSignIn, onGoogleSignIn,
}: Props) {
  const id = useId();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [method, setMethod] = useState<'email' | 'google'>();
  const slow = useSlowStart(busy);
  const pending = !busy ? '' : method === 'email' ? 'Signing in…' : method === 'google' ? 'Opening Google…' : 'Verifying sign-in…';

  const signIn = (event: FormEvent<HTMLFormElement>) => {
    setPasswordVisible(false);
    setMethod('email');
    void onEmailSignIn(event);
  };

  const continueWithGoogle = () => {
    setPasswordVisible(false);
    setMethod('google');
    void onGoogleSignIn();
  };

  return (
    <section className="portal-signin" aria-labelledby={id + '-heading'}>
      <div className="portal-signin-context">
        <p className="portal-signin-brand"><LuminMark loading={busy && !slow}/> Booking Lumin</p>
        <p className="portal-signin-caption">Your business workspace</p>
      </div>
      <div className="portal-signin-body">
        {staging && <p className="portal-signin-stage" role="note">Staging workspace. Use test data only.</p>}
        <h1 id={id + '-heading'}>Sign in to your business</h1>
        {error && <p className="portal-signin-error" role="alert">{error}</p>}
        {/* Google must start and finish outside the editor frame on its registered origin.
            Do not transfer the editor URL, credentials or a session between windows. */}
        {import.meta.env.DEV && editor && staging ? <a className="portal-signin-google" href={busy ? undefined : stagingPortal}
          aria-disabled={busy} target="_blank" rel="noopener noreferrer">
          Open Portal for Google sign-in ↗
        </a> : <button type="button" className="portal-signin-google" onClick={continueWithGoogle} disabled={busy}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
            <path fill="#4285f4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.63v3.01h3.89c2.28-2.1 3.56-5.2 3.56-8.83Z"/>
            <path fill="#34a853" d="M12 24c3.24 0 5.96-1.07 7.94-2.9l-3.89-3.01c-1.07.72-2.44 1.14-4.05 1.14-3.13 0-5.78-2.11-6.73-4.96H1.25v3.11A12 12 0 0 0 12 24Z"/>
            <path fill="#fbbc05" d="M5.27 14.27a7.22 7.22 0 0 1 0-4.54V6.62H1.25a12 12 0 0 0 0 10.76Z"/>
            <path fill="#ea4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8L20 3.14A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.25 6.62l4.02 3.11C6.22 6.88 8.87 4.77 12 4.77Z"/>
          </svg>
          Continue with Google
        </button>}
        <p className="portal-signin-separator">or use email</p>
        <form onSubmit={signIn} aria-busy={busy}>
          <fieldset className="portal-signin-fields" disabled={busy}>
            <label htmlFor={id + '-email'}>Email</label>
            <input id={id + '-email'} type="email" autoComplete="username" value={email} onChange={event => onEmailChange(event.target.value)} required />
            <label htmlFor={id + '-password'}>Password</label>
            <div className="portal-signin-password">
              <input id={id + '-password'} type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={event => onPasswordChange(event.target.value)} required />
              <button type="button" aria-label={passwordVisible ? 'Hide password' : 'Show password'} aria-controls={id + '-password'} onClick={() => setPasswordVisible(visible => !visible)}>
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/>
                  <circle cx="12" cy="12" r="3" />
                  {passwordVisible && <path d="M3 3l18 18"/>}
                </svg>
              </button>
            </div>
            <button type="submit" className="portal-signin-submit">{busy && !slow && method === 'email' ? pending : 'Sign in'}</button>
          </fieldset>
        </form>
        {pending ? <p className="portal-signin-progress" role="status">
          {slow ? 'Sign-in is taking longer than expected.' : pending}
        </p> : <p className="portal-signin-help">{resumeEnabled?'Sign out when you finish on a shared device.':'Refreshing the page ends this sign-in session.'}</p>}
        {slow && <button type="button" onClick={() => window.location.reload()}>Reload portal</button>}
      </div>
    </section>
  );
}
