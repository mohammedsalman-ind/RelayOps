import { useState, type FormEvent } from 'react';
import type { WorkspaceTask } from '../../../../../shared/types/workspace';
import { Empty, Feedback } from './WorkspaceFeedback';
import { dateLabel, memberName, type WorkspaceProps } from './workspaceState';
import {
  availabilityLabels, relayRoleLabels, useOperations,
  type AuditEvent, type Department, type Entry, type Milestone, type OperationsSnapshot,
  type Profile, type ProjectPlan, type RelayRole, type TaskProperties, type Team,
} from './workspaceOperationsState';
import './workspace-operations.css';

const emptyValue = (value: FormDataEntryValue | null) => value ? String(value) : null;
const hours = (value: FormDataEntryValue | null) => value ? Number(value) : null;
const isAdministrator = (snapshot: OperationsSnapshot) => snapshot.role === 'owner' || snapshot.role === 'admin';
const canManageDepartment = (snapshot: OperationsSnapshot, user: string | undefined, departmentId: string | null) =>
  isAdministrator(snapshot) || (snapshot.role === 'department_head' && snapshot.departments.some(({ id, head_id }) => id === departmentId && head_id === user));
const canManageProject = (snapshot: OperationsSnapshot, user: string | undefined, project: ProjectPlan) =>
  canManageDepartment(snapshot, user, project.department_id) || (snapshot.role === 'project_manager' && project.manager_id === user);

type Save = ReturnType<typeof useOperations>['save'];

function MemberOptions({ data }: Pick<WorkspaceProps, 'data'>) {
  return <>{data.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.name || member.email}</option>)}</>;
}

function EntryFields({ item }: { item?: Entry }) {
  return <>
    <label>Name<input name="name" required maxLength={120} defaultValue={item?.name} /></label>
    <label>Description<textarea name="description" maxLength={2000} defaultValue={item?.description} /></label>
  </>;
}

function DepartmentForm({ data, item, admin, busy, save }: Pick<WorkspaceProps, 'data'> & {
  item?: Department; admin: boolean; busy: boolean; save: Save;
}) {
  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const input = { name: form.get('name'), description: form.get('description'), ...(admin ? { head_id: emptyValue(form.get('head_id')) } : {}) };
    save(item ? `/departments/${item.id}` : '/departments', item ? 'PUT' : 'POST', 'Department saved', input, item ? undefined : () => element.reset());
  }}>
    <EntryFields item={item} />
    {admin && <label>Department head<select name="head_id" defaultValue={item?.head_id ?? ''}>
      <option value="">No department head</option><MemberOptions data={data} />
    </select></label>}
    <button disabled={busy}>{item ? 'Save department' : 'Create department'}</button>
  </form>;
}

function TeamForm({ item, departments, busy, save }: { item?: Team; departments: Department[]; busy: boolean; save: Save }) {
  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const element = event.currentTarget;
    save(item ? `/teams/${item.id}` : '/teams', item ? 'PUT' : 'POST', 'Team saved', Object.fromEntries(new FormData(element)),
      item ? undefined : () => element.reset());
  }}>
    <EntryFields item={item} />
    <label>Department<select name="department_id" required defaultValue={item?.department_id ?? ''}>
      <option value="" disabled>Select a department</option>
      {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
    </select></label>
    <button disabled={busy}>{item ? 'Save team' : 'Create team'}</button>
  </form>;
}

