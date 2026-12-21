import { PHONE_GATE_CSS, PHONE_GATE_TEXT, PHONE_GATE_TITLE } from "./phoneGateStyle";

/**
 * Shown instead of the app on a phone: POS UniJV is laid out for a PC or a tablet.
 * The server's sign-in page shows the same page to phones (server/loginPage.ts).
 */
export function PhoneGate() {
  return (
    <main className="phone-gate">
      <style>{PHONE_GATE_CSS}</style>
      <div className="phone-gate-device" aria-hidden="true">
        <span className="phone-gate-rail" />
      </div>
      <h1>{PHONE_GATE_TITLE}</h1>
      <p>{PHONE_GATE_TEXT}</p>
      <p className="phone-gate-address">
        Go to <b>{window.location.host}</b>
      </p>
    </main>
  );
}
