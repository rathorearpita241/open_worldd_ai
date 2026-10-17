import { Router } from 'express';
import { authenticate, isLeadOrAdmin } from '../auth.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { canTransition, isReopen, transitionPatch } from '../stateMachine.js';
import { commentSchema, createIncidentSchema, issueIdParam, listQuerySchema, parse, patchIncidentSchema } from '../validation.js';

const EDITABLE_FIELDS = ['title', 'description', 'component', 'severity', 'labels'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const asIso = (v) => (v instanceof Date ? v.toISOString() : v);

export function incidentRoutes({ store, config, publish = () => {}, now = () => new Date() }) {
  const router = Router();
  router.use(authenticate({ store, config }));

  async function requireActiveAssignee(id) {
    const u = await store.findUserById(id);
    if (!u || u.active === false) throw badRequest('Validation failed', [{ path: 'assignee_id', message: 'unknown or inactive user' }]);
  }

  async function load(req) {
    const id = parse(issueIdParam, req.params.id);
    const incident = await store.getIncident(id);
    if (!incident) throw notFound('Incident not found');
    return incident;
  }

  router.post('/', async (req, res) => {
    const body = parse(createIncidentSchema, req.body);
    if (body.assignee_id !== undefined) {
      if (!isLeadOrAdmin(req.user)) throw forbidden('Only leads and admins can assign incidents');
      await requireActiveAssignee(body.assignee_id);
    }
    const at = now();
    const n = await store.nextIssueNumber();
    const incident = await store.createIncident({
      issue_id: `INC-${String(n).padStart(6, '0')}`,
      title: body.title,
      description: body.description,
      component: body.component,
      severity: body.severity,
      status: 'open',
      created_at: at,
      updated_at: at,
      closed_at: null,
      reopen_count: 0,
      labels: body.labels,
      assignee_id: body.assignee_id ?? null,
      reporter_id: req.user.id,
      resolution: null,
    });
    const event = { issue_id: incident.issue_id, actor_id: req.user.id, type: 'created', changes: [], at };
    await store.addEvent(event);
    publish({ type: 'incident.created', incident, event });
    res.status(201).json({ incident });
  });

  router.get('/', async (req, res) => {
    const q = parse(listQuerySchema, req.query);
    const filters = { ...q, page: q.page ?? 1, page_size: q.page_size ?? 20 };
    const { items, total } = await store.listIncidents(filters);
    res.json({ items, total, page: filters.page, page_size: filters.page_size });
  });

  router.get('/:id', async (req, res) => {
    const incident = await load(req);
    res.json({ incident, activity: await store.listEvents(incident.issue_id) });
  });

  router.patch('/:id', async (req, res) => {
    const body = parse(patchIncidentSchema, req.body);
    const current = await load(req);
    const user = req.user;
    const privileged = isLeadOrAdmin(user);
    const isAssignee = current.assignee_id === user.id;
    const isReporter = current.reporter_id === user.id;
    const at = now();

    const patch = {};

    // Field edits: reporter, assignee, lead or admin.
    const editing = EDITABLE_FIELDS.filter((f) => body[f] !== undefined && !same(body[f], current[f]));
    if (editing.length) {
      if (!(privileged || isAssignee || isReporter)) throw forbidden('Only the reporter, assignee, leads and admins can edit this incident');
      for (const f of editing) patch[f] = body[f];
    }

    // Assignment: leads and admins only.
    if (body.assignee_id !== undefined && !same(body.assignee_id, current.assignee_id)) {
      if (!privileged) throw forbidden('Only leads and admins can assign incidents');
      if (body.assignee_id !== null) await requireActiveAssignee(body.assignee_id);
      patch.assignee_id = body.assignee_id;
    }

    // Status transition.
    if (body.resolution !== undefined && body.status !== 'resolved') {
      throw badRequest('Validation failed', [{ path: 'resolution', message: 'only allowed when setting status to "resolved"' }]);
    }
    let type = null;
    if (body.status !== undefined) {
      const to = body.status;
      if (!canTransition(current.status, to)) {
        throw conflict(`Cannot change status from "${current.status}" to "${to}"`, 'INVALID_TRANSITION');
      }
      const reopen = isReopen(current.status, to);
      const allowed = privileged || (isAssignee && to !== 'closed') || (reopen && isReporter);
      if (!allowed) throw forbidden('You cannot make this status change');
      if (to === 'resolved' && !body.resolution) {
        throw badRequest('Validation failed', [{ path: 'resolution', message: 'required when resolving an incident' }]);
      }
      Object.assign(patch, transitionPatch(current, to, { resolution: body.resolution, now: at }));
      type = reopen ? 'reopened' : 'status_changed';
    }

    // Nothing actually changed: no version bump, no audit event, no broadcast.
    if (Object.keys(patch).length === 0) return res.json({ incident: current });

    if (!type) type = Object.keys(patch).every((k) => k === 'assignee_id') ? 'assigned' : 'updated';
    patch.updated_at = at;

    const changes = Object.keys(patch)
      .filter((k) => k !== 'updated_at')
      .map((field) => ({ field, from: asIso(current[field] ?? null), to: asIso(patch[field] ?? null) }));

    const updated = await store.updateIncident(current.issue_id, patch, current.version);
    if (!updated) throw conflict('Incident was modified by someone else; reload and retry', 'CONCURRENT_UPDATE');

    const event = { issue_id: current.issue_id, actor_id: user.id, type, changes, at };
    await store.addEvent(event);
    publish({ type: `incident.${type}`, incident: updated, event });
    res.json({ incident: updated });
  });

  router.post('/:id/comments', async (req, res) => {
    const { body } = parse(commentSchema, req.body);
    const incident = await load(req);
    const event = { issue_id: incident.issue_id, actor_id: req.user.id, type: 'comment', body, changes: [], at: now() };
    await store.addEvent(event);
    publish({ type: 'incident.commented', incident, event });
    res.status(201).json({ comment: event });
  });

  return router;
}
