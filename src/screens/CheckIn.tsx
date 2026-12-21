import { useEffect, useMemo, useState } from "react";
import { formatBirthday, formatPhone, normalizePhone, validBirthday } from "../domain/money";
import { findCustomerByPhone } from "../domain/reducer";
import { newId, nowIso, useStore } from "../state/store";
import { Keypad, SyncBadge } from "../ui/common";

type Step = "phone" | "name" | "services" | "done";

/** Self check-in for a tablet at the front door. Open with ?kiosk to hide the staff menu. */
export function CheckIn() {
  const { state, dispatch, status } = useStore();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [walkIn, setWalkIn] = useState(false);
  const services = state.services.filter((s) => !s.archived);
  const categories = useMemo(() => [...new Set(services.map((s) => s.category))], [services]);
  const existing = findCustomerByPhone(state, phone);

  const reset = () => {
    setStep("phone");
    setPhone("");
    setName("");
    setBirthday("");
    setPicked([]);
    setWalkIn(false);
  };

  useEffect(() => {
    if (step !== "done") return;
    const id = setTimeout(reset, 6000);
    return () => clearTimeout(id);
  }, [step]);

  const submit = () => {
    const ids = picked.map(() => newId("L"));
    dispatch({
      type: "checkIn",
      at: nowIso(),
      ticketId: newId("T"),
      customer: walkIn ? null : {
        id: existing?.id ?? newId("C"),
        name: existing?.name ?? name.trim(),
        phone: normalizePhone(phone),
        birthday: birthday || undefined,
      },
      walkInName: name,
      serviceIds: picked,
      lineIds: ids,
    });
    setStep("done");
  };

  return (
    <div className="kiosk">
      <header className="kiosk-head">
        <h1>Welcome to {state.settings.salonName}</h1>
        {step !== "phone" && step !== "done" && <button className="btn ghost" onClick={reset}>Start over</button>}
      </header>
      {(status === "offline" || status === "connecting") && <SyncBadge />}

      {step === "phone" && (
        <div className="kiosk-step">
          <h2>Enter your phone number</h2>
          <div className="phone-display">{phone ? formatPhone(phone) : <span className="muted">(___) ___-____</span>}</div>
          <Keypad value={phone} onChange={(v) => setPhone(v.replace(/\D/g, "").slice(0, 10))} allowDot={false} />
          <button
            className="btn primary lg wide"
            disabled={normalizePhone(phone).length !== 10}
            onClick={() => setStep(existing ? "services" : "name")}
          >
            Next
          </button>
          <button className="btn ghost wide" onClick={() => { setPhone(""); setWalkIn(true); setStep("name"); }}>
            Skip, I'm a walk-in
          </button>
        </div>
      )}

      {step === "name" && (
        <div className="kiosk-step">
          <h2>{walkIn ? "What's your name?" : "Nice to meet you! What's your name?"}</h2>
          <input className="kiosk-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
          {!walkIn && (
            <label className="field">
              Birthday (optional, for a birthday treat)
              <input type="text" inputMode="numeric" placeholder="MM-DD" maxLength={5} value={birthday} onChange={(e) => setBirthday(formatBirthday(e.target.value))} />
              {birthday && !validBirthday(birthday) && <span className="error small">Enter month and day, e.g. 07-24</span>}
            </label>
          )}
          <button className="btn primary lg wide" disabled={!name.trim() || (!!birthday && !validBirthday(birthday))} onClick={() => setStep("services")}>Next</button>
        </div>
      )}

      {step === "services" && (
        <div className="kiosk-step wide">
          <h2>{existing ? `Welcome back, ${existing.name}!` : `Hi ${name}!`} What would you like today?</h2>
          {existing && <p className="muted">You have {existing.points} reward points.</p>}
          {services.length === 0 && <p className="muted">Tap Check in, and tell the front desk what you would like.</p>}
          {categories.map((c) => (
            <div key={c}>
              <h3>{c}</h3>
              <div className="service-grid">
                {services.filter((s) => s.category === c).map((s) => {
                  const on = picked.includes(s.id);
                  return (
                    <button key={s.id} className={`btn service ${on ? "on" : ""}`}
                      onClick={() => setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id])}>
                      <span>{on ? "✓ " : ""}{s.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <button className="btn success lg wide" onClick={submit}>
            Check in{picked.length ? ` (${picked.length} service${picked.length > 1 ? "s" : ""})` : ""}
          </button>
        </div>
      )}

      {step === "done" && (
        <div className="kiosk-step center">
          <div className="done-mark">✓</div>
          <h2>You're checked in!</h2>
          <p>Please have a seat. A technician will be with you shortly.</p>
          <button className="btn primary lg" onClick={reset}>Done</button>
        </div>
      )}
    </div>
  );
}
