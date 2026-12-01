import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { Bell, BookOpen, CalendarDays, ChartNoAxesColumn, CircleCheck, GitBranch, LayoutDashboard, Moon, Search, Settings, Sparkles, Sun, Users, Video, Workflow } from 'lucide-react';
import toast from 'react-hot-toast';
import type { Invitation, Membership, Organization, WorkspaceSnapshot } from '../../../../../shared/types/workspace';
import { workspaceChangesChannel, workspaceRequest } from '../../../api/workspaces';
import { useAuthStore } from '../../../store/authStore';
import { useNotificationStore } from '../../../store/notificationStore';
import Auth from '../onboarding/auth';
import { MeetingDetailView, MeetingsPanel } from './WorkspaceMeetings';
import { ProjectsPanel, TasksPanel, InsightsPanel } from './WorkspaceTasks';
import { Empty, Feedback } from './WorkspaceFeedback';
import { WorkspaceSwitcher } from './WorkspaceEntry';
import { BriefingsPanel, KnowledgePanel, OrganizationInsights, WorkspaceCalendar } from './WorkspaceResources';
import { DepartmentPanel, MemberProfilesPanel, ProjectDetailsPanel } from './WorkspaceOperations';
import { dateLabel, jsonForm, memberName, messageFor, metricCounts, overdue, useAction, type WorkspaceProps } from './workspaceState';
import './workspace.css';

const pages = [
  ['Overview', '', LayoutDashboard], ['My Tasks', '/my-tasks', CircleCheck], ['Team Tasks', '/tasks', GitBranch],
  ['Members', '/members', Users], ['Departments', '/departments', Workflow], ['Projects', '/projects', GitBranch],
  ['Meetings', '/meetings', Video], ['Calendar', '/calendar', CalendarDays], ['Knowledge Base', '/knowledge', BookOpen],
  ['Analytics', '/insights', ChartNoAxesColumn], ['Notifications', '/notifications', Bell], ['Settings', '/settings', Settings],
] as const;
function OrganizationForm({ item, save, busy }: {
  item?: Organization;
  save: (values: Pick<Organization, 'name' | 'description' | 'logo_url'>) => void;
  busy: boolean;
}) {
  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const form = jsonForm(event);
    save({ name: String(form.name), description: String(form.description), logo_url: String(form.logo_url).trim() || null });
  }}>
    <label>Name<input name="name" maxLength={120} required defaultValue={item?.name} /></label>
    <label>Description<textarea name="description" maxLength={3000} defaultValue={item?.description} /></label>
    <label>Logo URL<input type="url" name="logo_url" placeholder="https://…" defaultValue={item?.logo_url ?? ''} /></label>
    <button disabled={busy}>{item ? 'Save settings' : 'Create workspace'}</button>
  </form>;
}

export function WorkspacePicker() {
  const navigate = useNavigate();
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const action = useAction();
  const read = async () => {
    const [organizations, inbox] = await Promise.all([
      workspaceRequest<Membership[]>(), workspaceRequest<Invitation[]>('/invitations'),
    ]);
    setMemberships(organizations);
    setInvitations(inbox);
  };
  useEffect(() => { void read().catch((error) => setLoadError(messageFor(error))).finally(() => setLoading(false)); }, []);
  return <div className="ws-shell" data-theme={localStorage.getItem('relayops-theme') ?? 'light'}><main className="ws-content ws-picker">
    <header className="ws-page-head">
      <h1>Organization workspaces</h1>
      <div className="ws-page-actions"><WorkspaceSwitcher /></div>
    </header>
    <Feedback busy={loading || action.busy} error={loadError || action.error} />
    <div className="ws-grid">
      <section className="ws-card"><h2>Your organizations</h2>
        {!loading && !memberships.length && <Empty>Create an organization or accept an invitation to get started.</Empty>}
        <ul className="ws-list">{memberships.map(({ organization, role }) => <li key={organization.id}>
          <Link to={`/workspaces/${organization.id}`}>{organization.name}</Link><span className="ws-tag">{role}</span>
        </li>)}</ul>
        {!!invitations.length && <><h2>Invitations</h2><ul className="ws-list">{invitations.map((invite) => <li key={invite.id}>
          <span>{invite.organization_name} · {invite.role}</span><div className="ws-inline">
            {[true, false].map((accept) => <button key={String(accept)} disabled={action.busy} onClick={() => void action.run(async () => {
              const org = await workspaceRequest<string>('/invitations/respond', 'POST', { invitation: invite.id, accept });
              if (accept) navigate(`/workspaces/${org}`); else await read();
            }, accept ? 'Invitation accepted' : 'Invitation declined')}>{accept ? 'Accept' : 'Decline'}</button>)}
          </div>
        </li>)}</ul></>}
      </section>
      <section className="ws-card"><h2>Create an organization</h2>
        <OrganizationForm busy={action.busy} save={(values) => void action.run(async () => {
          const organization = await workspaceRequest<Organization>('', 'POST', values);
          navigate(`/workspaces/${organization.id}`);
        }, 'Workspace created')} />
      </section>
    </div>
  </main></div>;
}

