// Incident status lifecycle. Mirrors pipelines/schema.py (STATUSES, CLOSED_STATUSES).
//
//   open <-> in_progress -> resolved -> closed
//   resolved/closed -> open | in_progress   (a "reopen": bumps reopen_count, clears closed_at)
//
// open -> closed directly is not allowed: an incident must be resolved (with a
// recorded resolution) first.

export const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
export const SEVERITIES = ['low', 'medium', 'high', 'critical'];
export const CLOSED_STATUSES = ['resolved', 'closed'];

const TRANSITIONS = {
  open: ['in_progress', 'resolved'],
  in_progress: ['open', 'resolved'],
  resolved: ['closed', 'open', 'in_progress'],
  closed: ['open', 'in_progress'],
};

export const isClosedStatus = (s) => CLOSED_STATUSES.includes(s);
export const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);
export const isReopen = (from, to) => isClosedStatus(from) && !isClosedStatus(to);

/**
 * Compute the incident field changes caused by a status transition.
 * Pure function: returns a patch; throws nothing (callers validate first).
 */
export function transitionPatch(incident, to, { resolution, now }) {
  const patch = { status: to };
  if (isReopen(incident.status, to)) {
    patch.reopen_count = incident.reopen_count + 1;
    patch.closed_at = null;
    patch.resolution = null;
  } else if (to === 'resolved') {
    patch.closed_at = now;
    patch.resolution = resolution;
  }
  // resolved -> closed keeps the original closed_at and resolution.
  return patch;
}
