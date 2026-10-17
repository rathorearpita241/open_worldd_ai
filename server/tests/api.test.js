import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { createMongoStore } from '../src/store/mongoStore.js';

const config = { jwtSecret: 'test-secret-test-secret-test-secret-1234', jwtExpiresIn: '1h', clientOrigin: 'http://localhost:5173' };
const PASSWORD = 'correct-horse-battery';

// The memory backend always runs. The Mongo backend runs only when MONGODB_TEST_URI is set,
// e.g. MONGODB_TEST_URI=mongodb://localhost:27017 npm test  (a throwaway database is created and dropped).
const backends = [{ name: 'memory', setup: async () => ({ store: createMemoryStore(), teardown: async () => {} }) }];
if (process.env.MONGODB_TEST_URI) {
  backends.push({
    name: 'mongo',
    setup: async () => {
      const conn = await mongoose.createConnection(process.env.MONGODB_TEST_URI, { dbName: `pulseops_test_${Date.now()}` }).asPromise();
      const store = createMongoStore(conn);
      await store.init();
      return { store, teardown: async () => { await conn.dropDatabase(); await conn.close(); } };
    },
  });
}

describe.each(backends)('API ($name store)', ({ setup }) => {
  let store, teardown, app, publish, counter;

  beforeAll(async () => {
    ({ store, teardown } = await setup());
  });
  afterAll(async () => teardown());

  beforeEach(() => {
    publish = vi.fn();
    app = createApp({ store, config, publish, bcryptRounds: 4, authRateLimit: 10000 });
  });

  // ---- helpers
  counter = 0;
  async function makeUser(role = 'developer') {
    counter += 1;
    const email = `user${counter}-${Date.now()}@example.com`;
    const res = await request(app).post('/api/auth/register').send({ email, name: `User ${counter}`, password: PASSWORD });
    expect(res.status).toBe(201);
    if (role !== 'developer') await store.updateUserRole(res.body.user.id, role);
    return { id: res.body.user.id, email, token: res.body.token };
  }
  const as = (u) => ({ Authorization: `Bearer ${u.token}` });
  async function makeIncident(u, over = {}) {
    const res = await request(app).post('/api/incidents').set(as(u)).send({ title: 'Login fails', component: 'authentication', severity: 'high', ...over });
    expect(res.status).toBe(201);
    return res.body.incident;
  }
  const patch = (u, id, body) => request(app).patch(`/api/incidents/${id}`).set(as(u)).send(body);

  describe('auth', () => {
    it('registers, rejects duplicates, and never grants a role from the payload', async () => {
      const email = `dup-${Date.now()}@example.com`;
      const ok = await request(app).post('/api/auth/register').send({ email, name: 'A', password: PASSWORD });
      expect(ok.status).toBe(201);
      expect(ok.body.user.role).toBe('developer');
      expect(ok.body.user.passwordHash).toBeUndefined();

      const dup = await request(app).post('/api/auth/register').send({ email, name: 'A', password: PASSWORD });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('EMAIL_TAKEN');

      const sneaky = await request(app).post('/api/auth/register').send({ email: `s-${email}`, name: 'S', password: PASSWORD, role: 'admin' });
      expect(sneaky.status).toBe(400);
    });

    it('rejects weak passwords and bad emails', async () => {
      expect((await request(app).post('/api/auth/register').send({ email: 'x@example.com', name: 'A', password: 'short' })).status).toBe(400);
      expect((await request(app).post('/api/auth/register').send({ email: 'nope', name: 'A', password: PASSWORD })).status).toBe(400);
    });

    it('logs in with correct credentials only', async () => {
      const u = await makeUser();
      const good = await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
      expect(good.status).toBe(200);
      expect(good.body.token).toBeTruthy();
      const bad = await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password-1' });
      const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: PASSWORD });
      expect(bad.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(bad.body.error.message).toBe(unknown.body.error.message);
    });

    it('requires a valid token', async () => {
      expect((await request(app).get('/api/incidents')).status).toBe(401);
      expect((await request(app).get('/api/incidents').set({ Authorization: 'Bearer garbage' })).status).toBe(401);
      expect((await request(app).get('/api/auth/me').set({ Authorization: 'Basic abc' })).status).toBe(401);
    });

    it('only admins can change roles; leads can list users', async () => {
      const dev = await makeUser();
      const lead = await makeUser('lead');
      const admin = await makeUser('admin');
      expect((await request(app).get('/api/users').set(as(dev))).status).toBe(403);
      expect((await request(app).get('/api/users').set(as(lead))).status).toBe(200);
      expect((await request(app).patch(`/api/users/${dev.id}/role`).set(as(lead)).send({ role: 'admin' })).status).toBe(403);
      const res = await request(app).patch(`/api/users/${dev.id}/role`).set(as(admin)).send({ role: 'lead' });
      expect(res.status).toBe(200);
      expect(res.body.user.role).toBe('lead');
      expect((await request(app).patch(`/api/users/${dev.id}/role`).set(as(admin)).send({ role: 'root' })).status).toBe(400);
    });

    it('uses the role currently in the store, not the one in the token', async () => {
      const u = await makeUser('lead');
      await store.updateUserRole(u.id, 'developer');
      expect((await request(app).get('/api/users').set(as(u))).status).toBe(403);
    });
  });

  describe('create + validation', () => {
    it('creates an open incident with an audit event and publishes it', async () => {
      const u = await makeUser();
      const inc = await makeIncident(u, { labels: ['regression'] });
      expect(inc).toMatchObject({ status: 'open', closed_at: null, reopen_count: 0, reporter_id: u.id, assignee_id: null, labels: ['regression'] });
      expect(inc.issue_id).toMatch(/^INC-\d{6}$/);
      expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'incident.created' }));
      const detail = await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(u));
      expect(detail.body.activity.map((e) => e.type)).toEqual(['created']);
    });

    it.each([
      ['missing title', { title: undefined }],
      ['blank title', { title: '   ' }],
      ['bad severity', { severity: 'urgent' }],
      ['unknown field', { status: 'closed' }],
      ['too many labels', { labels: Array.from({ length: 11 }, (_, i) => `l${i}`) }],
      ['title not a string', { title: { $ne: 1 } }],
    ])('rejects %s', async (_n, over) => {
      const u = await makeUser();
      const res = await request(app).post('/api/incidents').set(as(u)).send({ title: 'T', component: 'c', severity: 'low', ...over });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.stack).toBeUndefined();
    });

    it('rejects malformed JSON with a consistent error', async () => {
      const u = await makeUser();
      const res = await request(app).post('/api/incidents').set(as(u)).set('Content-Type', 'application/json').send('{bad');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_JSON');
    });

    it('only leads/admins may assign at creation, and the assignee must exist', async () => {
      const dev = await makeUser();
      const lead = await makeUser('lead');
      const body = { title: 'T', component: 'c', severity: 'low', assignee_id: dev.id };
      expect((await request(app).post('/api/incidents').set(as(dev)).send(body)).status).toBe(403);
      const ok = await request(app).post('/api/incidents').set(as(lead)).send(body);
      expect(ok.status).toBe(201);
      expect(ok.body.incident.assignee_id).toBe(dev.id);
      expect((await request(app).post('/api/incidents').set(as(lead)).send({ ...body, assignee_id: 'does-not-exist' })).status).toBe(400);
    });
  });

  describe('read, list, filter', () => {
    it('404s for unknown ids and 400s for malformed ids', async () => {
      const u = await makeUser();
      expect((await request(app).get('/api/incidents/INC-999999').set(as(u))).status).toBe(404);
      expect((await request(app).get('/api/incidents/not-an-id').set(as(u))).status).toBe(400);
    });

    it('filters, searches (literally), sorts newest first and paginates', async () => {
      const u = await makeUser();
      const tag = `zz${Date.now()}`;
      await makeIncident(u, { title: `${tag} a (paren)`, component: `${tag}-api`, severity: 'low' });
      await makeIncident(u, { title: `${tag} b`, component: `${tag}-api`, severity: 'high' });
      await makeIncident(u, { title: `${tag} c`, component: `${tag}-db`, severity: 'high' });

      const byComp = await request(app).get('/api/incidents').query({ component: `${tag}-api` }).set(as(u));
      expect(byComp.body.total).toBe(2);
      const both = await request(app).get('/api/incidents').query({ component: `${tag}-api`, severity: 'high' }).set(as(u));
      expect(both.body.items.map((i) => i.title)).toEqual([`${tag} b`]);

      const search = await request(app).get('/api/incidents').query({ q: `${tag} a (paren)` }).set(as(u));
      expect(search.body.total).toBe(1);
      const regexLike = await request(app).get('/api/incidents').query({ q: '.*' }).set(as(u));
      expect(regexLike.status).toBe(200);
      expect(regexLike.body.total).toBe(0);

      const page1 = await request(app).get('/api/incidents').query({ q: tag, page_size: 2, page: 1 }).set(as(u));
      const page2 = await request(app).get('/api/incidents').query({ q: tag, page_size: 2, page: 2 }).set(as(u));
      expect(page1.body.total).toBe(3);
      expect(page1.body.items).toHaveLength(2);
      expect(page2.body.items).toHaveLength(1);
      expect(page1.body.items[0].title).toBe(`${tag} c`);
    });

    it('rejects bad query params, including operator-injection attempts', async () => {
      const u = await makeUser();
      for (const q of ['status=bogus', 'page=0', 'page_size=1000', 'status[$ne]=open', 'component[$regex]=.*', 'created_from=yesterday', 'unknown=1']) {
        const res = await request(app).get(`/api/incidents?${q}`).set(as(u));
        expect(res.status, q).toBe(400);
      }
    });
  });

  describe('edit, assign and permissions', () => {
    it('lets the reporter edit fields but not strangers', async () => {
      const reporter = await makeUser();
      const stranger = await makeUser();
      const inc = await makeIncident(reporter);
      const ok = await patch(reporter, inc.issue_id, { severity: 'critical', title: 'Better title' });
      expect(ok.status).toBe(200);
      expect(ok.body.incident).toMatchObject({ severity: 'critical', title: 'Better title', version: 2 });
      expect((await patch(stranger, inc.issue_id, { severity: 'low' })).status).toBe(403);
    });

    it('records field-level audit changes in the timeline', async () => {
      const u = await makeUser();
      const inc = await makeIncident(u);
      await patch(u, inc.issue_id, { severity: 'low' });
      const detail = await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(u));
      const ev = detail.body.activity.at(-1);
      expect(ev).toMatchObject({ type: 'updated', actor_id: u.id });
      expect(ev.changes).toEqual([{ field: 'severity', from: 'high', to: 'low' }]);
    });

    it('only leads/admins can assign; assignee must exist; unassign works', async () => {
      const dev = await makeUser();
      const lead = await makeUser('lead');
      const inc = await makeIncident(dev);
      expect((await patch(dev, inc.issue_id, { assignee_id: dev.id })).status).toBe(403);
      expect((await patch(lead, inc.issue_id, { assignee_id: 'ghost' })).status).toBe(400);
      const ok = await patch(lead, inc.issue_id, { assignee_id: dev.id });
      expect(ok.body.incident.assignee_id).toBe(dev.id);
      const detail = await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(lead));
      expect(detail.body.activity.at(-1).type).toBe('assigned');
      const un = await patch(lead, inc.issue_id, { assignee_id: null });
      expect(un.body.incident.assignee_id).toBeNull();
    });

    it('rejects empty patches and unknown fields (cannot set closed_at or reopen_count directly)', async () => {
      const u = await makeUser();
      const inc = await makeIncident(u);
      expect((await patch(u, inc.issue_id, {})).status).toBe(400);
      expect((await patch(u, inc.issue_id, { closed_at: '2026-01-01T00:00:00Z' })).status).toBe(400);
      expect((await patch(u, inc.issue_id, { reopen_count: 0 })).status).toBe(400);
    });

    it('is a no-op (no version bump, no event, no broadcast) when nothing changes', async () => {
      const u = await makeUser();
      const inc = await makeIncident(u);
      publish.mockClear();
      const res = await patch(u, inc.issue_id, { severity: inc.severity });
      expect(res.status).toBe(200);
      expect(res.body.incident.version).toBe(1);
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('status lifecycle', () => {
    async function resolved() {
      const lead = await makeUser('lead');
      const assignee = await makeUser();
      const reporter = await makeUser();
      const inc = await makeIncident(reporter);
      await patch(lead, inc.issue_id, { assignee_id: assignee.id });
      await patch(assignee, inc.issue_id, { status: 'in_progress' });
      const res = await patch(assignee, inc.issue_id, { status: 'resolved', resolution: 'Rolled back bad deploy' });
      expect(res.status).toBe(200);
      return { lead, assignee, reporter, inc: res.body.incident };
    }

    it('resolving requires a resolution and sets closed_at', async () => {
      const lead = await makeUser('lead');
      const inc = await makeIncident(lead);
      const missing = await patch(lead, inc.issue_id, { status: 'resolved' });
      expect(missing.status).toBe(400);
      const ok = await patch(lead, inc.issue_id, { status: 'resolved', resolution: 'Fixed config' });
      expect(ok.body.incident).toMatchObject({ status: 'resolved', resolution: 'Fixed config' });
      expect(new Date(ok.body.incident.closed_at).getTime()).toBeGreaterThanOrEqual(new Date(inc.created_at).getTime());
    });

    it('rejects resolution text without resolving, invalid transitions and repeated status', async () => {
      const lead = await makeUser('lead');
      const inc = await makeIncident(lead);
      expect((await patch(lead, inc.issue_id, { status: 'in_progress', resolution: 'x' })).status).toBe(400);
      const skip = await patch(lead, inc.issue_id, { status: 'closed' });
      expect(skip.status).toBe(409);
      expect(skip.body.error.code).toBe('INVALID_TRANSITION');
      expect((await patch(lead, inc.issue_id, { status: 'open' })).status).toBe(409);
    });

    it('prevents unrelated developers from changing status', async () => {
      const stranger = await makeUser();
      const owner = await makeUser('lead');
      const inc = await makeIncident(owner);
      expect((await patch(stranger, inc.issue_id, { status: 'in_progress' })).status).toBe(403);
    });

    it('assignee can resolve but only a lead/admin can close', async () => {
      const { lead, assignee, inc } = await resolved();
      expect((await patch(assignee, inc.issue_id, { status: 'closed' })).status).toBe(403);
      const closed = await patch(lead, inc.issue_id, { status: 'closed' });
      expect(closed.status).toBe(200);
      expect(closed.body.incident.closed_at).toBe(inc.closed_at); // resolution time is preserved
    });

    it('reopening bumps reopen_count, clears closed_at, and may be done by the reporter', async () => {
      const { reporter, inc } = await resolved();
      const res = await patch(reporter, inc.issue_id, { status: 'open' });
      expect(res.status).toBe(200);
      expect(res.body.incident).toMatchObject({ status: 'open', reopen_count: 1, closed_at: null, resolution: null });
      const detail = await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(reporter));
      expect(detail.body.activity.at(-1).type).toBe('reopened');
      expect(detail.body.activity.at(-1).changes.map((c) => c.field).sort()).toEqual(['closed_at', 'reopen_count', 'resolution', 'status']);
    });

    it('does not let the reporter do non-reopen status changes', async () => {
      const { reporter, lead, inc } = await resolved();
      expect((await patch(reporter, inc.issue_id, { status: 'closed' })).status).toBe(403);
      await patch(lead, inc.issue_id, { status: 'open' });
      expect((await patch(reporter, inc.issue_id, { status: 'in_progress' })).status).toBe(403);
    });

    it('keeps data consistent with the analytics schema: closed status <=> closed_at set', async () => {
      const { lead, inc } = await resolved();
      const { status, closed_at } = (await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(lead))).body.incident;
      expect(['resolved', 'closed']).toContain(status);
      expect(closed_at).not.toBeNull();
      const re = (await patch(lead, inc.issue_id, { status: 'in_progress' })).body.incident;
      expect(re.closed_at).toBeNull();
    });

    it('returns 409 when the incident was modified concurrently', async () => {
      const lead = await makeUser('lead');
      const inc = await makeIncident(lead);
      const realUpdate = store.updateIncident.bind(store);
      const spy = vi.spyOn(store, 'updateIncident').mockImplementationOnce(async (id, p, v) => {
        await realUpdate(id, { title: 'changed by someone else' }, v); // wins the race
        return realUpdate(id, p, v); // our stale write loses
      });
      const res = await patch(lead, inc.issue_id, { severity: 'low' });
      spy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONCURRENT_UPDATE');
    });
  });

  describe('comments', () => {
    it('adds comments to the timeline and broadcasts them', async () => {
      const u = await makeUser();
      const other = await makeUser();
      const inc = await makeIncident(u);
      publish.mockClear();
      const res = await request(app).post(`/api/incidents/${inc.issue_id}/comments`).set(as(other)).send({ body: 'Seeing this too' });
      expect(res.status).toBe(201);
      expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'incident.commented' }));
      const detail = await request(app).get(`/api/incidents/${inc.issue_id}`).set(as(u));
      expect(detail.body.activity.at(-1)).toMatchObject({ type: 'comment', body: 'Seeing this too', actor_id: other.id });
    });

    it('validates comments and missing incidents', async () => {
      const u = await makeUser();
      const inc = await makeIncident(u);
      expect((await request(app).post(`/api/incidents/${inc.issue_id}/comments`).set(as(u)).send({ body: '  ' })).status).toBe(400);
      expect((await request(app).post('/api/incidents/INC-999999/comments').set(as(u)).send({ body: 'hi' })).status).toBe(404);
      expect((await request(app).post(`/api/incidents/${inc.issue_id}/comments`).send({ body: 'hi' })).status).toBe(401);
    });
  });

  it('hides internals on unexpected errors', async () => {
    const u = await makeUser();
    const spy = vi.spyOn(store, 'listIncidents').mockRejectedValueOnce(new Error('secret db detail'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get('/api/incidents').set(as(u));
    spy.mockRestore();
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret db detail');
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });

  it('serves a health check and a JSON 404', async () => {
    expect((await request(app).get('/api/health')).body).toEqual({ status: 'ok' });
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
