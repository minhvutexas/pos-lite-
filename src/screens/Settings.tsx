import { useCallback, useEffect, useRef, useState } from "react";
import { centsToInput, fmt, parseMoney } from "../domain/money";
import { testPageDoc } from "../domain/printDoc";
import { normalizeState, seedState } from "../domain/seed";
import type { PosState, PrinterSettings, Service, Settings as SettingsT, Staff } from "../domain/types";
import { addAccount, changeMyPassword, getMe, listAccounts, removeAccount, resetPassword, setPin, type Account } from "../state/account";
import { checkPrinter, listServerPrinters, printOnServer, serverPrintingAvailable } from "../state/printing";
import { newId, useStore } from "../state/store";
import { download, Modal, PinPrompt, PrintPreview } from "../ui/common";

const TABS = { salon: "Salon & checkout", printer: "Receipt printer", services: "Services", staff: "Technicians", accounts: "Accounts", data: "Backup & data" };

export function Settings() {
  const { status } = useStore();
  const [tab, setTab] = useState<keyof typeof TABS>(() => {
    const want = window.location.hash.split("/")[2] ?? "";
    return want in TABS ? (want as keyof typeof TABS) : "salon";
  });
  // Accounts live on the POS server; without one (plain file hosting) there is no sign-in.
  const tabs = (Object.keys(TABS) as (keyof typeof TABS)[]).filter((t) => t !== "accounts" || status !== "local");
  return (
    <div className="page">
      <div className="page-head"><h1>Settings</h1></div>
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t} className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>{TABS[t]}</button>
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
  const pinOk = !pinHere || /^\d{4,8}$/.test(s.managerPin);

  return (
    <section className="panel">
      <div className="form-grid">
        <label className="field">Salon name<input value={s.salonName} onChange={(e) => set("salonName", e.target.value)} /></label>
        <label className="field">Phone<input value={s.phone} onChange={(e) => set("phone", e.target.value)} /></label>
        <label className="field span2">Address<input value={s.address} onChange={(e) => set("address", e.target.value)} /></label>
        <label className="field">Sales tax on services (%)<input type="number" step="0.01" value={s.taxRatePct} onChange={(e) => set("taxRatePct", num(e.target.value))} /></label>
        <label className="field">Half turn when tech's ticket is under ($)<input inputMode="decimal" value={halfTurn} onChange={(e) => { setHalfTurn(e.target.value); setSaved(false); }} /></label>
        <label className="field">Reward points per $1 spent<input type="number" step="0.1" value={s.pointsPerDollar} onChange={(e) => set("pointsPerDollar", num(e.target.value))} /></label>
        <label className="field">Value of 1 point (cents)<input type="number" value={s.pointValueCents} onChange={(e) => set("pointValueCents", Math.floor(num(e.target.value)))} /></label>
        {pinHere && <label className="field">Manager PIN (4–8 digits)<input inputMode="numeric" value={s.managerPin} onChange={(e) => set("managerPin", e.target.value.replace(/\D/g, ""))} /></label>}
        <label className="field span2">Receipt footer<input value={s.receiptFooter} onChange={(e) => set("receiptFooter", e.target.value)} /></label>
      </div>
      <p className="muted small">With these settings, 100 points = {fmt(100 * s.pointValueCents)} off.</p>
      <div className="row end">
        {saved && <span className="ok">Saved.</span>}
        <button className="btn primary" disabled={!pinOk} onClick={() => {
          // The printer has its own tab and Save button; don't overwrite it from here.
          const settings: Partial<SettingsT> = { ...s, printer: state.settings.printer, halfTurnBelowCents: parseMoney(halfTurn) ?? s.halfTurnBelowCents };
          if (!pinHere) delete settings.managerPin;
          dispatch({ type: "updateSettings", settings });
          setSaved(true);
        }}>Save settings</button>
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
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, []);
  useEffect(() => {
    if (p.mode === "cups" && hasServer) void refreshCups();
  }, [p.mode, hasServer, refreshCups]);

  const run = async (what: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await what() });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const testPage = () => {
    if (p.mode === "browser") return setPreview(true);
    void run(async () => {
      await printOnServer(p, testPageDoc({ ...state.settings, printer: p }));
      return "Test page sent. Check the printer.";
    });
  };

  return (
    <section className="panel">
      <h2>Receipt printer</h2>
      <div className="pick-list">
        {(Object.keys(PRINTER_MODES) as PrinterSettings["mode"][]).map((m) => {
          const needsServer = m !== "browser" && !hasServer;
          return (
            <label key={m} className={`pick ${p.mode === m ? "on" : ""} ${needsServer ? "muted" : ""}`}>
              <input type="radio" name="printer-mode" checked={p.mode === m} disabled={needsServer} onChange={() => set({ mode: m })} />{" "}
              <b>{PRINTER_MODES[m].label}</b>
              {needsServer && (
                <span className="small">
                  {status !== "local" ? " (turned off on this server: use the print dialog)" : " (needs the POS server, start.sh)"}
                </span>
              )}
            </label>
          );
        })}
      </div>
      <p className="muted small">{PRINTER_MODES[p.mode].help}</p>

      <div className="form-grid">
        {p.mode === "network" && (
          <>
            <label className="field">Printer IP address
              <input value={p.host} placeholder="192.168.1.50" onChange={(e) => set({ host: e.target.value.trim() })} />
            </label>
            <label className="field">Port
              <input type="number" value={p.port} onChange={(e) => set({ port: Math.floor(Number(e.target.value) || 0) })} />
            </label>
          </>
        )}
        {p.mode === "cups" && (
          <label className="field span2">Printer
            <div className="row">
              <select value={p.cupsName} onChange={(e) => set({ cupsName: e.target.value })}>
                <option value="">{cups === null ? "Looking for printers…" : "— Pick a printer —"}</option>
                {p.cupsName && !cups?.printers.some((x) => x.name === p.cupsName) && <option value={p.cupsName}>{p.cupsName} (not found)</option>}
                {cups?.printers.map((x) => <option key={x.name} value={x.name}>{x.name} · {x.status}</option>)}
              </select>
              <button className="btn sm" onClick={() => void refreshCups()}>Refresh</button>
            </div>
            {cups && !cups.installed && <span className="error small">CUPS is not installed on the server. Run: sudo apt install cups</span>}
            {cups?.installed && cups.printers.length === 0 && <span className="muted small">No printers installed in CUPS yet.</span>}
          </label>
        )}
        <label className="field">Paper width
          <select value={p.paperWidthMm} onChange={(e) => set({ paperWidthMm: Number(e.target.value) as 58 | 80 })}>
            <option value={80}>80 mm (most receipt printers)</option>
            <option value={58}>58 mm (small printers)</option>
          </select>
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={p.autoPrint} onChange={(e) => set({ autoPrint: e.target.checked })} />
          Print the receipt automatically after each sale
        </label>
      </div>

      {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
      <div className="row end">
        {p.mode !== "browser" && (
          <button className="btn" disabled={busy} onClick={() => void run(() => checkPrinter(p))}>Test connection</button>
        )}
        <button className="btn" disabled={busy} onClick={testPage}>🖨 Print test page</button>
        <button className="btn primary" disabled={busy || !dirty} onClick={() => {
          dispatch({ type: "updateSettings", settings: { printer: p } });
          setMsg({ ok: true, text: "Printer settings saved." });
        }}>Save printer</button>
      </div>
      {preview && (
        <Modal title="Printer test page" onClose={() => setPreview(false)}>
          <PrintPreview doc={testPageDoc({ ...state.settings, printer: p })} paperWidthMm={p.paperWidthMm} />
          <div className="row end">
            <button className="btn" onClick={() => setPreview(false)}>Close</button>
            <button className="btn primary" onClick={() => window.print()}>🖨 Print</button>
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
        <h2>Services</h2>
        <button className="btn primary" onClick={() => setEditing({ id: newId("s"), name: "", category: categories[0] ?? "General", priceCents: 0, durationMin: 30 })}>+ Add service</button>
      </div>
      <table className="data">
        <thead><tr><th>Category</th><th>Service</th><th className="num">Price</th><th className="num">Minutes</th><th /></tr></thead>
        <tbody>
          {state.services.length === 0 && (
            <tr><td colSpan={5} className="empty">No services yet. Tap <b>+ Add service</b> to add your first one, like "Gel Manicure" in "Manicure".</td></tr>
          )}
          {[...state.services].sort((a, b) => a.category.localeCompare(b.category)).map((s) => (
            <tr key={s.id} className={s.archived ? "voided" : ""}>
              <td>{s.category}</td><td>{s.name}{s.archived && " (hidden)"}</td>
              <td className="num">{fmt(s.priceCents)}</td><td className="num">{s.durationMin}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setEditing(s)}>Edit</button>
                <button className="btn sm" onClick={() => dispatch({ type: "upsertService", service: { ...s, archived: !s.archived } })}>{s.archived ? "Show" : "Hide"}</button>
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
    <Modal title={service.name ? `Edit ${service.name}` : "New service"} onClose={onClose}>
      <div className="form-grid">
        <label className="field">Name<input autoFocus value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
        <label className="field">Category
          <input list="cats" value={s.category} onChange={(e) => setS({ ...s, category: e.target.value })} />
          <datalist id="cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="field">Price ($)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field">Duration (min)<input type="number" value={s.durationMin} onChange={(e) => setS({ ...s, durationMin: Math.max(0, Number(e.target.value) || 0) })} /></label>
      </div>
      <div className="row end">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!s.name.trim() || !s.category.trim() || cents === null}
          onClick={() => { dispatch({ type: "upsertService", service: { ...s, name: s.name.trim(), category: s.category.trim(), priceCents: cents! } }); onClose(); }}>
          Save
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
        <h2>Technicians</h2>
        <button className="btn primary" onClick={() => setEditing({ id: newId("t"), name: "", color: COLORS[state.staff.length % COLORS.length], commissionPct: 60, active: true })}>+ Add technician</button>
      </div>
      <table className="data">
        <thead><tr><th>Name</th><th className="num">Commission</th><th>Status</th><th /></tr></thead>
        <tbody>
          {state.staff.length === 0 && (
            <tr><td colSpan={4} className="empty">No technicians yet. Tap <b>+ Add technician</b> for each person who does services.</td></tr>
          )}
          {state.staff.map((s) => (
            <tr key={s.id} className={s.active ? "" : "voided"}>
              <td><span className="dot" style={{ background: s.color }} /> {s.name}</td>
              <td className="num">{s.commissionPct}%</td>
              <td>{s.active ? "Active" : "Inactive"}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setEditing(s)}>Edit</button>
                <button className="btn sm" onClick={() => dispatch({ type: "upsertStaff", staff: { ...s, active: !s.active } })}>{s.active ? "Deactivate" : "Activate"}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <Modal title={editing.name ? `Edit ${editing.name}` : "New technician"} onClose={() => setEditing(null)}>
          <div className="form-grid">
            <label className="field">Name<input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
            <label className="field">Commission (%)<input type="number" value={editing.commissionPct} onChange={(e) => setEditing({ ...editing, commissionPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></label>
          </div>
          <div className="chips">
            {COLORS.map((c) => (
              <button key={c} className={`swatch ${editing.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setEditing({ ...editing, color: c })} aria-label={c} />
            ))}
          </div>
          <div className="row end">
            <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" disabled={!editing.name.trim()} onClick={() => { dispatch({ type: "upsertStaff", staff: { ...editing, name: editing.name.trim() } }); setEditing(null); }}>Save</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Sign-in accounts, your own password and the manager PIN. All kept on the server. */
function AccountSettings() {
  const [me, setMe] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [newPass, setNewPass] = useState("");
  const [current, setCurrent] = useState("");
  const [mine, setMine] = useState("");
  const [pin, setPinValue] = useState("");
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPass, setResetPass] = useState("");

  const load = useCallback(() => {
    getMe().then((m) => setMe(m.username), () => {});
    listAccounts().then(setAccounts, (e: Error) => setMsg({ ok: false, text: e.message }));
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
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <section className="panel">
      {msg && <p className={msg.ok ? "ok" : "error"} role="status">{msg.text}</p>}

      <h2>Accounts</h2>
      <p className="muted small">Everyone signs in with an account before they can open the POS. Each device stays signed in for 30 days.</p>
      <table className="data">
        <thead><tr><th>Username</th><th>Added</th><th /></tr></thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.username}>
              <td>{a.username}{a.username === me && <span className="muted"> (you)</span>}</td>
              <td>{new Date(a.createdAt).toLocaleDateString()}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => { setResetFor(a.username); setResetPass(""); }}>Reset password</button>
                {a.username !== me && (
                  <button className="btn sm danger-outline" onClick={() => {
                    if (window.confirm(`Remove the account "${a.username}"? Devices signed in with it are signed out.`)) {
                      void run(() => removeAccount(a.username), `Removed ${a.username}.`);
                    }
                  }}>Remove {a.username}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Add an account</h3>
      <div className="form-grid">
        <label className="field">Username<input value={newName} autoComplete="off" autoCapitalize="none" onChange={(e) => setNewName(e.target.value)} placeholder="e.g. frontdesk" /></label>
        <label className="field">Password (8+ characters)<input type="password" autoComplete="new-password" value={newPass} onChange={(e) => setNewPass(e.target.value)} /></label>
      </div>
      <div className="row end">
        <button className="btn primary" disabled={!newName.trim() || newPass.length < 8}
          onClick={() => run(() => addAccount(newName, newPass), `Added ${newName.trim().toLowerCase()}.`, () => { setNewName(""); setNewPass(""); })}>
          Add account
        </button>
      </div>

      <h2>Your password</h2>
      <div className="form-grid">
        <label className="field">Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label className="field">New password (8+ characters)<input type="password" autoComplete="new-password" value={mine} onChange={(e) => setMine(e.target.value)} /></label>
      </div>
      <p className="muted small">Your other devices are signed out when you change it.</p>
      <div className="row end">
        <button className="btn primary" disabled={!current || mine.length < 8}
          onClick={() => run(() => changeMyPassword(current, mine), "Password changed.", () => { setCurrent(""); setMine(""); })}>
          Change my password
        </button>
      </div>

      <h2>Manager PIN</h2>
      <p className="muted small">Opens Reports and Settings and confirms voids. The server checks it; it is never sent to devices.</p>
      <div className="form-grid">
        <label className="field">New PIN (4–8 digits)<input inputMode="numeric" type="password" autoComplete="off" value={pin} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))} /></label>
      </div>
      <div className="row end">
        <button className="btn primary" disabled={!/^\d{4,8}$/.test(pin)}
          onClick={() => run(() => setPin(pin), "Manager PIN changed.", () => setPinValue(""))}>
          Change PIN
        </button>
      </div>

      {resetFor && (
        <Modal title={`New password for ${resetFor}`} onClose={() => setResetFor(null)}>
          <label className="field">New password (8+ characters)
            <input type="password" autoComplete="new-password" autoFocus value={resetPass} onChange={(e) => setResetPass(e.target.value)} />
          </label>
          <p className="muted small">{resetFor === me ? "Your other devices are signed out." : `Devices signed in as ${resetFor} are signed out.`}</p>
          <div className="row end">
            <button className="btn" onClick={() => setResetFor(null)}>Cancel</button>
            <button className="btn primary" disabled={resetPass.length < 8}
              onClick={() => { const who = resetFor; setResetFor(null); void run(() => resetPassword(who, resetPass), `New password set for ${who}.`); }}>
              Set password
            </button>
          </div>
        </Modal>
      )}
    </section>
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
      setMsg(`Restored backup: ${data.tickets.length} tickets, ${data.customers?.length ?? 0} customers.`);
    } catch {
      setMsg("That file is not a POS UniJV backup.");
    }
  };

  return (
    <section className="panel">
      <h2>Backup</h2>
      <p>
        {status === "local"
          ? "Your data is saved in this browser on this device."
          : "Your data is saved on the POS server and shared by every device. The server also keeps a copy for each of the last 30 days in its data/backups folder."}{" "}
        Download a backup every day and keep it somewhere safe (USB drive, Google Drive).
      </p>
      <div className="row">
        <button className="btn primary" onClick={() => download(`pos-unijv-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2), "application/json")}>
          ⬇ Download backup
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>⬆ Restore from backup</button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
      </div>
      {msg && <p className="ok">{msg}</p>}
      <h2>Danger zone</h2>
      <button className="btn danger" onClick={() => setConfirmReset(true)}>Erase all data</button>
      {confirmReset && (
        <PinPrompt title="Erase ALL tickets, customers and gift cards?" onCancel={() => setConfirmReset(false)}
          onConfirm={() => { dispatch({ type: "replaceState", state: seedState() }); setConfirmReset(false); setMsg("All data erased."); }} />
      )}
    </section>
  );
}
