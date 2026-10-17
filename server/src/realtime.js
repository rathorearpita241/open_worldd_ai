// Authenticated, scoped real-time updates over Socket.IO.
//
// Security model
// - The JWT is read from the handshake `auth.token` (never the URL, which ends up in logs),
//   verified, and the user is re-loaded from the store. Bad/expired tokens are refused.
// - Connections are closed when their token expires.
// - Rooms limit what each client receives:
//     feed            every authenticated client; SUMMARY events only (no description,
//                     comment bodies or audit details)
//     incident:<id>   clients that explicitly subscribe; full incident + audit event
//     user:<id>       personal notifications (e.g. "assigned to you")
// - Every authenticated user may read every incident through the REST API, so
//   these rooms expose nothing REST would not. If per-team visibility is added,
//   `canSubscribe` and the feed room are the two places to change.
//
// Delivery is best-effort: a client that was offline misses events. On every
// (re)connect it receives `hello`; it should then re-fetch current state via REST.

import { Server } from 'socket.io';
import { verifyToken } from './auth.js';
import { issueIdParam } from './validation.js';

export const MAX_SUBSCRIPTIONS = 50;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export const FEED_FIELDS = ['issue_id', 'title', 'component', 'severity', 'status', 'assignee_id', 'reporter_id', 'reopen_count', 'updated_at', 'version'];
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

export function createRealtime({ httpServer, store, config, now = () => Date.now() }) {
  const io = new Server(httpServer, {
    cors: { origin: config.clientOrigin },
    maxHttpBufferSize: 10_000,
    serveClient: false,
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) return next(new Error('unauthenticated'));
      let payload;
      try {
        payload = verifyToken(token, config.jwtSecret);
      } catch {
        return next(new Error('unauthenticated'));
      }
      const user = await store.findUserById(payload.sub);
      if (!user || user.active === false) return next(new Error('unauthenticated'));
      socket.data.user = { id: user.id, role: user.role };
      socket.data.exp = payload.exp;
      next();
    } catch {
      next(new Error('unauthenticated'));
    }
  });

  io.on('connection', (socket) => {
    const { user, exp } = socket.data;
    socket.join(['feed', `user:${user.id}`]);

    // Close the connection when the token expires so a stale token cannot stay subscribed.
    const ttl = Math.min(Math.max(exp * 1000 - now(), 0), MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      socket.emit('auth:expired');
      socket.disconnect(true);
    }, ttl);
    socket.on('disconnect', () => clearTimeout(timer));

    socket.emit('hello', { server_time: new Date(now()).toISOString(), user_id: user.id });

    const respond = (ack, body) => typeof ack === 'function' && ack(body);

    socket.on('subscribe', async (issueId, ack) => {
      try {
        const id = issueIdParam.safeParse(issueId);
        if (!id.success) return respond(ack, { ok: false, error: 'INVALID_ID' });
        const subs = [...socket.rooms].filter((r) => r.startsWith('incident:')).length;
        if (subs >= MAX_SUBSCRIPTIONS) return respond(ack, { ok: false, error: 'TOO_MANY_SUBSCRIPTIONS' });
        if (!(await store.getIncident(id.data))) return respond(ack, { ok: false, error: 'NOT_FOUND' });
        socket.join(`incident:${id.data}`);
        respond(ack, { ok: true });
      } catch {
        respond(ack, { ok: false, error: 'INTERNAL_ERROR' });
      }
    });

    socket.on('unsubscribe', (issueId, ack) => {
      const id = issueIdParam.safeParse(issueId);
      if (id.success) socket.leave(`incident:${id.data}`);
      respond(ack, { ok: id.success });
    });
  });

  /** Called by the API after a successful write. Never throws into the request path. */
  function publish({ type, incident, event }) {
    try {
      io.to('feed').emit('feed:update', {
        type,
        incident: pick(incident, FEED_FIELDS),
        actor_id: event.actor_id,
        at: event.at,
      });
      io.to(`incident:${incident.issue_id}`).emit('incident:event', { type, incident, event });

      const newAssignee =
        type === 'incident.created' ? incident.assignee_id : event.changes?.find((c) => c.field === 'assignee_id')?.to;
      if (newAssignee && newAssignee !== event.actor_id) {
        io.to(`user:${newAssignee}`).emit('notification', {
          type: 'assigned',
          issue_id: incident.issue_id,
          title: incident.title,
          at: event.at,
        });
      }
    } catch (err) {
      console.error('Realtime publish failed:', err?.message);
    }
  }

  async function close() {
    await io.close();
  }

  return { io, publish, close };
}
