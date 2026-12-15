/** Splits a duration into the largest sensible unit; the page maps `unit` to a translated label. */
export function ageParts(ms: number): { unit: "ageSeconds" | "ageMinutes" | "ageHours" | "ageDays"; n: number } {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return { unit: "ageSeconds", n: s };
  if (s < 3600) return { unit: "ageMinutes", n: Math.floor(s / 60) };
  if (s < 86_400) return { unit: "ageHours", n: Math.floor(s / 3600) };
  return { unit: "ageDays", n: Math.floor(s / 86_400) };
}
/** Converts a `datetime-local` value (local time) to an ISO string, or undefined when empty/invalid. */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
