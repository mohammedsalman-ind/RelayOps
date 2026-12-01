import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Workflow } from 'lucide-react';
import { useAuthStore } from '../../../store/authStore';
import { RelayOpsBrand } from './welcome';
import './onboarding.css';

export const organizationHomePath = '/workspaces';

export default function Auth({ initialMode = 'create', successHref = organizationHomePath }: {
  initialMode?: 'create' | 'login'; successHref?: string;
}) {
  const navigate = useNavigate();
  const { login, register, isLoading, error, clearError } = useAuthStore();
  const [mode, setMode] = useState(initialMode);
  const [notice, setNotice] = useState('');
  const isCreate = mode === 'create';
  const isInvitation = successHref.startsWith('/join/');

  useEffect(() => setMode(initialMode), [initialMode]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    const name = String(form.get('name') ?? '').trim();
    if (isCreate && !name) return;

    clearError();
    setNotice('');
    const ok = isCreate ? await register(email, password, name) : await login(email, password);
    if (!ok) return;
    if (useAuthStore.getState().isAuthenticated) {
      navigate(successHref, { replace: true });
    } else {
      setNotice('Account created. Check your email to confirm it, then log in.');
      setMode('login');
    }
  };

  return <main className={`relay-auth-page${isInvitation ? ' relay-auth-invitation' : ''}`}>
    <div className="relay-auth-shell">
      <section className="relay-auth-main" aria-labelledby="relay-auth-title">
        <RelayOpsBrand />
        <h1 id="relay-auth-title">{isCreate ? 'Create your account' : 'Log in to RelayOps'}</h1>
        <p>{isCreate ? 'Create an organization or join your team by invitation.' : 'Open your organization workspace.'}</p>
        <form className="relay-auth-form" onSubmit={(event) => void submit(event)}>
          {isCreate && <label>Your name<input name="name" placeholder="Ana" autoComplete="name" maxLength={100} required /></label>}
          <label>Email<input name="email" type="email" placeholder="ana@example.com" autoComplete="email" required /></label>
          <label>Password<input name="password" type="password" minLength={6} autoComplete={isCreate ? 'new-password' : 'current-password'} required /></label>
          <button className="relay-cta" type="submit" disabled={isLoading}>
            {isLoading ? 'One moment…' : isCreate ? 'Create account' : 'Log in'}<ArrowRight size={18} aria-hidden="true" />
          </button>
          {error && <p className="relay-auth-feedback relay-auth-error" role="alert" data-testid="flowtask-auth-error">{error}</p>}
          {notice && <p className="relay-auth-feedback" role="status">{notice}</p>}
        </form>
        <div className="relay-auth-switch">
          {isCreate ? 'Already have an account?' : 'New to RelayOps?'}{' '}
          <button type="button" disabled={isLoading} onClick={() => {
            clearError();
            setNotice('');
            setMode(isCreate ? 'login' : 'create');
          }}>{isCreate ? 'Log in' : 'Create an account'}</button>
        </div>
      </section>
      {!isInvitation && <aside className="relay-auth-aside">
        <span className="relay-auth-illustration" aria-hidden="true"><Workflow size={48} strokeWidth={1.4} /></span>
        <p className="relay-tagline">Turn Conversations into Execution.</p>
        <h2>Keep the whole team moving from decisions to delivery.</h2>
      </aside>}
    </div>
  </main>;
}
