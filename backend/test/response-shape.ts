/** Treat HTTP response bodies as untrusted until their assertions validate the shape. */
export function responseObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected a JSON response object');
  }
  return Object.fromEntries(Object.entries(value));
}

export function responseObjects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error('Expected a JSON response array');
  return value.map(responseObject);
}

export function responseId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Expected a positive response ID');
  }
  return value;
}

export function responseText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected a response string');
  return value;
}
