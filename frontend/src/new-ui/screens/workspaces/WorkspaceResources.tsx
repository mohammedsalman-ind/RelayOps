import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { WorkspaceAnswer } from '../../../../../shared/types/workspace';
import { workspaceRequest } from '../../../api/workspaces';
import { Empty, Feedback } from './WorkspaceFeedback';
import { dateLabel, jsonForm, memberName, messageFor, metricCounts, overdue, useAction, type WorkspaceProps } from './workspaceState';
import { availabilityLabels, useOperations } from './workspaceOperationsState';

type MemoryItem = { kind: string; source_id: string; title: string; excerpt: string; occurred_at: string; status: string };

function memoryLink(base: string, item: MemoryItem) {
  if (item.kind === 'meeting' || item.kind === 'decision') return `${base}/meetings/${item.source_id}`;
  if (item.kind === 'task' || item.kind === 'commitment') return `${base}/tasks?task=${item.source_id}`;
  if (item.kind === 'project') return `${base}/projects`;
  return `${base}/knowledge?item=${item.source_id}`;
}

export function KnowledgePanel({ data }: WorkspaceProps) {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const itemId = params.get('item');
  const [document, setDocument] = useState<{ id: string; body: string; title: string }>();
  const [documentError, setDocumentError] = useState('');
  const [items, setItems] = useState<MemoryItem[]>();
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [kind, setKind] = useState('');
  const action = useAction();
  const base = `/workspaces/${data.organization.id}`;
  const path = `/${data.organization.id}/memory`;
  useEffect(() => {
    let current = true;
    void workspaceRequest<MemoryItem[]>(`${path}?${new URLSearchParams({ q: query })}`)
      .then((value) => { if (current) { setItems(value); setLoadError(''); } })
      .catch((failure) => { if (current) setLoadError(messageFor(failure)); });
    return () => { current = false; };
  }, [path, query, revision]);
  useEffect(() => {
    if (!itemId) return;
    let current = true;
    void workspaceRequest<{ id: string; body: string; title: string }>(`${path}/${encodeURIComponent(itemId)}`)
      .then((value) => { if (current) { setDocument(value); setDocumentError(''); } })
      .catch((failure) => { if (current) setDocumentError(messageFor(failure)); });
    return () => { current = false; };
  }, [path, itemId]);
  const visible = items?.filter((item) => !kind || item.kind === kind) ?? [];
  return <>
    {itemId && <section className="ws-card">
      {document?.id === itemId ? <><h2>{document.title}</h2><p className="ws-pre">{document.body}</p></>
        : <Feedback busy={!documentError} error={documentError} />}
      <Link to={`${base}/knowledge`}>Close document</Link>
    </section>}
    <section className="ws-card">
      <div className="ws-row"><h2>Organization memory</h2><Link to={`/jerry?workspace=${data.organization.id}`}>Ask Jerry about a decision</Link></div>
      <form className="ws-inline ws-filters" onSubmit={(event) => {
        event.preventDefault();
        const value = String(jsonForm(event).query ?? '').trim();
        setParams(value ? { q: value } : {});
      }}><input key={query} name="query" type="search" defaultValue={query} maxLength={180} aria-label="Search knowledge" placeholder="Search decisions, meetings, or commitments" />
        <button>Search</button>
        <select value={kind} onChange={(event) => setKind(event.target.value)} aria-label="Result type">
          <option value="">All sources</option>{['decision', 'meeting', 'commitment', 'task', 'project', 'document', 'announcement'].map((value) => <option key={value}>{value}</option>)}
        </select>
      </form>
      <Feedback busy={!items && !loadError} error={loadError} />
      {items && !visible.length && <Empty>No matching sources.</Empty>}
      <div className="ws-memory-results">{visible.map((item, index) => {
        const link = memoryLink(base, item);
        return <article key={`${item.kind}:${item.source_id}:${index}`}>
          <div className="ws-row"><span className="ws-tag">{item.kind}</span><time dateTime={item.occurred_at}>{dateLabel(item.occurred_at)}</time></div>
          <h3><Link to={link}>{item.title}</Link></h3>
          {item.excerpt && <p className="ws-pre">{item.excerpt}</p>}
          {item.status && <small>{item.status.replaceAll('_', ' ')}</small>}
        </article>;
      })}</div>
    </section>
    {data.role !== 'member' && <details className="ws-card"><summary>Publish to the knowledge base</summary>
      <form className="ws-form" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const item = jsonForm(event);
        void action.run(async () => {
          await workspaceRequest(path, 'POST', item);
          form.reset(); setParams({}); setRevision((value) => value + 1);
        }, 'Published to the knowledge base');
      }}>
        <div className="ws-fields"><label>Title<input name="title" required maxLength={200} /></label>
          <label>Type<select name="kind"><option value="document">Document</option><option value="announcement">Announcement</option></select></label>
          <label>Visibility<select name="visibility"><option value="team">Organization</option><option value="managers">Managers and admins</option></select></label></div>
        <label>Content<textarea name="body" required maxLength={20000} /></label>
        <button disabled={action.busy}>Publish</button>
      </form><Feedback {...action} />
    </details>}
  </>;
}

