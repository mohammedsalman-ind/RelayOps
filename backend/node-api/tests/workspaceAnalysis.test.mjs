import assert from 'node:assert/strict';
import test from 'node:test';
import { matchWorkspaceMember, meetingDay, prepareAnalysis } from '../dist/services/workspaceAnalysis.js';

const directory = [
  { user_id: 'a', name: 'Salman Khan', email: 'salman.khan@example.test', role: 'member' },
  { user_id: 'b', name: 'Salman Ali', email: 'salman.ali@example.test', role: 'member' },
  { user_id: 'c', name: 'Priya Nair', email: 'priya@example.test', role: 'manager' },
];

test('resolves unique names and emails, leaves conflicting and missing names for review', () => {
  assert.deepEqual(matchWorkspaceMember('Salman', directory), { assignee_id: null, match: 'ambiguous' });
  assert.deepEqual(matchWorkspaceMember('Priya', directory), { assignee_id: 'c', match: 'matched' });
  assert.deepEqual(matchWorkspaceMember('SALMAN.ALI@example.test', directory), { assignee_id: 'b', match: 'matched' });
  assert.equal(matchWorkspaceMember('Rahul', directory).match, 'unmatched');
});

test('uses the meeting time zone and rejects malformed analysis', () => {
  assert.equal(meetingDay('2026-11-20T22:00:00Z', 'Asia/Kolkata'), '2026-11-21');
  assert.throws(() => prepareAnalysis({ overview: 'Incomplete' }, directory, null));
});

test('matches grounded pronouns and speaker labels, but leaves conflicting identities for review', () => {
  const members = [...directory, { user_id: 'd', name: 'Somya Pandey', email: 'somya@example.test', role: 'member' }];
  const contextual = 'Somya will finish the dashboard. She will fix responsive design by Friday.';
  const spoken = 'Priya Nair: I will publish the Relay Launch notes.';
  const ambiguous = 'Priya and Somya will agree on the owner. She will prepare the charts.';
  const transcript = [contextual, spoken, ambiguous].join('\n');
  const draft = { title: 'Reviewed task', description: '', deadline_text: null, priority: null, suggested_due_day: null };
  const analysis = {
    overview: 'Planning', discussion: [], decisions: [], blockers: [], next_steps: [],
    action_items: [
      { ...draft, assignee_text: 'Somya', evidence: 'She will fix responsive design by Friday.', assignee_reference: 'she', assignee_evidence: contextual },
      { ...draft, assignee_text: 'Priya', evidence: 'I will publish the Relay Launch notes.', assignee_reference: 'i', assignee_evidence: spoken, project_text: 'Relay Launch' },
      { ...draft, assignee_text: 'Somya', evidence: 'She will prepare the charts.', assignee_reference: 'she', assignee_evidence: ambiguous.slice('Priya and '.length) },
      { ...draft, assignee_text: 'Somya', evidence: 'I will publish the Relay Launch notes.', assignee_reference: 'i', assignee_evidence: spoken },
    ],
  };
  const values = prepareAnalysis(analysis, members, null, transcript, [{ id: 'launch', name: 'Relay Launch' }]).action_items;
  assert.deepEqual(values.map(({ assignee_id, match }) => [assignee_id, match]), [
    ['d', 'matched'], ['c', 'matched'], [null, 'ambiguous'], [null, 'ambiguous'],
  ]);
  assert.equal(values[1].suggested_project_id, 'launch');
});
