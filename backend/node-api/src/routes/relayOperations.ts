import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { createUserClient } from '../db/supabase.js';

const router = Router({ mergeParams: true });
const uuid = z.string().uuid();
const day = z.string().date().nullable().optional();
const entry = z.object({ name: z.string().trim().min(1).max(120), description: z.string().max(2000).optional() });
const department = entry.extend({ head_id: uuid.nullable().optional() }).strict();
const team = entry.extend({ department_id: uuid }).strict();
const member = z.object({
  relay_role: z.enum(['owner', 'admin', 'department_head', 'project_manager', 'team_member']).optional(),
  department_id: uuid.nullable().optional(),
  team_id: uuid.nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  availability: z.enum(['available', 'limited', 'unavailable']).optional(),
  weekly_capacity_hours: z.number().min(0).max(168).nullable().optional(),
}).strict();
const project = z.object({
  department_id: uuid.nullable().optional(),
  manager_id: uuid.nullable().optional(),
  starts_on: day,
  ends_on: day,
  member_ids: z.array(uuid).max(150).optional(),
}).strict();
const milestone = z.object({ title: z.string().trim().min(1).max(160), due_on: day, completed: z.boolean().optional() }).strict();
const task = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  description: z.string().max(3000).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  department_id: uuid.nullable().optional(),
  estimated_hours: z.number().min(0).max(1000).nullable().optional(),
  verified: z.boolean().optional(),
  dependencies: z.array(uuid).max(30).optional(),
}).strict();
const attachment = z.object({
  name: z.string().trim().min(1).max(200),
  url: z.string().max(2000).url().regex(/^https?:\/\//, 'Use an HTTP or HTTPS URL'),
}).strict();

const workspace = (req: Request) => uuid.parse(req.params.org);
const id = (req: Request) => uuid.parse(req.params.id);

function rpc(operation: string, args: (req: Request) => Record<string, unknown> = () => ({}), status = 200) {
  return async (req: Request, res: Response) => {
    if (!req.accessToken) {
      res.status(401).json({ data: null, error: 'Sign in to access this organization.', status: 401 });
      return;
    }
    if (!process.env.SUPABASE_ANON_KEY) {
      res.status(503).json({ data: null, error: 'Workspace access requires SUPABASE_ANON_KEY on the Node API.', status: 503 });
      return;
    }
    try {
      const client = createUserClient(req.accessToken);
      const { data, error } = await client.rpc(operation, { workspace: workspace(req), ...args(req) });
      if (error) {
        const code = error.code;
        const response = code === '42501' ? { status: 403, error: 'You do not have permission for this organization action.' }
          : code === 'P0002' ? { status: 404, error: 'This organization item is unavailable.' }
          : code === '23505' ? { status: 409, error: 'An organization item already uses those details.' }
          : code === '23503' ? { status: 400, error: 'Select related items from this organization.' }
          : ['23514', '23502', '22003', '22007', '22008', '22P02'].includes(code) ? { status: 400, error: error.message }
          : { status: 500, error: 'Organization operation failed. Check the RelayOps database migration.' };
        if (response.status === 500) console.error('RelayOps database operation failed', operation, code);
        res.status(response.status).json({ data: null, ...response });
        return;
      }
      res.status(status).json({ data, error: null, status });
    } catch (error) {
      if (error instanceof z.ZodError) {
        const message = error.issues.map((issue) => `${issue.path.join(' ')} ${issue.message}`.trim()).join(' · ');
        res.status(400).json({ data: null, error: message, status: 400 });
        return;
      }
      console.error('RelayOps operation failed', operation);
      res.status(500).json({ data: null, error: 'Organization operation failed.', status: 500 });
    }
  };
}

router.get('/', rpc('relay_operations'));
router.post('/departments', rpc('relay_save_department', (req) => ({ department: null, input: department.parse(req.body) }), 201));
router.put('/departments/:id', rpc('relay_save_department', (req) => ({ department: id(req), input: department.parse(req.body) })));
router.delete('/departments/:id', rpc('relay_delete_department', (req) => ({ department: id(req) })));

router.post('/teams', rpc('relay_save_team', (req) => ({ team: null, input: team.parse(req.body) }), 201));
router.put('/teams/:id', rpc('relay_save_team', (req) => ({ team: id(req), input: team.parse(req.body) })));
router.delete('/teams/:id', rpc('relay_delete_team', (req) => ({ team: id(req) })));

router.patch('/members/:id', rpc('relay_update_member', (req) => ({ member: id(req), input: member.parse(req.body) })));
router.patch('/projects/:id', rpc('relay_update_project', (req) => ({ project: id(req), input: project.parse(req.body) })));
router.post('/projects/:id/milestones', rpc('relay_save_milestone', (req) => ({
  project: id(req), milestone: null, input: milestone.parse(req.body),
}), 201));
router.patch('/milestones/:id', rpc('relay_save_milestone', (req) => ({
  project: null, milestone: id(req), input: milestone.partial().parse(req.body),
})));
router.delete('/milestones/:id', rpc('relay_delete_milestone', (req) => ({ milestone: id(req) })));

router.patch('/tasks/:id', rpc('relay_update_task', (req) => ({ task: id(req), input: task.parse(req.body) })));
router.post('/tasks/:id/attachments', rpc('relay_save_task_attachment', (req) => ({ task: id(req), input: attachment.parse(req.body) }), 201));
router.delete('/tasks/:id/attachments/:attachmentId', rpc('relay_delete_task_attachment', (req) => ({
  task: id(req), attachment: uuid.parse(req.params.attachmentId),
})));

export default router;
