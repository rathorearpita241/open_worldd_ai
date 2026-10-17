import jwt from 'jsonwebtoken';
import { io as connectClient } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_SUBSCRIPTIONS } from '../src/realtime.js';
import { createServer } from '../src/server.js';
import { createMemoryStore } from '../src/store/memoryStore.js';

const config = { jwtSecret: 'test-secret-test-secret-test-secret-1234', jwtExpiresIn: '1h', clientOrigin: 'http://localhost:5173' };
const PASSWORD = 'correct-horse-battery';

let store, httpServer, realtime, base;
const sockets = [];

beforeAll(async () => {
  store = createMemoryStore();
  ({ httpServer, realtime } = createServer({ store, config, bcryptRounds: 4, authRateLimit: 10000 }));
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${httpServer.address().port}`;
});

afterEach(() => {
  while (sockets.length) sockets.pop().close();
});

afterAll(async () => {
  await realtime.close();
  await new Promise((resolve) => httpServer.close(resolve));
});

let counter = 0;
async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function makeUser(role = 'developer') {
  counter += 1;
  const res = await api('POST', '/auth/register', { body: { email: `rt${counter}-${Date.now()}@example.com`, name: `RT ${counter}`, password: PASSWORD } });
  if (role !== 'developer') await store.updateUserRole(res.body.user.id, role);
  return { id: res.body.user.id, token: res.body.token };
}

function connect(token, opts = {}) {
  const s = connectClient(base, { auth: token === undefined ? {} : { token }, transports: ['websocket'], reconnection: false, forceNew: true, ...opts });
  sockets.push(s);
  return s;
}

const once = (s, event, ms = 2000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), ms);
    s.once(event, (payload) => {
      clearTimeout(t);
      resolve(payload);
    });
  });

async function expectNone(s, event, ms = 300) {
  const seen = vi.fn();
  s.on(event, seen);
  await new Promise((r) => setTimeout(r, ms));
  s.off(event, seen);
  expect(seen).not.toHaveBeenCalled();
}

async function connected(token) {
  const s = connect(token);
  await once(s, 'hello');
  return s;
}

const subscribe = (s, id) => new Promise((resolve) => s.emit('subscribe', id, resolve));
const createIncident = (token, over = {}) =>
  api('POST', '/incidents', { token, body: { title: 'DB down', description: 'private details', component: 'database', severity: 'high', ...over } });

describe('connection authentication', () => {
  it.each([
    ['no token', undefined],
    ['garbage token', 'not.a.jwt'],
    ['non-string token', 12345],
  ])('refuses %s', async (_n, token) => {
    const s = connect(token);
    const err = await once(s, 'connect_error');
    expect(err.message).toBe('unauthenticated');
    expect(s.connected).toBe(false);
  });

  it('refuses a token signed with the wrong secret', async () => {
    const forged = jwt.sign({ sub: 'someone', role: 'admin' }, 'a-different-secret-a-different-secret-12', { expiresIn: '1h' });
    const err = await once(connect(forged), 'connect_error');
    expect(err.message).toBe('unauthenticated');
  });

  it('refuses a validly signed token for a user that does not exist', async () => {
    const ghost = jwt.sign({ sub: 'ghost-user', role: 'admin' }, config.jwtSecret, { expiresIn: '1h' });
    const err = await once(connect(ghost), 'connect_error');
    expect(err.message).toBe('unauthenticated');
  });

  it('refuses an expired token', async () => {
    const u = await makeUser();
    const expired = jwt.sign({ sub: u.id, role: 'developer' }, config.jwtSecret, { expiresIn: -10 });
    const err = await once(connect(expired), 'connect_error');
    expect(err.message).toBe('unauthenticated');
  });

  it('does not accept a token passed in the URL query string', async () => {
    const u = await makeUser();
    const s = connectClient(`${base}?token=${u.token}`, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(s);
    expect((await once(s, 'connect_error')).message).toBe('unauthenticated');
  });

  it('accepts a valid token and says hello', async () => {
    const u = await makeUser();
    const s = connect(u.token);
    const hello = await once(s, 'hello');
    expect(hello.user_id).toBe(u.id);
    expect(Number.isNaN(Date.parse(hello.server_time))).toBe(false);
  });
});

describe('event scoping', () => {
  it('broadcasts a SUMMARY on the feed that leaks no description', async () => {
    const reporter = await makeUser();
    const watcher = await connected((await makeUser()).token);
    const update = once(watcher, 'feed:update');
    const created = await createIncident(reporter.token);
    const msg = await update;
    expect(msg.type).toBe('incident.created');
    expect(msg.incident.issue_id).toBe(created.body.incident.issue_id);
    expect(msg.incident.title).toBe('DB down');
    expect(msg.incident).not.toHaveProperty('description');
    expect(JSON.stringify(msg)).not.toContain('private details');
    expect(msg.actor_id).toBe(reporter.id);
  });

  it('delivers comment bodies only to clients that subscribed to that incident', async () => {
    const author = await makeUser();
    const inc = (await createIncident(author.token)).body.incident;
    const subscriber = await connected((await makeUser()).token);
    const bystander = await connected((await makeUser()).token);
    expect(await subscribe(subscriber, inc.issue_id)).toEqual({ ok: true });

    const detail = once(subscriber, 'incident:event');
    const feedForBystander = once(bystander, 'feed:update');
    const bystanderDetail = vi.fn();
    bystander.on('incident:event', bystanderDetail);

    await api('POST', `/incidents/${inc.issue_id}/comments`, { token: author.token, body: { body: 'secret comment text' } });

    const d = await detail;
    expect(d.type).toBe('incident.commented');
    expect(d.event.body).toBe('secret comment text');

    const f = await feedForBystander;
    expect(f.type).toBe('incident.commented');
    expect(JSON.stringify(f)).not.toContain('secret comment text');

    await new Promise((r) => setTimeout(r, 200));
    expect(bystanderDetail).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe', async () => {
    const u = await makeUser();
    const inc = (await createIncident(u.token)).body.incident;
    const s = await connected(u.token);
    await subscribe(s, inc.issue_id);
    expect(await new Promise((r) => s.emit('unsubscribe', inc.issue_id, r))).toEqual({ ok: true });
    await api('POST', `/incidents/${inc.issue_id}/comments`, { token: u.token, body: { body: 'hi' } });
    await expectNone(s, 'incident:event');
  });

  it('streams status changes and audit details to subscribers', async () => {
    const lead = await makeUser('lead');
    const inc = (await createIncident(lead.token)).body.incident;
    const s = await connected(lead.token);
    await subscribe(s, inc.issue_id);
    const evt = once(s, 'incident:event');
    await api('PATCH', `/incidents/${inc.issue_id}`, { token: lead.token, body: { status: 'in_progress' } });
    const msg = await evt;
    expect(msg.type).toBe('incident.status_changed');
    expect(msg.event.changes).toEqual([{ field: 'status', from: 'open', to: 'in_progress' }]);
    expect(msg.incident.status).toBe('in_progress');
  });

  it('notifies only the new assignee (not the actor or others) on assignment', async () => {
    const lead = await makeUser('lead');
    const assignee = await makeUser();
    const other = await makeUser();
    const inc = (await createIncident(lead.token)).body.incident;

    const sa = await connected(assignee.token);
    const sl = await connected(lead.token);
    const so = await connected(other.token);
    const got = once(sa, 'notification');
    await api('PATCH', `/incidents/${inc.issue_id}`, { token: lead.token, body: { assignee_id: assignee.id } });
    expect(await got).toMatchObject({ type: 'assigned', issue_id: inc.issue_id });
    await expectNone(sl, 'notification');
    await expectNone(so, 'notification');
  });

  it('notifies the assignee when an incident is created already assigned', async () => {
    const lead = await makeUser('lead');
    const assignee = await makeUser();
    const sa = await connected(assignee.token);
    const got = once(sa, 'notification');
    await createIncident(lead.token, { assignee_id: assignee.id });
    expect((await got).type).toBe('assigned');
  });

  it('does not broadcast no-op patches', async () => {
    const u = await makeUser();
    const inc = (await createIncident(u.token)).body.incident;
    const s = await connected(u.token);
    await api('PATCH', `/incidents/${inc.issue_id}`, { token: u.token, body: { severity: inc.severity } });
    await expectNone(s, 'feed:update');
  });

  it('does not broadcast writes that were rejected', async () => {
    const stranger = await makeUser();
    const owner = await makeUser();
    const inc = (await createIncident(owner.token)).body.incident;
    const s = await connected(owner.token);
    const res = await api('PATCH', `/incidents/${inc.issue_id}`, { token: stranger.token, body: { severity: 'low' } });
    expect(res.status).toBe(403);
    await expectNone(s, 'feed:update');
  });
});

describe('subscribe validation', () => {
  it('rejects malformed ids, unknown incidents and non-strings', async () => {
    const s = await connected((await makeUser()).token);
    expect(await subscribe(s, 'not-an-id')).toEqual({ ok: false, error: 'INVALID_ID' });
    expect(await subscribe(s, { $ne: 1 })).toEqual({ ok: false, error: 'INVALID_ID' });
    expect(await subscribe(s, 'INC-999999')).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('caps subscriptions per connection', async () => {
    const u = await makeUser();
    const s = await connected(u.token);
    const ids = [];
    for (let i = 0; i < MAX_SUBSCRIPTIONS + 1; i += 1) ids.push((await createIncident(u.token)).body.incident.issue_id);
    for (const id of ids.slice(0, MAX_SUBSCRIPTIONS)) expect((await subscribe(s, id)).ok).toBe(true);
    expect(await subscribe(s, ids[MAX_SUBSCRIPTIONS])).toEqual({ ok: false, error: 'TOO_MANY_SUBSCRIPTIONS' });
  }, 20000);

  it('tolerates events sent without an ack callback', async () => {
    const s = await connected((await makeUser()).token);
    s.emit('subscribe', 'INC-000001');
    s.emit('unsubscribe', 'INC-000001');
    await expectNone(s, 'error', 150);
    expect(s.connected).toBe(true);
  });
});

describe('token expiry and reconnection', () => {
  it('disconnects the client when its token expires', async () => {
    const u = await makeUser();
    const shortLived = jwt.sign({ sub: u.id, role: 'developer' }, config.jwtSecret, { expiresIn: 1 });
    const s = await connected(shortLived);
    const expired = once(s, 'auth:expired', 3000);
    const gone = once(s, 'disconnect', 3000);
    await expired;
    expect(await gone).toBe('io server disconnect');
  }, 8000);

  it('after a drop, a client reconnects, is told hello, and resyncs from REST (missed events are not replayed)', async () => {
    const u = await makeUser();
    const s1 = await connected(u.token);
    s1.close();
    await new Promise((r) => setTimeout(r, 50));

    const missed = (await createIncident(u.token, { title: 'created while offline' })).body.incident;

    const s2 = connect(u.token);
    const seen = vi.fn();
    s2.on('feed:update', seen);
    await once(s2, 'hello');
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).not.toHaveBeenCalled();

    const list = await api('GET', '/incidents?q=created%20while%20offline', { token: u.token });
    expect(list.body.items.map((i) => i.issue_id)).toContain(missed.issue_id);

    const live = once(s2, 'feed:update');
    await createIncident(u.token, { title: 'after reconnect' });
    expect((await live).incident.title).toBe('after reconnect');
  });

  it('a reconnect with a now-expired token is refused', async () => {
    const u = await makeUser();
    const almost = jwt.sign({ sub: u.id, role: 'developer' }, config.jwtSecret, { expiresIn: 1 });
    const s1 = await connected(almost);
    await once(s1, 'disconnect', 3000);
    const err = await once(connect(almost), 'connect_error');
    expect(err.message).toBe('unauthenticated');
  }, 8000);
});

describe('resilience', () => {
  it('a failing broadcast never fails the REST write', async () => {
    const u = await makeUser();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(realtime.io, 'to').mockImplementationOnce(() => {
      throw new Error('socket layer down');
    });
    const res = await createIncident(u.token);
    spy.mockRestore();
    quiet.mockRestore();
    expect(res.status).toBe(201);
    const check = await api('GET', `/incidents/${res.body.incident.issue_id}`, { token: u.token });
    expect(check.status).toBe(200);
  });
});
