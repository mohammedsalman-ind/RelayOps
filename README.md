# RelayOps

**Build with GraftCode · PS11 — AI Agents & MCP**

**Turn Conversations into Execution.** RelayOps connects meeting decisions to the people, projects, and deadlines that carry them out. Upload a transcript, review Jerry’s evidence-backed action items, check team workload, and approve the assignments. The task board, notifications, and project progress reflect the resulting Supabase records.

The web app opens at organization selection after sign-in. Each organization has its own projects, meetings, member profiles, knowledge base, and task views. **My Workspace** retains the personal planner. Android and iOS keep their existing authentication and organization workflows.

Use [the demo script](DEMO.md) to rehearse the meeting-to-execution workflow and check the Gateway activity.

## Architecture

The Node API uses the signed-in user's Supabase session. Python handles document extraction and Gemini transcript analysis. Jerry uses a bounded Gemini planning loop and discovers tools on Graftcode Gateway through MCP. The web meeting review can use the same Gateway for live workload and approved task creation.

```mermaid
flowchart LR
    Web["RelayOps web · Jerry and Control Center"] -->|Authenticated agent REST| Agent["Node API · planner and approval"]
    Agent -->|Structured decisions| Gemini["Gemini"]
    Agent -->|Discover and execute| Client["MCP client"]
    Client -->|Streamable HTTP| Gateway["Graftcode Gateway"]
    Gateway -->|Hosts static receivers| Receivers["Task · Workspace · Meeting · Planning · Analytics · Notification"]
    Receivers -->|User JWT and RLS · workspace RPCs| DB[("Supabase Auth & Postgres")]
    Web -->|Generated project progress Graft| Gateway
    Receivers -->|Planning calls a generated WorkspaceService Graft| WorkspaceGateway["Independent WorkspaceService Gateway"]
    WorkspaceGateway --> DB
    Gateway --> Vision["Graftcode Vision"]
    Client -->|Measured invocation events| Agent
    Web -->|Auth, uploads and existing workflows| REST["RelayOps REST API"]
    REST --> DB
    REST --> ML["Python meeting analysis"]
```

Graftcode analyzes the compiled receiver package and publishes its public static methods as MCP tools. Jerry reads `tools/list` and uses the returned names and input schemas to validate and invoke tools. Gemini interprets the user request and observes results. The application issues call credentials and holds proposed writes until the user approves them. Workspace RPCs enforce roles, write activity and send in-app notifications. See the [implementation and verified method list](GRAFTCODE_INTEGRATION.md) and the [two-minute demo](DEMO.md).

| Component | Location | Technology |
| --- | --- | --- |
| Web client | `frontend/` | React 19, Vite, TypeScript, React Native Web |
| Mobile client | `mobile-app/` | Expo SDK 54, React Native, TypeScript |
| Application API | `backend/node-api/` | Node.js, Express, TypeScript |
| AI service | `backend/ml-api/` | Python 3.11, FastAPI, Gemini |
| Database | Supabase | PostgreSQL; SQL setup in `database/` |
| Shared types | `shared/` | TypeScript types used by the web client |

## Requirements

- Node.js 24 LTS and npm 10 or newer for the web, Node API, and Gateway launcher
- Graftcode Gateway 1.5.1 for the verified MCP contract
- Python 3.11 for the ML API
- A Supabase project
- A Gemini API key for AI features
- Android Studio/Android SDK for a local Android development build

## Install

From the repository root, install the web and Node API workspaces:

```bash
npm ci
```

Install the mobile app separately because it has its own package and lock files:

```bash
cd mobile-app
npm ci
```

Create a Python virtual environment and install the ML service dependencies:

```bash
cd backend/ml-api
python -m venv .venv
```

Activate `.venv`, then run:

```bash
python -m pip install -r requirements.txt
```

## Environment configuration

Copy the applicable `.env.example` to `.env` and set values locally. Keep `.env` files out of Git. Variable names below are documented without values.

