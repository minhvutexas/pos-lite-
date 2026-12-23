import { useCallback, useEffect, useRef, useState } from "react";
import { centsToInput, fmt, parseMoney } from "../domain/money";
import { testPageDoc } from "../domain/printDoc";
import { pointsEarned } from "../domain/rewards";
import { normalizeState, seedState } from "../domain/seed";
import type { Level } from "../domain/access";
import type { PayType, PosState, PrinterSettings, Service, Settings as SettingsT, Staff } from "../domain/types";
import { addAccount, changeMyPassword, getMe, listAccounts, removeAccount, resetPassword, setAccountPin, setPin, type Account } from "../state/account";
import { checkPrinter, listServerPrinters, printOnServer, serverPrintingAvailable } from "../state/printing";
import { newId, useStore } from "../state/store";
import { CodePrompt } from "../ui/codes";
import { download, Modal, PrintPreview } from "../ui/common";
import { LANG_NAMES, type Lang } from "../i18n/i18n";
import { locale, t } from "../i18n/lang";

const TABS = { salon: "Salon & checkout", printer: "Receipt printer", services: "Services", staff: "Technicians", accounts: "Accounts", data: "Backup & data" };

export function Settings() {
  const { status } = useStore();
  const [tab, setTab] = useState<keyof typeof TABS>(() => {
    const want = window.location.hash.split("/")[2] ?? "";
    return want in TABS ? (want as keyof typeof TABS) : "salon";
  });
  // Accounts live on the POS server; without one (plain file hosting) there is no sign-in.
  const tabs = (Object.keys(TABS) as (keyof typeof TABS)[]).filter((tb) => tb !== "accounts" || status !== "local");
  return (
    <div className="page">
      <div className="page-head"><h1>{t("Settings")}</h1></div>
      <div className="tabs">
        {tabs.map((tb) => (
          <button key={tb} className={`tab ${tab === tb ? "active" : ""}`} onClick={() => setTab(tb)}>{t(TABS[tb])}</button>
        ))}
      </div>
      {tab === "salon" && <SalonSettings />}
      {tab === "printer" && <PrinterSettingsPanel />}
      {tab === "services" && <ServiceSettings />}
      {tab === "staff" && <StaffSettings />}
      {tab === "accounts" && <AccountSettings />}
      {tab === "data" && <DataSettings />}
    </div>
  );
}

