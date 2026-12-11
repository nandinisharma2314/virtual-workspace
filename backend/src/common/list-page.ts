import { BadRequestException } from '@nestjs/common';
import { SQLWrapper, sql } from 'drizzle-orm';
import { isValidId } from './validation.js';

type ListCursor = { timestamp: string; id: number };
export type ListPage = {
  limit: number;
  projectId?: number;
  cursor?: ListCursor;
};

export function parseListPage(query: Record<string, unknown>): ListPage {
  const positiveInteger = (value: unknown, field: string) => {
    const parsed =
      typeof value === 'string' && /^\d{1,10}$/.test(value)
        ? Number(value)
        : NaN;
    if (!isValidId(parsed)) throw new BadRequestException(`Invalid ${field}`);
    return parsed;
  };

  const limit =
    query.limit === undefined ? 50 : positiveInteger(query.limit, 'limit');
  if (limit > 100) throw new BadRequestException('limit must be at most 100');
  const projectId =
    query.projectId === undefined
      ? undefined
      : positiveInteger(query.projectId, 'projectId');

  if (query.cursor === undefined) return { limit, projectId };
  const encoded = query.cursor;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(encoded)) {
    throw new BadRequestException('Invalid cursor');
  }
  const [timestamp, id, extra] = Buffer.from(encoded, 'base64url')
    .toString()
    .split('|');
  if (
    extra !== undefined ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp)) ||
    new Date(timestamp).toISOString() !==
      timestamp.replace(/(\.\d{3})\d{3}Z$/, '$1Z') ||
    timestamp.startsWith('0000-')
  ) {
    throw new BadRequestException('Invalid cursor');
  }
  return {
    limit,
    projectId,
    cursor: { timestamp, id: positiveInteger(id, 'cursor') },
  };
}

/** Preserve PostgreSQL microseconds when encoding a keyset cursor. */
export function pageTimestamp(column: SQLWrapper) {
  return sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function beforePageCursor(
  timestamp: SQLWrapper,
  id: SQLWrapper,
  cursor?: ListCursor,
) {
  return cursor
    ? sql`(${timestamp}, ${id}) < (${cursor.timestamp}::timestamptz, ${cursor.id}::integer)`
    : undefined;
}

export function finishListPage<
  T extends { id: number; cursorTimestamp: string },
>(rows: T[], limit: number) {
  const page = rows.slice(0, limit);
  let nextCursor: string | undefined;
  const items = page.map(({ cursorTimestamp, ...item }, index) => {
    if (rows.length > limit && index === page.length - 1) {
      nextCursor = Buffer.from(`${cursorTimestamp}|${item.id}`).toString(
        'base64url',
      );
    }
    return item;
  });
  return { items, nextCursor };
}

export const NEXT_CURSOR_HEADER = 'X-Next-Cursor';
