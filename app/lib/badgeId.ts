/** Name particles that don't count toward a person's initials. */
const PARTICLES = new Set(["de", "del", "la", "las", "los", "y", "e", "da", "do", "von", "van"]);

export function nameInitials(fullName: string): string {
  const words = fullName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, ""))
    .filter((w) => w && !PARTICLES.has(w.toLowerCase()));
  return words
    .slice(0, 4)
    .map((w) => w[0].toUpperCase())
    .join("");
}

/**
 * Badge ID: CRAL-{hire date as YYMMDD}-{initials}, e.g. CRAL-240315-JPG.
 * Falls back to the record creation date when there is no hire date. When two
 * employees would get the same ID, a numeric suffix (-2, -3, ...) is appended.
 * The ID is generated once and never changes, because it ends up printed on a badge.
 */
export function generateBadgeId(
  employee: { fullName: string; hireDate?: string; createdAt?: string },
  takenIds: Iterable<string>
): string {
  const digits = (employee.hireDate || employee.createdAt || "").slice(0, 10).replace(/\D/g, "").slice(2);
  const base = `CRAL-${digits || "000000"}-${nameInitials(employee.fullName) || "X"}`;
  const taken = new Set(takenIds);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
