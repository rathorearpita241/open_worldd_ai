import { describe, expect, it } from 'vitest';
import { canTransition, isReopen, transitionPatch } from '../src/stateMachine.js';

describe('state machine', () => {
  it('allows the normal forward path', () => {
    expect(canTransition('open', 'in_progress')).toBe(true);
    expect(canTransition('in_progress', 'resolved')).toBe(true);
    expect(canTransition('resolved', 'closed')).toBe(true);
  });

  it('rejects skipping resolution and unknown states', () => {
    expect(canTransition('open', 'closed')).toBe(false);
    expect(canTransition('in_progress', 'closed')).toBe(false);
    expect(canTransition('open', 'open')).toBe(false);
    expect(canTransition('open', 'banana')).toBe(false);
    expect(canTransition('banana', 'open')).toBe(false);
  });

  it('identifies reopens only when leaving a closed status', () => {
    expect(isReopen('resolved', 'open')).toBe(true);
    expect(isReopen('closed', 'in_progress')).toBe(true);
    expect(isReopen('open', 'in_progress')).toBe(false);
    expect(isReopen('resolved', 'closed')).toBe(false);
  });

  const now = new Date('2026-03-01T00:00:00Z');

  it('resolving sets closed_at and resolution', () => {
    const p = transitionPatch({ status: 'open', reopen_count: 0 }, 'resolved', { resolution: 'fixed', now });
    expect(p).toEqual({ status: 'resolved', closed_at: now, resolution: 'fixed' });
  });

  it('closing a resolved incident keeps closed_at', () => {
    const p = transitionPatch({ status: 'resolved', reopen_count: 0 }, 'closed', { now });
    expect(p).toEqual({ status: 'closed' });
  });

  it('reopening bumps reopen_count and clears closed_at, never leaving a zero duration', () => {
    const p = transitionPatch({ status: 'closed', reopen_count: 2 }, 'open', { now });
    expect(p).toEqual({ status: 'open', reopen_count: 3, closed_at: null, resolution: null });
  });
});
