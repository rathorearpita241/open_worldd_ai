// In-memory store with the same interface and semantics as mongoStore.js.
// Used by the test suite (no MongoDB binary is needed) and for quick local demos.
// Not for production: data is lost on restart.

import { randomUUID } from 'node:crypto';
import { conflict } from '../errors.js';

const clone = (v) => (v == null ? v : structuredClone(v));

export function createMemoryStore() {
  const users = new Map();
  const incidents = new Map();
  const events = [];
  let seq = 0;

  return {
    async createUser({ email, name, passwordHash, role }) {
      if ([...users.values()].some((u) => u.email === email)) throw conflict('Email already registered', 'EMAIL_TAKEN');
      const user = { id: randomUUID(), email, name, passwordHash, role, active: true, created_at: new Date() };
      users.set(user.id, user);
      return clone(user);
    },
    async findUserByEmail(email) {
      return clone([...users.values()].find((u) => u.email === email) || null);
    },
    async findUserById(id) {
      return clone(users.get(id) || null);
    },
    async listUsers() {
      return [...users.values()].map(clone);
    },
    async updateUserRole(id, role) {
      const u = users.get(id);
      if (!u) return null;
      u.role = role;
      return clone(u);
    },

    async nextIssueNumber() {
      seq += 1;
      return seq;
    },
    async createIncident(doc) {
      incidents.set(doc.issue_id, clone({ ...doc, version: 1 }));
      return clone(incidents.get(doc.issue_id));
    },
    async getIncident(issueId) {
      return clone(incidents.get(issueId) || null);
    },
    /** Optimistic concurrency: returns null if the incident is missing or its version changed. */
    async updateIncident(issueId, patch, expectedVersion) {
      const cur = incidents.get(issueId);
      if (!cur || cur.version !== expectedVersion) return null;
      Object.assign(cur, clone(patch), { version: cur.version + 1 });
      return clone(cur);
    },
    async listIncidents(f) {
      const q = f.q?.toLowerCase();
      let items = [...incidents.values()].filter(
        (i) =>
          (!f.status || i.status === f.status) &&
          (!f.severity || i.severity === f.severity) &&
          (!f.component || i.component === f.component) &&
          (!f.assignee_id || i.assignee_id === f.assignee_id) &&
          (!f.created_from || i.created_at >= new Date(f.created_from)) &&
          (!f.created_to || i.created_at <= new Date(f.created_to)) &&
          (!q || i.title.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)),
      );
      items.sort((a, b) => b.created_at - a.created_at || b.issue_id.localeCompare(a.issue_id));
      const total = items.length;
      items = items.slice((f.page - 1) * f.page_size, f.page * f.page_size);
      return { items: items.map(clone), total };
    },

    async addEvent(ev) {
      events.push(clone({ ...ev, id: randomUUID() }));
    },
    async listEvents(issueId) {
      return events.filter((e) => e.issue_id === issueId).sort((a, b) => a.at - b.at).map(clone);
    },
  };
}
