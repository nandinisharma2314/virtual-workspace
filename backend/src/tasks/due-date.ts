import { BadRequestException } from '@nestjs/common';

/**
 * Due dates are calendar dates, not instants: only the YYYY-MM-DD part of the input is kept and
 * it is stored at UTC midnight, so every viewer sees the same day regardless of time zone.
 */
export function toDueDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  const date = match ? new Date(`${match[1]}T00:00:00.000Z`) : null;
  // Rejects impossible days such as 2026-02-31, which Date would roll into March.
  if (
    !date ||
    Number.isNaN(date.getTime()) ||
    dueDateKey(date) !== match?.[1]
  ) {
    throw new BadRequestException('dueDate must be a date (YYYY-MM-DD)');
  }
  return date;
}

/** The YYYY-MM-DD calendar date of a stored due date. */
export function dueDateKey(dueDate: Date): string {
  return dueDate.toISOString().slice(0, 10);
}
