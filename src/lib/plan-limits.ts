/** A subscriber cap only applies when it is a positive number. null/undefined/0 mean "unlimited". */
export function hasSubscriberCap(max: number | null | undefined): max is number {
  return typeof max === "number" && Number.isFinite(max) && max > 0;
}

/** Normalise admin input so "0" is stored as null (unlimited). */
export function normalizeSubscriberCap(max: number | null | undefined): number | null {
  return hasSubscriberCap(max) ? Math.floor(max) : null;
}
