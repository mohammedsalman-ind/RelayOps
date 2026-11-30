import { performance } from 'node:perf_hooks';

export type Event = {
  sequence: number;
  runId: string;
  tool: string;
  service: string;
  label: string;
  time: string;
  durationMs: number;
  status: 'success' | 'failed';
  arguments: { fields: string[] };
  result: { status: string };
  generated?: 'remote' | 'inmemory';
};

type Counter = { calls: number; failed: number; elapsed: number; latest: Event['status']; lastSuccess: string | null };
type History = {
  events: Event[]; sequence: number; counters: Map<string, Counter>;
  generatedCalls: number; lastGeneratedMode?: Event['generated'];
};
const users = new Map<string, History>();

export function recordInvocation(userId: string, runId: string, tool: Pick<Event, 'tool' | 'service' | 'label'>,
  args: Record<string, unknown>, started: number, result: string, generated?: Event['generated']) {
  const history: History = users.get(userId) ?? { events: [], sequence: 0, counters: new Map(), generatedCalls: 0 };
  if (generated) {
    history.generatedCalls += 1;
    history.lastGeneratedMode = generated;
  }
  const durationMs = Math.max(0, Math.round(performance.now() - started));
  const event: Event = {
    ...tool, runId, sequence: ++history.sequence, time: new Date().toISOString(), durationMs,
    status: result === 'OK' ? 'success' : 'failed', arguments: { fields: Object.keys(args) }, result: { status: result }, generated,
  };
  const counter = history.counters.get(tool.tool) ?? { calls: 0, failed: 0, elapsed: 0, latest: 'success', lastSuccess: null };
  counter.calls += 1;
  counter.elapsed += durationMs;
  counter.latest = event.status;
  if (event.status === 'failed') counter.failed += 1;
  else counter.lastSuccess = event.time;
  history.counters.set(tool.tool, counter);
  history.events.push(event);
  if (history.events.length > 150) history.events.shift();
  users.delete(userId);
  users.set(userId, history);
  if (users.size > 500) users.delete(users.keys().next().value!);
}

export function historyFor(userId: string, runId?: string) {
  const history = users.get(userId);
  return history?.events.filter((event) => !runId || event.runId === runId) ?? [];
}

export function integrationStats(userId: string) {
  const history = users.get(userId);
  const counters = Object.fromEntries(history?.counters ?? []);
  const total = Object.values<Counter>(counters).reduce((stats, counter) => ({
    calls: stats.calls + counter.calls, failed: stats.failed + counter.failed, elapsed: stats.elapsed + counter.elapsed,
    lastSuccess: [stats.lastSuccess, counter.lastSuccess].filter(Boolean).sort().at(-1) || null,
  }), { calls: 0, failed: 0, elapsed: 0, lastSuccess: null as string | null });
  return {
    counters, calls: total.calls, failed: total.failed, successful: total.calls - total.failed,
    averageLatencyMs: total.calls ? Math.round(total.elapsed / total.calls) : null,
    lastSuccess: total.lastSuccess, generatedCalls: history?.generatedCalls ?? 0,
    lastGeneratedMode: history?.lastGeneratedMode ?? null,
  };
}
