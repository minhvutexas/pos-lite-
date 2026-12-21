/**
 * POS UniJV is made for a front-desk PC or a tablet. Phones get a "use a bigger
 * screen" page instead of the app (see PhoneGate and the server's sign-in page).
 */
export interface DeviceInfo {
  userAgent: string;
  /** The screen's shorter side in CSS pixels, when known (browser only). */
  shortSide?: number;
  /** Touch points the device reports (navigator.maxTouchPoints), when known. */
  touchPoints?: number;
}

/** Narrowest tablet we accept. Phones are under ~480; the smallest tablets are 600+. */
export const MIN_TABLET_SIDE = 600;

export function isPhone({ userAgent: ua, shortSide, touchPoints }: DeviceInfo): boolean {
  // iPads say "iPad" (or pretend to be a Mac); Android and Firefox tablets leave out "Mobile".
  if (/iPad|Tablet/i.test(ua)) return false;
  if (/iPhone|iPod|Windows Phone|IEMobile|BlackBerry|Opera Mini/i.test(ua)) return true;
  if (/Android/i.test(ua) && /Mobile/i.test(ua)) return true;
  if (/Mobi/i.test(ua) && !/Android/i.test(ua)) return true;
  // A phone set to "request desktop site" sends a desktop user agent; its small
  // touch screen still gives it away. A narrow window on a PC is not a phone.
  if (shortSide !== undefined && (touchPoints ?? 0) > 0 && shortSide < MIN_TABLET_SIDE) return true;
  return false;
}

