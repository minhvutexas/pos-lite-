const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function fmt(cents: number): string {
  return usd.format(cents / 100);
}

/** Parses "12", "12.5", "$12.50" into cents. Returns null for anything else. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d*(\.\d{0,2})?$/.test(cleaned)) return null;
  const value = Math.round(Number(cleaned) * 100);
  return Number.isFinite(value) ? value : null;
}

export function percentOf(cents: number, pct: number): number {
  return Math.round((cents * pct) / 100);
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Local calendar day key, e.g. "2026-10-17". */
export function dayKey(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, "").slice(-10);
}

/** Turns typed digits into "MM-DD": "0724" -> "07-24". */
export function formatBirthday(input: string): string {
  const d = input.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}-${d.slice(2)}` : d;
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function validBirthday(mmdd: string): boolean {
  const m = /^(\d\d)-(\d\d)$/.exec(mmdd);
  if (!m) return false;
  const month = Number(m[1]), day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1];
}

export function formatPhone(phone: string): string {
  const d = normalizePhone(phone);
  if (d.length !== 10) return phone;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
