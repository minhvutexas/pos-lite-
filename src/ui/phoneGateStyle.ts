/**
 * Styles for the "use a tablet or computer" page. One copy, used by the app
 * (PhoneGate.tsx) and by the server's sign-in page (server/loginPage.ts).
 *
 * The outline starts as a phone and widens into a landscape tablet with the
 * register's sidebar inside: the one bit of motion, and it says what to do.
 */
export const PHONE_GATE_CSS = `
.phone-gate {
  min-height: 100vh; min-height: 100dvh; margin: 0 auto; max-width: 24rem;
  box-sizing: border-box; padding: 18vh 28px 40px; color: #efeaf8;
  font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
}
html:has(.phone-gate), body:has(.phone-gate) { background: #1e1530; }
.phone-gate-device {
  position: relative; box-sizing: border-box; width: 44px; height: 78px;
  border: 2.5px solid #b9a6e8; border-radius: 9px; overflow: hidden;
  animation: phone-gate-grow 900ms cubic-bezier(.65, 0, .35, 1) 450ms forwards;
}
.phone-gate-rail {
  position: absolute; inset: 0 auto 0 0; width: 0; background: #7c3aed;
  animation: phone-gate-rail 500ms ease-out 1250ms forwards;
}
@keyframes phone-gate-grow { to { width: 124px; height: 86px; border-radius: 10px; } }
@keyframes phone-gate-rail { to { width: 20px; } }
@media (prefers-reduced-motion: reduce) {
  .phone-gate-device { animation: none; width: 124px; height: 86px; border-radius: 10px; }
  .phone-gate-rail { animation: none; width: 20px; }
}
.phone-gate h1 {
  margin: 32px 0 12px; font-size: 1.65rem; font-weight: 650; line-height: 1.2;
  letter-spacing: -0.01em; text-wrap: balance; color: #fff;
}
.phone-gate p { margin: 0; font-size: 1rem; line-height: 1.5; color: #c4bad8; }
.phone-gate .phone-gate-address {
  margin-top: 28px; padding-top: 16px; border-top: 1px solid rgb(255 255 255 / 0.14);
}
.phone-gate-address b { display: block; margin-top: 2px; font-size: 1.2rem; font-weight: 600; color: #fff; word-break: break-all; }
`;

export const PHONE_GATE_TITLE = "Open POS UniJV on a tablet or computer";
export const PHONE_GATE_TEXT =
  "The register needs more room than a phone screen has. Use the front-desk PC, an iPad or an Android tablet.";
