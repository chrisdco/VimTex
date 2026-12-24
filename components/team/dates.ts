/** Between a date field's text and the last moment of that day here. */

export function dateValue(time: number): string {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The end of that day, or null for an empty field. */
export function dateFrom(value: string): number | null {
  const time = new Date(`${value}T23:59:59.999`).getTime();
  return Number.isNaN(time) ? null : time;
}

/** For a field with a date and a time. */
export function momentValue(time: number): string {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${dateValue(time)}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function momentFrom(value: string): number | null {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}
