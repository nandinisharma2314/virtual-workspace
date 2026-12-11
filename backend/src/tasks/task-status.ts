/** The only task statuses stored in the database. */
export const TASK_STATUSES = ['todo', 'in_progress', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

// Spellings older clients and data used for the same states.
const STATUS_ALIASES: Record<string, TaskStatus> = {
  todo: 'todo',
  'to-do': 'todo',
  to_do: 'todo',
  'to do': 'todo',
  backlog: 'todo',
  planned: 'todo',
  open: 'todo',
  in_progress: 'in_progress',
  'in-progress': 'in_progress',
  inprogress: 'in_progress',
  'in progress': 'in_progress',
  doing: 'in_progress',
  review: 'review',
  in_review: 'review',
  'in-review': 'review',
  inreview: 'review',
  'in review': 'review',
  done: 'done',
  completed: 'done',
  complete: 'done',
  closed: 'done',
};

export function taskStatusAliases(...statuses: TaskStatus[]) {
  return Object.keys(STATUS_ALIASES).filter((key) =>
    statuses.includes(STATUS_ALIASES[key]),
  );
}

export const DONE_TASK_STATUS_ALIASES = taskStatusAliases('done');

/** Maps any known spelling to a canonical status; unknown values are returned as undefined. */
export function normalizeTaskStatus(value: unknown): TaskStatus | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value.trim().toLowerCase();
  return Object.hasOwn(STATUS_ALIASES, key) ? STATUS_ALIASES[key] : undefined;
}

export function isDoneStatus(value: unknown): boolean {
  return normalizeTaskStatus(value) === 'done';
}

/** Lower-cases a priority so "High" and "high" are the same value. */
export function normalizeTaskPriority(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

/**
 * Best-effort mapping from a board column title to a status, used when a card moves between
 * custom-named lists ("To Do", "In Review", "Shipped"...).
 */
export function statusForListTitle(
  title: string | null | undefined,
): TaskStatus | undefined {
  if (!title) return undefined;
  const key = title.trim().toLowerCase();
  const direct = normalizeTaskStatus(key);
  if (direct) return direct;
  if (/done|complete|shipped|closed|finished|resolved/.test(key)) return 'done';
  if (/review|qa|testing|verify/.test(key)) return 'review';
  if (/progress|doing|active|working|develop/.test(key)) return 'in_progress';
  if (/to ?do|backlog|todo|planned|ideas|open|new/.test(key)) return 'todo';
  return undefined;
}
