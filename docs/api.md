# API reference (Milestone 2)

Base path `/api`. JSON in, JSON out. Authenticated routes need
`Authorization: Bearer <token>`.

**Error format** (all errors): `{ "error": { "code": "...", "message": "...", "details": [...]? } }`.
Stack traces and internal messages are never returned.

| Status | Codes |
|--------|-------|
| 400 | `VALIDATION_ERROR` (with `details: [{path, message}]`), `INVALID_JSON` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `INVALID_TRANSITION`, `CONCURRENT_UPDATE`, `EMAIL_TAKEN` |
| 413 | `PAYLOAD_TOO_LARGE` (limit 100 kb) |
| 429 | `RATE_LIMITED` (auth routes) |

Unknown fields in request bodies and query strings are rejected (400).

## Roles

`developer` (default on registration), `lead`, `admin`. Roles are read from the
database on every request, so changes take effect immediately.

## Auth and users

| Method + path | Who | Notes |
|---|---|---|
| `POST /auth/register` | public | `{email, name, password (10-128 chars)}`. Always creates a `developer`. |
| `POST /auth/login` | public | `{email, password}`. Same 401 message for wrong password and unknown email. |
| `GET /auth/me` | any | Current user. |
| `GET /users` | lead, admin | Active users (for assignee pickers). |
| `PATCH /users/:id/role` | admin | `{role}`. |

The first admin is created with `npm run seed:admin` (see README).

## Incidents

Incident ids look like `INC-000123`. Fields mirror `docs/data_dictionary.md`:
`issue_id, title, description, component, severity, status, created_at, closed_at,
reopen_count, labels, assignee_id, reporter_id, resolution, updated_at, version`.

| Method + path | Who | Behaviour |
|---|---|---|
| `POST /incidents` | any | `{title, component, severity, description?, labels?, assignee_id?}`. Status starts `open`. `assignee_id` requires lead/admin. Returns 201. |
| `GET /incidents` | any | Filters: `status, severity, component, assignee_id, q, created_from, created_to`; paging `page` (default 1), `page_size` (default 20, max 100). Newest first. Returns `{items, total, page, page_size}`. `q` is a literal, case-insensitive substring match on title/description. |
| `GET /incidents/:id` | any | `{incident, activity}` where `activity` is the audit timeline. |
| `PATCH /incidents/:id` | see below | Any of `title, description, component, severity, labels, assignee_id, status, resolution`. |
| `POST /incidents/:id/comments` | any | `{body}`. Returns 201 and adds a `comment` event. |

### PATCH permissions

- Edit `title, description, component, severity, labels`: reporter, assignee, lead, admin.
- Change `assignee_id` (including `null` to unassign): lead, admin.
- Change `status`: assignee (except to `closed`), lead, admin. The reporter may only **reopen**.

### Status lifecycle

```
open <-> in_progress -> resolved -> closed
resolved / closed -> open | in_progress   (reopen)
```

- `open -> closed` directly is rejected (409 `INVALID_TRANSITION`).
- Moving to `resolved` requires `resolution` and sets `closed_at`.
- `resolved -> closed` keeps the original `closed_at`.
- A reopen increments `reopen_count` and clears `closed_at` and `resolution`
  (an unclosed incident has *no* closure time, never a zero duration).
- `closed_at` and `reopen_count` cannot be set directly.
- A patch that changes nothing returns 200 with no new version, event or broadcast.

### Audit events

Every change writes an event `{issue_id, actor_id, type, changes[{field, from, to}], body?, at}`.
Types: `created`, `updated`, `assigned`, `status_changed`, `reopened`, `comment`.

### Concurrency

Updates use optimistic concurrency on `version`. If the incident changes between
read and write the API returns 409 `CONCURRENT_UPDATE`; the client should reload and retry.

## Known limitations

- The incident update and its audit event are two separate writes (no multi-document
  transaction), so a crash between them could leave an update without its event.
- The MongoDB store has not yet been exercised against a live database in this
  repository's CI; see the Milestone 2 section of the main README for how to run that suite.
