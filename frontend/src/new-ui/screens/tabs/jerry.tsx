import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { agentRequest, type AgentEvent, type AgentResult, type ChangePreview } from '../../../api/agent';
import { workspaceChangesChannel, workspaceRequest } from '../../../api/workspaces';
import type { Membership } from '../../../../../shared/types/workspace';
import { useTaskStore } from '../../../store/taskStore';
import { useNotificationStore } from '../../../store/notificationStore';
import { AgentTimeline } from '../AgentTimeline';
import '../agent.css';

const workspacePrompts = [
  ['Project manager', 'Analyze our current project, identify blockers, and redistribute work to prevent deadline delays.'],
  ['Meeting to execution', 'Turn our latest meeting into an actionable execution plan and assign the work.'],
  ['Daily standup', "Give me today's team standup report."],
  ['Deadline crisis', 'Our project deadline has moved to tomorrow. Reorganize the remaining work.'],
];
const personalPrompts = [
  ['Daily plan', 'Organize my day based on my priorities, deadlines, and available time.'],
  ['Overdue review', 'List my overdue tasks and tell me which ones to prioritize.'],
  ['Capture a task', 'Create a high-priority task titled Review the demo checklist for tomorrow.'],
];

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Jerry could not complete the request.';
}

function FieldList({ fields }: { fields: Record<string, unknown> }) {
  return <dl className="flow-agent-fields">
    {Object.entries(fields).map(([key, value]) => <div key={key}>
      <dt>{key.replace(/([a-z])([A-Z])/g, '$1 $2')}</dt>
      <dd>{value === '' || value == null ? 'None' : String(value)}</dd>
    </div>)}
  </dl>;
}

function Preview({ action }: { action: ChangePreview }) {
  const { items, ...fields } = action.fields;
  return <li className="flow-agent-change">
    <strong>{action.tool}</strong>
    {action.task && <span>{action.task}</span>}
    {action.assignee && <span>Assign to {action.assignee}</span>}
    <FieldList fields={fields} />
    {Array.isArray(items) && items.map((item) => <div className="flow-agent-subchange" key={item.id}>
      <strong>{item.title}</strong><FieldList fields={item} />
    </div>)}
  </li>;
}

type Turn = { prompt: string; result?: AgentResult };

