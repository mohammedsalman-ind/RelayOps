# Two-minute FlowTask demo

**PS11 — AI Agents & MCP**

## Rehearsal setup

- Apply migrations 012 through 016 to a demo Supabase project. Start the project-key Gateway, web app, Node API, and Python API using the [setup guide](README.md).
- Sign in as a workspace manager. Prepare one project with an overdue high-priority task, an explicitly blocked task, and members with different workload counts.
- Save analysis for a recent team-visible meeting with one or two unconverted action items. Use demo records and keep raw transcripts, credentials, and personal data out of the recording.
- Open Graftcode Vision, Jerry scoped to the demo workspace, the task board, and the Control Center in separate tabs. Rehearse the approved example before recording. The [verification guide](GRAFTCODE_INTEGRATION.md#verification) lists which checks require live credentials.

| Time | On screen | Narration and action |
| --- | --- | --- |
| 0:00–0:17 | Workspace task board | “FlowTask turns team records and meeting decisions into work people can act on. Here's an overdue task and a blocker in the same project.” |
| 0:17–0:32 | Graftcode Vision and Control Center | “Gateway hosts these business methods. Jerry discovers them through MCP.” Show TaskService and MeetingService in Vision, then the observed connection and tool count in FlowTask. |
| 0:32–0:55 | Scoped Jerry | Send “Turn our latest team meeting into assigned tasks. Skip action items already converted.” Point to the live meeting and workload reads as they arrive. |
| 0:55–1:18 | Approval preview | “Jerry has read the meeting and checked current workload. The proposal lists the exact tasks, assignees, and due dates.” Open one preview, review it, and click **Approve and execute**. |
| 1:18–1:37 | Workspace tasks and timeline | “The Gateway executed the approved operation. The tasks are now on the board and the assignees have their in-app notifications.” Show the receipt and verify a created task in FlowTask. |
| 1:37–2:00 | Projects and Control Center | Load the project progress card through the generated Graft. Open the confirmed MCP write in the Control Center. “Gateway hosted the methods, Jerry discovered them, and FlowTask shows the resulting work.” End on **PS11 · #BuildWithGraftCode**. |

## Reliability and extensibility checks

1. Ask for the blocked tasks in the project. Point to `getBlockedTasks` in the catalog and the recorded tool event if Jerry selects it.
2. Stop the demo Gateway and ask for overdue tasks. Show the connection error and the unavailable status in the Control Center.
3. Restart the same Gateway and use **Retry**. Show the updated connection and the next real call.
4. Ask for a daily standup as a read-only example. The action timeline and task counts should come from the live workspace.
