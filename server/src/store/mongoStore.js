// MongoDB (Mongoose) implementation of the store interface. Mirrors memoryStore.js.
// Only ever receives validated primitives from the route layer (no raw request objects),
// which keeps Mongo operator injection out of queries.

import mongoose from 'mongoose';
import { conflict } from '../errors.js';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['admin', 'lead', 'developer'], default: 'developer' },
    active: { type: Boolean, default: true },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: false } },
);

const incidentSchema = new Schema({
  issue_id: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  component: { type: String, required: true },
  severity: { type: String, enum: ['low', 'medium', 'high', 'critical'], required: true },
  status: { type: String, enum: ['open', 'in_progress', 'resolved', 'closed'], required: true },
  created_at: { type: Date, required: true },
  updated_at: { type: Date, required: true },
  closed_at: { type: Date, default: null },
  reopen_count: { type: Number, default: 0, min: 0 },
  labels: { type: [String], default: [] },
  assignee_id: { type: String, default: null },
  reporter_id: { type: String, required: true },
  resolution: { type: String, default: null },
  version: { type: Number, default: 1 },
});
incidentSchema.index({ created_at: -1 });
incidentSchema.index({ status: 1, severity: 1, created_at: -1 });
incidentSchema.index({ component: 1, created_at: -1 });
incidentSchema.index({ assignee_id: 1, status: 1 });

const eventSchema = new Schema({
  issue_id: { type: String, required: true, index: true },
  actor_id: { type: String, required: true },
  type: { type: String, required: true },
  changes: { type: [{ field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed, _id: false }], default: [] },
  body: { type: String },
  at: { type: Date, required: true },
});
eventSchema.index({ issue_id: 1, at: 1 });

const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } });

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toUser = (d) => (d ? { id: String(d._id), email: d.email, name: d.name, passwordHash: d.passwordHash, role: d.role, active: d.active, created_at: d.created_at } : null);
const toIncident = (d) => {
  if (!d) return null;
  const { _id, __v, ...rest } = d;
  return rest;
};

export function createMongoStore(connection = mongoose) {
  const User = connection.models.User || connection.model('User', userSchema);
  const Incident = connection.models.Incident || connection.model('Incident', incidentSchema);
  const Event = connection.models.IncidentEvent || connection.model('IncidentEvent', eventSchema);
  const Counter = connection.models.Counter || connection.model('Counter', counterSchema);
  const validId = (id) => mongoose.isValidObjectId(id) && String(new mongoose.Types.ObjectId(id)) === String(id);

  return {
    async init() {
      await Promise.all([User.init(), Incident.init(), Event.init()]);
    },
    async createUser({ email, name, passwordHash, role }) {
      try {
        return toUser((await User.create({ email, name, passwordHash, role })).toObject());
      } catch (err) {
        if (err?.code === 11000) throw conflict('Email already registered', 'EMAIL_TAKEN');
        throw err;
      }
    },
    async findUserByEmail(email) {
      return toUser(await User.findOne({ email }).lean());
    },
    async findUserById(id) {
      if (!validId(id)) return null;
      return toUser(await User.findById(id).lean());
    },
    async listUsers() {
      return (await User.find().lean()).map(toUser);
    },
    async updateUserRole(id, role) {
      if (!validId(id)) return null;
      return toUser(await User.findByIdAndUpdate(id, { $set: { role } }, { new: true }).lean());
    },

    async nextIssueNumber() {
      const c = await Counter.findOneAndUpdate({ _id: 'incident' }, { $inc: { seq: 1 } }, { new: true, upsert: true }).lean();
      return c.seq;
    },
    async createIncident(doc) {
      return toIncident((await Incident.create({ ...doc, version: 1 })).toObject());
    },
    async getIncident(issueId) {
      return toIncident(await Incident.findOne({ issue_id: issueId }).lean());
    },
    async updateIncident(issueId, patch, expectedVersion) {
      const doc = await Incident.findOneAndUpdate(
        { issue_id: issueId, version: expectedVersion },
        { $set: patch, $inc: { version: 1 } },
        { new: true },
      ).lean();
      return toIncident(doc);
    },
    async listIncidents(f) {
      const filter = {};
      if (f.status) filter.status = f.status;
      if (f.severity) filter.severity = f.severity;
      if (f.component) filter.component = f.component;
      if (f.assignee_id) filter.assignee_id = f.assignee_id;
      if (f.created_from || f.created_to) {
        filter.created_at = {};
        if (f.created_from) filter.created_at.$gte = new Date(f.created_from);
        if (f.created_to) filter.created_at.$lte = new Date(f.created_to);
      }
      if (f.q) {
        const rx = new RegExp(escapeRegex(f.q), 'i');
        filter.$or = [{ title: rx }, { description: rx }];
      }
      const [items, total] = await Promise.all([
        Incident.find(filter)
          .sort({ created_at: -1, issue_id: -1 })
          .skip((f.page - 1) * f.page_size)
          .limit(f.page_size)
          .lean(),
        Incident.countDocuments(filter),
      ]);
      return { items: items.map(toIncident), total };
    },

    async addEvent(ev) {
      await Event.create(ev);
    },
    async listEvents(issueId) {
      return (await Event.find({ issue_id: issueId }).sort({ at: 1, _id: 1 }).lean()).map(({ _id, __v, ...r }) => ({ id: String(_id), ...r }));
    },
  };
}
