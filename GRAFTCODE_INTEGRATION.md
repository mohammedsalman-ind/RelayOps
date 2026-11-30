# FlowTask Graftcode integration

FlowTask is entered in **PS11 — AI Agents & MCP**. The sponsored execution path is the web Jerry agent. Task reads, workspace analysis, and reviewed task writes go through Graftcode MCP to public static receiver methods. Gateway performs exposure and schema discovery automatically. The control panel observes calls made by this application.

## Implementation map

| Integration | Files | Role |
| --- | --- | --- |
| Graftcode Gateway and Node receiver analysis | [Receiver manifest](backend/node-api/graftcode-services/package.json), [compile config](backend/node-api/tsconfig.graftcode.json), [launcher](backend/node-api/scripts/start-gateway.mjs) | Hosts compiled JavaScript and TypeScript declarations on the native Node runtime |
| Automatic MCP exposure and discovery | [Receiver exports](backend/node-api/src/graftcode-services/index.ts), [MCP client](backend/node-api/src/agent/gateway.ts) | Uses Gateway's Streamable HTTP endpoint, initializes the session, lists tools, validates arguments and interprets receiver results |
| Gemini planning and approval | [Gemini](backend/node-api/src/agent/gemini.ts), [runner](backend/node-api/src/agent/runner.ts), [authenticated routes](backend/node-api/src/routes/agent.ts) | One generic decision schema, iterative observations, an expiring preview, and execution of the exact reviewed arguments |
| Receiver authorization and persistence | [Credential](backend/node-api/src/graftcode-services/credential.ts), [Supabase session](backend/node-api/src/graftcode-services/database.ts), [migration 013](backend/node-api/migrations/013_idempotent_workspace_task.sql) | Operation-bound call credentials, workspace membership checks, user-scoped RLS and idempotent task creation |
| Graftcode Vision | [Launcher](backend/node-api/scripts/start-gateway.mjs), [Control Center](frontend/src/new-ui/screens/GraftcodeCenter.tsx) | Serves Vision from the real Gateway and links to the configured instance |
| Browser-generated Graft and Hypertube | [Vite wiring](frontend/vite.config.ts), [project progress caller](frontend/src/api/workspace-graft.ts), [Projects panel](frontend/src/new-ui/screens/workspaces/WorkspaceTasks.tsx) | Calls generated WorkspaceService directly over WebSocket with a short-lived, single-operation credential |
| Receiver-to-receiver Graft and `GraftConfig` | [PlanningService](backend/node-api/src/graftcode-services/planning.ts), [workload caller](backend/node-api/src/graftcode-services/generated-workload.ts) | Uses the generated WorkspaceService client with an independently hosted or in-memory receiver |
| Measured application telemetry | [Telemetry](backend/node-api/src/agent/telemetry.ts), [Jerry](frontend/src/new-ui/screens/tabs/jerry.tsx), [timeline](frontend/src/new-ui/screens/AgentTimeline.tsx) | Shows discovered tools, per-account call attempts, failure codes, and measured duration |