export default function Jerry() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const workspaceId = params.get('workspace') ?? '';
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [scopeError, setScopeError] = useState('');
  const [draft, setDraft] = useState(() => typeof location.state?.draft === 'string' ? location.state.draft : '');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [runId, setRunId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const pending = useRef(false);
  const latest = turns.at(-1);
  const current = latest?.result;
  const approval = current?.approval;

  useEffect(() => {
    let active = true;
    void workspaceRequest<Membership[]>().then((items) => { if (active) setMemberships(items); })
      .catch((error) => { if (active) setScopeError(message(error)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!runId) return;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await agentRequest<AgentEvent[]>(`/timeline/${runId}`);
        if (active) setEvents(result);
      } catch { /* The plan endpoint supplies connection errors for this run. */ }
      if (active && busy) timer = window.setTimeout(poll, 1100);
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [busy, runId]);

  const updateLatest = (result?: AgentResult) => setTurns((items) =>
    items.map((item, index) => index === items.length - 1 ? { ...item, result } : item));

  async function send(prompt: string, repeat = false) {
    const text = prompt.trim();
    if (!text || pending.current || approval || current?.retryApprovalId) return;
    pending.current = true;
    const id = crypto.randomUUID();
    setRunId(id); setBusy(true); setDraft(''); setEvents([]); setError(''); setRetry(null);
    if (!repeat) setTurns((items) => [...items.slice(-7), { prompt: text }]);
    try {
      updateLatest(await agentRequest<AgentResult>('/plan', 'POST', {
        runId: id, prompt: text, workspaceId: workspaceId || null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        conversation: turns.filter((turn) => turn.result).slice(-3)
          .map((turn) => ({ prompt: turn.prompt.slice(0, 1500), summary: turn.result!.summary.slice(0, 1500) })),
      }));
    } catch (failure) {
      setError(message(failure));
      setRetry(() => () => void send(text, true));
    } finally { setBusy(false); pending.current = false; }
  }

  async function apply(id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError(''); setRetry(null);
    try {
      const result = await agentRequest<AgentResult>(`/approvals/${id}`, 'POST');
      updateLatest(result);
      if (!workspaceId) void useTaskStore.getState().fetchTasks({ limit: 200 });
      void useNotificationStore.getState().fetchNotifications();
      if (workspaceId && typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(workspaceChangesChannel);
        channel.postMessage(workspaceId);
        channel.close();
      }
    } catch (failure) {
      setError(message(failure));
    } finally { setBusy(false); pending.current = false; }
  }

  async function dismiss(id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError('');
    try {
      await agentRequest(`/approvals/${id}`, 'DELETE');
      updateLatest(current && { ...current, approval: undefined, retryApprovalId: undefined, summary: 'Approval dismissed.' });
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); pending.current = false; }
  }

  const submit = (event: FormEvent) => { event.preventDefault(); void send(draft); };
  const frozen = busy || Boolean(approval || current?.retryApprovalId);
  const workspace = memberships.find(({ organization }) => organization.id === workspaceId)?.organization;
  return <main className="flow-agent-page">
    <header className="flow-agent-header">
      <div><span className="flow-agent-mode">Graftcode agent</span><h1>Jerry</h1></div>
      <Link to="/graftcode">Graftcode Control Center</Link>
    </header>
    <div className="flow-agent-layout">
      <section className="flow-agent-card flow-agent-conversation" aria-label="Conversation">
        <div className="flow-agent-scope">
          <label htmlFor="jerry-workspace">Working in</label>
          <select id="jerry-workspace" value={workspaceId} disabled={frozen} onChange={(event) => {
            setParams(event.target.value ? { workspace: event.target.value } : {});
            setTurns([]); setEvents([]); setRunId(''); setRetry(null); setError('');
          }}>
            <option value="">Personal workspace</option>
            {workspaceId && !workspace && <option value={workspaceId}>Selected workspace</option>}
            {memberships.map(({ organization }) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select>
        </div>
        {scopeError && <p className="flow-agent-muted" role="status">{scopeError}</p>}
        {!turns.length && <div className="flow-agent-empty">
          <h2>What should Jerry work on?</h2>
          <p>Jerry reads live FlowTask records and asks for approval before making changes.</p>
        </div>}
        {turns.map((turn, index) => <article className="flow-agent-turn" key={index}>
          <p className="flow-agent-user-message">{turn.prompt}</p>
          {turn.result && <div className="flow-agent-reply">
            <strong>Jerry</strong><p>{turn.result.summary}</p>
            {!!turn.result.receipts?.length && <ul>{turn.result.receipts.map((receipt, i) => <li key={i}>
              {receipt.label} · {receipt.detail}
              {receipt.titles?.length ? <span> {receipt.titles.join(' · ')}</span> : null}
            </li>)}</ul>}
            {turn.result.projectStatus && <p>{turn.result.projectStatus.project.name} · {turn.result.projectStatus.completed} of{' '}
              {turn.result.projectStatus.total} complete · {turn.result.projectStatus.overdue} overdue · {turn.result.projectStatus.blocked} blocked</p>}
          </div>}
        </article>)}
        {approval && <section className="flow-agent-review" aria-label="Review requested changes">
          <h2>Review requested changes</h2>
          <p>Approval expires at {new Date(approval.expiresAt).toLocaleTimeString()}.</p>
          <ol>{approval.actions.map((action, index) => <Preview key={index} action={action} />)}</ol>
          <div className="flow-agent-actions">
            <button className="flow-agent-primary" disabled={busy} onClick={() => void apply(approval.id)}>Approve and execute</button>
            <button disabled={busy} onClick={() => void dismiss(approval.id)}>Dismiss</button>
          </div>
        </section>}
        {current?.retryApprovalId && <div className="flow-agent-actions">
          <button disabled={busy} onClick={() => void apply(current.retryApprovalId!)}>Retry unconfirmed changes</button>
          <button disabled={busy} onClick={() => void dismiss(current.retryApprovalId!)}>Close approval</button>
        </div>}
        {(current?.status === 'applied' || current?.receipts?.some((receipt) => receipt.status === 'success'))
          && <p><Link to={workspaceId ? `/workspaces/${workspaceId}/tasks` : '/tasks'}>View updated tasks</Link></p>}
        {busy && <p className="flow-agent-muted" role="status">{approval || current?.retryApprovalId ? 'Applying reviewed changes…' : 'Jerry is checking live records…'}</p>}
        {error && <p className="flow-agent-error" role="alert">{error} {retry && <button onClick={retry}>Retry</button>}</p>}
        <form className="flow-agent-compose" onSubmit={submit}>
          <label className="flow-agent-sr" htmlFor="jerry-prompt">Message Jerry</label>
          <textarea id="jerry-prompt" value={draft} onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask Jerry about your work" maxLength={3000} rows={2} disabled={frozen} />
          <button className="flow-agent-primary" disabled={frozen || !draft.trim()}>Send</button>
        </form>
      </section>
      <aside className="flow-agent-sidebar">
        <section className="flow-agent-card"><h2>Suggested workflows</h2>
          <div className="flow-agent-prompts">{(workspaceId ? workspacePrompts : personalPrompts).map(([label, prompt]) =>
            <button key={label} disabled={frozen} onClick={() => setDraft(prompt)}>{label} <span aria-hidden="true">↗</span></button>
          )}</div>
        </section>
        <section className="flow-agent-card"><h2>Live actions</h2><AgentTimeline events={events} /></section>
      </aside>
    </div>
  </main>;
}
