import { useEffect, useState } from "react";
import { CheckIn } from "./screens/CheckIn";
import { Customers } from "./screens/Customers";
import { GiftCards } from "./screens/GiftCards";
import { Payroll } from "./screens/Payroll";
import { Register } from "./screens/Register";
import { Reports } from "./screens/Reports";
import { Settings } from "./screens/Settings";
import { getMe, signOut } from "./state/account";
import { usePlan } from "./state/plan";
import { useStore } from "./state/store";
import { lock, useLocks, useLockWatch } from "./state/locks";
import { CodeGate } from "./ui/codes";
import { LangSwitch, SyncBadge } from "./ui/common";
import { locale, t } from "./i18n/lang";

const SCREENS = {
  register: { label: "Register", icon: "🧾" },
  checkin: { label: "Check-in", icon: "📲" },
  customers: { label: "Customers", icon: "👥" },
  giftcards: { label: "Gift cards", icon: "🎁" },
  reports: { label: "Reports", icon: "📊" },
  payroll: { label: "Payroll", icon: "💵" },
  settings: { label: "Settings", icon: "⚙️" },
} as const;
type ScreenId = keyof typeof SCREENS;

/** Customers use Check-in, so it needs no code. Payroll and Settings need the owner's, the rest the staff code. */
const OWNER_SCREENS: readonly ScreenId[] = ["payroll", "settings"];

function screenFromHash(): ScreenId {
  // "#/settings/services" opens Settings on its Services tab.
  const h = window.location.hash.replace("#/", "").split("/")[0];
  return h in SCREENS ? (h as ScreenId) : "register";
}

export default function App() {
  const { state } = useStore();
  const [screen, setScreen] = useState<ScreenId>(screenFromHash);
  const kiosk = new URLSearchParams(window.location.search).has("kiosk");
  const plan = usePlan();
  // Gift cards stay hidden until the site owner turns them on for this salon.
  const giftCardsOn = plan?.giftCards === true;
  const ownerScreen = OWNER_SCREENS.includes(screen);
  useLockWatch(ownerScreen && !kiosk);

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (kiosk) return <CheckIn />;

  const waiting = state.tickets.filter((t) => t.status === "open").length;

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <span className="logo">U</span>
          <div>
            <b>POS UniJV</b>
            <small>{state.settings.salonName}</small>
          </div>
        </div>
        {(Object.keys(SCREENS) as ScreenId[]).filter((id) => id !== "giftcards" || giftCardsOn).map((id) => (
          <a key={id} href={`#/${id}`} className={`nav-item ${screen === id ? "active" : ""}`}>
            <span className="nav-icon">{SCREENS[id].icon}</span>
            <span className="nav-label">{t(SCREENS[id].label)}</span>
            {id === "register" && waiting > 0 && <span className="badge">{waiting}</span>}
          </a>
        ))}
        <a className="nav-item kiosk-link" href="?kiosk" target="_blank" rel="noreferrer">
          <span className="nav-icon">🖥️</span>
          <span className="nav-label">{t("Open kiosk")}</span>
        </a>
        <SyncBadge />
        <LockButton />
        <SignedIn />
        <LangSwitch />
        <Clock />
      </nav>
      <main className="main">
        {screen === "checkin" ? <CheckIn /> : (
          <CodeGate key={ownerScreen ? "owner" : "staff"} level={ownerScreen ? "owner" : "staff"}>
            {screen === "register" && <Register />}
            {screen === "customers" && <Customers />}
            {screen === "giftcards" && (giftCardsOn ? <GiftCards /> : plan && <div className="page"><h1>{t("Gift cards")}</h1><p className="muted">{t("Gift cards are not part of your plan yet. Contact us to turn them on.")}</p></div>)}
            {screen === "reports" && <Reports />}
            {screen === "payroll" && <Payroll />}
            {screen === "settings" && <Settings />}
          </CodeGate>
        )}
      </main>
    </div>
  );
}

/** Asks for the staff code again, for when the front desk is left alone. Unlocking needs the server. */
function LockButton() {
  const { status } = useStore();
  const { staff } = useLocks();
  if (!staff) return null;
  return (
    <button className="btn sm ghost lock-btn" disabled={status === "offline" || status === "connecting"} onClick={() => lock("staff")} title={t("Lock this device")}>
      🔒 <span className="nav-label">{t("Lock this device")}</span>
    </button>
  );
}

/** Who is signed in on this device, with a sign-out button. Only with the POS server. */
function SignedIn() {
  const { status } = useStore();
  const [name, setName] = useState("");
  useEffect(() => {
    if (status === "online" && !name) getMe().then((me) => setName(me.username), () => {});
  }, [status, name]);
  if (status === "local" || !name) return null;
  return (
    <div className="signed-in">
      <span className="nav-label" title={t("Signed in as {name}", { name })}>👤 {name}</span>
      <button className="btn sm ghost" onClick={signOut}>{t("Sign out")}</button>
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="clock">
      <b>{now.toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" })}</b>
      <small>{now.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" })}</small>
    </div>
  );
}
