import { planOf, type SalonRecord } from "./salons";
import { CUSTOMER_LIMITS, FREE_CUSTOMER_LIMIT } from "../src/domain/plan";
import { LANG_NAMES, translate, type Lang, type Vars } from "../src/i18n/i18n";

/**
 * The public pages around the app: the introduction (landing) page, salon sign-up, and the
 * site owner's approval page. Plain HTML from the server, no scripts, so they load fast on any
 * device and work with the strict Content-Security-Policy in html().
 */

export const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** reviewUrl: where "Satisfied" on the introduction page sends people (a Google review link). */
export type Contact = { email: string; phone: string; reviewUrl?: string };

/**
 * Contact shown on the introduction page. Change with POS_CONTACT_EMAIL / POS_CONTACT_PHONE,
 * and set POS_REVIEW_URL to your Google "Get review link" address.
 */
export const DEFAULT_REVIEW_URL = "https://g.page/r/CS5usO7Cnoh-EAI/review";

export function contactFromEnv(env: NodeJS.ProcessEnv = process.env): Contact {
  return {
    email: env.POS_CONTACT_EMAIL || "jimmyvu@unijv.com",
    phone: env.POS_CONTACT_PHONE || "(346) 672-9523",
    reviewUrl: env.POS_REVIEW_URL || DEFAULT_REVIEW_URL,
  };
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export const ICON =
  "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22%2318181b%22/%3E%3Ctext x=%2216%22 y=%2223%22 font-size=%2220%22 font-family=%22Arial%22 font-weight=%22bold%22 fill=%22white%22 text-anchor=%22middle%22%3EU%3C/text%3E%3C/svg%3E";

const BASE_CSS = `
  :root { --ink: #18181b; --ink-2: #3f3f46; --muted: #71717a; --line: #e4e4e7; --soft: #f4f4f5; --bg: #fafafa;
    --accent: #7c3aed; --accent-soft: #f5f3ff; --ok: #15803d; --bad: #b91c1c;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); background: var(--bg); }
  * { box-sizing: border-box; }
  body { margin: 0; line-height: 1.5; -webkit-font-smoothing: antialiased; }
  a { color: inherit; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 24px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 18px;
    border-radius: 10px; font: inherit; font-weight: 600; font-size: 0.95rem; text-decoration: none; cursor: pointer;
    border: 1px solid var(--line); background: #fff; color: var(--ink); }
  .btn.primary { background: var(--ink); border-color: var(--ink); color: #fff; }
  .btn.primary:hover { background: #27272a; }
  .btn:hover { border-color: #d4d4d8; }
  .btn:focus-visible, a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .logo { width: 32px; height: 32px; border-radius: 8px; background: var(--ink); color: #fff; display: inline-grid;
    place-items: center; font-weight: 700; flex: none; }
  .brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 700; text-decoration: none; }
  label { display: block; font-size: 0.9rem; font-weight: 500; color: var(--ink-2); }
  input { display: block; width: 100%; margin-top: 6px; font: inherit; padding: 0.6rem 0.75rem; min-height: 44px;
    border: 1px solid var(--line); border-radius: 10px; color: var(--ink); background: #fff; }
  input:focus { outline: 2px solid var(--accent); outline-offset: 1px; border-color: transparent; }
  .hint { display: block; font-size: 0.82rem; color: var(--muted); margin-top: 6px; font-weight: 400; }
  .error { background: #fef2f2; color: var(--bad); border: 1px solid #fecaca; border-radius: 10px; padding: 10px 12px; font-size: 0.9rem; margin: 0 0 16px; }
  .notice { background: var(--accent-soft); color: #4c1d95; border-radius: 10px; padding: 10px 12px; font-size: 0.9rem; margin: 0 0 16px; }
  .lang-link { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--line);
    background: #fff; font-size: 0.88rem; font-weight: 600; text-decoration: none; color: var(--ink-2); white-space: nowrap; }
  .lang-link:hover { border-color: #d4d4d8; }
  .box-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
`;

/** A link that switches this device to the other language, then comes back to `next`. */
export function langLink(lang: Lang, next: string): string {
  const other: Lang = lang === "vi" ? "en" : "vi";
  return `<a class="lang-link" href="/lang?set=${other}&amp;next=${encodeURIComponent(next)}" lang="${other}" hreflang="${other}"><span aria-hidden="true">🌐</span>${LANG_NAMES[other]}</a>`;
}

const tr = (lang: Lang) => (text: string, vars?: Vars) => translate(lang, text, vars);

/**
 * Cloudflare's "Email Address Obfuscation" replaces email addresses with a script that writes
 * them back in. These pages allow no scripts (see html() in http.ts), so the addresses showed up
 * blank. The email_off comments around the body tell Cloudflare to leave them alone.
 */
function page(title: string, body: string, extraCss = "", { index = false, lang = "en" as Lang } = {}): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${index ? `<meta name="description" content="${esc(translate(lang, "A simple point-of-sale for nail salons. Tickets, turns, checkout, gift cards and reports in the browser on a PC or tablet."))}" />` : `<meta name="robots" content="noindex" />`}
<link rel="icon" href="${ICON}" />
<title>${esc(title)}</title>
<style>${BASE_CSS}${extraCss}</style>
</head>
<body>
<!--email_off-->
${body}
<!--/email_off-->
</body>
</html>`;
}

// --- Landing page -------------------------------------------------------------------------

const LANDING_CSS = `
  header.top { position: sticky; top: 0; z-index: 5; background: rgb(250 250 250 / 0.92); border-bottom: 1px solid var(--line); }
  header.top .wrap { display: flex; align-items: center; gap: 12px; height: 64px; }
  header.top nav { margin-left: auto; display: flex; align-items: center; gap: 4px; }
  header.top nav a.link { padding: 8px 10px; border-radius: 8px; text-decoration: none; font-size: 0.92rem; color: var(--ink-2); }
  header.top nav a.link:hover { background: var(--soft); }
  header.top .btn { min-height: 38px; padding: 0 14px; }
  section { padding: 72px 0; border-bottom: 1px solid var(--line); }
  section.alt { background: #fff; }
  h1 { font-size: clamp(2rem, 4.6vw, 3.1rem); line-height: 1.08; letter-spacing: -0.025em; margin: 0 0 18px; }
  h2 { font-size: 1.6rem; letter-spacing: -0.015em; margin: 0 0 8px; }
  h3 { font-size: 1rem; margin: 0 0 6px; }
  .lead { font-size: 1.12rem; color: var(--ink-2); max-width: 34em; margin: 0 0 26px; }
  .sub { color: var(--muted); margin: 0 0 32px; }
  .small { font-size: 0.85rem; color: var(--muted); margin-top: 14px; }
  .hero { display: grid; grid-template-columns: 1fr 1.08fr; gap: 48px; align-items: center; }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; }
  .eyebrow { display: inline-block; font-size: 0.8rem; font-weight: 600; color: var(--accent); background: var(--accent-soft);
    border-radius: 999px; padding: 4px 10px; margin-bottom: 16px; }

  /* A drawing of the Register screen, made with HTML so it stays sharp and light. */
  .mock { background: #fff; border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 1px 2px rgb(0 0 0 / 0.04), 0 18px 40px -12px rgb(24 24 27 / 0.18);
    display: grid; grid-template-columns: 92px 1fr; overflow: hidden; font-size: 11px; min-height: 330px; }
  .mock .side { background: #1d1a26; color: #d4d4d8; padding: 12px 8px; display: flex; flex-direction: column; gap: 4px; }
  .mock .side b { color: #fff; font-size: 11px; display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
  .mock .side b i { width: 18px; height: 18px; border-radius: 5px; background: var(--accent); display: inline-block; }
  .mock .side span { padding: 5px 6px; border-radius: 6px; }
  .mock .side span.on { background: rgb(124 58 237 / 0.35); color: #fff; }
  .mock .body { padding: 12px; display: grid; grid-template-columns: 1fr 1fr 0.9fr; gap: 10px; background: #f4f2f8; }
  .mock .col { display: flex; flex-direction: column; gap: 6px; }
  .mock .col > small { font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; font-size: 9px; }
  .mock .tk { background: #fff; border-radius: 8px; padding: 8px; border: 1px solid #ebe7f2; }
  .mock .tk b { display: flex; justify-content: space-between; }
  .mock .tk p { margin: 3px 0 0; color: var(--muted); }
  .mock .chip { display: inline-block; border-radius: 999px; padding: 1px 6px; color: #fff; font-size: 9px; margin-top: 5px; }
  .mock .turn { display: flex; justify-content: space-between; align-items: center; background: #fff; border-radius: 8px; padding: 6px 8px; border: 1px solid #ebe7f2; }
  .mock .turn i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; margin-right: 6px; }
  .mock .pay { margin-top: auto; background: var(--ink); color: #fff; border-radius: 8px; padding: 8px; text-align: center; font-weight: 700; }

  .fit { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 22px; }
  section.alt .card { background: var(--bg); }
  .card ul { margin: 12px 0 0; padding: 0; list-style: none; display: grid; gap: 8px; }
  .card li { display: flex; gap: 10px; color: var(--ink-2); }
  .card li::before { content: "✓"; color: var(--ok); font-weight: 700; }
  .card.no li::before { content: "–"; color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 28px 24px; }
  .feat .ic { width: 36px; height: 36px; border-radius: 9px; border: 1px solid var(--line); display: grid; place-items: center;
    margin-bottom: 12px; font-size: 17px; background: #fff; }
  .feat p { margin: 0; color: var(--muted); font-size: 0.92rem; }
  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
  .steps .n { width: 30px; height: 30px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center;
    font-weight: 700; font-size: 0.9rem; margin-bottom: 14px; }
  .steps p { margin: 0; color: var(--muted); font-size: 0.92rem; }
  .private { margin-top: 24px; display: flex; gap: 12px; align-items: flex-start; }
  .private .ic { color: var(--ok); font-size: 18px; }
  .faq { max-width: 720px; margin: 0 auto; display: grid; gap: 10px; }
  .faq h2 { text-align: center; margin-bottom: 20px; }
  details { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 0 18px; }
  summary { cursor: pointer; font-weight: 600; padding: 16px 0; list-style: none; display: flex; justify-content: space-between; gap: 12px; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: "+"; color: var(--muted); font-weight: 400; font-size: 1.2rem; line-height: 1; }
  details[open] summary::after { content: "–"; }
  details p { margin: 0 0 16px; color: var(--ink-2); }
  .cta .wrap { display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
  .cta h2 { margin: 0 0 4px; }
  .cta p { margin: 0; color: var(--muted); }
  footer { padding: 28px 0 40px; font-size: 0.88rem; color: var(--muted); }
  footer .wrap { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  footer a { color: var(--ink-2); text-decoration: none; }
  footer a:hover { text-decoration: underline; }
  footer .links { display: flex; gap: 16px; }

  /* Customer feedback: "Satisfied" goes to a Google review, "Not satisfied" opens a star rating
     whose stars each start an email to the team. No scripts, so it works under the page's CSP. */
  .review { text-align: center; }
  .review .sub { margin-bottom: 28px; }
  .rv-row { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; max-width: 640px; margin: 0 auto; align-items: start; }
  .rv-btn { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 160px;
    border-radius: 18px; color: #fff; font-size: 1.3rem; font-weight: 600; text-decoration: none; cursor: pointer;
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.12); transition: transform 0.12s ease, box-shadow 0.12s ease, background 0.12s ease; }
  .rv-btn:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgb(0 0 0 / 0.16); }
  .rv-btn .emoji { font-size: 3rem; line-height: 1; }
  .rv-btn small { font-size: 0.85rem; font-weight: 500; opacity: 0.9; }
  .rv-btn.yes { background: #22a55e; }
  .rv-btn.yes:hover { background: #178a49; }
  .rv-no { background: none; border: 0; padding: 0; border-radius: 18px; }
  .rv-no > summary.rv-btn { padding: 0; background: #e6483a; list-style: none; }
  .rv-no > summary.rv-btn:hover, .rv-no[open] > summary.rv-btn { background: #c73629; }
  .rv-no > summary.rv-btn::after { content: none; }
  .rv-panel { margin-top: 12px; background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 20px 18px; text-align: center; }
  .rv-panel h3 { font-size: 1.1rem; }
  .rv-panel p { margin: 0 0 14px; color: var(--muted); font-size: 0.9rem; }
  .rv-panel p.hint { margin: 12px 0 0; font-size: 0.82rem; }
  .rv-note { margin: 24px auto 0; max-width: 640px; color: var(--muted); font-size: 0.9rem; }
  /* Reversed so hovering a star also lights the stars before it. */
  .stars { display: flex; flex-direction: row-reverse; justify-content: center; gap: 4px; }
  .stars a { font-size: 2.2rem; line-height: 1; color: #d9dce1; text-decoration: none; padding: 2px 4px; border-radius: 6px; transition: color 0.1s ease, transform 0.1s ease; }
  .stars a:hover, .stars a:hover ~ a, .stars a:focus-visible, .stars a:focus-visible ~ a { color: #f5b400; }
  .stars a:hover { transform: scale(1.1); }
  @media (prefers-reduced-motion: reduce) { .rv-btn, .stars a { transition: none; } .rv-btn:hover, .stars a:hover { transform: none; } }

  @media (max-width: 900px) {
    .hero { grid-template-columns: 1fr; }
    .grid { grid-template-columns: repeat(2, 1fr); }
    .steps, .fit { grid-template-columns: 1fr; }
    header.top nav a.link.opt { display: none; }
  }
  @media (max-width: 520px) {
    .grid { grid-template-columns: 1fr; }
    .mock { grid-template-columns: 1fr; }
    .mock .side { display: none; }
    .mock .body { grid-template-columns: 1fr 1fr; }
    .mock .col.turns { display: none; }
    .rv-row { grid-template-columns: 1fr; }
    .rv-btn { min-height: 130px; }
    section { padding: 52px 0; }
    header.top nav a.link { display: none; }
  }
`;

const FEATURES: [string, string, string][] = [
  ["🧾", "Tickets on one screen", "See who is waiting and who is in service. Add services, pick the technician and change a price in a tap."],
  ["🔁", "Fair turn list", "Clock techs in and out. The next turn goes to whoever has the fewest, with half turns for small tickets."],
  ["💳", "Fast checkout", "Discounts, a tip for each tech, and split payments across cash, card and gift card. Change is worked out for you."],
  ["📲", "Check-in kiosk", "Put a tablet at the door. Customers type their phone number and pick services, and the ticket shows up at the front desk."],
  ["👥", "Customers and points", "Look up by phone. See visits, total spent, birthday and notes. Customers earn points to redeem at checkout."],
  ["🎁", "Gift cards", "Sell, reload and check balances, then redeem them at checkout."],
  ["📊", "Daily reports", "Sales, tips, payment types, cash in the drawer, and commission and payout for every technician. Export to Excel."],
  ["🖨️", "Receipts", "Print to the receipt printer at the front desk or from the browser, and turn on auto-print after each sale."],
];

const FAQ: [string, string][] = [
  ["Do I need to install anything?", "No. Open the address in Chrome, Edge or Safari on the front-desk computer or a tablet and sign in. You can add it to the home screen of a tablet."],
  ["Can I use it on my phone?", "No. The register needs a bigger screen, so it works on a computer or a tablet (iPad, Android tablet, Windows tablet)."],
  ["Why do I have to wait after signing up?", "We look at every new salon before switching it on, to keep the service safe for everyone. Send us the screenshot from your sign-up page by email or text, and we will turn your salon on."],
  ["Can several devices use it at once?", "Yes. The front desk, a second register and the check-in tablet all see the same tickets as they change."],
  ["Does it work with my receipt printer?", "Yes. Receipts print from the browser's print dialog to any printer the computer can use, and can print on their own after each sale."],
  ["Who can see my salon's data?", "Only accounts you create for your salon. Every salon has its own separate data and sign-in, and payroll and settings open only with your owner code."],
  ["Can I move my customers over?", "Contact us and we will help you bring your customer list over."],
];

/** Opens an email to the team with the subject and body filled in. */
const mailtoHref = (email: string, subject: string, body: string) =>
  `mailto:${esc(email)}?subject=${encodeURIComponent(subject)}&amp;body=${encodeURIComponent(body)}`;

/** "How was your experience?" Right below the sign-up buttons at the top of the introduction page. */
function reviewSection(contact: Contact, t: (text: string, vars?: Vars) => string): string {
  const reviewUrl = /^https:\/\//i.test(contact.reviewUrl ?? "") ? contact.reviewUrl! : "";
  const satisfied = reviewUrl
    ? `<a class="rv-btn yes" href="${esc(reviewUrl)}" target="_blank" rel="noopener noreferrer"><span class="emoji" aria-hidden="true">🙂</span><span>${t("Satisfied")}</span><small>${t("Leave us a Google review")}</small></a>`
    : `<a class="rv-btn yes" href="${mailtoHref(contact.email, t("POS UniJV: happy customer"), t("What do you like about POS UniJV?") + "\n\n")}"><span class="emoji" aria-hidden="true">🙂</span><span>${t("Satisfied")}</span><small>${t("Tell us what you like")}</small></a>`;
  const stars = [5, 4, 3, 2, 1]
    .map((n) => {
      const subject = t("POS UniJV feedback: {n} of 5 stars", { n });
      const body = `${t("Rating: {n} of 5 stars", { n })}\n${t("Salon:")} \n\n${t("What can we do better?")}\n`;
      const label = n === 1 ? t("1 star") : t("{n} stars", { n });
      return `<a href="${mailtoHref(contact.email, subject, body)}" aria-label="${esc(label)}" title="${esc(label)}">★</a>`;
    })
    .join("");
  return `
<section id="review" class="review">
  <div class="wrap">
    <h2>${t("How was your experience?")}</h2>
    <p class="sub">${t("Already using POS UniJV at your salon? Tap a button below to let us know.")}</p>
    <div class="rv-row">
      ${satisfied}
      <details class="rv-no">
        <summary class="rv-btn no"><span class="emoji" aria-hidden="true">🙁</span><span>${t("Not satisfied")}</span></summary>
        <div class="rv-panel">
          <h3>${t("We're sorry to hear that")}</h3>
          <p>${t("Please rate your experience and tell us what went wrong. This goes straight to our management team.")}</p>
          <div class="stars" role="group" aria-label="${t("Star rating")}">${stars}</div>
          <p class="hint">${t("Tapping a star opens an email to our team. Add what we can do better, then send it.")}</p>
        </div>
      </details>
    </div>
    <p class="rv-note"><span aria-hidden="true">💡</span> ${t("This feature can save you a bad review.")}</p>
  </div>
</section>`;
}

export function landingPage({ signupOpen, contact, lang = "en" }: { signupOpen: boolean; contact: Contact; lang?: Lang }): string {
  const t = tr(lang);
  const signUp = signupOpen
    ? `<a class="btn primary" href="/signup">${t("Sign up free")} <span aria-hidden="true">→</span></a>`
    : `<a class="btn primary" href="mailto:${esc(contact.email)}">${t("Contact us")}</a>`;
  const body = `
<header class="top">
  <div class="wrap">
    <a class="brand" href="/"><span class="logo">U</span>POS UniJV</a>
    <nav aria-label="${t("Main")}">
      <a class="link opt" href="#features">${t("Features")}</a>
      <a class="link opt" href="#how">${t("How it works")}</a>
      <a class="link opt" href="#faq">${t("Questions")}</a>
      ${langLink(lang, "/")}
      <a class="link" href="/login">${t("Sign in")}</a>
      ${signupOpen ? `<a class="btn primary" href="/signup">${t("Sign up free")}</a>` : ""}
    </nav>
  </div>
</header>

<main>
<section>
  <div class="wrap hero">
    <div>
      <span class="eyebrow">${t("For nail salons")}</span>
      <h1>${t("The front desk for your nail salon, in a browser")}</h1>
      <p class="lead">${t("Check customers in, give out turns fairly, check out with tips and split payments, and see the day's numbers. It runs on the PC or tablet you already have.")}</p>
      <div class="actions">${signUp}<a class="btn" href="/login">${t("Sign in")}</a></div>
      <p class="small">${t("Nothing to install and no new machine to buy. Works on a computer or tablet.")}</p>
    </div>
    <div class="mock" role="img" aria-label="${t("The Register screen: waiting tickets, tickets in service, and the turn list")}">
      <div class="side">
        <b><i></i>POS UniJV</b>
        <span class="on">🧾 ${t("Register")}</span><span>📲 ${t("Check-in")}</span><span>👥 ${t("Customers")}</span><span>🎁 ${t("Gift cards")}</span><span>📊 ${t("Reports")}</span><span>⚙️ ${t("Settings")}</span>
      </div>
      <div class="body">
        <div class="col">
          <small>${t("Waiting")} · 2</small>
          <div class="tk"><b>#14 Jenny <span>$45</span></b><p>Deluxe Pedicure</p><span class="chip" style="background:#7c3aed">Kim</span></div>
          <div class="tk"><b>#15 ${t("Walk-in")} <span>$35</span></b><p>Gel Manicure</p><span class="chip" style="background:#0891b2">Linh</span></div>
        </div>
        <div class="col">
          <small>${t("In service")} · 2</small>
          <div class="tk"><b>#12 Maria <span>$85</span></b><p>Acrylic Full Set, Design</p><span class="chip" style="background:#e11d48">Anna</span></div>
          <div class="tk"><b>#13 Lisa <span>$30</span></b><p>Classic Pedicure</p><span class="chip" style="background:#ea580c">Tony</span></div>
          <div class="pay">${t("Check out #{n}", { n: 12 })} · $85.00</div>
        </div>
        <div class="col turns">
          <small>${t("Turns")}</small>
          <div class="turn"><span><i style="background:#16a34a"></i>Vy</span><b>1</b></div>
          <div class="turn"><span><i style="background:#0891b2"></i>Linh</span><b>1½</b></div>
          <div class="turn"><span><i style="background:#7c3aed"></i>Kim</span><b>2</b></div>
          <div class="turn"><span><i style="background:#e11d48"></i>Anna</span><b>2</b></div>
          <div class="turn"><span><i style="background:#ea580c"></i>Tony</span><b>3</b></div>
        </div>
      </div>
    </div>
  </div>
</section>
${reviewSection(contact, t)}

<section class="alt">
  <div class="wrap">
    <h2>${t("Is it right for your salon?")}</h2>
    <p class="sub">${t("POS UniJV is made for small and mid-size nail salons that want something simple.")}</p>
    <div class="fit">
      <div class="card">
        <h3>${t("A good fit if your salon")}</h3>
        <ul>
          <li>${t("Keeps turns on paper or a whiteboard today")}</li>
          <li>${t("Wants tickets, tips and commission in one place")}</li>
          <li>${t("Has a PC or tablet at the front desk")}</li>
          <li>${t("Wants a check-in tablet at the door")}</li>
        </ul>
      </div>
      <div class="card no">
        <h3>${t("Maybe not yet if you need")}</h3>
        <ul>
          <li>${t("Online booking for customers")}</li>
          <li>${t("Card payments taken inside the app (use your card terminal as usual)")}</li>
          <li>${t("To run it on a phone (it is made for bigger screens)")}</li>
        </ul>
      </div>
    </div>
  </div>
</section>

<section id="features">
  <div class="wrap">
    <h2>${t("Everything the front desk needs")}</h2>
    <p class="sub">${t("One screen for the whole day, from check-in to the closing report.")}</p>
    <div class="grid">
      ${FEATURES.map(([ic, title, d]) => `<div class="feat"><div class="ic" aria-hidden="true">${ic}</div><h3>${esc(t(title))}</h3><p>${esc(t(d))}</p></div>`).join("\n      ")}
    </div>
    <div class="card private">
      <span class="ic" aria-hidden="true">🔒</span>
      <div><h3>${t("Your salon's data stays yours")}</h3><p style="margin:0;color:var(--muted)">${t("Each salon gets its own private space with its own accounts. Payroll and settings open only with your owner code.")}</p></div>
    </div>
  </div>
</section>

<section id="how" class="alt">
  <div class="wrap">
    <h2>${t("Start in 3 steps")}</h2>
    <p class="sub">${t("Most salons are ready the same day.")}</p>
    <div class="steps">
      <div class="card"><div class="n">1</div><h3>${t("Sign up")}</h3><p>${t("Enter your salon's name, your contact details, a username and a password. You get your salon ID right away.")}</p></div>
      <div class="card"><div class="n">2</div><h3>${t("Send us a screenshot")}</h3><p>${t("Email or text us a screenshot of your sign-up page. We switch your salon on, usually within one business day.")}</p></div>
      <div class="card"><div class="n">3</div><h3>${t("Set up and go")}</h3><p>${t("Sign in with your salon ID, add your services and technicians in Settings, and start your first ticket.")}</p></div>
    </div>
  </div>
</section>

<section id="faq">
  <div class="wrap faq">
    <h2>${t("Questions")}</h2>
    ${FAQ.map(([q, a]) => `<details><summary>${esc(t(q))}</summary><p>${esc(t(a))}</p></details>`).join("\n    ")}
  </div>
</section>

<section class="cta alt">
  <div class="wrap">
    <div><h2>${t("Try it in your salon")}</h2><p>${signupOpen ? t("Sign up in a few minutes. No credit card needed.") : t("Contact us to get your salon set up.")}</p></div>
    ${signUp}
  </div>
</section>
</main>

<footer>
  <div class="wrap">
    <div>${t("Questions?")} <a href="mailto:${esc(contact.email)}">${esc(contact.email)}</a> · <a href="${telHref(contact.phone)}">${esc(contact.phone)}</a></div>
    <div class="links"><a href="https://giftcards.unijv.com/">Gift Card POS</a><a href="/login">${t("Sign in")}</a>${signupOpen ? `<a href="/signup">${t("Sign up")}</a>` : ""}<span>© ${new Date().getFullYear()} UniJV</span></div>
  </div>
</footer>`;
  return page(`POS UniJV · ${t("Point of sale for nail salons")}`, body, LANDING_CSS, { index: true, lang });
}

// --- Forms (sign-up, sign-in) -------------------------------------------------------------

const FORM_CSS = `
  body { min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; }
  .box { width: 100%; max-width: 520px; }
  .box.narrow { max-width: 400px; }
  .box > .brand { margin-bottom: 18px; }
  form, .panel { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 30px 30px 26px; }
  h1 { font-size: 1.45rem; margin: 0 0 4px; letter-spacing: -0.01em; }
  .sub { color: var(--muted); margin: 0 0 22px; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  form label { margin-bottom: 16px; }
  form .btn { width: 100%; margin-top: 6px; min-height: 48px; font-size: 1rem; }
  .alt-link { text-align: center; margin: 16px 0 0; font-size: 0.92rem; color: var(--ink-2); }
  .alt-link a { color: var(--accent); font-weight: 600; text-decoration: none; }
  .alt-link a:hover { text-decoration: underline; }
  .trap { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
  fieldset { border: 0; padding: 0; margin: 4px 0 0; }
  legend { font-weight: 600; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 12px; }
  .panel p { color: var(--ink-2); }
  .panel dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 18px 0; padding: 14px 16px; background: var(--soft); border-radius: 10px; }
  .panel dt { color: var(--muted); }
  .panel .next { background: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 14px 16px; margin: 14px 0 4px; }
  .panel .next b { display: block; color: #78350f; margin-bottom: 4px; }
  .panel .next p { margin: 0; color: #78350f; }
  .panel .next a { color: #78350f; font-weight: 700; white-space: nowrap; }
  .panel .id-label { margin: 18px 0 2px; font-size: 0.8rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .panel .id-big { margin: 0; font-size: 2.6rem; font-weight: 700; letter-spacing: 0.08em; font-variant-numeric: tabular-nums; color: var(--ink); }
  .panel dd { margin: 0; font-weight: 600; }
  @media (max-width: 520px) { .row { grid-template-columns: 1fr; gap: 0; } form, .panel { padding: 24px 20px; } }
`;

export type SignUpValues = Partial<Record<"salonName" | "ownerName" | "email" | "phone" | "username", string>>;

export function signupPage({ values = {}, error, lang = "en" }: { values?: SignUpValues; error?: string; lang?: Lang }): string {
  const t = tr(lang);
  const v = (k: keyof SignUpValues) => esc(values[k] ?? "");
  const body = `
<div class="box">
  <div class="box-top"><a class="brand" href="/"><span class="logo">U</span>POS UniJV</a>${langLink(lang, "/signup")}</div>
  <form method="post" action="/signup" novalidate>
    <h1>${t("Create your salon account")}</h1>
    <p class="sub">${t("Point of sale for your nail salon. Free to start.")}</p>
    ${error ? `<p class="error" role="alert">${esc(t(error))}</p>` : ""}
    <fieldset>
      <legend>${t("Your salon")}</legend>
      <label>${t("Salon name")}<input name="salonName" required maxlength="80" autocomplete="organization" value="${v("salonName")}" ${error ? "" : "autofocus"} /></label>
    </fieldset>
    <fieldset>
      <legend>${t("You")}</legend>
      <div class="row">
        <label>${t("Your name")}<input name="ownerName" required maxlength="80" autocomplete="name" value="${v("ownerName")}" /></label>
        <label>${t("Phone")} <span class="hint" style="display:inline">${t("(optional)")}</span><input name="phone" type="tel" maxlength="30" autocomplete="tel" value="${v("phone")}" /></label>
      </div>
      <label>${t("Email")}<input name="email" type="email" required maxlength="120" autocomplete="email" value="${v("email")}" />
        <span class="hint">${t("We write to you here when your salon is turned on.")}</span></label>
    </fieldset>
    <fieldset>
      <legend>${t("Your sign-in")}</legend>
      <label>${t("Username")}<input name="username" required maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" value="${v("username")}" />
        <span class="hint">${t("You sign in with your salon ID (we give you one next), this username and your password.")}</span></label>
      <label>${t("Password")}<input name="password" type="password" required minlength="8" autocomplete="new-password" /><span class="hint">${t("At least 8 characters.")}</span></label>
      <div class="row">
        <label>${t("Owner code")}<input name="pin" type="password" required inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="off" /><span class="hint">${t("4–8 digits. Only for you: opens Payroll and Settings.")}</span></label>
        <label>${t("Staff code")}<input name="staffPin" type="password" required inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="off" /><span class="hint">${t("4–8 digits, a different one. Opens everything else.")}</span></label>
      </div>
    </fieldset>
    <div class="trap" aria-hidden="true"><label>${t("Leave this empty")}<input name="website" tabindex="-1" autocomplete="off" /></label></div>
    <button class="btn primary" type="submit">${t("Create salon account")}</button>
    <p class="alt-link">${t("Already have an account?")} <a href="/login">${t("Sign in")}</a></p>
  </form>
</div>`;
  return page(`${t("Sign up")} · POS UniJV`, body, FORM_CSS, { lang });
}

export function signupDonePage(record: Pick<SalonRecord, "name" | "id" | "username" | "email">, contact: Contact, lang: Lang = "en"): string {
  const t = tr(lang);
  const subject = encodeURIComponent(`POS UniJV sign-up: ${record.name} (${record.id})`);
  const smsBody = encodeURIComponent(`POS UniJV sign-up: ${record.name}, salon ID ${record.id}`);
  const body = `
<div class="box">
  <a class="brand" href="/"><span class="logo">U</span>POS UniJV</a>
  <div class="panel">
    <h1>${t("Thanks! One more step")}</h1>
    <div class="next">
      <b>📸 ${t("Take a screenshot of this page and send it to us")}</b>
      <p>${t("Email it to {email} or text it to {phone}. We turn your salon on after we get it, usually within one business day.", {
        email: `<a href="mailto:${esc(contact.email)}?subject=${subject}">${esc(contact.email)}</a>`,
        phone: `<a href="sms:${esc(smsNumber(contact.phone))}?&amp;body=${smsBody}">${esc(contact.phone)}</a>`,
      })}</p>
    </div>
    <p class="id-label">${t("Your salon ID")}</p>
    <p class="id-big">${esc(record.id)}</p>
    <dl><dt>${t("Salon")}</dt><dd>${esc(record.name)}</dd><dt>${t("Salon ID")}</dt><dd>${esc(record.id)}</dd><dt>${t("Username")}</dt><dd>${esc(record.username)}</dd><dt>${t("Email")}</dt><dd>${esc(record.email)}</dd></dl>
    <p>${t("Keep this screenshot. Everyone at your salon types the salon ID to sign in. Once your salon is on, sign in on a computer or tablet with your salon ID, username and password.")}</p>
    <a class="btn" href="/">${t("Back to home")}</a>
  </div>
</div>`;
  return page(`${t("Thanks")} · POS UniJV`, body, FORM_CSS, { lang });
}

/** A US number like (346) 672-9523 as +13466729523, for sms: links. */
function smsNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (phone.trim().startsWith("+")) return `+${digits}`;
  return digits.length === 10 ? `+1${digits}` : digits.length === 11 && digits.startsWith("1") ? `+${digits}` : digits;
}

/** Sign-in with a salon ID, username and password. */
export function salonLoginPage({ next, error, notice, salonId = "", username = "", signupOpen, lang = "en" }: {
  next: string; error?: string; notice?: string; salonId?: string; username?: string; signupOpen: boolean; lang?: Lang;
}): string {
  const t = tr(lang);
  const here = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
  const focus = !salonId ? "salon" : !username ? "user" : "pass";
  const body = `
<div class="box narrow">
  <div class="box-top"><a class="brand" href="/"><span class="logo">U</span>POS UniJV</a>${langLink(lang, here)}</div>
  <form method="post" action="/login">
    <h1>${t("Sign in")}</h1>
    <p class="sub">${t("Use your salon ID, username and password.")}</p>
    ${error ? `<p class="error" role="alert">${esc(t(error))}</p>` : ""}
    ${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ""}
    <input type="hidden" name="next" value="${esc(next)}" />
    <label>${t("Salon ID")}<input name="salon" required placeholder="00001" autocapitalize="none" spellcheck="false" autocomplete="organization" value="${esc(salonId)}" ${focus === "salon" ? "autofocus" : ""} /></label>
    <label>${t("Username")}<input name="username" required autocapitalize="none" spellcheck="false" autocomplete="username" value="${esc(username)}" ${focus === "user" ? "autofocus" : ""} /></label>
    <label>${t("Password")}<input name="password" type="password" required autocomplete="current-password" ${focus === "pass" ? "autofocus" : ""} /></label>
    <button class="btn primary" type="submit">${t("Sign in")}</button>
    ${signupOpen ? `<p class="alt-link">${t("New salon?")} <a href="/signup">${t("Create an account")}</a></p>` : ""}
  </form>
</div>`;
  return page(`${t("Sign in")} · POS UniJV`, body, FORM_CSS, { lang });
}

// --- Site owner pages ---------------------------------------------------------------------

export function ownerLoginPage({ error, username = "", lang = "en" }: { error?: string; username?: string; lang?: Lang }): string {
  const t = tr(lang);
  const body = `
<div class="box narrow">
  <div class="box-top"><a class="brand" href="/"><span class="logo">U</span>POS UniJV</a>${langLink(lang, "/admin")}</div>
  <form method="post" action="/admin/login">
    <h1>${t("Site owner sign-in")}</h1>
    <p class="sub">${t("Approve and manage salons.")}</p>
    ${error ? `<p class="error" role="alert">${esc(t(error))}</p>` : ""}
    <label>${t("Username")}<input name="username" required autocapitalize="none" spellcheck="false" autocomplete="username" value="${esc(username)}" ${username ? "" : "autofocus"} /></label>
    <label>${t("Password")}<input name="password" type="password" required autocomplete="current-password" ${username ? "autofocus" : ""} /></label>
    <button class="btn primary" type="submit">${t("Sign in")}</button>
  </form>
</div>`;
  return page(`${t("Site owner")} · POS UniJV`, body, FORM_CSS, { lang });
}

const ADMIN_CSS = `
  header.top { background: #fff; border-bottom: 1px solid var(--line); }
  header.top .wrap { display: flex; align-items: center; gap: 12px; height: 60px; }
  header.top form { margin-left: auto; }
  main { padding: 32px 0 60px; }
  h1 { font-size: 1.4rem; margin: 0 0 4px; }
  h2 { font-size: 1.05rem; margin: 32px 0 12px; }
  .sub { color: var(--muted); margin: 0 0 8px; }
  .table { background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
  th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); font-weight: 600; background: var(--bg); }
  tr:last-child td { border-bottom: 0; }
  td small { display: block; color: var(--muted); }
  .st { display: inline-block; border-radius: 999px; padding: 2px 9px; font-size: 0.8rem; font-weight: 600; }
  .st.pending { background: #fef3c7; color: #92400e; }
  .st.active { background: #dcfce7; color: #166534; }
  .st.suspended, .st.rejected { background: var(--soft); color: var(--ink-2); }
  .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .acts form { margin: 0; }
  .acts .btn { min-height: 34px; padding: 0 12px; font-size: 0.85rem; }
  .empty { padding: 28px; text-align: center; color: var(--muted); }
  .st.full { background: #fee2e2; color: var(--bad); }
  a.manage { display: inline-block; margin-top: 4px; color: var(--accent); font-weight: 600; text-decoration: none; font-size: 0.85rem; }
  a.manage:hover { text-decoration: underline; }
  .back { display: inline-block; margin-bottom: 12px; color: var(--ink-2); text-decoration: none; font-size: 0.92rem; }
  .back:hover { text-decoration: underline; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .card h2 { margin: 0 0 4px; }
  .card p.sub { margin-bottom: 14px; }
  .inline { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin: 0; }
  .inline label { flex: 1 1 200px; }
  select { display: block; width: 100%; margin-top: 6px; font: inherit; padding: 0.6rem 0.75rem; min-height: 44px;
    border: 1px solid var(--line); border-radius: 10px; color: var(--ink); background: #fff; }
  .meter { height: 8px; border-radius: 999px; background: var(--soft); overflow: hidden; margin: 6px 0 14px; }
  .meter span { display: block; height: 100%; background: var(--ink); }
  .meter.full span { background: var(--bad); }
  .accounts { list-style: none; padding: 0; margin: 0; }
  .accounts li { border-top: 1px solid var(--line); padding: 14px 0; }
  .accounts li:first-child { border-top: 0; padding-top: 4px; }
  .accounts b { display: block; margin-bottom: 6px; }
  .new-pass { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 1.05rem; background: #fff; padding: 2px 8px; border-radius: 6px; }
`;

const STATUS_LABEL: Record<SalonRecord["status"], string> = { pending: "Waiting", active: "On", suspended: "Suspended", rejected: "Turned down" };

const ACTIONS: Record<SalonRecord["status"], [string, string, boolean][]> = {
  pending: [["approve", "Approve", true], ["reject", "Turn down", false]],
  active: [["suspend", "Suspend", false]],
  suspended: [["approve", "Turn back on", true]],
  rejected: [["approve", "Approve", true]],
};

/** How many customers each salon has, for the plan column. */
export type CustomerCounts = Record<string, number>;

const num = (n: number, lang: Lang) => n.toLocaleString(lang === "vi" ? "vi-VN" : "en-US");

function adminHeader(lang: Lang, owner: string, here: string, t: ReturnType<typeof tr>): string {
  return `
<header class="top">
  <div class="wrap">
    <a class="brand" href="/admin"><span class="logo">U</span>POS UniJV</a><span style="color:var(--muted)">· ${t("Site owner")}</span>
    <div style="margin-left:auto;display:flex;gap:8px;align-items:center">${langLink(lang, here)}<form method="post" action="/admin/logout"><button class="btn" type="submit">${t("Sign out {name}", { name: esc(owner) })}</button></form></div>
  </div>
</header>`;
}

/** "42 / 100 customers · Gift cards off", with a link to change it. */
function planCell(s: SalonRecord, count: number | undefined, lang: Lang, t: ReturnType<typeof tr>): string {
  const plan = planOf(s);
  const full = count !== undefined && plan.customerLimit !== null && count >= plan.customerLimit;
  return `${t("{n} / {limit} customers", { n: count === undefined ? "?" : num(count, lang), limit: num(plan.customerLimit ?? 0, lang) })}${full ? ` <span class="st full">${t("Full")}</span>` : ""}
          <small>${plan.giftCards ? t("Gift cards on") : t("Gift cards off")}</small>
          <a class="manage" href="/admin/salon?id=${encodeURIComponent(s.id)}">${t("Manage")}</a>`;
}

export function ownerPage({ salons, owner, notice, signupOpen, counts = {}, lang = "en" }: {
  salons: SalonRecord[]; owner: string; notice?: string; signupOpen: boolean; counts?: CustomerCounts; lang?: Lang;
}): string {
  const t = tr(lang);
  const fmtDate = (iso: string) => new Date(iso).toLocaleString(lang === "vi" ? "vi-VN" : "en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const row = (s: SalonRecord) => `
      <tr>
        <td><b>${esc(s.name)}</b><small>ID: ${esc(s.id)}</small></td>
        <td>${esc(s.ownerName || "—")}<small>${s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : ""}${s.phone ? ` · ${esc(s.phone)}` : ""}</small></td>
        <td>${esc(s.username || "—")}</td>
        <td>${esc(fmtDate(s.createdAt))}</td>
        <td><span class="st ${s.status}">${t(STATUS_LABEL[s.status])}</span></td>
        <td>${planCell(s, counts[s.id], lang, t)}</td>
        <td><div class="acts">${ACTIONS[s.status].map(([action, label, primary]) => `
          <form method="post" action="/admin/salons"><input type="hidden" name="id" value="${esc(s.id)}" /><input type="hidden" name="action" value="${action}" /><button class="btn${primary ? " primary" : ""}" type="submit">${t(label)}</button></form>`).join("")}
        </div></td>
      </tr>`;
  const table = (list: SalonRecord[], empty: string) => `
  <div class="table">${list.length ? `
    <table>
      <thead><tr><th>${t("Salon")}</th><th>${t("Owner")}</th><th>${t("Username")}</th><th>${t("Signed up")}</th><th>${t("Status")}</th><th>${t("Plan")}</th><th>${t("Actions")}</th></tr></thead>
      <tbody>${list.map(row).join("")}
      </tbody>
    </table>` : `<p class="empty">${t(empty)}</p>`}
  </div>`;
  const pending = salons.filter((s) => s.status === "pending").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const others = salons.filter((s) => s.status !== "pending").sort((a, b) => a.name.localeCompare(b.name));
  const body = `${adminHeader(lang, owner, "/admin", t)}
<main>
  <div class="wrap">
    <h1>${t("Salons")}</h1>
    <p class="sub">${t("{on} on · {waiting} waiting for you", { on: salons.filter((s) => s.status === "active").length, waiting: pending.length })} · ${signupOpen ? t("sign-ups are open") : t("sign-ups are closed (POS_SIGNUP=off)")}</p>
    ${notice ? `<p class="notice" role="status">${esc(t(notice))}</p>` : ""}
    <h2>${t("Waiting for approval")}</h2>
    ${table(pending, "No new sign-ups.")}
    <h2>${t("All other salons")}</h2>
    ${table(others, "No salons yet.")}
  </div>
</main>`;
  return page(`${t("Salons")} · POS UniJV`, body, ADMIN_CSS, { lang });
}

/** One salon on /admin: its plan (customer limit, gift cards) and its accounts' passwords. */
export function salonAdminPage({ salon, owner, customers, accounts, notice, error, lang = "en" }: {
  salon: SalonRecord; owner: string; customers: number; accounts: { username: string }[];
  /** Already translated, may hold HTML (a new password). */
  notice?: string; error?: string; lang?: Lang;
}): string {
  const t = tr(lang);
  const plan = planOf(salon);
  const limit = plan.customerLimit ?? FREE_CUSTOMER_LIMIT;
  const pct = Math.min(100, Math.round((customers / limit) * 100));
  const id = esc(salon.id);
  const hidden = `<input type="hidden" name="id" value="${id}" />`;
  const limitOption = (n: number) =>
    `<option value="${n}"${n === limit ? " selected" : ""}>${n === FREE_CUSTOMER_LIMIT ? t("{n} customers (free)", { n: num(n, lang) }) : t("{n} customers (paid)", { n: num(n, lang) })}</option>`;
  const body = `${adminHeader(lang, owner, `/admin/salon?id=${encodeURIComponent(salon.id)}`, t)}
<main>
  <div class="wrap" style="max-width:760px">
    <a class="back" href="/admin">← ${t("All salons")}</a>
    <h1>${esc(salon.name)}</h1>
    <p class="sub">ID: ${id} · <span class="st ${salon.status}">${t(STATUS_LABEL[salon.status])}</span></p>
    ${notice ? `<p class="notice" role="status">${notice}</p>` : ""}
    ${error ? `<p class="error" role="alert">${esc(t(error))}</p>` : ""}

    <section class="card">
      <h2>${t("Customer limit")}</h2>
      <p class="sub">${t("Free salons can keep {n} customers. When a salon pays, raise its limit.", { n: num(FREE_CUSTOMER_LIMIT, lang) })}</p>
      <b>${t("{n} / {limit} customers", { n: num(customers, lang), limit: num(limit, lang) })}</b>
      <div class="meter${customers >= limit ? " full" : ""}"><span style="width:${pct}%"></span></div>
      <form class="inline" method="post" action="/admin/salon/plan">${hidden}
        <label>${t("Limit")}<select name="customerLimit">${CUSTOMER_LIMITS.map(limitOption).join("")}</select></label>
        <button class="btn primary" type="submit">${t("Save limit")}</button>
      </form>
    </section>

    <section class="card">
      <h2>${t("Gift cards")}</h2>
      <p class="sub">${plan.giftCards ? t("On. The salon can sell gift cards and take them at checkout.") : t("Off. The salon doesn't see gift cards until you turn them on.")}</p>
      <form class="inline" method="post" action="/admin/salon/giftcards">${hidden}
        <input type="hidden" name="on" value="${plan.giftCards ? "0" : "1"}" />
        <button class="btn${plan.giftCards ? "" : " primary"}" type="submit">${plan.giftCards ? t("Turn gift cards off") : t("Turn gift cards on")}</button>
      </form>
    </section>

    <section class="card">
      <h2>${t("Reset a password")}</h2>
      <p class="sub">${t("For a salon user who forgot their password. They are signed out on every device and sign in with the new one.")}</p>
      ${accounts.length ? `<ul class="accounts">${accounts.map((a) => `
        <li><b>${esc(a.username)}</b>
          <form class="inline" method="post" action="/admin/salon/password">${hidden}<input type="hidden" name="username" value="${esc(a.username)}" />
            <label>${t("New password")}<input name="password" type="text" autocomplete="off" spellcheck="false" minlength="8" placeholder="${esc(t("Leave empty to make one"))}" />
              <span class="hint">${t("At least 8 characters.")}</span></label>
            <button class="btn" type="submit">${t("Reset password")}</button>
          </form>
        </li>`).join("")}
      </ul>` : `<p class="empty">${t("This salon has no accounts.")}</p>`}
    </section>
  </div>
</main>`;
  return page(`${salon.name} · ${t("Site owner")} · POS UniJV`, body, ADMIN_CSS, { lang });
}