export function DepartmentPanel(props: WorkspaceProps) {
  const { data } = props;
  const { snapshot, error, action, user, save } = useOperations(props);
  if (!snapshot) return <Feedback busy={!error} error={error} />;
  const admin = isAdministrator(snapshot);
  const manageable = snapshot.departments.filter((department) => canManageDepartment(snapshot, user, department.id));
  return <>
    <Feedback {...action} />
    {!snapshot.departments.length && <section className="ws-card"><Empty>No departments yet.</Empty></section>}
    <div className="ws-grid">{snapshot.departments.map((department) => {
      const teams = snapshot.teams.filter((team) => team.department_id === department.id);
      const manage = manageable.includes(department);
      const count = snapshot.members.filter((member) => member.department_id === department.id).length;
      return <section className="ws-card" key={department.id}>
        <div className="ws-row"><h2>{department.name}</h2><span className="ws-tag">{count} {count === 1 ? 'member' : 'members'}</span></div>
        {department.description && <p>{department.description}</p>}
        <p>{department.head_id ? `Department head · ${memberName(data, department.head_id)}` : 'Department head unassigned'}</p>
        <h3>Teams</h3>
        {!teams.length && <Empty>No teams in this department.</Empty>}
        <ul className="ws-list">{teams.map((team) => <li key={team.id}><div>
          <strong>{team.name}</strong>{team.description && <p>{team.description}</p>}
          {manage && <details className="ws-spaced"><summary>Edit team</summary>
            <TeamForm item={team} departments={manageable} busy={action.busy} save={save} />
            <button type="button" disabled={action.busy} onClick={() => {
              if (window.confirm(`Delete the ${team.name} team? Members will keep their organization membership.`)) save(`/teams/${team.id}`, 'DELETE', 'Team deleted');
            }}>Delete team</button>
          </details>}
        </div></li>)}</ul>
        {manage && <details className="ws-spaced"><summary>Edit department</summary>
          <DepartmentForm item={department} data={data} admin={admin} busy={action.busy} save={save} />
          {admin && <button type="button" disabled={action.busy} onClick={() => {
            if (window.confirm(`Delete ${department.name} and its teams? Department assignments will be cleared.`)) save(`/departments/${department.id}`, 'DELETE', 'Department deleted');
          }}>Delete department</button>}
        </details>}
      </section>;
    })}</div>
    {(admin || manageable.length > 0) && <div className="ws-grid">
      {admin && <details className="ws-card"><summary>New department</summary><DepartmentForm data={data} admin busy={action.busy} save={save} /></details>}
      {manageable.length > 0 && <details className="ws-card"><summary>New team</summary><TeamForm departments={manageable} busy={action.busy} save={save} /></details>}
    </div>}
  </>;
}

