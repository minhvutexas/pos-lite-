import { isPhone } from "../domain/device";

/** Is this browser a phone? Measured once, at start-up. */
export function thisDeviceIsPhone(): boolean {
  return isPhone({
    userAgent: navigator.userAgent,
    shortSide: Math.min(screen.width, screen.height),
    touchPoints: navigator.maxTouchPoints,
  });
}