| File | Variable names |
| --- | --- |
| `backend/node-api/.env` | `PORT`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `ML_API_URL`, `FRONTEND_URL`, `AUTH_EMAIL_REDIRECT_TO`, `AUTH_AUTO_CONFIRM_EMAIL`, `ORG_AI_SHARED_SECRET`, optional `RELAYOPS_AUTO_BRIEFINGS`, email provider settings |
| `backend/node-api/.env` for Jerry | `GEMINI_API_KEY`, `GEMINI_MODEL`, `FLOWTASK_GRAFT_SECRET`, `FLOWTASK_GRAFT_MCP_URL`, `FLOWTASK_GRAFT_VISION_URL`, `GC_PROJECT_KEY`, optional `FLOWTASK_GRAFT_GATEWAY_BIN` |
| `backend/ml-api/.env` | `GEMINI_API_KEY`, `PORT`, `GEMINI_MODEL` |
| `frontend/.env` | `VITE_NODE_API_URL`, `VITE_ML_API_URL` |
| `mobile-app/.env` | `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_AUTH_REDIRECT_URL` |

The Node API's `SUPABASE_SERVICE_KEY` is server-only. Set `SUPABASE_ANON_KEY` for user-scoped Supabase clients and row-level security. The browser and mobile `*_ANON_KEY` values are public client configuration; never put a service-role key in a client environment file. Email delivery is disabled by default with `EMAIL_PROVIDER=none`; select `resend` or `sendgrid` and configure its corresponding key locally to enable it. `EMAIL_FROM` may be left unset to use the code default.

The web voice task parser calls the ML API directly, so set `VITE_ML_API_URL` when it is not reachable at its local default. Other web API requests use `VITE_NODE_API_URL`. The Node API uses `ML_API_URL` to reach the ML service. Mobile AI requests go through the Node API; `EXPO_PUBLIC_ML_API_BASE_URL` remains in the mobile template but is not read by the current mobile source.

Some example files retain older integration settings that current source does not read: the frontend template's `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GOOGLE_CLIENT_ID`; the Node API template's `REDIS_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`; and the mobile template's `EXPO_PUBLIC_ML_API_BASE_URL`. They remain documented in the templates pending review of whether those integrations are still intended. The Node API currently does not connect to Redis.

## Database setup

The isolated local Supabase workspace demo was verified with these SQL files in order.

1. [Base RelayOps schema](database/migration.sql)
2. [010 task and assignment catch-up](backend/node-api/migrations/010_ensure_assignee_and_more.sql)
3. [011 RLS policies](backend/node-api/migrations/011_ensure_rls_policies.sql)
4. [012 organization workspaces](backend/node-api/migrations/012_organization_workspace.sql)
5. [013 idempotent agent writes](backend/node-api/migrations/013_idempotent_workspace_task.sql)
6. [014 explicit Data API grants](backend/node-api/migrations/014_data_api_grants.sql)
7. [015 direct workspace member addition](backend/node-api/migrations/015_manual_workspace_members.sql)
8. [016 workspace meeting edits and deletion](backend/node-api/migrations/016_workspace_meeting_crud.sql)
9. [017 organization operations and roles](backend/node-api/migrations/017_relayops_operations.sql)
10. [018 organization memory, briefings, and agent creates](backend/node-api/migrations/018_relayops_memory.sql)

If your existing Supabase project already has migration 016, apply 017 and 018 in order in its SQL Editor. Migration 017 preserves memberships and selects the earliest existing admin as the owner for each organization. It maps existing managers to Project Manager and members to Team Member. New organizations make their creator the owner.

On an existing project, check its applied migrations first because some earlier SQL patches overlap. Migration 013 provides retry-safe workspace task creation and a transaction-level team visibility check for agent meeting approval. Migration 014 grants the signed-in and server roles access to the base tables they use. This is required when automatic Data API exposure is disabled. Existing row-level policies continue to control access to individual records.

## Start Graftcode Gateway

