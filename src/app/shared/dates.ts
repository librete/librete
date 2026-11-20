const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Converts an API timestamp (ISO 8601 with offset) to the local "YYYY-MM-DDTHH:mm" value used
 * by `<input type="datetime-local">`. Returns '' for empty values.
 */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** Converts a local "YYYY-MM-DDTHH:mm" input value to a UTC ISO timestamp (or null). */
export function fromLocalInput(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** True if `iso` is on the same local calendar day as `reference`. */
export function isSameDay(iso: string, reference = new Date()): boolean {
  const date = new Date(iso);
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth() &&
    date.getDate() === reference.getDate()
  );
}