export function JoinWorkspace() {
  const { token = '' } = useParams();
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  const navigate = useNavigate();
  const action = useAction();
  if (!/^[0-9a-f]{64}$/.test(token)) return <main className="ws-content"><h1>Invalid invitation</h1><Link to="/">Return to RelayOps</Link></main>;
  if (!authenticated) return <div className="flow-introduction"><div><p className="ws-join-note">Sign in with the email that received the invitation.</p><Auth initialMode="login" successHref={`/join/${token}`} /></div></div>;
  return <div className="ws-shell"><main className="ws-content ws-picker"><h1>Organization invitation</h1>
    <p>Accept to join the workspace with this account.</p>
    <Feedback {...action} />
    <div className="ws-inline">{[true, false].map((accept) => <button key={String(accept)} disabled={action.busy}
      onClick={() => void action.run(async () => {
        const id = await workspaceRequest<string>('/invitations/respond', 'POST', { token, accept });
        navigate(accept ? `/workspaces/${id}` : '/workspaces', { replace: true });
      })}>{accept ? 'Accept invitation' : 'Decline'}</button>)}</div>
    <Link to="/workspaces">Back to workspaces</Link>
  </main></div>;
}

export function WorkspaceApp() {
  const { org = '', section, meetingId } = useParams();
  const activeOrg = useRef(org);
  const requestNumber = useRef(0);
  activeOrg.current = org;
  const [loaded, setLoaded] = useState<{ key: string; snapshot: WorkspaceSnapshot }>();
  const [loadError, setLoadError] = useState<{ key: string; message: string }>();
  const [theme, setTheme] = useState(() => localStorage.getItem('relayops-theme') ?? 'light');
  const palette = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (!palette.current?.open) palette.current?.showModal();
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, []);
  const refresh = useCallback(async () => {
    const id = ++requestNumber.current;
    const ownsResult = () => activeOrg.current === org && requestNumber.current === id;
    try {
      const snapshot = await workspaceRequest<WorkspaceSnapshot>(`/${org}`);
      if (!ownsResult()) return;
      setLoaded({ key: org, snapshot });
      setLoadError(undefined);
    } catch (error) {
      if (ownsResult()) setLoadError({ key: org, message: messageFor(error) });
      throw error;
    }
  }, [org]);
  useEffect(() => {
    const load = () => void refresh().catch(() => undefined);
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(workspaceChangesChannel);
    if (channel) channel.onmessage = ({ data }) => { if (data === org) load(); };
    load();
    return () => { requestNumber.current += 1; channel?.close(); };
  }, [org, refresh]);
  const data = loaded?.key === org ? loaded.snapshot : undefined;
  const error = loadError?.key === org ? loadError.message : undefined;
  const page = pages.find(([, path]) => path === `/${section}`)?.[0] ?? 'Overview';
  const base = `/workspaces/${org}`;
  return <div className="ws-shell" data-theme={theme}>
    <aside className="ws-side">
      <Link to="/workspaces" className="ws-brand"><span className="ws-brand-mark"><Workflow size={18} /></span>RelayOps</Link>
      <Link to="/workspaces" className="ws-org" aria-label="Switch organization">{data?.organization.logo_url?.startsWith('https://') && <img alt="" referrerPolicy="no-referrer" src={data.organization.logo_url} />}
        <strong>{data?.organization.name ?? 'Organization'}</strong><span aria-hidden="true">⌄</span>
      </Link>
      <nav aria-label="Organization">{pages.map(([label, path, Icon]) => <NavLink end={!path} key={label} to={base + path}>
        <Icon size={16} aria-hidden="true" />{label}</NavLink>)}
        <Link to={`/jerry?workspace=${org}`}><Sparkles size={16} aria-hidden="true" />AI Assistant</Link>
      </nav>
      <div className="ws-switch"><Link to="/workspaces">All organizations</Link><Link to="/today">My Workspace</Link></div>
    </aside>
    <main className="ws-content">
      <header className="ws-page-head"><div><p>{data?.organization.name ?? 'Workspace'}</p><h1>{page}</h1></div>
        <div className="ws-page-actions">
          <button type="button" className="ws-quiet" onClick={() => palette.current?.showModal()}><Search size={16} aria-hidden="true" /> <span>Search</span><kbd>Ctrl K</kbd></button>
          <button type="button" className="ws-quiet" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} onClick={() => {
            const next = theme === 'dark' ? 'light' : 'dark';
            setTheme(next); localStorage.setItem('relayops-theme', next);
          }}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          <WorkspaceSwitcher />
        </div>
      </header>
      <dialog ref={palette} className="ws-palette" aria-label="Search and navigate">
        <form className="ws-form" onSubmit={(event) => {
          event.preventDefault();
          const q = String(jsonForm(event).q || '').trim();
          palette.current?.close();
          navigate(`${base}/knowledge?${new URLSearchParams({ q })}`);
        }}><label>Search this organization<input type="search" name="q" maxLength={180} placeholder="Search meetings, tasks, decisions, and documents" /></label>
          <div className="ws-inline"><button>Search knowledge</button><button type="button" className="ws-quiet" onClick={() => palette.current?.close()}>Close</button></div>
        </form>
        <nav aria-label="Jump to page" className="ws-palette-links">{pages.map(([label, path]) => <Link key={label} to={base + path} onClick={() => palette.current?.close()}>{label}</Link>)}</nav>
      </dialog>
      {!data && (error ? <Feedback error={error} /> : <div className="ws-skeleton" role="status" aria-label="Loading organization">
        <span /><span /><span />
      </div>)}
      {data && <div key={org + page + (meetingId ?? '')}>
        {page === 'Overview' && <Overview data={data} />}
        {page === 'Meetings' && (meetingId
          ? <MeetingDetailView key={meetingId} data={data} refresh={refresh} meetingId={meetingId} />
          : <MeetingsPanel data={data} refresh={refresh} />)}
        {(page === 'Team Tasks' || page === 'My Tasks') && <TasksPanel data={data} refresh={refresh} mine={page === 'My Tasks'} />}
        {page === 'Projects' && <><ProjectsPanel data={data} refresh={refresh} /><ProjectDetailsPanel data={data} refresh={refresh} /></>}
        {page === 'Members' && <><MembersPanel data={data} refresh={refresh} /><MemberProfilesPanel data={data} refresh={refresh} /></>}
        {page === 'Departments' && <DepartmentPanel data={data} refresh={refresh} />}
        {page === 'Analytics' && <><OrganizationInsights data={data} refresh={refresh} /><InsightsPanel data={data} /></>}
        {page === 'Calendar' && <WorkspaceCalendar data={data} refresh={refresh} />}
        {page === 'Knowledge Base' && <KnowledgePanel data={data} refresh={refresh} />}
        {page === 'Notifications' && <><WorkspaceNotifications workspaceId={data.organization.id} /><BriefingsPanel workspaceId={data.organization.id} /></>}
        {page === 'Settings' && <section className="ws-card"><h2>Organization settings</h2>
          {data.role === 'admin' ? <SettingsPanel data={data} refresh={refresh} /> : <p>{data.organization.description || 'No description added.'}</p>}
        </section>}
      </div>}
    </main>
  </div>;
}

