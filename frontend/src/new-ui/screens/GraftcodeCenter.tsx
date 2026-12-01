import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentRequest, type GatewayStatus } from '../../api/agent';
import { AgentTimeline } from './AgentTimeline';
import './agent.css';

function stamp(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString() : '—';
}

export default function GraftcodeCenter() {
  const [status, setStatus] = useState<GatewayStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (active: () => boolean) => {
    if (active()) setBusy(true);
    try {
      const value = await agentRequest<GatewayStatus>('/status');
      if (active()) { setStatus(value); setError(''); }
    } catch (failure) {
      if (active()) setError(failure instanceof Error ? failure.message : 'Could not load Gateway status.');
    } finally { if (active()) setBusy(false); }
  }, []);
  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      await read(() => active);
      if (active) timer = window.setTimeout(refresh, 8000);
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [read]);
  const metrics = status?.stats;
  const connected = !error && status?.connection === 'Connected';
  const path = ['Jerry', 'MCP client', 'Graftcode Gateway', 'Receiver services', 'Supabase'];
  const services = new Map<string, GatewayStatus['methods']>();
  for (const method of status?.methods ?? []) {
    const members = services.get(method.service) ?? [];
    members.push(method);
    services.set(method.service, members);
  }
  const signal = status?.timeline.at(-1);
  const activePath = connected && signal?.status === 'success';
  return <main className="flow-agent-page">
    <header className="flow-agent-header">
      <div><span className="flow-agent-mode">Integration observability</span><h1>Graftcode Control Center</h1></div>
      <Link to="/jerry">Open Jerry</Link>
    </header>
    {error && <p role="alert" className="flow-agent-error">{error}</p>}
    <section className="flow-agent-card flow-graft-status">
      <div>
        <h2>Gateway status</h2>
        <span className={connected ? 'flow-graft-state online' : 'flow-graft-state'}>
          {error ? 'Status unavailable' : status?.connection ?? 'Checking'}
        </span>
        <dl className="flow-agent-fields">
          <div><dt>MCP endpoint</dt><dd>{status?.endpoint ?? '—'}</dd></div>
          <div><dt>Discovered tools</dt><dd>{status?.methods.length ?? '—'}</dd></div>
          <div><dt>Last successful tool call</dt><dd>{stamp(metrics?.lastSuccess)}</dd></div>
          <div><dt>Latest discovery</dt><dd>{stamp(status?.checkedAt)}</dd></div>
        </dl>
      </div>
      <div className="flow-agent-actions">
        {status?.visionUrl && <a href={status.visionUrl} target="_blank" rel="noreferrer">Open Graftcode Vision ↗</a>}
        <button disabled={busy} onClick={() => void read(() => true)}>{busy ? 'Checking…' : 'Refresh status'}</button>
      </div>
    </section>
    <section className="flow-agent-card">
      <h2>Integration analytics</h2>
      <div className="flow-graft-metrics">
        {[
          ['MCP attempts', metrics?.calls], ['Succeeded', metrics?.successful], ['Failed', metrics?.failed],
          ['Receiver Graft calls', metrics?.generatedCalls],
          ['Average latency', metrics?.averageLatencyMs == null ? null : `${metrics.averageLatencyMs} ms`],
        ].map(([label, value]) => <div key={label}><strong>{value ?? '—'}</strong><span>{label}</span></div>)}
      </div>
      <p className="flow-agent-muted">Activity for your account in the current API process.</p>
    </section>
    <section className="flow-agent-card">
      <h2>Execution paths</h2>
      <ol className={`flow-graft-path${activePath ? ' active' : ''}`} aria-label="Jerry invocation path">
        {path.map((node) => <li key={node}>{node}</li>)}
      </ol>
      <p className="flow-agent-muted">{signal ? `Latest action: ${signal.label} · ${signal.status}.` : 'Awaiting a recorded invocation.'}</p>
      <div className={`flow-graft-secondary${activePath && signal?.generated ? ' active' : ''}`}>
        PlanningService → Generated Graft → WorkspaceService
      </div>
      <p className="flow-agent-muted">Latest receiver Graft mode · {metrics?.lastGeneratedMode === 'inmemory'
        ? 'In-memory' : metrics?.lastGeneratedMode === 'remote' ? 'Remote' : 'Awaiting a confirmed call'}</p>
      <div className="flow-graft-secondary">Workspace Projects → Generated Graft → Graftcode Gateway</div>
    </section>
    <div className="flow-graft-columns">
      <section className="flow-agent-card">
        <h2>Service registry</h2>
        {[...services].map(([service, methods]) => <details className="flow-graft-service" key={service}>
          <summary>{service} <span>{methods?.length} methods</span></summary>
          <ul>{methods?.map((method) => {
            const counter = metrics?.counters[method.name];
            return <li key={method.name}><code>{method.name}</code>
              <small>{method.write ? 'Approval required' : 'Read'} · {counter?.calls ?? 0} calls · {counter?.latest ?? 'Awaiting invocation'}</small>
            </li>;
          })}</ul>
        </details>)}
        {!status?.methods.length && <p className="flow-agent-muted">No RelayOps receiver methods discovered.</p>}
      </section>
      <section className="flow-agent-card"><h2>Live MCP execution timeline</h2>
        <AgentTimeline events={[...(status?.timeline ?? [])].reverse()} detail />
      </section>
    </div>
  </main>;
}
