/**
 * Short random id like "T-3f9a0c1e".
 *
 * Uses crypto.getRandomValues, not crypto.randomUUID: browsers only offer
 * randomUUID on HTTPS or localhost, so it is missing when the app is opened
 * from a server on the salon network (http://192.168.x.x).
 */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
