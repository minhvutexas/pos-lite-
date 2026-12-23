import { useState, type ReactNode } from "react";
import type { Level } from "../domain/access";
import { checkCode, chooseOwnerCode, unlock, useLocks } from "../state/locks";
import { useStore } from "../state/store";
import { t } from "../i18n/lang";
import { Keypad, Modal } from "./common";

const dots = (pin: string) => pin.replace(/./g, "●");
const CODE = /^\d{4,8}$/;

/** Asks for the owner or staff code before showing children. */
export function CodeGate({ level, children }: { level: Level; children: ReactNode }) {
  const { status } = useStore();
  const locks = useLocks();
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  if (locks[level]) return <>{children}</>;
  if (!locks.known) return null;
  const owner = level === "owner";
  if (owner && status !== "local" && locks.me && (!locks.me.ownerCodeSet || forgot)) {
    return <ChooseOwnerCode account={locks.me.ownerAccount} forgot={locks.me.ownerCodeSet} onCancel={() => setForgot(false)} />;
  }
  const submit = async () => {
    if (!pin || busy) return;
    setBusy(true);
    try {
      await unlock(level, pin);
    } catch (e) {
      setErr(t((e as Error).message));
    } finally {
      setPin("");
      setBusy(false);
    }
  };
  return (
    <div className="pin-gate">
      <h2>{owner ? t("Owner code") : t("Staff code")}</h2>
      <p className="muted">{owner ? t("Payroll and Settings are for the owner only.") : t("Enter the staff code or your own code to use the POS on this device.")}</p>
      <div className={`pin-dots ${err ? "shake" : ""}`}>{dots(pin) || t("Enter code")}</div>
      <Keypad value={pin} allowDot={false} onChange={(v) => { setErr(""); setPin(v.slice(0, 8)); }} />
      <button className="btn primary wide" disabled={!pin || busy} onClick={submit}>{busy ? t("Checking…") : t("Unlock")}</button>
      {err && <p className="error" role="alert">{err}</p>}
      {!owner && <p className="muted small">{t("Forgot it? The owner can set a new one in Settings → Accounts.")}</p>}
      {owner && status !== "local" && locks.me && (
        <button className="btn ghost wide" onClick={() => { setErr(""); setForgot(true); }}>{t("Forgot the owner code?")}</button>
      )}
    </div>
  );
}

/** The first owner code of a salon, or a new one when it was forgotten. Needs the owner account's password. */
function ChooseOwnerCode({ account, forgot, onCancel }: { account: string; forgot: boolean; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const differs = again.length >= pin.length && again !== pin;
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await chooseOwnerCode(password, pin);
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };
  return (
    <form className="pin-gate choose-code" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h2>{forgot ? t("New owner code") : t("Choose your owner code")}</h2>
      <p className="muted">
        {forgot
          ? t("Set a new code with the password of the owner's account.")
          : t("Payroll and Settings now open only with an owner code. The PIN you used until now is the staff code, for everything else.")}
      </p>
      {/* new-password: keeps the browser from filling in a saved password for whoever is at the front desk. */}
      <label className="field">{t("Password of the account \"{name}\"", { name: account })}
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label className="field">{t("New owner code (4–8 digits)")}
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} />
      </label>
      <label className="field">{t("Same code again")}
        <input type="password" inputMode="numeric" autoComplete="off" value={again} onChange={(e) => setAgain(digits(e.target.value))} />
        {differs && <span className="error small">{t("The two codes are different.")}</span>}
      </label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn primary wide" type="submit" disabled={busy || !password || !CODE.test(pin) || pin !== again}>
        {busy ? t("Checking…") : t("Save owner code")}
      </button>
      {forgot && <button className="btn ghost wide" type="button" onClick={onCancel}>{t("Cancel")}</button>}
      <p className="muted small">{t("Forgot this password too? Contact UniJV to reset it.")}</p>
    </form>
  );
}

/** Modal asking for a code (and optionally a reason) before a sensitive action. */
export function CodePrompt({ title, level, askReason, onConfirm, onCancel }: {
  title: string; level: Level; askReason?: boolean; onConfirm: (reason: string) => void; onCancel: () => void;
}) {
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (askReason && !reason.trim()) return setErr(t("Enter a reason."));
    setBusy(true);
    try {
      await checkCode(level, pin);
      onConfirm(reason.trim());
    } catch (e) {
      setErr(t((e as Error).message));
      setPin("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onCancel}>
      {askReason && (
        <label className="field">
          {t("Reason")}
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("e.g. customer unhappy, wrong ticket")} autoFocus />
        </label>
      )}
      <div className="pin-dots">{dots(pin) || (level === "owner" ? t("Owner code") : t("Staff code"))}</div>
      <Keypad value={pin} onChange={(v) => { setErr(""); setPin(v.slice(0, 8)); }} allowDot={false} />
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row end">
        <button className="btn" onClick={onCancel}>{t("Cancel")}</button>
        <button className="btn danger" disabled={!pin || busy} onClick={confirm}>{busy ? t("Checking…") : t("Confirm")}</button>
      </div>
    </Modal>
  );
}
