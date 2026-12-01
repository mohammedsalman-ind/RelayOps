import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const note = z.object({ text: z.string(), evidence: z.string() });
const references = ['i', 'me', 'my', 'he', 'him', 'his', 'she', 'her'] as const;
const analysisSchema = z.object({
  overview: z.string().min(1),
  discussion: z.array(note),
  decisions: z.array(note),
  blockers: z.array(note),
  next_steps: z.array(note),
  unresolved_questions: z.array(note).max(20).optional(),
  follow_ups: z.array(note).max(20).optional(),
  action_items: z.array(z.object({
    title: z.string().min(1).max(255),
    description: z.string().max(3000),
    evidence: z.string().min(1),
    assignee_text: z.string().nullable(),
    assignee_reference: z.enum(references).nullable().optional(),
    assignee_evidence: z.string().max(1200).nullable().optional(),
    project_text: z.string().max(120).nullable().optional(),
    dependencies: z.array(note).max(8).optional(),
    deadline_text: z.string().nullable(),
    priority: z.enum(['low', 'medium', 'high']).nullable(),
    suggested_due_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  })).max(40),
});

export const answerSchema = z.object({ answer: z.string(), source_ids: z.array(z.string().uuid()) });
export type Member = { user_id: string; name: string; email: string; role: 'admin' | 'manager' | 'member' };

const normalized = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const word = '[\\p{L}\\p{M}\\p{N}_]';
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mention = (value: string) => new RegExp(`(?<!${word})${escaped(value)}(?!${word})`, 'u');

export function matchWorkspaceMember(mention: string | null, members: Member[]) {
  if (!mention || !normalized(mention)) return { assignee_id: null, match: 'unspecified' as const };
  const name = normalized(mention);
  const exact = members.filter((member) => normalized(member.name) === name || normalized(member.email) === name);
  const candidates = exact.length ? exact : members.filter((member) => normalized(member.name).split(' ')[0] === name);
  if (candidates.length === 1) return { assignee_id: candidates[0].user_id, match: 'matched' as const };
  return { assignee_id: null, match: candidates.length ? 'ambiguous' as const : 'unmatched' as const };
}

type Draft = z.infer<typeof analysisSchema>['action_items'][number];
type Project = { id: string; name: string };
const firstPerson = new Set<string>(['i', 'me', 'my']);

function namedMembers(text: string, members: Member[]) {
  const aliases = [...new Set(members.flatMap((member) => {
    const name = normalized(member.name);
    return [name, normalized(member.email), name.split(' ')[0]].filter(Boolean);
  }))].sort((a, b) => b.length - a.length);
  if (!aliases.length) return [];
  const pattern = new RegExp(`(?<!${word})(?:${aliases.map(escaped).join('|')})(?!${word})`, 'gu');
  return Array.from(text.matchAll(pattern), ([alias]) => matchWorkspaceMember(alias, members).assignee_id);
}

function matchDraftAssignee(item: Draft, members: Member[], transcript?: string) {
  const identity = matchWorkspaceMember(item.assignee_text, members);
  const reference = item.assignee_reference;
  if (!reference) return identity;

  // A contextual match is only a suggestion and must be backed by the original transcript.
  const needsClarification = { assignee_id: null, match: 'ambiguous' as const };
  const quote = normalized(item.evidence);
  const context = normalized(item.assignee_evidence ?? '');
  const source = normalized(transcript ?? '');
  const contextIndex = context ? source.search(mention(context)) : -1;
  const quoteIndex = quote ? context.search(mention(quote)) : -1;
  const referenceIndex = quote.search(mention(reference));
  if (contextIndex < 0 || quoteIndex < 0 || referenceIndex < 0) return needsClarification;
  if (identity.match !== 'matched') return identity;

  if (firstPerson.has(reference)) {
    const hasSpeaker = transcript?.split(/\r?\n/).some((line) => {
      const turn = normalized(line).replace(/^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s+/, '');
      const speaker = /^([^:]+):\s*/.exec(turn)?.[1];
      return speaker && mention(quote).test(turn) && context.includes(turn.slice(0, turn.indexOf(':') + 1))
        && matchWorkspaceMember(speaker, members).assignee_id === identity.assignee_id;
    });
    return hasSpeaker ? identity : needsClarification;
  }

  const position = contextIndex + quoteIndex + referenceIndex;
  const recentText = source.slice(Math.max(0, position - 360), position);
  const recentSentences = recentText.trimEnd().split(/(?<=[.!?])\s+/).slice(-2).reverse();
  const candidates = recentSentences.map((sentence) => namedMembers(sentence, members)).find((entry) => entry.length);
  return candidates?.every((candidate) => candidate === identity.assignee_id) ? identity : needsClarification;
}

function suggestProject(item: Draft, projects: Project[], fallback: string | null) {
  const name = normalized(item.project_text ?? '');
  if (!name || !mention(name).test(normalized(item.evidence))) return fallback;
  const matches = projects.filter((project) => normalized(project.name) === name);
  return matches.length === 1 ? matches[0].id : fallback;
}

export function prepareAnalysis(value: unknown, members: Member[], projectId: string | null, transcript?: string, projects: Project[] = []) {
  const analysis = analysisSchema.parse(value);
  return {
    ...analysis,
    action_items: analysis.action_items.map((item) => ({
      ...item,
      ...matchDraftAssignee(item, members, transcript),
      id: randomUUID(),
      suggested_project_id: suggestProject(item, projects, projectId),
    })),
  };
}

export function meetingDay(startsAt: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(startsAt));
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-');
}
