import type { AgentEvent } from '../../api/agent';

export function AgentTimeline({ events, detail = false }: { events: AgentEvent[]; detail?: boolean }) {
  if (!events.length) return <p className="flow-agent-muted">Tool activity will appear here after Jerry calls the Gateway.</p>;
  return <ol className="flow-agent-timeline" aria-live="polite">
    {events.map((event) => <li key={event.sequence}>
      <span className={`flow-agent-indicator ${event.status}`} aria-hidden="true" />
      <div><strong>{event.label}</strong>
        <small>{event.service} · {event.status === 'success' ? 'Succeeded' : 'Failed'} · {event.durationMs} ms</small>
        {detail && <details>
          <summary>Invocation details</summary>
          <small>{new Date(event.time).toLocaleTimeString()} · Invocation {event.sequence}</small>
          <small>Argument fields · {event.arguments.fields.join(', ') || 'None'}</small>
          <small>Result code · {event.result.status}</small>
          {event.generated && <small>Downstream WorkspaceService Graft · {event.generated === 'remote' ? 'Remote' : 'In-memory'}</small>}
        </details>}
      </div>
    </li>)}
  </ol>;
}
