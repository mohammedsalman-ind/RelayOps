import { ArrowLeftRight, ArrowRight, UserRound, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Ionicons } from '@/components/ui/web-icons';
import { useAuthStore } from '../../../store/authStore';
import './workspace-entry.css';

export const workspaceChooserPath = '/choose-workspace';

export function WorkspaceSwitcher() {
  return (
    <Link className="flow-workspace-switcher" to={workspaceChooserPath}>
      <ArrowLeftRight size={16} aria-hidden="true" />
      <span>Switch workspace</span>
    </Link>
  );
}

const choices = [
  { title: 'Personal', description: 'Your tasks, calendar, and plans.', to: '/today', icon: UserRound, theme: 'personal' },
  { title: 'Organization', description: 'Team tasks, projects, and meetings.', to: '/workspaces', icon: Users, theme: 'organization' },
] as const;

export function WorkspaceEntry() {
  const logout = useAuthStore((state) => state.logout);
  return (
    <main className="flow-workspace-entry">
      <header className="flow-workspace-entry__header">
        <div className="flow-workspace-entry__brand">
          <span className="flow-workspace-entry__mark"><Ionicons name="flash" size={18} /></span>
          <span>RelayOps</span>
        </div>
        <button className="flow-workspace-entry__logout" type="button" onClick={() => void logout()}>Sign out</button>
      </header>
      <section className="flow-workspace-entry__content" aria-labelledby="workspace-entry-title">
        <h1 id="workspace-entry-title">Choose a workspace</h1>
        <div className="flow-workspace-entry__choices">
          {choices.map(({ title, description, to, icon: Icon, theme }) => (
            <Link key={to} to={to} className={`flow-workspace-entry__card flow-workspace-entry__card--${theme}`}>
              <span className="flow-workspace-entry__icon"><Icon size={26} strokeWidth={1.7} aria-hidden="true" /></span>
              <div>
                <h2>{title}</h2>
                <p>{description}</p>
              </div>
              <ArrowRight className="flow-workspace-entry__arrow" size={21} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