function localDay(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

export function WorkspaceCalendar(props: WorkspaceProps) {
  const { data } = props;
  const { snapshot } = useOperations(props);
  const [month, setMonth] = useState(() => new Date());
  const [project, setProject] = useState('');
  const base = `/workspaces/${data.organization.id}`;
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const shift = (offset: number) => setMonth(new Date(first.getFullYear(), first.getMonth() + offset, 1));
  const monthLabel = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const events = [
    ...data.meetings.filter((item) => item.status !== 'cancelled' && (!project || item.project_id === project))
      .map((item) => ({ id: item.id, title: item.title, time: item.starts_at, link: `${base}/meetings/${item.id}`, kind: 'Meeting' })),
    ...data.tasks.filter((item) => item.due_date && (!project || item.organization_project_id === project))
      .map((item) => ({ id: item.id, title: item.title, time: item.due_date!, link: `${base}/tasks?task=${item.id}`, kind: 'Deadline' })),
    ...(snapshot?.milestones ?? []).filter((item) => item.due_on && (!project || item.project_id === project))
      .map((item) => ({ id: item.id, title: item.title, time: `${item.due_on}T12:00`, link: `${base}/projects`, kind: 'Milestone' })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const days = new Map<string, typeof events>();
  for (const event of events) {
    const day = localDay(new Date(event.time));
    days.set(day, [...(days.get(day) ?? []), event]);
  }
  const today = localDay(new Date());
  const offset = (first.getDay() + 6) % 7;
  return <section className="ws-card"><div className="ws-row"><h2>{monthLabel}</h2>
    <div className="ws-inline">
      <select value={project} onChange={(event) => setProject(event.target.value)} aria-label="Calendar project">
        <option value="">All projects</option>{data.projects.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select>
      <button type="button" onClick={() => shift(-1)} aria-label="Previous month">←</button>
      <button type="button" onClick={() => setMonth(new Date())}>Today</button>
      <button type="button" onClick={() => shift(1)} aria-label="Next month">→</button>
    </div>
  </div>
    <div className="ws-calendar-scroll"><div className="ws-calendar" aria-label={monthLabel}>
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <strong key={day}>{day}</strong>)}
      {Array.from({ length: 42 }, (_, index) => {
        const date = new Date(first.getFullYear(), first.getMonth(), index - offset + 1);
        const day = localDay(date);
        return <div key={day} className={date.getMonth() === month.getMonth() ? '' : 'ws-calendar-adjacent'}>
          <time dateTime={day} aria-current={day === today ? 'date' : undefined}>{date.getDate()}</time>
          {days.get(day)?.map((event) => <Link key={event.id} to={event.link} title={`${event.kind} · ${dateLabel(event.time)}`}>{event.title}</Link>)}
        </div>;
      })}
    </div></div>
  </section>;
}

export function OrganizationInsights(props: WorkspaceProps) {
  const { data } = props;
  const { snapshot } = useOperations(props);
  const action = useAction();
  const [insight, setInsight] = useState<WorkspaceAnswer>();
  const base = `/workspaces/${data.organization.id}`;
  const estimates = new Map(snapshot?.tasks.map((task) => [task.id, task.estimated_hours]));
  const profiles = new Map(snapshot?.members.map((member) => [member.user_id, member]));
  const workload = data.members.map((member) => {
    const tasks = data.tasks.filter((task) => task.user_id === member.user_id);
    const open = tasks.filter((task) => task.organization_stage !== 'done');
    const estimated = open.flatMap((task) => estimates.get(task.id) ?? []);
    return { member, counts: metricCounts(tasks), profile: profiles.get(member.user_id),
      estimatedCount: estimated.length, hours: estimated.reduce((sum, value) => sum + value, 0) };
  })
    .sort((a, b) => (b.counts.total - b.counts.complete) - (a.counts.total - a.counts.complete));
  const priority = data.tasks.filter((task) => task.organization_stage !== 'done' && (overdue(task) || task.organization_stage === 'blocked'))
    .sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high'));
  return <div className="ws-grid">
    <section className="ws-card"><h2>Team workload</h2><ul className="ws-list">{workload.map(({ member, counts, profile, hours, estimatedCount }) =>
      <li key={member.user_id}><div><strong>{memberName(data, member.user_id)}</strong>
        {profile && <p>{availabilityLabels[profile.availability]}{profile.weekly_capacity_hours !== null ? ` · ${profile.weekly_capacity_hours} h/week` : ''}</p>}</div>
        <div>{counts.total - counts.complete} open · {counts.overdue} overdue
          {estimatedCount > 0 && <p>{hours} h estimated across {estimatedCount} tasks</p>}</div></li>)}</ul>
      <Link to={`/jerry?workspace=${data.organization.id}`} state={{ draft: 'Review team workload, deadlines and blocked work. Recommend changes for review.' }}>Ask Jerry for recommendations</Link>
    </section>
    <section className="ws-card"><h2>Needs attention</h2>{!priority.length && <Empty>No overdue or blocked tasks.</Empty>}
      <ul className="ws-list">{priority.slice(0, 7).map((task) => <li key={task.id}><Link to={`${base}/tasks?task=${task.id}`}>{task.title}</Link>
        <span className="ws-tag">{overdue(task) ? 'Overdue' : 'Blocked'}</span></li>)}</ul>
    </section>
    <section className="ws-card"><div className="ws-row"><h2>Organization briefing</h2><button disabled={action.busy} onClick={() => void action.run(async () => {
      setInsight(await workspaceRequest<WorkspaceAnswer>(`/${data.organization.id}/ask`, 'POST', {
        question: 'Summarize current deadlines, blocked and overdue tasks and open meeting commitments using only visible records. Recommend the most useful next steps and cite the records.' }));
    })}>Generate briefing</button></div>
      <Feedback {...action} />
      {insight && <><p className="ws-pre">{insight.answer}</p><ul className="ws-list">{insight.sources?.map((source) =>
        <li key={source.id}><Link to={data.meetings.some((item) => item.id === source.id) ? `${base}/meetings/${source.id}` : `${base}/tasks?task=${source.id}`}>{source.title}</Link></li>)}</ul></>}
    </section>
  </div>;
}

type Cadence = 'daily' | 'weekly';
type Briefing = { id: string; cadence: Cadence; period_start: string; answer: string };
type BriefingResponse = { reports: Briefing[]; automatic: boolean };

export function BriefingsPanel({ workspaceId }: { workspaceId: string }) {
  const [reports, setReports] = useState<Briefing[]>();
  const [loadError, setLoadError] = useState('');
  const action = useAction();
  const path = `/${workspaceId}/briefings`;
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await workspaceRequest<BriefingResponse>(path);
        if (!active) return;
        setReports(result.reports); setLoadError('');
        if (result.automatic) {
          const day = new Date();
          const today = day.toISOString().slice(0, 10);
          day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
          const monday = day.toISOString().slice(0, 10);
          for (const [cadence, period] of [['daily', today], ['weekly', monday]]) {
            if (!active) return;
            if (result.reports.some((report) => report.cadence === cadence && report.period_start === period)) continue;
            const report = await workspaceRequest<Briefing>(`${path}/${cadence}`, 'PUT');
            if (active) setReports((value) => [report, ...(value ?? []).filter((item) => item.id !== report.id)]);
          }
        }
      } catch (failure) { if (active) setLoadError(messageFor(failure)); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15 * 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [path]);
  return <section className="ws-card"><div className="ws-row"><h2>Daily and weekly reports</h2>
    <div className="ws-inline">{(['daily', 'weekly'] as const).map((cadence) => <button key={cadence} disabled={action.busy} onClick={() => void action.run(async () => {
      const report = await workspaceRequest<Briefing>(`${path}/${cadence}`, 'PUT');
      setReports((value) => [report, ...(value ?? []).filter((item) => item.id !== report.id)]);
    })}>{cadence === 'daily' ? 'Daily briefing' : 'Weekly report'}</button>)}</div>
  </div>
    <Feedback busy={action.busy || (!reports && !loadError)} error={action.error || loadError} />
    {reports && !reports.length && <Empty>No reports yet.</Empty>}
    {reports?.map((report) => <details className="ws-review" key={report.id}><summary>{report.cadence === 'daily' ? 'Daily briefing' : 'Weekly progress'} · {report.period_start}</summary>
      <p className="ws-pre">{report.answer}</p></details>)}
  </section>;
}
