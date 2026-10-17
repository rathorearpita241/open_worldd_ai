# Real-time updates (Milestone 3)

Socket.IO runs on the same HTTP server and port as the REST API.

## Connecting

```js
import { io } from 'socket.io-client';
const socket = io('http://localhost:4000', { auth: { token: jwt } });
```

- The JWT (from `POST /api/auth/login`) goes in `auth.token`. It is **not**
  accepted in the URL query string, which would end up in logs.
- Missing, malformed, wrongly signed or expired tokens, and tokens for unknown
  users, fail with a `connect_error` whose message is `unauthenticated`.
- When the token expires the server emits `auth:expired` and closes the
  connection. Log in again and reconnect with the new token.

## Events from the server

| Event | Sent to | Payload |
|-------|---------|---------|
| `hello` | the connecting client | `{server_time, user_id}` |
| `feed:update` | every authenticated client | `{type, incident: <summary>, actor_id, at}` |
| `incident:event` | clients subscribed to that incident | `{type, incident: <full>, event}` |
| `notification` | the newly assigned user (not the actor) | `{type: 'assigned', issue_id, title, at}` |
| `auth:expired` | the expiring client | none |

`type` is one of `incident.created`, `incident.updated`, `incident.assigned`,
`incident.status_changed`, `incident.reopened`, `incident.commented`.

**Summary** = `issue_id, title, component, severity, status, assignee_id,
reporter_id, reopen_count, updated_at, version`. It deliberately omits the
description, resolution, comment text and audit details; those arrive only
through `incident:event` after an explicit subscribe.

## Events from the client

| Event | Argument | Ack |
|-------|----------|-----|
| `subscribe` | incident id (`INC-000123`) | `{ok: true}` or `{ok: false, error}` where error is `INVALID_ID`, `NOT_FOUND`, `TOO_MANY_SUBSCRIPTIONS` (max 50 per connection) or `INTERNAL_ERROR` |
| `unsubscribe` | incident id | `{ok}` |

## Authorization model

Every authenticated user can read every incident through the REST API, so every
authenticated socket may receive the same data. The rooms (`feed`,
`incident:<id>`, `user:<id>`) limit *volume and detail*, not secrecy. If per-team
visibility is added later, change the feed room and the `subscribe` check in
`server/src/realtime.js`.

## Reconnection and missed events

Delivery is best-effort. A client that was offline does **not** receive events it
missed. After every connect or reconnect the server sends `hello`; the client
should then re-fetch current state from the REST API (`GET /api/incidents`,
`GET /api/incidents/:id`) and re-subscribe to any incident rooms (rooms do not
survive a reconnect). Socket.IO's own automatic reconnection handles the transport.

## Failure isolation

Broadcasts happen after the database write succeeds and are wrapped so a
Socket.IO failure can never fail the REST request. Rejected writes and no-op
patches broadcast nothing.

## Known limitations

- Single-process only. Running several server instances needs the Socket.IO
  Redis adapter so rooms span instances.
- No event replay (see above), and no per-socket rate limiting beyond the
  subscription cap and a 10 KB message size limit.
- A user's role is read when the socket connects; a role change does not alter
  an open socket until it reconnects (harmless today, since all roles receive the
  same events).
