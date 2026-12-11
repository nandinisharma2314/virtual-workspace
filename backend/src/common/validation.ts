import { Transform } from 'class-transformer';
import { ValidateBy, ValidationOptions } from 'class-validator';

/** Largest value a Postgres `integer` column can hold. */
export const MAX_DB_INT = 2_147_483_647;

/** True for positive integers that fit an `integer` id column. */
export function isValidId(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_DB_INT
  );
}

/**
 * Trims string input before validation, so a value of only spaces fails `@IsNotEmpty()`
 * instead of being saved as an empty string.
 */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** bcrypt only uses the first 72 bytes of a password, so longer ones are refused. */
export const PASSWORD_MAX_BYTES = 72;

/** Limits the UTF-8 byte length of a string (multi-byte characters count more than once). */
export function MaxBytes(max: number, options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'maxBytes',
      constraints: [max],
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= max,
        defaultMessage: () => `$property must be at most ${max} bytes long`,
      },
    },
    options,
  );
}
