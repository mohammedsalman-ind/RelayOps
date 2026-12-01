# RelayOps hackathon demo

**Turn Conversations into Execution.** PS11 · AI Agents & MCP

Apply the SQL migrations and start the web app, Node API, Python API, and native Gateway. Build and restart Gateway with the current receiver contract. Use a team-visible meeting so the review can call PlanningService and MeetingService. [Setup](README.md), [Gateway and Grafts](GRAFTCODE_INTEGRATION.md)

Use the optional local demo organization or a synthetic organization with a project and accounts named **Asha Shah**, **Ramon Vega**, and **Casey Morgan**. Sign in as its owner or manager. Use the following transcript as a text file or paste it into **Edit transcript**.

```text
Asha Shah: I will finish the launch slides by tomorrow.
Casey Morgan: Asha Shah will also review the screenshots. She should send them to Ramon Vega by tomorrow.
Ramon Vega: I will run the final accessibility checks once the screenshots arrive.
Casey Morgan: We agreed to include keyboard navigation in the launch checklist.
```

| Time | Show | Demonstrate |
| --- | --- | --- |
| 0:00–0:20 | Meeting upload | Open a meeting, upload or paste the source, and click **Analyze with Jerry**. |
| 0:20–0:48 | Review | Open a draft. Point to its source quote, the matched organization member, and any uncertainty or dependency left for review. |
| 0:48–1:14 | Planning and approval | Click **Review workload via Graftcode**. Review the workload next to the proposed assignee, confirm the fields, and click **Approve and assign**. |
| 1:14–1:38 | Task board and notifications | Show the task, its source meeting, and the assignee’s in-app notification. Open project progress to show how the assignment contributes to the project. |
| 1:38–2:00 | Control Center | Show the observed PlanningService read and MeetingService write. If the generated browser Graft is installed, load the project progress card through it and show the live Gateway connection. |

For the replay, use a fresh demonstration meeting so the approvals start pending. The Gateway records only observed calls. A confirmed database-path approval appears as such in the meeting and has no fabricated MCP receipt. Turn off Gateway in a rehearsal to check the error and explicit database option.

In a longer demo, ask Jerry which meeting commitments remain incomplete, compare two recorded decisions, or propose a new project. Approve any suggested writes only after showing the reviewed proposal.
