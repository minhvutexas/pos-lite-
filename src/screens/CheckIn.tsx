import { useEffect, useMemo, useState } from "react";
import { formatBirthday, formatPhone, normalizePhone, validBirthday } from "../domain/money";
import { findCustomerByPhone } from "../domain/reducer";
import { newId, nowIso, useStore } from "../state/store";
import { customerLabel, t } from "../i18n/lang";
import { Keypad, LangSwitch, SyncBadge } from "../ui/common";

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
        <h1>{t("Welcome to {salon}", { salon: state.settings.salonName })}</h1>
        <div className="kiosk-tools">
          {step !== "phone" && step !== "done" && <button className="btn ghost" onClick={reset}>{t("Start over")}</button>}
          <LangSwitch />
        </div>
      </header>
      {(status === "offline" || status === "connecting") && <SyncBadge />}

      {step === "phone" && (
        <div className="kiosk-step">
          <h2>{t("Enter your phone number")}</h2>
          <div className="phone-display">{phone ? formatPhone(phone) : <span className="muted">(___) ___-____</span>}</div>
          <Keypad value={phone} onChange={(v) => setPhone(v.replace(/\D/g, "").slice(0, 10))} allowDot={false} />
          <button
            className="btn primary lg wide"
            disabled={normalizePhone(phone).length !== 10}
            onClick={() => setStep(existing ? "services" : "name")}
          >
            {t("Next")}
          </button>
          <button className="btn ghost wide" onClick={() => { setPhone(""); setWalkIn(true); setStep("name"); }}>
            {t("Skip, I'm a walk-in")}
          </button>
        </div>
      )}

      {step === "name" && (
        <div className="kiosk-step">
          <h2>{walkIn ? t("What's your name?") : t("Nice to meet you! What's your name?")}</h2>
          <input className="kiosk-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Your name")} />
          {!walkIn && (
            <label className="field">
              {t("Birthday (optional, for a birthday treat)")}
              <input type="text" inputMode="numeric" placeholder="MM-DD" maxLength={5} value={birthday} onChange={(e) => setBirthday(formatBirthday(e.target.value))} />
              {birthday && !validBirthday(birthday) && <span className="error small">{t("Enter month and day, e.g. 07-24")}</span>}
            </label>
          )}
          <button className="btn primary lg wide" disabled={!name.trim() || (!!birthday && !validBirthday(birthday))} onClick={() => setStep("services")}>{t("Next")}</button>
        </div>
      )}

      {step === "services" && (
        <div className="kiosk-step wide">
          <h2>{existing ? t("Welcome back, {name}! What would you like today?", { name: existing.name }) : t("Hi {name}! What would you like today?", { name: customerLabel(name) })}</h2>
          {existing && state.settings.rewardsEnabled && <p className="muted">{t("You have {n} reward points.", { n: existing.points })}</p>}
          {services.length === 0 && <p className="muted">{t("Tap Check in, and tell the front desk what you would like.")}</p>}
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
            {!picked.length ? t("Check in") : picked.length === 1 ? t("Check in (1 service)") : t("Check in ({n} services)", { n: picked.length })}
          </button>
        </div>
      )}

      {step === "done" && (
        <div className="kiosk-step center">
          <div className="done-mark">✓</div>
          <h2>{t("You're checked in!")}</h2>
          <p>{t("Please have a seat. A technician will be with you shortly.")}</p>
          <button className="btn primary lg" onClick={reset}>{t("Done")}</button>
        </div>
      )}
    </div>
  );
}