function ProfileForm({ member, snapshot, data, user, busy, save }: Pick<WorkspaceProps, 'data'> & {
  member: Profile; snapshot: OperationsSnapshot; user: string | undefined; busy: boolean; save: Save;
}) {
  const admin = isAdministrator(snapshot);
  const departmentHead = canManageDepartment(snapshot, user, member.department_id);
  const editAssignment = admin || departmentHead;
  const editRole = admin && member.user_id !== user && member.relay_role !== 'owner' &&
    (snapshot.role === 'owner' || member.relay_role !== 'admin');
  const [departmentId, setDepartmentId] = useState(member.department_id ?? '');
  const selectedTeams = snapshot.teams.filter((team) => team.department_id === departmentId);
  const roles = (Object.entries(relayRoleLabels) as [RelayRole, string][])
    .filter(([role]) => snapshot.role === 'owner' || (role !== 'owner' && role !== 'admin'));

  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const relayRole = form.get('relay_role') as RelayRole | null;
    if (relayRole === 'owner' && !window.confirm(`Transfer ownership to ${memberName(data, member.user_id)}? Your role will become Admin.`)) return;
    const input = {
      skills: String(form.get('skills')).split(',').map((value) => value.trim()).filter(Boolean),
      availability: form.get('availability'), weekly_capacity_hours: hours(form.get('weekly_capacity_hours')),
      ...(admin ? { department_id: departmentId || null } : {}),
      ...(editAssignment ? { team_id: emptyValue(form.get('team_id')) } : {}),
      ...(relayRole && relayRole !== member.relay_role ? { relay_role: relayRole } : {}),
    };
    save(`/members/${member.user_id}`, 'PATCH', 'Member profile saved', input);
  }}>
    <label>Skills<input name="skills" maxLength={1829} placeholder="Design, JavaScript, Research" defaultValue={member.skills.join(', ')} aria-describedby="relay-skills-tip" /></label>
    <small id="relay-skills-tip">Separate skills with commas.</small>
    <div className="ws-fields">
      <label>Availability<select name="availability" defaultValue={member.availability}>
        {Object.entries(availabilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Weekly capacity (hours)<input name="weekly_capacity_hours" type="number" min="0" max="168" step="any" defaultValue={member.weekly_capacity_hours ?? ''} /></label>
      {admin && <label>Department<select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
        <option value="">No department</option>{snapshot.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
      </select></label>}
      {editAssignment && <label>Team<select name="team_id" key={departmentId} defaultValue={departmentId === member.department_id ? member.team_id ?? '' : ''}>
        <option value="">No team</option>{selectedTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select></label>}
      {editRole && <label>Organization role<select name="relay_role" defaultValue={member.relay_role}>
        {roles.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
      </select></label>}
    </div>
    <button disabled={busy}>Save profile</button>
  </form>;
}

export function MemberProfilesPanel(props: WorkspaceProps) {
  const { data } = props;
  const [selected, setSelected] = useState('');
  const { snapshot, error, action, user, save } = useOperations(props);
  if (!snapshot) return <Feedback busy={!error} error={error} />;
  const member = snapshot.members.find((profile) => profile.user_id === (selected || user)) ?? snapshot.members[0];
  if (!member) return null;
  const department = snapshot.departments.find(({ id }) => id === member.department_id);
  const team = snapshot.teams.find(({ id }) => id === member.team_id);
  const manage = member.user_id === user || canManageDepartment(snapshot, user, member.department_id);

  return <section className="ws-card">
    <h2>Member profiles</h2>
    <div className="ws-fields"><label>Member<select value={member.user_id} onChange={(event) => setSelected(event.target.value)}>
      <MemberOptions data={data} />
    </select></label></div>
    <dl className="ws-fields ws-operation-properties">
      <div><dt>Role</dt><dd>{relayRoleLabels[member.relay_role]}</dd></div>
      <div><dt>Department</dt><dd>{department?.name ?? 'Unassigned'}</dd></div>
      <div><dt>Team</dt><dd>{team?.name ?? 'Unassigned'}</dd></div>
      <div><dt>Availability</dt><dd>{availabilityLabels[member.availability]}</dd></div>
      <div><dt>Weekly capacity</dt><dd>{member.weekly_capacity_hours === null ? 'Unspecified' : `${member.weekly_capacity_hours} hours`}</dd></div>
      <div><dt>Skills</dt><dd>{member.skills.join(', ') || 'Unspecified'}</dd></div>
    </dl>
    {manage && <details><summary>Edit member profile</summary>
      <ProfileForm key={`${member.user_id}:${member.department_id}:${member.team_id}:${member.relay_role}`} member={member}
        snapshot={snapshot} data={data} user={user} busy={action.busy} save={save} />
    </details>}
    <Feedback {...action} />
  </section>;
}

function dayLabel(day: string | null) {
  return day ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(day)) : 'Unscheduled';
}

function AuditList({ entries, data, empty }: Pick<WorkspaceProps, 'data'> & { entries: AuditEvent[]; empty: string }) {
  if (!entries.length) return <Empty>{empty}</Empty>;
  return <ul className="ws-list">{entries.slice(0, 12).map((entry) => <li key={entry.id}>
    <span><strong>{entry.entity_type.replaceAll('_', ' ')} {entry.action.replaceAll('_', ' ')}</strong> · {memberName(data, entry.actor_id)}</span>
    <time dateTime={entry.created_at}>{dateLabel(entry.created_at)}</time>
  </li>)}</ul>;
}

function ProjectPlanForm({ data, project, snapshot, busy, save }: Pick<WorkspaceProps, 'data'> & {
  project: ProjectPlan; snapshot: OperationsSnapshot; busy: boolean; save: Save;
}) {
  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      starts_on: emptyValue(form.get('starts_on')), ends_on: emptyValue(form.get('ends_on')),
      member_ids: form.getAll('member_ids'),
      ...(isAdministrator(snapshot) ? {
        department_id: emptyValue(form.get('department_id')), manager_id: emptyValue(form.get('manager_id')),
      } : {}),
    };
    save(`/projects/${project.id}`, 'PATCH', 'Project plan saved', input);
  }}>
    <div className="ws-fields">
      <label>Start date<input type="date" name="starts_on" defaultValue={project.starts_on ?? ''} /></label>
      <label>End date<input type="date" name="ends_on" defaultValue={project.ends_on ?? ''} /></label>
      {isAdministrator(snapshot) && <>
        <label>Department<select name="department_id" defaultValue={project.department_id ?? ''}>
          <option value="">No department</option>{snapshot.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
        </select></label>
        <label>Project manager<select name="manager_id" defaultValue={project.manager_id ?? ''}>
          <option value="">No project manager</option><MemberOptions data={data} />
        </select></label>
      </>}
    </div>
    <fieldset><legend>Project members</legend><div className="ws-check-list">{data.members.map((member) =>
      <label className="ws-check" key={member.user_id}><input type="checkbox" name="member_ids" value={member.user_id}
        defaultChecked={project.member_ids.includes(member.user_id)} />{member.name || member.email}</label>)}</div></fieldset>
    <button disabled={busy}>Save project plan</button>
  </form>;
}

function Milestones({ projectId, items, edit, busy, save }: { projectId: string; items: Milestone[]; edit: boolean; busy: boolean; save: Save }) {
  const submit = (event: FormEvent<HTMLFormElement>, item?: Milestone) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const input = { title: form.get('title'), due_on: emptyValue(form.get('due_on')), completed: form.has('completed') };
    save(item ? `/milestones/${item.id}` : `/projects/${projectId}/milestones`, item ? 'PATCH' : 'POST', 'Milestone saved', input,
      item ? undefined : () => element.reset());
  };
  return <>
    <h3>Milestones</h3>
    {!items.length && <Empty>No milestones yet.</Empty>}
    <ul className="ws-list">{items.map((item) => <li key={item.id}>
      <div><strong>{item.title}</strong><p>{dayLabel(item.due_on)}</p>
        {edit && <details><summary>Edit milestone</summary>
          <form className="ws-form" onSubmit={(event) => submit(event, item)}>
            <label>Milestone title<input name="title" required maxLength={160} defaultValue={item.title} /></label>
            <label>Due date<input name="due_on" type="date" defaultValue={item.due_on ?? ''} /></label>
            <label className="ws-check"><input type="checkbox" name="completed" defaultChecked={item.completed} />Completed</label>
            <button disabled={busy}>Save milestone</button>
          </form>
          <button type="button" disabled={busy} onClick={() => {
            if (window.confirm(`Delete the ${item.title} milestone?`)) save(`/milestones/${item.id}`, 'DELETE', 'Milestone deleted');
          }}>Delete milestone</button>
        </details>}
      </div>
      <span className="ws-tag">{item.completed ? 'Completed' : 'Open'}</span>
    </li>)}</ul>
    {edit && <details className="ws-spaced"><summary>Add milestone</summary><form className="ws-form" onSubmit={(event) => submit(event)}>
      <label>Milestone title<input name="title" required maxLength={160} /></label>
      <label>Due date<input name="due_on" type="date" /></label>
      <button disabled={busy}>Add milestone</button>
    </form></details>}
  </>;
}

