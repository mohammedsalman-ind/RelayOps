import axios from 'axios';
import apiClient from './client';

export type AgentEvent = {
  sequence: number; runId: string; tool: string; service: string; label: string; time: string; durationMs: number;
  status: 'success' | 'failed'; arguments: { fields: string[] }; result: { status: string };
  generated?: 'remote' | 'inmemory';
};
export type ChangePreview = { tool: string; fields: Record<string, unknown>; task?: string; assignee?: string };
export type Approval = { id: string; expiresAt: string; actions: ChangePreview[] };
export type AgentResult = {
  status: 'finished' | 'limited' | 'approval_required' | 'applied' | 'partial';
  runId: string; summary: string; approval?: Approval; retryApprovalId?: string;
  receipts?: { label: string; status: 'success' | 'failed'; detail: string; titles?: string[] }[];
  projectStatus?: { project: { name: string }; total: number; completed: number; overdue: number; blocked: number };
};
export type GatewayStatus = {
  connection: string; endpoint: string | null; visionUrl: string | null; checkedAt: string | null;
  methods: { name: string; service: string; label: string; write: boolean }[];
  stats: {
    calls: number; successful: number; failed: number; averageLatencyMs: number | null; lastSuccess: string | null;
    generatedCalls: number; lastGeneratedMode: 'remote' | 'inmemory' | null;
    counters: Record<string, { calls: number; failed: number; latest: 'success' | 'failed' }>;
  };
  timeline: AgentEvent[];
};

export async function agentRequest<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  try {
    const response = await apiClient.request<{ data: T }>({ url: '/api/agent' + path, method, data, timeout: 125_000 });
    return response.data.data;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      throw new Error(error.response?.data?.error ?? 'Could not reach the FlowTask agent API.');
    }
    throw error;
  }
}