1. Download the native Gateway 1.5.1 for your OS. Extract the Windows ZIP or install the Linux package. Put `gg` on `PATH` or set `FLOWTASK_GRAFT_GATEWAY_BIN` to its absolute path. [Official Gateway release](https://github.com/grft-dev/graftcode-gateway/releases/tag/v1.5.1)
2. Open the hackathon project in Graftcode Portal and copy the complete project key into `GC_PROJECT_KEY` in `backend/node-api/.env`. Keep publication credentials in the local environment or deployment secret store. [Portal project key guide](https://docs.graftcode.com/how-to-guides/use-a-portal-project-key)
3. Set `FLOWTASK_GRAFT_SECRET` in the same file to the output of the command below. The native launcher passes the secret, project key, Supabase URL and anon key to the receiver process. On separate hosts, configure the same receiver secret on both services.
4. Build and start the receiver in its own terminal. Verify the startup ports in Gateway output. Defaults are `http://127.0.0.1:8088/mcp` for MCP and `http://127.0.0.1:8089/GV` for Vision.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm run build:graftcode --workspace backend/node-api
npm run gateway --workspace backend/node-api
```

Use an isolated local network for the demo. For a remote Gateway, use HTTPS between the Node API and Gateway and set the runtime MCP and Vision URLs explicitly.

## Run locally

From the repository root, start the web client, Node API, and Python ML API together:

```bash
npm run dev
```

The web app opens at `http://localhost:5173`. The Node API listens on port 4000 and the ML API on port 8000. Start Gateway separately for web Jerry. Web Jerry uses the Gemini key in the Node API environment. Transcript analysis and the legacy mobile assistant use the Python API's Gemini configuration. Apply the database migrations before signing in.

Or run them separately:

```bash
npm run dev:frontend  # Vite web client
npm run dev:api       # Node API
npm run dev:ml         # Python ML API
```

To run only the web UI (without backend integrations), use `npm run dev:frontend`; authentication and API-backed screens need the Node API and configured Supabase connection.

The default local ports are 5173 (web), 4000 (Node API), and 8000 (ML API). The frontend can be configured with `VITE_NODE_API_URL` and `VITE_ML_API_URL`.

## Organization Workspace

Open **Organization workspaces** from the personal app. Create an organization, invite members, and open the workspace from the picker. On Expo, go to **More → Organization workspaces**. An email invitation link opens the web sign-in flow. The signed-in account must have a verified email matching the invitation.

On the web, workspace admins can open **Members → Add directly** to add an existing RelayOps account by its verified email. Choose **Member** or **Manager** and select **Add member**. The account gains access immediately, and this option sends no email. If the person needs to create an account first, use **Invite** or have them sign up and confirm their email.

Organization assignments appear in the organization’s **My Tasks**, **Team Tasks**, and **Calendar**. The separate personal planner remains available from **My Workspace**. Organization permissions determine which meetings, tasks, knowledge entries, and analytics a member can see.

### Setup

1. Apply migrations 012 through 018 as described above before starting the API.
2. Set `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, and `SUPABASE_ANON_KEY` in `backend/node-api/.env`. Organization routes use the signed-in user's JWT and require the anon key for RLS. Set `FRONTEND_URL` to the origin for invitation links and `ML_API_URL` if the Python API is on a different host.
3. Set the same long, random `ORG_AI_SHARED_SECRET` in both server `.env` files. Set `GEMINI_API_KEY` in `backend/ml-api/.env`. Keep these values on the servers. Workspace AI calls send the meeting transcript or a limited set of authorized workspace records to Gemini.
4. To send invitations by email, configure `EMAIL_PROVIDER` with `resend` or `sendgrid`, its API key, and `EMAIL_FROM`. Copyable links and the verified account's invitation inbox work with email delivery disabled.
5. Start with `npm run dev`. For Expo, configure the existing mobile API and Supabase settings and start the development build.

### Meeting and assignment workflow

On the web, managers and admins can use **Meetings → Meeting history** to edit a meeting's name, date and time, and transcript, or delete a meeting after confirmation. Meetings with approved tasks can still be renamed or rescheduled. Their transcript and meeting record are retained for the linked tasks.

Managers and admins can create meetings and set project, agenda, status, participants, and visibility. Paste notes or upload text, a text-based PDF, or supported audio. Run **Analyze with Jerry**, then review source evidence, assignee, deadline, and dependencies. Ambiguous names stay unassigned for review. For team-visible meetings, use **Review workload via Graftcode** before approving. Confirm the execution receipt on the meeting and the resulting assignment on the task board. Private meetings use the authorized database path. The transcript and analysis are locked after approval to preserve the linked evidence.

Use **Departments** to organize teams, **Members** to edit skills and availability, and **Projects** to set managers, key dates, roster, and milestones. Organization owners transfer ownership from the member profile. Department heads and project managers can edit advanced operations within their assigned scope. Existing workspace actions keep the legacy manager authorization used by mobile.

The knowledge base searches persistent documents, announcements, meetings, decisions, projects, and commitments under the active user's policies. For possible decision conflicts, ask Jerry to compare the related records and cite their sources. The **Notifications** page offers daily briefings and weekly progress reports. Set `RELAYOPS_AUTO_BRIEFINGS=true` to generate missing reports while a signed-in member has that page open. Reports are saved once per user, organization, and UTC period. The app generates task and meeting reminders when notifications are fetched.

Organization alerts appear in the existing in-app notifications. Deadline and upcoming-meeting alerts are generated when notifications are fetched. Workspace-specific background push delivery and a retained audio archive are outside the current implementation. Expo supports workspace switching, invitations, meeting creation with pasted notes, analysis, editable approval, task status, and Jerry questions. Use the web workspace for file uploads, project and role management, follow-ups, Kanban, and insights.

Open **Ask Jerry** from a workspace to carry its scope into the agent. Useful prompts include the following.

- **Project manager** — “Analyze the Launch project, identify blockers, and propose how to redistribute work.”
- **Meeting to execution** — “Turn the latest team meeting into assigned tasks. Skip action items already converted.”
- **Daily standup** — “Give me today's standup for Launch. Include completions, blockers, and upcoming deadlines.”
- **Deadline crisis** — “The Launch deadline has moved to tomorrow. Identify the remaining high-priority work and propose changes.”
- **Personal planning** — “Plan my day from 9 a.m. to noon using my task deadlines. Suggest 30-minute blocks.”

Review every proposed change before pressing **Approve and execute**. Open Tasks or Calendar to see persisted changes. Use **More → Graftcode Control Center** to inspect actual discovery, the latest call sequence, outcomes, and latency.

### Verification

```bash
npm run typecheck
npm run lint:frontend
npm run lint:api
npm run build:frontend
npm run build:api
node --test backend/node-api/tests/workspaceAnalysis.test.mjs backend/node-api/tests/meetingApproval.test.mjs
cd backend/ml-api
python -m pytest tests/test_workspace_ai.py -q
```

Run `npx tsc --noEmit` from `mobile-app` for the Expo typecheck. [The SQL regression test](backend/node-api/tests/workspace.sql) runs against a disposable PostgreSQL database with the RelayOps schema, Supabase Auth roles, and the workspace migrations above. It checks role isolation, direct member addition, invitation acceptance, meeting visibility, meeting edits and deletion, repeat approval, notification deduplication, and planner synchronization.

## Android development

The mobile app uses the Node API as its application API. For local development with a USB-connected Android phone:

1. Start the Node API and ML API from the repository root.
2. Connect the phone with USB debugging enabled and run `adb devices`.
3. Forward the Node API port: `adb reverse tcp:4000 tcp:4000`.
4. From `mobile-app/`, run `npx expo run:android`.

The native development build is required for `expo-speech-recognition`; Expo Go does not provide that native module. The mobile app defaults to `http://127.0.0.1:4000` for a native Android development build. Set `EXPO_PUBLIC_API_BASE_URL` for LAN or hosted environments. Google OAuth and password reset require `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, and `EXPO_PUBLIC_AUTH_REDIRECT_URL`; allow the configured redirect URI in Supabase Auth settings.

## Verification checklist

Run non-mutating checks from the repository root:

```bash
npm run lint:frontend
npm run lint:api
npm run typecheck
npm run build:graftcode --workspace backend/node-api
npm run build:api
npm run build:frontend
npm run verify:graftcode --workspace backend/node-api
```

The root typecheck covers `shared/`, the frontend, and Node API. Check mobile TypeScript separately from `mobile-app/` with `npx tsc --noEmit`; Python tests are under `backend/ml-api/tests` and can be run with `python -m pytest backend/ml-api/tests -q` after installing the ML API requirements. Avoid production builds when the corresponding `dist/` directory contains files you need to preserve.

- Register and sign in.
- Create, edit, complete, duplicate, archive, and delete a task.
- Try Jerry task creation and task status questions.
- Process a meeting transcript and convert action items into tasks.
- Restart the app and confirm that the session and tasks persist.

See [test results and remaining verification](GRAFTCODE_INTEGRATION.md#verification) for the observed Gateway evidence. The offline contract check runs without a Portal key or live Supabase, so it verifies discovery and receiver credential rejection. Live approval and persistence verification require the configured keys and a demo account.

## Security and deployment limits

The Node API verifies the web session before planning. It issues a short-lived, encrypted credential scoped to the authenticated user, workspace, operation, and exact arguments. Each receiver verifies that credential, independently checks Supabase Auth, and uses the anon client with the user's JWT so RLS applies. The Gemini request omits credentials. The agent excludes participant-only meetings and their linked tasks, and meeting tools omit raw transcripts and quoted evidence. The Control Center records argument names and outcome codes in place of values and payloads.

Proposals and telemetry live in the API process. Restarting the API clears pending approvals. A meeting action item is keyed by meeting and analysis item ID. Generic task creation retains its task ID on retry. Multi-action proposals can partially succeed, and confirmed operations appear in the receipt.

Enable the generated Graft in Workspace Projects to load progress directly through Hypertube. The Node API issues a credential for that single read after sign-in. PlanningService can use the same generated package to obtain workload from an independent WorkspaceService Gateway or load the same receiver in memory. Other application views use their existing APIs. Follow the [generated Graft setup and verification steps](GRAFTCODE_INTEGRATION.md#generated-grafts).

## Submission checklist

- [x] RelayOps source, setup instructions, integration notes, and two-minute demo script
- [x] Official Gateway launch, dynamic discovery, receiver authorization, and disconnect/reconnect checks
- [x] Local Supabase writes, retry deduplication, and assignment notification
- [x] Generated npm Graft installation and a verified receiver-to-receiver call
- [ ] Configure the hackathon Portal project key and verify publication in Vision
- [ ] Rehearse live Gemini tool calls and a user-approved write in a demo workspace
- [ ] Rehearse the persisted-task and notification walkthrough with the submission workspace
- [ ] Confirm public GitHub visibility and that secret-bearing files are excluded
- [ ] Post the showcase with **#BuildWithGraftCode**

## Deployment

1. Apply the pending database migrations to your Supabase project. Add your production web origin and auth callback URLs to the Supabase redirect allowlist.
2. Set `VITE_NODE_API_URL` to the public HTTPS Node API origin before running `npm run build:frontend`. Serve `frontend/dist` with an SPA rewrite to `index.html` for browser routes.
3. Run `npm run build:api`, then `npm run start --workspace backend/node-api`. Provide the production URLs, Supabase keys, shared secret, and Gemini credential through your host's environment settings.
4. Run `python -m pip install -r backend/ml-api/requirements.txt`, then start `python backend/ml-api/main.py`. Keep the ML service on the internal network where possible and set `ML_API_URL` on the Node API. Serve the required public ML routes over HTTPS if you use the legacy web voice flow.
5. Build and launch the receiver using the [Graftcode guide](GRAFTCODE_INTEGRATION.md). Use the actual Gateway endpoint and `wss://` for any browser Graft on an HTTPS deployment. Give the Node API and Gateway the same `FLOWTASK_GRAFT_SECRET` and Supabase project configuration.
6. Configure your email provider if you want email invitations. Copyable invitation links continue to work with email delivery disabled.

Deployments use the service commands above. The existing Compose definition still references missing development Dockerfiles.

## Optional demo organization

Point the Node environment at a disposable local Supabase instance, apply the migrations, and set a local `RELAYOPS_DEMO_PASSWORD` of at least 12 characters. Run `npm run demo:seed --workspace backend/node-api`. The seeder creates RelayOps Demo Studio with three fictional members, a project, a task, and an upload-ready meeting transcript. The command prints the owner email. Reuse the same demonstration password on subsequent runs. Use a fresh local database to reset the approval demonstration.

## License

MIT