export function ProjectDetailsPanel(props: WorkspaceProps) {
  const { data } = props;
  const [chosen, setChosen] = useState('');
  const { snapshot, error, action, user, save } = useOperations(props);
  if (!snapshot) return <Feedback busy={!error} error={error} />;
  const project = snapshot.projects.find(({ id }) => id === chosen) ?? snapshot.projects[0];
  if (!project) return null;
  const edit = canManageProject(snapshot, user, project);
  const department = snapshot.departments.find(({ id }) => id === project.department_id);
  const milestones = snapshot.milestones.filter(({ project_id }) => project_id === project.id);
  const history = snapshot.activity.filter((entry) => (entry.entity_type === 'project' && entry.entity_id === project.id) ||
    (entry.entity_type === 'milestone' && milestones.some(({ id }) => id === entry.entity_id)));

  return <section className="ws-card">
    <h2>Project planning</h2>
    <div className="ws-fields"><label>Project<select value={project.id} onChange={(event) => setChosen(event.target.value)}>
      {data.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label></div>
    <dl className="ws-fields ws-operation-properties">
      <div><dt>Project manager</dt><dd>{project.manager_id ? memberName(data, project.manager_id) : 'Unassigned'}</dd></div>
      <div><dt>Department</dt><dd>{department?.name ?? 'Unassigned'}</dd></div>
      <div><dt>Start date</dt><dd>{dayLabel(project.starts_on)}</dd></div>
      <div><dt>End date</dt><dd>{dayLabel(project.ends_on)}</dd></div>
      <div><dt>Members</dt><dd>{project.member_ids.map((id) => memberName(data, id)).join(', ') || 'No members assigned'}</dd></div>
    </dl>
    {edit && <details><summary>Edit project plan</summary>
      <ProjectPlanForm key={project.id} data={data} project={project} snapshot={snapshot} busy={action.busy} save={save} />
    </details>}
    <Milestones key={project.id} projectId={project.id} items={milestones} edit={edit} busy={action.busy} save={save} />
    <h3>Project activity</h3><AuditList entries={history} data={data} empty="No activity recorded for this project yet." />
    <Feedback {...action} />
  </section>;
}

function TaskPropertiesForm({ task, properties, canManage, departments, clearDepartment, busy, save }: {
  task: WorkspaceTask; properties: TaskProperties; canManage: boolean; departments: Department[];
  clearDepartment: boolean; busy: boolean; save: Save;
}) {
  const editDepartment = clearDepartment || departments.length > 0;
  return <form className="ws-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      estimated_hours: hours(form.get('estimated_hours')),
      ...(canManage ? { title: form.get('title'), description: form.get('description'), priority: form.get('priority') } : {}),
      ...(editDepartment ? { department_id: emptyValue(form.get('department_id')) } : {}),
    };
    save(`/tasks/${task.id}`, 'PATCH', 'Task details saved', input);
  }}>
    {canManage && <>
      <label>Title<input name="title" required maxLength={255} defaultValue={task.title} /></label>
      <label>Description<textarea name="description" maxLength={3000} defaultValue={task.description} /></label>
    </>}
    <div className="ws-fields">
      {canManage && <label>Priority<select name="priority" defaultValue={task.priority}><option value="low">Low</option>
        <option value="medium">Medium</option><option value="high">High</option>
      </select></label>}
      {editDepartment && <label>Department<select name="department_id" defaultValue={properties.department_id ?? ''}>
        {(clearDepartment || !properties.department_id) && <option value="">No department</option>}
        {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
      </select></label>}
      <label>Estimated effort (hours)<input name="estimated_hours" type="number" min="0" max="1000" step="any" defaultValue={properties.estimated_hours ?? ''} /></label>
    </div>
    <button disabled={busy}>Save {canManage ? 'task details' : 'effort estimate'}</button>
  </form>;
}