Each public receiver is a business method. The Gateway emits the tool definitions from those methods. A new contract method needs its receiver implementation and a Gateway rebuild and restart. Jerry reads the latest catalog on the next run. It validates the discovered JSON Schema and uses one client invocation function for the whole surface. Workspace assignment and meeting task creation delegate to the existing authorized RPCs, including notifications, activity, and duplicate protection. [JavaScript MCP quick start](https://docs.graftcode.com/quick-start/expose-mcp/javascript), [Call authentication](https://docs.graftcode.com/how-to-guides/authenticate-graft-calls), [Contract lifecycle](https://docs.graftcode.com/how-to-guides/update-a-receiver-contract)

## Receiver methods

| Receiver | Reads and calculations | Approval-gated writes |
| --- | --- | --- |
| [TaskService](backend/node-api/src/graftcode-services/tasks.ts) | `getTasks`, `getTaskDetails`, `getOverdueTasks`, `getHighPriorityTasks`, `getBlockedTasks` | `createTask`, `updateTask` (stage), `completeTask`, `rescheduleTask`, `assignTask` |
| [WorkspaceService](backend/node-api/src/graftcode-services/workspaces.ts) | `getWorkspaces`, `getWorkspaceMembers`, `getWorkspaceProjects`, `getProjectProgress`, `getMemberWorkload`, `getPendingAssignments` | — |
| [MeetingService](backend/node-api/src/graftcode-services/meetings.ts) | `getLatestMeeting`, `getMeetingDetails`, `getMeetingActionItems`, `getMeetingDecisions` | `createTasksFromApprovedActionItems` |
| [PlanningService](backend/node-api/src/graftcode-services/planning.ts) | `detectScheduleConflicts`, `getAvailableTimeSlots`, `generateScheduleProposal`, `identifyDeadlineRisks`, `generateWorkloadProposal` | — |
| [AnalyticsService](backend/node-api/src/graftcode-services/analytics.ts) | `getProductivitySummary`, `getProjectHealth`, `getTeamPerformance`, `getTaskCompletionStats`, `identifyProjectBottlenecks` | — |
| [NotificationService](backend/node-api/src/graftcode-services/notifications.ts) | `getNotifications` | `markNotificationRead` |

Assigning workspace tasks and approving meeting tasks generate in-app notifications inside the same transaction. The current contract has no separate arbitrary notification sender. Project bottlenecks use explicit blocked stages and high-priority overdue tasks. Planning uses due dates and recorded meeting starts. The data model has no task dependency graph, working hours, or event duration feed. Slot and workload suggestions describe their data limits.

## Existing operations and migration scope

| Existing surface | Data and authorization | Graftcode path |
| --- | --- | --- |
| `/api/tasks` | Personal CRUD through the user client, existing status and workspace protections | Personal and workspace task reads, create, stage changes, rescheduling, and workspace assignment |
| `/api/workspaces` | Membership under RLS, `workspace_role`, `workspace_directory`, project and meeting RPCs | Membership, project and workload reads, team-visible meeting context, task write RPCs |
| `/api/meetings`, Python ML service | Personal meetings, file handling, analysis and transcription | Existing analysis produces the workspace action items that the agent reads and converts through MCP |
| `/api/assignments` | Legacy personal sender/recipient assignment and email flow | Workspace assignment uses `workspace_update_task` and its transactional in-app notification |
| `/api/notifications` | Personal notifications and existing reminder generation | RLS-scoped read and mark-read for the selected account or workspace |
| `/api/ai/parse`, `/api/workspaces/:org/ask` | Legacy mobile and API callers | The web Jerry tab and workspace question entry point use `/api/agent` and MCP for business operations |

The Project Manager, Meeting-to-Execution, Daily Standup, Deadline Crisis, and Personal Planning prompts share the same discovery and execution path. For project management, use a manager or admin account to see team task counts and redistribute work. A regular member sees their authorized task slice. For meetings, use a team-visible meeting with analysis saved by the existing meeting assistant. Approve through Jerry to convert the items through the Gateway. Repeated approvals of the same meeting item use the existing source item ID and unique index.

## Verification

The contract check uses the official MCP SDK against the native Gateway binary, with publication disabled and no database session. It verifies every public method from the built receiver package, then calls `getTasks` with an invalid credential and asserts the receiver's response.

### Observed results

| Check | Observed result |
| --- | --- |
| Native Graftcode Gateway 1.5.1 | Loaded the receiver contract and announced all 33 methods across six classes |
| Graftcode Vision | The published receiver tree displayed `WorkspaceService.getProjectProgress` in Chromium |
| MCP authorization and availability | A real call reached the receiver and returned `UNAUTHORIZED` for an invalid ticket. Stopping Gateway returned `GATEWAY_UNAVAILABLE`. Restart restored discovery and invocation. |
| Local Supabase | The workspace task creation check read a persisted row, returned the same ID on retry, and found one assignment notification. Meeting conversion produced one linked task after repeated calls. `getBlockedTasks` returned that task after a stage change. |
| PostgreSQL regression | The workspace SQL assertions passed against the local Supabase database with migrations 012 and 013 |
| Approval orchestration | An authenticated app test supplied deterministic Gemini decisions. The live Gateway recorded two reads, waited for approval, applied one write, and returned the same receipt on retry. |
| Generated npm and Hypertube | The free test Gateway published `@graft/npm-flowtask-receivers@1.0.0`. The installed client read project progress with an app-issued credential. PlanningService retrieved actual workload through both an independently hosted WorkspaceService Gateway and the same receiver in memory. |
| Browser and application checks | Chromium rendered real project progress over the generated Graft WebSocket and showed live MCP discovery in the Control Center. API, receiver, and web builds, workspace typechecks and lint, and both Node workspace analysis tests passed. |
| Existing Python checks | 558 passed. The existing mobile morning-notification test still expects a `MORNING_HOUR` constant. |

The local verification used isolated test data. Live Gemini planning and project-backed publication require the hackathon Portal key and a Gemini API key. The local database test called the real Gateway methods directly, so it verifies persistence independently of the Gemini planning and review UI.

The tracked-history credential scan matched two Supabase anonymous client JWTs. The web example now uses a placeholder, and the Expo build configuration retains its public client setting. The scan found no matching private-key, Gemini-key, or Supabase service-key pattern.

```bash
npm ci
npm run build:api
npm run build:graftcode --workspace backend/node-api
npm run gateway --workspace backend/node-api -- --local-contract
```

In a second terminal, set `FLOWTASK_GRAFT_MCP_URL=http://127.0.0.1:8088/mcp` in the Node API environment or copy its `.env.example`. Run the commands in this order, stopping and restarting only your own Gateway process.

```bash
npm run verify:graftcode --workspace backend/node-api
# Stop Gateway, then check that its absence is reported.
npm run verify:graftcode --workspace backend/node-api -- --expect-offline
# Restart Gateway with the same command, then check reconnection.
npm run verify:graftcode --workspace backend/node-api
```

For a live check, start the normal project-key Gateway and the Node API. Supply a short-lived access token from an authorized disposable demo user as `FLOWTASK_VERIFY_USER_JWT` in your local environment, plus its UUID as `FLOWTASK_VERIFY_USER_ID`. Set `FLOWTASK_VERIFY_WORKSPACE_ID` for an authorized organization scope. The checks print counts and tool names and omit records and credentials.

```bash
npm run verify:graftcode --workspace backend/node-api -- --live-read
npm run verify:graftcode --workspace backend/node-api -- --agent-read
```

Set `FLOWTASK_VERIFY_TASK_TITLE` to an exact task title for a disposable account or workspace. Use `--live-write` to exercise creation, retry, and reread through MCP. The workspace version also asserts one assignment notification.

Verify approval in the browser by asking Jerry to create a clearly named task in the demo workspace. Confirm the task count is unchanged while approval is pending. Approve, then open the same workspace task board and check the assignee's notification. For a meeting, repeat the prompt and confirm the existing linked tasks are recognized. Stop Gateway, run another read, observe the connection error, then restart it and retry.

### Extensibility

`getBlockedTasks` filters existing workspace task rows by the blocked stage. The other receivers were added after the initial TaskService-only Gateway start. Restart the Gateway with the current receiver build, rerun discovery, then ask Jerry to “List only the blocked tasks in Launch.” Verify `getBlockedTasks` appears in the timeline. The gateway uses process restart for this contract change.

## Generated Grafts

Graftcode distinguishes the Portal project key, package registry, execution host, and per-call credential. After a project-backed launch, wait for publication and open the **npm** installation and configuration details in Vision. Run its install command with the exact name, version, and registry that it emits. Install the package in the root workspace so both callers can resolve it. The tested generated name was `@graft/npm-flowtask-receivers`. Registry identifiers from free test runs can change on restart.

### Application → generated WorkspaceService

1. Set `FLOWTASK_GRAFT_BROWSER_ENABLED=true` in `backend/node-api/.env`.
2. Set `VITE_FLOWTASK_GRAFT_WS_URL=ws://127.0.0.1:8088/ws` in `frontend/.env` for the default local Gateway. Use the actual runtime host from Vision for other deployments. Remote clients use `wss://`.
3. Restart the Node API and web app. Sign in, open **Workspace → Projects**, and click **Load progress via Graftcode**. The authorization request uses the existing FlowTask session, and the generated npm method performs the progress read over Hypertube.
4. Restart the web app with the Graft option unset to use the existing project snapshot view. A configured progress call reports Gateway errors directly.

### PlanningService → generated WorkspaceService

Run the independently hosted, filtered WorkspaceService in a second terminal. It uses the same database and signing secret. Its default WebSocket port is 8094.

```bash
npm run gateway --workspace backend/node-api -- --workspace-receiver
```

Set `FLOWTASK_WORKLOAD_GRAFT_HOST=ws://127.0.0.1:8094/ws` for the main Gateway and restart it. Jerry can then use `generateWorkloadProposal`, which reads member workload through the generated package on the second Gateway. A confirmed read appears in the Control Center as a receiver Graft call.

To use the same receiver in process, set `FLOWTASK_WORKLOAD_GRAFT_HOST=inmemory` and `FLOWTASK_WORKLOAD_GRAFT_MODULE` to the absolute path of `backend/node-api/graftcode-services/package.json`. Restart the main Gateway. Its generated runtime initializes from `GraftConfig` on the first call. The latest execution mode in the Control Center comes from a confirmed call. Gateway 1.5.1 with Hypertube 3.2.1 returned an empty response in stateless mode for these Node promise results. FlowTask uses `GraftConfig.stateless = false` for the generated paths.

Set `FLOWTASK_VERIFY_PROJECT_ID` and `FLOWTASK_VERIFY_GRAFT_WS_URL` in addition to the live read verification settings, then run the check below. It uses a credential from the actual app API and the installed generated dependency. To check the in-memory workload path, set `FLOWTASK_VERIFY_WORKLOAD_MODE=inmemory` after changing the Gateway configuration.

```bash
npm run verify:graftcode --workspace backend/node-api -- --graft-paths
```

The Control Center counts confirmed downstream receiver Graft calls reported by PlanningService. The browser invokes its read directly, so the API's invocation counters cover Jerry and its receiver-to-receiver calls. [Install from a Gateway](https://docs.graftcode.com/how-to-guides/obtain-and-install-a-graft), [React integration](https://docs.graftcode.com/quick-start/connect-frontend-to-backend/react), [GraftConfig and execution modes](https://docs.graftcode.com/how-to-guides/configure-graft-invocation)