function Overview({ data }: { data: WorkspaceSnapshot }) {
  const base = `/workspaces/${data.organization.id}`;
  const upcoming = data.meetings.filter((meeting) => meeting.status === 'scheduled' && Date.parse(meeting.starts_at) > Date.now()).reverse();
  const counts = metricCounts(data.tasks);
  const decisions = data.meetings.flatMap((meeting) => (meeting.decisions ?? []).map((decision) => ({ meeting, decision })));
  const deadlines = data.tasks.filter((task) => task.due_date && task.organization_stage !== 'done' && !overdue(task))
    .sort((a, b) => Date.parse(a.due_date!) - Date.parse(b.due_date!)).slice(0, 6);
  const workload = data.members.map((member) => ({ ...member, open: data.tasks.filter((task) => task.user_id === member.user_id && task.organization_stage !== 'done').length }))
    .sort((a, b) => b.open - a.open).slice(0, 5);
  const metrics = { Members: data.members.length, 'Active projects': data.projects.filter((project) => project.status === 'active').length,
    'Upcoming meetings': upcoming.length, Pending: counts.total - counts.complete, Completed: counts.complete, Overdue: counts.overdue };
  return <>
    <section className="ws-card ws-overview-lead"><div><h2>Turn conversations into execution.</h2><p>Review decisions, commitments, and what your organization needs next.</p></div>
      <Link to={`${base}/meetings`} className="ws-meeting-action">Open meetings</Link></section>
    <div className="ws-metrics">{Object.entries(metrics).map(([label, value]) => <div className="ws-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className="ws-grid">
      <section className="ws-card"><h2>Upcoming meetings</h2>{!upcoming.length && <Empty>No meetings scheduled.</Empty>}
        <ul className="ws-list">{upcoming.slice(0, 5).map((meeting) => <li key={meeting.id}><Link to={`${base}/meetings/${meeting.id}`}>{meeting.title}</Link><time>{dateLabel(meeting.starts_at)}</time></li>)}</ul>
      </section>
      <section className="ws-card"><h2>Recent summaries</h2>
        {!data.meetings.some((meeting) => meeting.has_analysis) && <Empty>Jerry’s meeting summaries will appear here.</Empty>}
        <ul className="ws-list">{data.meetings.filter((meeting) => meeting.has_analysis).slice(0, 5).map((meeting) =>
          <li key={meeting.id}><Link to={`${base}/meetings/${meeting.id}`}>{meeting.title}</Link><time>{dateLabel(meeting.starts_at)}</time></li>)}</ul>
      </section>
      <section className="ws-card"><h2>Recent decisions</h2>{!decisions.length && <Empty>Analyze a meeting to see its decisions here.</Empty>}
        <ul className="ws-list">{decisions.slice(0, 5).map(({ meeting, decision }, index) => <li key={`${meeting.id}:${index}`}><div>
          <p>{decision.text}</p><Link to={`${base}/meetings/${meeting.id}`}>{meeting.title}</Link></div></li>)}</ul>
      </section>
      <section className="ws-card"><h2>Upcoming deadlines</h2>{!deadlines.length && <Empty>No upcoming deadlines.</Empty>}
        <ul className="ws-list">{deadlines.map((task) => <li key={task.id}><Link to={`${base}/tasks?task=${task.id}`}>{task.title}</Link><time>{dateLabel(task.due_date)}</time></li>)}</ul>
      </section>
      <section className="ws-card"><h2>Project completion</h2>{!data.projects.length && <Empty>No projects yet.</Empty>}
        {data.projects.slice(0, 5).map((project) => {
          const progress = metricCounts(data.tasks.filter((task) => task.organization_project_id === project.id));
          const percent = progress.total ? Math.round(progress.complete * 100 / progress.total) : 0;
          return <div className="ws-progress" key={project.id}><div className="ws-row"><Link to={`${base}/projects`}>{project.name}</Link><strong>{percent}%</strong></div>
            <progress aria-label={`${project.name} completion`} value={percent} max={100} /></div>;
        })}
      </section>
      <section className="ws-card"><div className="ws-row"><h2>Team workload</h2><Link to={`${base}/insights`}>View analytics</Link></div>
        <ul className="ws-list">{workload.map((entry) => <li key={entry.user_id}><span>{memberName(data, entry.user_id)}</span><strong>{entry.open} open</strong></li>)}</ul>
      </section>
      <section className="ws-card"><h2>Team activity</h2>
        {!data.activity.length && <Empty>No visible activity yet.</Empty>}
        <ul className="ws-list">{data.activity.slice(0, 6).map((item) => <li key={item.id}>
          <span>{memberName(data, item.actor_id)} · {item.kind.replaceAll('_', ' ')}</span><time>{dateLabel(item.created_at)}</time>
        </li>)}</ul>
      </section>
      <section className="ws-card"><h2>Needs attention</h2>
        {!counts.overdue && !data.tasks.some((task) => task.organization_stage === 'blocked') && <Empty>No overdue or blocked tasks.</Empty>}
        <ul className="ws-list">{data.tasks.filter((task) => overdue(task) || task.organization_stage === 'blocked').slice(0, 5).map((task) =>
          <li key={task.id}><Link to={`${base}/tasks?task=${task.id}`}>{task.title}</Link><span>{overdue(task) ? 'Overdue' : 'Blocked'}</span></li>)}</ul>
      </section>
    </div>
    <JerryPanel org={data.organization.id} />
  </>;
}

function WorkspaceNotifications({ workspaceId }: { workspaceId: string }) {
  const { notifications, fetchNotifications, markAsRead } = useNotificationStore();
  const [ready, setReady] = useState(false);
  useEffect(() => { void fetchNotifications().finally(() => setReady(true)); }, [fetchNotifications]);
  const visible = notifications.filter((item) => item.organization_id === workspaceId);
  return <section className="ws-card"><div className="ws-row"><h2>Notifications</h2>
    <button onClick={() => {
      setReady(false); void fetchNotifications().finally(() => setReady(true));
    }}>Refresh</button></div>
    {ready ? !visible.length ? <Empty>No workspace notifications yet.</Empty> : <ul className="ws-list">{visible
      .slice(0, 12).map((item) => <li key={item.id}><div><p>{item.message}</p><time>{dateLabel(item.created_at)}</time></div>
        {!item.is_read && <button onClick={() => void markAsRead(item.id)}>Mark read</button>}</li>)}</ul> : <Feedback busy />}
    <Link to={`/workspaces/${workspaceId}/tasks`}>See your workspace tasks</Link>
  </section>;
}

function JerryPanel({ org }: { org: string }) {
  const navigate = useNavigate();
  return <section className="ws-card ws-jerry"><h2>Ask Jerry</h2>
    <form className="ws-form" onSubmit={(event) => {
      event.preventDefault();
      const draft = String(jsonForm(event).question || '').trim();
      if (draft) navigate(`/jerry?workspace=${org}`, { state: { draft } });
    }}><label>Question<input name="question" maxLength={1000} required placeholder="Which tasks are still pending from the last meeting?" /></label>
      <button>Continue in Jerry</button></form>
  </section>;
}

function MembersPanel({ data, refresh }: WorkspaceProps) {
  const base = `/${data.organization.id}`;
  return <div className="ws-grid"><section className="ws-card"><h2>Member directory</h2>
    <ul className="ws-list">{data.members.map((member) => <li key={member.user_id}>
      <span><strong>{member.name || member.email}</strong><br />{member.name && member.email}</span>
    </li>)}</ul></section>
    {data.role === 'admin' && <MemberAccessForm base={base} refresh={refresh} />}
  </div>;
}

function MemberAccessForm({ base, refresh }: { base: string; refresh: WorkspaceProps['refresh'] }) {
  const [invite, setInvite] = useState(false);
  const [link, setLink] = useState('');
  const [submittedInvitation, setSubmittedInvitation] = useState(false);
  const action = useAction();

  return <section className="ws-card"><h2>Add a member</h2>
    <div className="ws-inline" role="group" aria-label="How to add a member">
      <button type="button" aria-pressed={!invite} disabled={action.busy} onClick={() => setInvite(false)}>Add directly</button>
      <button type="button" aria-pressed={invite} disabled={action.busy} onClick={() => setInvite(true)}>Invite</button>
    </div>
    <form className="ws-form" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const { email, role, send_email } = jsonForm(event);
      setSubmittedInvitation(invite);
      void action.run(async () => {
        if (invite) {
          setLink('');
          const result = await workspaceRequest<{ link: string; emailed: boolean }>(base + '/invitations', 'POST', {
            email, role, send_email: send_email === 'on',
          });
          setLink(result.link);
          toast.success(result.emailed ? 'Invitation emailed' : 'Invitation link ready to share');
          return;
        }

        const { added } = await workspaceRequest<{ added: boolean }>(base + '/members', 'POST', { email, role });
        await refresh();
        if (added) {
          form.reset();
          toast.success('Member added');
        } else {
          toast('This account is already a member');
        }
      });
    }}>
      <label>Email<input name="email" type="email" required disabled={action.busy} aria-describedby={invite ? undefined : 'ws-direct-member-hint'} /></label>
      {!invite && <small id="ws-direct-member-hint">Use the email from their verified RelayOps account.</small>}
      <label>Role<select name="role" disabled={action.busy}><option value="member">Member</option><option value="manager">Manager</option></select></label>
      {invite && <label className="ws-check"><input name="send_email" type="checkbox" disabled={action.busy} /> Email the invitation</label>}
      <button disabled={action.busy}>{invite ? 'Create invitation' : 'Add member'}</button>
    </form>
    <Feedback busy={action.busy} error={submittedInvitation === invite ? action.error : ''} />
    {invite && link && <label className="ws-link-copy">Share this link<input aria-label="Invitation link" value={link} readOnly onFocus={(event) => event.currentTarget.select()} /></label>}
  </section>;
}

function SettingsPanel({ data, refresh }: WorkspaceProps) {
  const action = useAction();
  return <><OrganizationForm item={data.organization} busy={action.busy} save={(values) => void action.run(async () => {
    await workspaceRequest(`/${data.organization.id}`, 'PUT', values);
    await refresh();
  }, 'Settings saved')} /><Feedback {...action} /></>;
}