export function TaskOperationsPanel(props: WorkspaceProps & { task: WorkspaceTask }) {
  const { data, task } = props;
  const { snapshot, error, action, user, save } = useOperations(props);
  if (!snapshot) return <Feedback busy={!error} error={error} />;
  const properties = snapshot.tasks.find(({ id }) => id === task.id);
  if (!properties) return null;

  const project = snapshot.projects.find(({ id }) => id === task.organization_project_id);
  const manage = canManageDepartment(snapshot, user, properties.department_id) || (project ? canManageProject(snapshot, user, project) : false);
  const canEdit = manage || task.user_id === user;
  const department = snapshot.departments.find(({ id }) => id === properties.department_id);
  const dependencies = snapshot.dependencies.filter(({ task_id }) => task_id === task.id);
  const options = data.tasks.filter(({ id }) => id !== task.id);
  const attachments = snapshot.attachments.filter(({ task_id }) => task_id === task.id);
  const activity = snapshot.activity.filter((entry) => entry.entity_type === 'task' && entry.entity_id === task.id);
  const taskPath = `/tasks/${task.id}`;

  return <section className="ws-card" aria-labelledby="ws-task-planning-title">
    <h2 id="ws-task-planning-title">Task planning and history</h2>
    <dl className="ws-fields ws-operation-properties">
      <div><dt>Creator</dt><dd>{properties.creator_id ? memberName(data, properties.creator_id) : 'Unrecorded'}</dd></div>
      <div><dt>Department</dt><dd>{department?.name ?? 'Unassigned'}</dd></div>
      <div><dt>Estimated effort</dt><dd>{properties.estimated_hours === null ? 'Unestimated' : `${properties.estimated_hours} hours`}</dd></div>
      <div><dt>Verification</dt><dd>{properties.verified_at ? `${memberName(data, properties.verified_by)} · ${dateLabel(properties.verified_at)}` : 'Pending'}</dd></div>
    </dl>
    {manage && task.organization_stage === 'done' && <button type="button" disabled={action.busy} onClick={() => {
      save(taskPath, 'PATCH', properties.verified_at ? 'Verification cleared' : 'Completion verified', { verified: !properties.verified_at });
    }}>{properties.verified_at ? 'Clear verification' : 'Verify completion'}</button>}
    {canEdit && <details className="ws-spaced"><summary>{manage ? 'Edit task details' : 'Edit effort estimate'}</summary>
      <TaskPropertiesForm task={task} properties={properties} canManage={manage} busy={action.busy} save={save} clearDepartment={isAdministrator(snapshot)}
        departments={manage ? snapshot.departments.filter(({ id }) => id === properties.department_id || canManageDepartment(snapshot, user, id)) : []} />
    </details>}

    <h3>Dependencies</h3>
    {!dependencies.length && <Empty>No visible prerequisites.</Empty>}
    <ul className="ws-list">{dependencies.map(({ depends_on_task_id }) => {
      const dependency = options.find(({ id }) => id === depends_on_task_id);
      return dependency && <li key={dependency.id}><span>{dependency.title}</span><span className="ws-tag">
        {dependency.organization_stage === 'done' ? 'Complete' : 'Still open'}
      </span></li>;
    })}</ul>
    {manage && options.length > 0 && <details className="ws-spaced"><summary>Edit dependencies</summary>
      <form className="ws-form" onSubmit={(event) => {
        event.preventDefault();
        save(taskPath, 'PATCH', 'Dependencies saved', { dependencies: new FormData(event.currentTarget).getAll('dependencies') });
      }}>
        <fieldset><legend>Required tasks</legend><div className="ws-check-list">{options.map((item) =>
          <label className="ws-check" key={item.id}><input type="checkbox" name="dependencies" value={item.id}
            defaultChecked={dependencies.some(({ depends_on_task_id }) => depends_on_task_id === item.id)} />{item.title}</label>)}</div></fieldset>
        <button disabled={action.busy}>Save dependencies</button>
      </form>
    </details>}

    <h3>Attachments</h3>
    {!attachments.length && <Empty>No links attached.</Empty>}
    <ul className="ws-list">{attachments.map((attachment) => <li key={attachment.id}>
      <div><a href={attachment.url} target="_blank" rel="noreferrer">{attachment.name}</a>
        <p>{memberName(data, attachment.created_by)} · {dateLabel(attachment.created_at)}</p></div>
      {(manage || (canEdit && attachment.created_by === user)) && <button type="button" disabled={action.busy} onClick={() => {
        if (window.confirm(`Remove the ${attachment.name} link?`)) save(`${taskPath}/attachments/${attachment.id}`, 'DELETE', 'Link removed');
      }}>Remove link</button>}
    </li>)}</ul>
    {canEdit && <details className="ws-spaced"><summary>Attach a link</summary>
      <form className="ws-form" onSubmit={(event) => {
        event.preventDefault();
        const element = event.currentTarget;
        save(`${taskPath}/attachments`, 'POST', 'Link attached', Object.fromEntries(new FormData(element)), () => element.reset());
      }}>
        <div className="ws-fields"><label>Link name<input name="name" maxLength={200} required /></label>
          <label>URL<input name="url" type="url" maxLength={2000} required placeholder="https://" /></label></div>
        <button disabled={action.busy}>Attach link</button>
      </form>
    </details>}
    <h3>Task activity</h3><AuditList entries={activity} data={data} empty="No recent task activity recorded." />
    <Feedback {...action} />
  </section>;
}
