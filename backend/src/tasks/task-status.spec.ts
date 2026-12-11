import {
  isDoneStatus,
  normalizeTaskStatus,
  statusForListTitle,
} from './task-status.js';

describe('task statuses', () => {
  it('maps legacy spellings to the canonical status', () => {
    expect(normalizeTaskStatus('completed')).toBe('done');
    expect(normalizeTaskStatus('In-Progress')).toBe('in_progress');
    expect(normalizeTaskStatus('inprogress')).toBe('in_progress');
    expect(normalizeTaskStatus('In Review')).toBe('review');
    expect(normalizeTaskStatus('planned')).toBe('todo');
    expect(normalizeTaskStatus('bogus')).toBeUndefined();
    expect(normalizeTaskStatus('constructor')).toBeUndefined();
    expect(normalizeTaskStatus('__proto__')).toBeUndefined();
    expect(normalizeTaskStatus(null)).toBeUndefined();
  });

  it('recognises finished work in any spelling', () => {
    expect(isDoneStatus('done')).toBe(true);
    expect(isDoneStatus('Completed')).toBe(true);
    expect(isDoneStatus('review')).toBe(false);
  });

  it('derives a status from common board column names', () => {
    expect(statusForListTitle('To Do')).toBe('todo');
    expect(statusForListTitle('In Progress')).toBe('in_progress');
    expect(statusForListTitle('QA / Review')).toBe('review');
    expect(statusForListTitle('Shipped')).toBe('done');
    expect(statusForListTitle('Ideas')).toBe('todo');
    expect(statusForListTitle('Misc')).toBeUndefined();
  });
});