function SalonSettings() {
  const { state, dispatch, status } = useStore();
  // With the server, the PIN is kept and checked there, and changed in Accounts.
  const pinHere = status === "local";
  const [s, setS] = useState<SettingsT>(state.settings);
  const [halfTurn, setHalfTurn] = useState(centsToInput(state.settings.halfTurnBelowCents));
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => { setS({ ...s, [k]: v }); setSaved(false); };
  const num = (v: string) => Math.max(0, Number(v) || 0);
  const pinOk = !pinHere || (/^\d{4,8}$/.test(s.managerPin) && /^(\d{4,8})?$/.test(s.staffPin) && s.staffPin !== s.managerPin);

  return (
    <section className="panel">
      <div className="form-grid">
        <label className="field">{t("Salon name")}<input value={s.salonName} onChange={(e) => set("salonName", e.target.value)} /></label>
        <label className="field">{t("Phone")}<input value={s.phone} onChange={(e) => set("phone", e.target.value)} /></label>
        <label className="field span2">{t("Address")}<input value={s.address} onChange={(e) => set("address", e.target.value)} /></label>
        <label className="field">{t("Sales tax on services (%)")}<input type="number" step="0.01" value={s.taxRatePct} onChange={(e) => set("taxRatePct", num(e.target.value))} /></label>
        <label className="field">{t("Half turn when tech's ticket is under ($)")}<input inputMode="decimal" value={halfTurn} onChange={(e) => { setHalfTurn(e.target.value); setSaved(false); }} /></label>
        {pinHere && <label className="field">{t("Owner code (4–8 digits)")}<input inputMode="numeric" value={s.managerPin} onChange={(e) => set("managerPin", e.target.value.replace(/\D/g, ""))} /></label>}
        {pinHere && <label className="field">{t("Staff code (4–8 digits, different)")}<input inputMode="numeric" value={s.staffPin} onChange={(e) => set("staffPin", e.target.value.replace(/\D/g, ""))} /></label>}
        <label className="field span2">{t("Receipt footer")}<input value={s.receiptFooter} onChange={(e) => set("receiptFooter", e.target.value)} /></label>
        <label className="field">{t("Receipt language")}
          <select value={s.receiptLang} onChange={(e) => set("receiptLang", e.target.value as Lang)}>
            {(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
          </select>
          <span className="muted small">{t("Receipts are for customers, so they can use a different language from this screen.")}</span>
        </label>
      </div>
      <h3>{t("Rewards")}</h3>
      <label className="field checkbox">
        <input type="checkbox" checked={s.rewardsEnabled} onChange={(e) => set("rewardsEnabled", e.target.checked)} />
        {t("Customers earn reward points")}
      </label>
      {s.rewardsEnabled ? (
        <>
          <div className="form-grid">
            <label className="field">{t("Points per visit")}<input type="number" min={0} step="1" value={s.pointsPerVisit} onChange={(e) => set("pointsPerVisit", Math.floor(num(e.target.value)))} /></label>
            <label className="field">{t("Reward points per $1 spent")}<input type="number" min={0} step="0.1" value={s.pointsPerDollar} onChange={(e) => set("pointsPerDollar", num(e.target.value))} /></label>
            <label className="field">{t("Value of 1 point (cents)")}<input type="number" min={0} value={s.pointValueCents} onChange={(e) => set("pointValueCents", Math.floor(num(e.target.value)))} /></label>
          </div>
          <p className="muted small">
            {t("Example: a {amount} visit earns {n} points.", { amount: fmt(5000), n: pointsEarned(s, 5000) })}{" "}
            {t("With these settings, 100 points = {amount} off.", { amount: fmt(100 * s.pointValueCents) })}
          </p>
        </>
      ) : (
        <p className="muted small">{t("Rewards are off: no points are earned or used, and points are hidden at check-in, checkout and in the customer list. Customers keep the points they have.")}</p>
      )}
      <div className="row end">
        {saved && <span className="ok">{t("Saved.")}</span>}
        <button className="btn primary" disabled={!pinOk} onClick={() => {
          // The printer has its own tab and Save button; don't overwrite it from here.
          const settings: Partial<SettingsT> = { ...s, printer: state.settings.printer, halfTurnBelowCents: parseMoney(halfTurn) ?? s.halfTurnBelowCents };
          if (!pinHere) {
            delete settings.managerPin;
            delete settings.staffPin;
          }
          dispatch({ type: "updateSettings", settings });
          setSaved(true);
        }}>{t("Save settings")}</button>
      </div>
    </section>
  );
}

const PRINTER_MODES: Record<PrinterSettings["mode"], { label: string; help: string }> = {
  browser: {
    label: "This device's print dialog",
    help: "Install the receipt printer on the front-desk computer (Windows/macOS/Linux) the usual way. Receipts open the print dialog; pick the receipt printer there.",
  },
  network: {
    label: "Network printer (IP address)",
    help: "For receipt printers on the salon network (Ethernet or Wi-Fi). Most print their IP address when you hold the FEED button while turning them on. The port is almost always 9100.",
  },
  cups: {
    label: "Printer on the server (USB)",
    help: "For a printer plugged into the Ubuntu server. Install it in CUPS first (sudo apt install cups, then add it at http://localhost:631 as a Raw queue), then press Refresh.",
  },
};

function PrinterSettingsPanel() {
  const { state, dispatch, status } = useStore();
  const [p, setP] = useState<PrinterSettings>(state.settings.printer);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [cups, setCups] = useState<{ installed: boolean; printers: { name: string; status: string }[] } | null>(null);
  const [serverPrints, setServerPrints] = useState<boolean | null>(null);
  useEffect(() => void serverPrintingAvailable().then(setServerPrints), []);
  // Network/CUPS need a server that is allowed to print (not the cloud copy).
  const hasServer = status !== "local" && serverPrints !== false;
  const dirty = JSON.stringify(p) !== JSON.stringify(state.settings.printer);
  const set = (patch: Partial<PrinterSettings>) => { setP({ ...p, ...patch }); setMsg(null); };

  const refreshCups = useCallback(async () => {
    setCups(null);
    try {
      setCups(await listServerPrinters());
    } catch (e) {
      setMsg({ ok: false, text: t((e as Error).message) });
    }
  }, []);
  useEffect(() => {
    if (p.mode === "cups" && hasServer) void refreshCups();
  }, [p.mode, hasServer, refreshCups]);

  const run = async (what: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: t(await what()) });
    } catch (e) {
      setMsg({ ok: false, text: t((e as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const testPage = () => {
    if (p.mode === "browser") return setPreview(true);
    void run(async () => {
      await printOnServer(p, testPageDoc({ ...state.settings, printer: p }));
      return t("Test page sent. Check the printer.");
    });
  };

  return (
    <section className="panel">
      <h2>{t("Receipt printer")}</h2>
      <div className="pick-list">
        {(Object.keys(PRINTER_MODES) as PrinterSettings["mode"][]).map((m) => {
          const needsServer = m !== "browser" && !hasServer;
          return (
            <label key={m} className={`pick ${p.mode === m ? "on" : ""} ${needsServer ? "muted" : ""}`}>
              <input type="radio" name="printer-mode" checked={p.mode === m} disabled={needsServer} onChange={() => set({ mode: m })} />{" "}
              <b>{t(PRINTER_MODES[m].label)}</b>
              {needsServer && (
                <span className="small">
                  {" "}{status !== "local" ? t("(turned off on this server: use the print dialog)") : t("(needs the POS server, start.sh)")}
                </span>
              )}
            </label>
          );
        })}
      </div>
      <p className="muted small">{t(PRINTER_MODES[p.mode].help)}</p>

      <div className="form-grid">
        {p.mode === "network" && (
          <>
            <label className="field">{t("Printer IP address")}
              <input value={p.host} placeholder="192.168.1.50" onChange={(e) => set({ host: e.target.value.trim() })} />
            </label>
            <label className="field">{t("Port")}
              <input type="number" value={p.port} onChange={(e) => set({ port: Math.floor(Number(e.target.value) || 0) })} />
            </label>
          </>
        )}
        {p.mode === "cups" && (
          <label className="field span2">{t("Printer")}
            <div className="row">
              <select value={p.cupsName} onChange={(e) => set({ cupsName: e.target.value })}>
                <option value="">{cups === null ? t("Looking for printers…") : t("— Pick a printer —")}</option>
                {p.cupsName && !cups?.printers.some((x) => x.name === p.cupsName) && <option value={p.cupsName}>{p.cupsName} {t("(not found)")}</option>}
                {cups?.printers.map((x) => <option key={x.name} value={x.name}>{x.name} · {x.status}</option>)}
              </select>
              <button className="btn sm" onClick={() => void refreshCups()}>{t("Refresh")}</button>
            </div>
            {cups && !cups.installed && <span className="error small">{t("CUPS is not installed on the server. Run: sudo apt install cups")}</span>}
            {cups?.installed && cups.printers.length === 0 && <span className="muted small">{t("No printers installed in CUPS yet.")}</span>}
          </label>
        )}
        <label className="field">{t("Paper width")}
          <select value={p.paperWidthMm} onChange={(e) => set({ paperWidthMm: Number(e.target.value) as 58 | 80 })}>
            <option value={80}>{t("80 mm (most receipt printers)")}</option>
            <option value={58}>{t("58 mm (small printers)")}</option>
          </select>
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={p.autoPrint} onChange={(e) => set({ autoPrint: e.target.checked })} />
          {t("Print the receipt automatically after each sale")}
        </label>
      </div>

      {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
      <div className="row end">
        {p.mode !== "browser" && (
          <button className="btn" disabled={busy} onClick={() => void run(() => checkPrinter(p))}>{t("Test connection")}</button>
        )}
        <button className="btn" disabled={busy} onClick={testPage}>🖨 {t("Print test page")}</button>
        <button className="btn primary" disabled={busy || !dirty} onClick={() => {
          dispatch({ type: "updateSettings", settings: { printer: p } });
          setMsg({ ok: true, text: t("Printer settings saved.") });
        }}>{t("Save printer")}</button>
      </div>
      {preview && (
        <Modal title={t("Printer test page")} onClose={() => setPreview(false)}>
          <PrintPreview doc={testPageDoc({ ...state.settings, printer: p })} paperWidthMm={p.paperWidthMm} />
          <div className="row end">
            <button className="btn" onClick={() => setPreview(false)}>{t("Close")}</button>
            <button className="btn primary" onClick={() => window.print()}>🖨 {t("Print")}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function ServiceSettings() {
  const { state, dispatch } = useStore();
  const [editing, setEditing] = useState<Service | null>(null);
  const categories = [...new Set(state.services.map((s) => s.category))];
  return (
    <section className="panel">
      <div className="row between">
        <h2>{t("Services")}</h2>
        <button className="btn primary" onClick={() => setEditing({ id: newId("s"), name: "", category: categories[0] ?? "General", priceCents: 0, durationMin: 30 })}>{t("+ Add service")}</button>
      </div>
      <table className="data">
        <thead><tr><th>{t("Category")}</th><th>{t("Service")}</th><th className="num">{t("Price")}</th><th className="num">{t("Minutes")}</th><th /></tr></thead>
        <tbody>
          {state.services.length === 0 && (
            <tr><td colSpan={5} className="empty">{t("No services yet. Tap + Add service to add your first one, like \"Gel Manicure\" in \"Manicure\".")}</td></tr>
          )}
          {[...state.services].sort((a, b) => a.category.localeCompare(b.category)).map((s) => (
            <tr key={s.id} className={s.archived ? "voided" : ""}>
              <td>{s.category}</td><td>{s.name}{s.archived && ` ${t("(hidden)")}`}</td>
              <td className="num">{fmt(s.priceCents)}</td><td className="num">{s.durationMin}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setEditing(s)}>{t("Edit")}</button>
                <button className="btn sm" onClick={() => dispatch({ type: "upsertService", service: { ...s, archived: !s.archived } })}>{s.archived ? t("Show") : t("Hide")}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <ServiceForm service={editing} categories={categories} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ServiceForm({ service, categories, onClose }: { service: Service; categories: string[]; onClose: () => void }) {
  const { dispatch } = useStore();
  const [s, setS] = useState(service);
  const [price, setPrice] = useState(centsToInput(service.priceCents));
  const cents = parseMoney(price);
  return (
    <Modal title={service.name ? t("Edit {name}", { name: service.name }) : t("New service")} onClose={onClose}>
      <div className="form-grid">
        <label className="field">{t("Name")}<input autoFocus value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
        <label className="field">{t("Category")}
          <input list="cats" value={s.category} onChange={(e) => setS({ ...s, category: e.target.value })} />
          <datalist id="cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="field">{t("Price ($)")}<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field">{t("Duration (min)")}<input type="number" value={s.durationMin} onChange={(e) => setS({ ...s, durationMin: Math.max(0, Number(e.target.value) || 0) })} /></label>
      </div>
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={!s.name.trim() || !s.category.trim() || cents === null}
          onClick={() => { dispatch({ type: "upsertService", service: { ...s, name: s.name.trim(), category: s.category.trim(), priceCents: cents! } }); onClose(); }}>
          {t("Save")}
        </button>
      </div>
    </Modal>
  );
}

const COLORS = ["#e11d48", "#7c3aed", "#0891b2", "#ea580c", "#16a34a", "#2563eb", "#c026d3", "#ca8a04", "#0d9488", "#475569"];

function StaffSettings() {
  const { state, dispatch } = useStore();
  const [editing, setEditing] = useState<Staff | null>(null);
  return (
    <section className="panel">
      <div className="row between">
        <h2>{t("Technicians")}</h2>
        <button className="btn primary" onClick={() => setEditing({ id: newId("t"), name: "", color: COLORS[state.staff.length % COLORS.length], commissionPct: 60, active: true, payType: "commission" })}>{t("+ Add technician")}</button>
      </div>
      <table className="data">
        <thead><tr><th>{t("Name")}</th><th className="num">{t("Pay")}</th><th>{t("Status")}</th><th /></tr></thead>
        <tbody>
          {state.staff.length === 0 && (
            <tr><td colSpan={4} className="empty">{t("No technicians yet. Tap + Add technician for each person who does services.")}</td></tr>
          )}
          {state.staff.map((s) => (
            <tr key={s.id} className={s.active ? "" : "voided"}>
              <td><span className="dot" style={{ background: s.color }} /> {s.name}</td>
              <td className="num">{s.payType === "hourly" ? t("{amount}/hour", { amount: fmt(s.hourlyCents ?? 0) }) : `${s.commissionPct}%`}</td>
              <td>{s.active ? t("Active") : t("Inactive")}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setEditing(s)}>{t("Edit")}</button>
                <button className="btn sm" onClick={() => dispatch({ type: "upsertStaff", staff: { ...s, active: !s.active } })}>{s.active ? t("Deactivate") : t("Activate")}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <StaffForm staff={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function StaffForm({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { dispatch } = useStore();
  const [s, setS] = useState(staff);
  const [rate, setRate] = useState(staff.hourlyCents ? centsToInput(staff.hourlyCents) : "");
  const hourly = s.payType === "hourly";
  const hourlyCents = parseMoney(rate);
  const save = () => {
    dispatch({ type: "upsertStaff", staff: { ...s, name: s.name.trim(), hourlyCents: hourlyCents ?? s.hourlyCents } });
    onClose();
  };
  return (
    <Modal title={staff.name ? t("Edit {name}", { name: staff.name }) : t("New technician")} onClose={onClose}>
      <div className="form-grid">
        <label className="field span2">{t("Name")}<input autoFocus value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
        <label className="field">{t("How they are paid")}
          <select value={s.payType ?? "commission"} onChange={(e) => setS({ ...s, payType: e.target.value as PayType })}>
            <option value="commission">{t("Commission")}</option>
            <option value="hourly">{t("Hourly")}</option>
          </select>
        </label>
        {hourly
          ? <label className="field">{t("Hourly rate ($)")}<input inputMode="decimal" placeholder="15.00" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
          : <label className="field">{t("Commission (%)")}<input type="number" value={s.commissionPct} onChange={(e) => setS({ ...s, commissionPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></label>}
      </div>
      <label className="field checkbox">
        <input type="checkbox" checked={!s.noTurns} onChange={(e) => setS({ ...s, noTurns: !e.target.checked })} />
        {t("Does services and takes turns")}
      </label>
      {s.noTurns && <p className="muted small">{t("For the front desk: they clock in on the Register for their hours but are not on the turn list.")}</p>}
      {hourly && <p className="muted small">{t("Hours come from Clock in and Out on the Register. You can fix them in Payroll.")}</p>}
      <div className="chips">
        {COLORS.map((c) => (
          <button key={c} className={`swatch ${s.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setS({ ...s, color: c })} aria-label={c} />
        ))}
      </div>
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={!s.name.trim() || (hourly && !hourlyCents)} onClick={save}>{t("Save")}</button>
      </div>
    </Modal>
  );
}

/** Sign-in accounts, your own password and the owner and staff codes. All kept on the server. */
function AccountSettings() {
  const [me, setMe] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [newPass, setNewPass] = useState("");
  const [current, setCurrent] = useState("");
  const [mine, setMine] = useState("");
  const [ownerAccount, setOwnerAccount] = useState("");
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPass, setResetPass] = useState("");
  const [newCode, setNewCode] = useState("");
  const [codeFor, setCodeFor] = useState<Account | null>(null);
  const [code, setCode] = useState("");
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  const load = useCallback(() => {
    getMe().then((m) => { setMe(m.username); setOwnerAccount(m.ownerAccount); }, () => {});
    listAccounts().then(setAccounts, (e: Error) => setMsg({ ok: false, text: t(e.message) }));
  }, []);
  useEffect(load, [load]);

  const run = async (work: () => Promise<unknown>, done: string, after?: () => void) => {
    setMsg(null);
    try {
      await work();
      setMsg({ ok: true, text: done });
      after?.();
      load();
    } catch (e) {
      setMsg({ ok: false, text: t((e as Error).message) });
    }
  };

  return (
    <section className="panel">
      {msg && <p className={msg.ok ? "ok" : "error"} role="status">{msg.text}</p>}

      <h2>{t("Accounts")}</h2>
      <p className="muted small">{t("Everyone signs in with an account before they can open the POS. Each device stays signed in for 30 days.")}</p>
      <p className="muted small">{t("You can also give each person their own code. It opens the same screens as the staff code, on any device, and you can change it without telling everyone else.")}</p>
      <table className="data">
        <thead><tr><th>{t("Username")}</th><th>{t("Added")}</th><th>{t("Own code")}</th><th /></tr></thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.username}>
              <td>{a.username}{a.username === me && <span className="muted"> {t("(you)")}</span>}{a.username === ownerAccount && <span className="muted"> {t("(owner)")}</span>}</td>
              <td>{new Date(a.createdAt).toLocaleDateString(locale())}</td>
              <td>{a.hasCode ? "✓" : "–"}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => { setCodeFor(a); setCode(""); }}>{a.hasCode ? t("Change code") : t("Add code")}</button>
                <button className="btn sm" onClick={() => { setResetFor(a.username); setResetPass(""); }}>{t("Reset password")}</button>
                {a.username !== me && a.username !== ownerAccount && (
                  <button className="btn sm danger-outline" onClick={() => {
                    if (window.confirm(t("Remove the account \"{name}\"? Devices signed in with it are signed out.", { name: a.username }))) {
                      void run(() => removeAccount(a.username), t("Removed {name}.", { name: a.username }));
                    }
                  }}>{t("Remove {name}", { name: a.username })}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>{t("Add an account")}</h3>
      <div className="form-grid">
        <label className="field">{t("Username")}<input value={newName} autoComplete="off" autoCapitalize="none" onChange={(e) => setNewName(e.target.value)} placeholder={t("e.g. frontdesk")} /></label>
        <label className="field">{t("Password (8+ characters)")}<input type="password" autoComplete="new-password" value={newPass} onChange={(e) => setNewPass(e.target.value)} /></label>
        <label className="field">{t("Own code (optional, 4–8 digits)")}<input type="password" inputMode="numeric" autoComplete="off" value={newCode} onChange={(e) => setNewCode(digits(e.target.value))} /></label>
      </div>
      <div className="row end">
        <button className="btn primary" disabled={!newName.trim() || newPass.length < 8 || (!!newCode && newCode.length < 4)}
          onClick={() => run(() => addAccount(newName, newPass, newCode), t("Added {name}.", { name: newName.trim().toLowerCase() }), () => { setNewName(""); setNewPass(""); setNewCode(""); })}>
          {t("Add account")}
        </button>
      </div>

      <h2>{t("Your password")}</h2>
      <div className="form-grid">
        <label className="field">{t("Current password")}<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label className="field">{t("New password (8+ characters)")}<input type="password" autoComplete="new-password" value={mine} onChange={(e) => setMine(e.target.value)} /></label>
      </div>
      <p className="muted small">{t("Your other devices are signed out when you change it.")}</p>
      <div className="row end">
        <button className="btn primary" disabled={!current || mine.length < 8}
          onClick={() => run(() => changeMyPassword(current, mine), t("Password changed."), () => { setCurrent(""); setMine(""); })}>
          {t("Change my password")}
        </button>
      </div>

      <h2>{t("Codes")}</h2>
      <p className="muted small">{t("Other devices have to enter the new code after you change it. The server checks the codes; they are never sent to devices.")}</p>
      <CodeForm level="owner" title={t("Owner code")} help={t("Only for you. Opens Payroll and Settings, and works anywhere the staff code does.")}
        onSave={(pin, done) => run(() => setPin("owner", pin), t("Owner code changed."), done)} />
      <CodeForm level="staff" title={t("Staff code")} help={t("Shared by your team. Opens the Register, Customers, Gift cards and Reports, and confirms voids. Check-in needs no code.")}
        onSave={(pin, done) => run(() => setPin("staff", pin), t("Staff code changed."), done)} />

      {codeFor && (
        <Modal title={t("Code for {name}", { name: codeFor.username })} onClose={() => setCodeFor(null)}>
          <form onSubmit={(e) => {
            e.preventDefault();
            const who = codeFor.username;
            setCodeFor(null);
            void run(() => setAccountPin(who, code), t("New code set for {name}.", { name: who }));
          }}>
            <label className="field">{t("New code (4–8 digits)")}
              <input inputMode="numeric" autoComplete="off" autoFocus value={code} onChange={(e) => setCode(digits(e.target.value))} />
            </label>
            <p className="muted small">{t("Write it down for {name}: it can't be shown again, only changed. Devices opened with the old code lock.", { name: codeFor.username })}</p>
            <div className="row end">
              {codeFor.hasCode && (
                <button className="btn danger-outline" type="button" onClick={() => {
                  const who = codeFor.username;
                  setCodeFor(null);
                  void run(() => setAccountPin(who, ""), t("Removed the code of {name}.", { name: who }));
                }}>{t("Remove code")}</button>
              )}
              <button className="btn" type="button" onClick={() => setCodeFor(null)}>{t("Cancel")}</button>
              <button className="btn primary" type="submit" disabled={code.length < 4}>{t("Save code")}</button>
            </div>
          </form>
        </Modal>
      )}
      {resetFor && (
        <Modal title={t("New password for {name}", { name: resetFor })} onClose={() => setResetFor(null)}>
          <label className="field">{t("New password (8+ characters)")}
            <input type="password" autoComplete="new-password" autoFocus value={resetPass} onChange={(e) => setResetPass(e.target.value)} />
          </label>
          <p className="muted small">{resetFor === me ? t("Your other devices are signed out.") : t("Devices signed in as {name} are signed out.", { name: resetFor })}</p>
          <div className="row end">
            <button className="btn" onClick={() => setResetFor(null)}>{t("Cancel")}</button>
            <button className="btn primary" disabled={resetPass.length < 8}
              onClick={() => { const who = resetFor; setResetFor(null); void run(() => resetPassword(who, resetPass), t("New password set for {name}.", { name: who })); }}>
              {t("Set password")}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function CodeForm({ level, title, help, onSave }: {
  level: Level; title: string; help: string; onSave: (pin: string, done: () => void) => Promise<void>;
}) {
  const [pin, setValue] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); void onSave(pin, () => setValue("")); }}>
      <h3>{title}</h3>
      <p className="muted small">{help}</p>
      <div className="form-grid">
        <label className="field">{level === "owner" ? t("New owner code (4–8 digits)") : t("New staff code (4–8 digits)")}
          <input inputMode="numeric" type="password" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} />
        </label>
      </div>
      <div className="row end">
        <button className="btn primary" type="submit" disabled={!/^\d{4,8}$/.test(pin)}>{level === "owner" ? t("Change owner code") : t("Change staff code")}</button>
      </div>
    </form>
  );
}

function DataSettings() {
  const { state, dispatch, status } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  const importFile = async (file: File) => {
    try {
      const data = JSON.parse(await file.text()) as PosState;
      if (!data.settings || !Array.isArray(data.tickets) || !Array.isArray(data.services)) throw new Error("bad");
      dispatch({ type: "replaceState", state: normalizeState(data) });
      setMsg(t("Restored backup: {tickets} tickets, {customers} customers.", { tickets: data.tickets.length, customers: data.customers?.length ?? 0 }));
    } catch {
      setMsg(t("That file is not a POS UniJV backup."));
    }
  };

  return (
    <section className="panel">
      <h2>{t("Backup")}</h2>
      <p>
        {status === "local"
          ? t("Your data is saved in this browser on this device.")
          : t("Your data is saved on the POS server and shared by every device. The server also keeps a copy for each of the last 30 days in its data/backups folder.")}{" "}
        {t("Download a backup every day and keep it somewhere safe (USB drive, Google Drive).")}
      </p>
      <div className="row">
        <button className="btn primary" onClick={() => download(`pos-unijv-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2), "application/json")}>
          ⬇ {t("Download backup")}
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>⬆ {t("Restore from backup")}</button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
      </div>
      {msg && <p className="ok">{msg}</p>}
      <h2>{t("Danger zone")}</h2>
      <button className="btn danger" onClick={() => setConfirmReset(true)}>{t("Erase all data")}</button>
      {confirmReset && (
        <CodePrompt level="owner" title={t("Erase ALL tickets, customers and gift cards?")} onCancel={() => setConfirmReset(false)}
          onConfirm={() => { dispatch({ type: "replaceState", state: seedState() }); setConfirmReset(false); setMsg(t("All data erased.")); }} />
      )}
    </section>
  );
}
