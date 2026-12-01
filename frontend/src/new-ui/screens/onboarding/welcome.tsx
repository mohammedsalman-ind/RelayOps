import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, AudioLines, Bell, BookOpen, CalendarClock, Check, CheckCircle2,
  ClipboardCheck, FileText, Layers, Sparkles, Users, Workflow,
} from 'lucide-react';
import './onboarding.css';

const stages = [
  { name: 'Capture', description: 'Upload a transcript or add meeting notes.', icon: AudioLines },
  { name: 'Review', description: 'Review the actions Jerry found and who should own them.', icon: Sparkles },
  { name: 'Execute', description: 'Assign the approved tasks and track delivery.', icon: CheckCircle2 },
] as const;

const capabilities = [
  { title: 'AI meeting intelligence', description: 'Extract decisions, follow-ups, and action items from a transcript. Review each suggestion alongside its source.', icon: Sparkles },
  { title: 'Task assignment', description: 'Match action items to workspace members. Review roles and deadlines before assigning work.', icon: ClipboardCheck },
  { title: 'Organizational memory', description: 'Return to meeting summaries, project decisions, and past commitments with their original context.', icon: BookOpen },
  { title: 'Workload management', description: 'See open assignments and approaching deadlines across the team before deciding who takes the next task.', icon: Users },
  { title: 'Automated follow-ups', description: 'Keep new assignments, upcoming meetings, and overdue commitments visible through reminders.', icon: Bell },
  { title: 'Connected services', description: 'Connect meeting records, project progress, and task actions through the organization workspace.', icon: Layers },
] as const;

export function RelayOpsBrand() {
  return <Link className="relay-brand" to="/" aria-label="RelayOps home">
    <span className="relay-logo" aria-hidden="true"><Workflow size={20} strokeWidth={2.2} /></span>
    <span>RelayOps</span>
  </Link>;
}

function WorkflowPreview() {
  const [active, setActive] = useState(0);
  return <section id="workflow" className="relay-workflow" aria-labelledby="relay-preview-title">
    <div className="relay-workflow-header">
      <div className="relay-workflow-heading">
        <span className="relay-workflow-icon"><Workflow size={20} aria-hidden="true" /></span>
        <div><h2 id="relay-preview-title">Meeting to execution</h2><p>Workflow preview</p></div>
      </div>
      <span className="relay-preview-label">Example meeting</span>
    </div>
    <div className="relay-stage-grid" role="group" aria-label="Workflow steps">
      {stages.map(({ name, icon: Icon }, index) => (
        <button key={name} type="button" aria-pressed={active === index} onClick={() => setActive(index)}>
          <Icon size={17} aria-hidden="true" /><span>{name}</span>
        </button>
      ))}
    </div>
    <div className="relay-stage-content" aria-live="polite">
      <p className="relay-stage-description">{stages[active].description}</p>
      <div className="relay-example-card">
        {active === 0 ? <>
          <div className="relay-example-heading"><FileText size={19} aria-hidden="true" /><div><h3>Launch planning</h3><p>Meeting transcript</p></div></div>
          <blockquote>“I’ll complete the dashboard export by Friday.”</blockquote>
          <span className="relay-speaker">Somya · Product team</span>
        </> : <>
          <div className="relay-example-heading"><ClipboardCheck size={19} aria-hidden="true" /><div><h3>Complete the dashboard export</h3><p>{active === 1 ? 'Suggested action item' : 'Launch project'}</p></div></div>
          <div className="relay-example-meta"><span><Users size={14} aria-hidden="true" /> Somya</span><span><CalendarClock size={14} aria-hidden="true" /> Friday</span></div>
          <p className="relay-preview-status">{active === 1 ? <><Sparkles size={15} aria-hidden="true" /> Ready for review</> : <><Check size={15} aria-hidden="true" /> Assigned after approval</>}</p>
        </>}
      </div>
    </div>
  </section>;
}

export default function WelcomeScreen() {
  return <div className="relay-public">
    <header className="relay-public-header relay-container">
      <RelayOpsBrand />
      <nav className="relay-public-nav" aria-label="Main navigation">
        <a href="#workflow" className="relay-nav-section">Workflow</a>
        <a href="#capabilities" className="relay-nav-section">Capabilities</a>
        <Link to="/login" className="relay-login-link">Log in</Link>
        <Link to="/register" className="relay-cta relay-cta-small">Get started</Link>
      </nav>
    </header>
    <main>
      <section className="relay-hero relay-container" aria-labelledby="relay-hero-title">
        <div className="relay-hero-copy">
          <p className="relay-tagline">Turn Conversations into Execution.</p>
          <h1 id="relay-hero-title">Your meetings should end with action, not just notes.</h1>
          <p>RelayOps turns organizational conversations into actionable tasks, intelligently coordinates teams, and ensures every commitment moves toward completion.</p>
          <div className="relay-hero-links">
            <Link to="/register" className="relay-cta">Create your workspace <ArrowRight size={18} aria-hidden="true" /></Link>
            <a className="relay-secondary-link" href="#workflow">See how it works</a>
          </div>
        </div>
        <WorkflowPreview />
      </section>
      <section id="capabilities" className="relay-capabilities relay-container" aria-labelledby="relay-capabilities-title">
        <h2 id="relay-capabilities-title">Give every commitment a clear next step.</h2>
        <div className="relay-capability-grid">
          {capabilities.map(({ title, description, icon: Icon }) => <article className="relay-capability" key={title}>
            <span className="relay-capability-icon"><Icon size={20} aria-hidden="true" /></span>
            <h3>{title}</h3><p>{description}</p>
          </article>)}
        </div>
      </section>
    </main>
    <footer className="relay-public-footer relay-container">
      <RelayOpsBrand /><Link to="/login" className="relay-login-link">Log in</Link>
    </footer>
  </div>;
}
