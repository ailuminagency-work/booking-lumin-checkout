import {useId,useState,type FormEvent} from 'react';

type Props = {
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
  resumeEnabled,
  email, password, busy, error, staging, onEmailChange, onPasswordChange, onEmailSignIn, onGoogleSignIn,
}: Props) {
  const id = useId();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [method, setMethod] = useState<'email' | 'google'>();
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
        <p className="portal-signin-brand">Booking Lumin<span aria-hidden="true">.</span></p>
        <p className="portal-signin-caption">Your business workspace</p>
        <p className="portal-signin-description">Manage your bookings, services and booking form in one place.</p>
      </div>
      <div className="portal-signin-body">
        {staging && <p className="portal-signin-stage" role="note">Staging workspace. Use test data only.</p>}
        <h1 id={id + '-heading'}>Sign in to your business</h1>
        <p className="portal-signin-help">Use an existing authorized account.</p>
        {error && <p className="portal-signin-error" role="alert">{error}</p>}
        {pending && <p className="portal-signin-progress" role="status">{pending}</p>}
        <button type="button" className="portal-signin-google" onClick={continueWithGoogle} disabled={busy}>
          Continue with Google
        </button>
        <p className="portal-signin-separator">or use email</p>
        <form onSubmit={signIn} aria-busy={busy}>
          <fieldset className="portal-signin-fields" disabled={busy}>
            <label htmlFor={id + '-email'}>Email</label>
            <input id={id + '-email'} type="email" autoComplete="username" value={email} onChange={event => onEmailChange(event.target.value)} required />
            <label htmlFor={id + '-password'}>Password</label>
            <div className="portal-signin-password">
              <input id={id + '-password'} type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={event => onPasswordChange(event.target.value)} required />
              <button type="button" aria-controls={id + '-password'} onClick={() => setPasswordVisible(visible => !visible)}>
                {passwordVisible ? 'Hide password' : 'Show password'}
              </button>
            </div>
            <button type="submit" className="portal-signin-submit">{busy && method === 'email' ? pending : 'Sign in'}</button>
          </fieldset>
        </form>
        <p className="portal-signin-help">{resumeEnabled?'Sign out when you finish on a shared device.':'Refreshing the page ends this sign-in session.'}</p>
      </div>
    </section>
  );
}
