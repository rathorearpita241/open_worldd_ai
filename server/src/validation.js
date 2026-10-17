import { z } from 'zod';
import { badRequest } from './errors.js';
import { SEVERITIES, STATUSES } from './stateMachine.js';

const trimmed = (max) => z.string().trim().min(1).max(max);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/, 'must be an ISO-8601 date')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'must be a valid date');
const labels = z.array(trimmed(30)).max(10);

export const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    name: trimmed(100),
    password: z.string().min(10).max(128),
  })
  .strict();

export const loginSchema = z
  .object({ email: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(128) })
  .strict();

export const roleSchema = z.object({ role: z.enum(['admin', 'lead', 'developer']) }).strict();

export const createIncidentSchema = z
  .object({
    title: trimmed(200),
    description: z.string().max(10000).default(''),
    component: trimmed(100),
    severity: z.enum(SEVERITIES),
    labels: labels.default([]),
    assignee_id: z.string().min(1).max(64).optional(),
  })
  .strict();

export const patchIncidentSchema = z
  .object({
    title: trimmed(200),
    description: z.string().max(10000),
    component: trimmed(100),
    severity: z.enum(SEVERITIES),
    labels,
    assignee_id: z.string().min(1).max(64).nullable(),
    status: z.enum(STATUSES),
    resolution: trimmed(5000),
  })
  .partial()
  .strict()
  .refine((o) => Object.keys(o).length > 0, 'at least one field is required');

export const commentSchema = z.object({ body: trimmed(5000) }).strict();

export const listQuerySchema = z
  .object({
    status: z.enum(STATUSES),
    severity: z.enum(SEVERITIES),
    component: trimmed(100),
    assignee_id: z.string().min(1).max(64),
    q: trimmed(100),
    created_from: isoDate,
    created_to: isoDate,
    page: z.coerce.number().int().min(1).max(100000),
    page_size: z.coerce.number().int().min(1).max(100),
  })
  .partial()
  .strict();

export const issueIdParam = z.string().regex(/^INC-\d{6,}$/, 'invalid incident id');

export function parse(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest('Validation failed', details);
  }
  return result.data;
}
