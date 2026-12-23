# POS UniJV

A point-of-sale system for nail salons. It runs in the browser on a front-desk PC or tablet.

## Features

- **Register**: open tickets (waiting / in service), a service menu by category, a technician on each service, price overrides.
- **Turn list**: clock technicians in and out. The next turn goes to whoever has the fewest turns (ties go to the earliest clock-in). A tech's part of a ticket under $20 counts as ½ turn (you can change this). Manual ±½ adjustments.
- **Checkout**: $ or % discount, redeem loyalty points, a tip for each tech (15/18/20% buttons), split payments across cash, card and gift card, cash change, and a receipt.
- **Check-in kiosk**: open `/?kiosk` on a tablet at the door. Customers enter their phone number and name and pick services, and the ticket appears on the Register.
- **Customers**: phone lookup, visits, total spent, points, birthday, notes, visit history.
- **Gift cards**: sell, reload, check balance, history. Redeem at checkout.
- **Reports**: daily sales, discounts, tax, tips, payment types, cash in drawer, gift card sales, technician commission and payout, voiding tickets, CSV export for Excel.
- **Payroll** (owner code): every two weeks, what each person earned: commission or hourly pay, plus tips. Hours come from Clock in / Out on the Register and can be fixed here; hourly staff get 1.5× after 40 hours in a week (you can turn this off). Print a pay slip, mark people paid (cash, check, or part of each) and export to Excel. Set the first day of a pay period at the bottom of the page. Totals are before taxes.
- **Settings** (owner code): salon info, tax, loyalty, half-turn threshold, receipt printer, services, technicians, accounts and codes, backup and restore.
- **English / Tiếng Việt**: every screen and site page (intro, sign-up, sign-in, /admin, kiosk) has a language switch. Each device remembers its own choice (the `pos_lang` cookie); a browser set to Vietnamese starts in Vietnamese. Printed receipts follow Settings → Receipt language (English by default, since they go to customers). Thermal printers print Vietnamese without accent marks. The Vietnamese is in `src/i18n/vi.ts`, keyed by the English text.

## Owner code and staff code

| | Opens |
|---|---|
| **No code** | Check-in and the kiosk (`/?kiosk`), for customers |
| **Staff code** | Register, Customers, Gift cards, Reports, voiding tickets |
| **Owner code** | Payroll and Settings, plus everything the staff code opens |

- A device asks for the staff code once, then again after 12 hours without use or when someone presses **Lock this device**.
- Payroll and Settings lock again as soon as you leave them, reload the page, or do nothing for 10 minutes.
- Change both codes in Settings → Accounts. Other devices then have to enter the new code. The two codes must be different.
- **A code for each person (optional).** Settings → Accounts → **Add code** gives an account its own code. It opens what the staff code opens, on any of the salon's devices. Changing or removing it, or removing the account, locks the devices opened with it and leaves everyone else alone. The shared staff code keeps working; change it if only personal codes should.
- Forgot the owner code? Press **Forgot the owner code?** and enter the password of the owner's account (the first account of the salon).
- **Salons from before there were two codes:** the old manager PIN (**1234** if it was never changed) is now the staff code. The first time someone opens Payroll or Settings, the app asks for an owner code and the password of the owner's account. Reload the page on every device after updating the server.
- Daily Reports still show each technician's commission and tips for the day, and the codes lock screens and changes, not the data a signed-in device keeps in sync. Give the accounts only to people you trust.

## Many salons: introduction page, sign-up and approval

The site now serves many salons, each with its own private data, accounts and codes.

- **`/`**: the introduction page for visitors (the app itself once you are signed in).
- **`/signup`**: a salon enters its name, the owner's name, email and phone, a username, a password, an owner code and a staff code. It gets the next salon ID (**00001**, 00002, … up to 99999) and then **waits for your approval**.
- **`/admin`**: your site owner page. Approve, turn down or suspend salons. Sign in with `POS_OWNER_USER` / `POS_OWNER_PASSWORD`, or with the random password printed the first time the server starts (also saved in `data/platform/owner-login.txt`).
- **`/login`**: staff sign in with the salon ID, their username and password.

Each salon's data lives in `data/salons/<salon id>/`. The list of salons is `data/salons.json`. A server that ran before sign-ups keeps its data as the salon **`main`** (change with `POS_DEFAULT_SALON`). Set `POS_SIGNUP=off` to close sign-ups. See `pos.env.example`.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173, with the shared-data API
npm test           # domain, sync, server and printer tests
npm run build      # production build in dist/
npm run preview    # serve the production build, with the API
```

## Run it on an Ubuntu server

Copy the project to the server (you can leave out `node_modules`, `dist` and `data`), then:

```bash
chmod +x start.sh
./start.sh                     # serves on http://<server-ip>:4173
```

`start.sh` installs Node.js 22 if it is missing (it asks first), installs dependencies, builds the app when the code has changed, and serves it to your network. It prints the addresses to open on the front-desk PC and the kiosk tablet. Other options:

```bash
./start.sh --port 8080         # use another port
./start.sh --rebuild           # force a fresh build
./start.sh --install-service   # start at boot with systemd (and restart if it stops)
./start.sh --uninstall-service
```

If the firewall is on, let the front desk PC and tablets in with `sudo ufw allow 4173/tcp`. If a tablet can't reach the app, run `./start.sh --check` on the server: it tests each address and tells you what to fix. Give the server a fixed IP (or a DHCP reservation) so the address on the tablets never changes.

## Put it on the internet (pos.unijv.com)

Your server stays in the salon. Cloudflare Tunnel gives it the address `https://pos.unijv.com` with free HTTPS. The server connects out to Cloudflare, so you don't open any port on the router and don't need a fixed public IP.

1. **Move unijv.com's DNS to Cloudflare** (once, free plan). In the Cloudflare dashboard, add `unijv.com`; it copies your existing records (website, email). Then change the nameservers at your domain registrar to the two Cloudflare gives you, and wait until Cloudflare says the domain is active. Skip this if unijv.com is already on Cloudflare.
2. **On the server**, in the app folder:

   ```bash
   ./start.sh --install-service          # the app starts at boot
   ./start.sh --tunnel pos.unijv.com     # the tunnel, also at boot
   ```

   `--tunnel` installs `cloudflared` (it asks first), prints a link to sign in to Cloudflare (open it on any computer and pick unijv.com), creates the tunnel, adds the `pos` DNS record, and starts the tunnel as a service. It also writes `pos.env` with the settings below, so sign-in is HTTPS-only and the wrong-password limit sees each visitor's real address.
3. Open `https://pos.unijv.com` on the front-desk PC, and `https://pos.unijv.com/?kiosk` on the check-in tablet. Run `--tunnel` again any time; it reuses the same tunnel.

Inside the salon, devices can keep using `http://<server-ip>:4173`.

### Phones

POS UniJV is for a PC or a tablet. A phone gets a "Open POS UniJV on a tablet or computer" page instead of the sign-in form or the app. iPads (also in desktop mode), Android tablets and computers get in. A phone that asks for the desktop site is still recognized by its small touch screen.

## Sign-in

When the app is served by `start.sh` (or `npm run dev` / `npm run preview`), every page and every `/api` route needs a signed-in account. Only `/login` and `/api/health` (used by `./start.sh --check`) are open.

- **First account.** On first start the server creates an `admin` account with a random password, prints it in the server log, and saves it in `data/first-login.txt` (deleted when you change that password). To pick the first account yourself, set `POS_ADMIN_USER` and `POS_ADMIN_PASSWORD` before the first start.
- **More accounts.** Settings → Accounts (needs the owner code): add, reset a password, remove. Each device stays signed in for 30 days; resetting a password or removing an account signs its devices out.
- **Owner and staff codes.** The server keeps them (hashed) and checks them, also on every change a device sends; they are never sent to devices. After 5 wrong codes a device waits 10 minutes (10 wrong codes: the owner code is blocked for the whole account); after 10 wrong passwords an account waits 15 minutes.
- Accounts, the codes and sessions are in `data/auth.json` (passwords and codes as scrypt hashes). Back it up with the rest of `data/`.
- **On the internet** (e.g. a subdomain behind nginx/Caddy/Cloudflare): serve it over **HTTPS only**. The sign-in cookie gets the `Secure` flag when the proxy sends `X-Forwarded-Proto: https` (or set `POS_COOKIE_SECURE=1`). Tell the server which proxy is in front, so the wrong-password limit counts each visitor's real address instead of the proxy's:
  - **Cloudflare Tunnel** (or any Cloudflare proxy): `POS_TRUST_PROXY=cloudflare`. The server then uses `CF-Connecting-IP`, which Cloudflare sets on every request; a visitor can't fake it. Don't use `1` with Cloudflare: Cloudflare passes on whatever `X-Forwarded-For` the visitor sends.
  - **Your own nginx or Caddy**: `POS_TRUST_PROXY=1`. The server uses the last `X-Forwarded-For` entry, the one your proxy adds.
  - Only set these when the app is reachable *only* through that proxy. With a tunnel, keep port 4173 closed to the internet (no router port-forward); people on the salon network can still reach it directly.

## Data

When the app is served by `start.sh` (or `npm run dev` / `npm run preview`), **the server keeps one shared copy of all data** in `data/pos-state.json`, and every device sees changes within a second: a kiosk check-in shows up on the Register right away. The server also keeps a copy for each of the last 30 days in `data/backups/`. Set `POS_DATA_DIR` to keep the data somewhere else.

- The sidebar shows **Synced with server**, **Server offline** or **Saved on this device only**.
- If the server goes down, devices keep working. Changes wait on the device (even across a reload) and are sent as soon as the server is back. The kiosk shows a small warning while it is offline.
- The first device that connects to a brand-new server moves its existing browser data onto the server.

If you host `dist/` as plain files (Netlify, GitHub Pages, any web server), there is no server API. Data is then saved in each browser on its own device, like before. Download a backup every day from **Settings → Backup & data** in either case.

Card payments are recorded, not processed. Run the card on your terminal (e.g. PAX), then record the payment as **Card**.

## Receipt printer

Set it up in **Settings → Receipt printer**, then press **Test connection** and **Print test page**. Turn on **Print the receipt automatically after each sale** if you want.

- **This device's print dialog**: install the printer on the front-desk computer as usual. Receipts open the print dialog.
- **Network printer (IP address)**: for Ethernet/Wi-Fi receipt printers (ESC/POS, e.g. Epson TM, Star, Xprinter). The server sends the receipt straight to `IP:9100`; no driver needed. Most printers print their IP if you hold FEED while turning them on.
- **Printer on the server (USB)**: plug the printer into the Ubuntu server and add it in CUPS as a raw queue:

  ```bash
  sudo apt install cups
  sudo lpadmin -p Receipt -E -v usb://... -m raw   # `lpinfo -v` lists the printer's URI
  ```

  Then press **Refresh** in Settings and pick it. (CUPS warns that raw queues are deprecated; they still work in CUPS 2.4.)

### Which printers the server may reach

The server only sends print jobs to printers it is allowed to reach, so a stray request can't make it connect somewhere else. Set these in `pos.env` (see `pos.env.example`) or in the environment before `start.sh`:

| Variable | Default | What it does |
|---|---|---|
| `POS_SERVER_PRINTING` | `on` | `off` turns network and USB (CUPS) printing off. **Use `off` when the app runs in the cloud**: it can't reach the salon's printer anyway. Devices then print with their own print dialog. |
| `POS_PRINTER_HOSTS` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | IP addresses or ranges a network printer may have. Set it to your printer's IP (e.g. `192.168.1.50`) to allow only that one. |
| `POS_PRINTER_PORTS` | `9100,9101,9102` | Ports a network printer may use. |
| `POS_CUPS_PRINTERS` | any installed queue | Comma list of CUPS queue names the server may print to, e.g. `Receipt`. |

Printer names (like `printer.local`) are looked up once and the address must still be in `POS_PRINTER_HOSTS`. The server prints its printer rules when it starts.

Receipts are plain ASCII, as most thermal printers expect: Vietnamese accents are dropped ("Trần Thị Đào" prints as "Tran Thi Dao").

## Code layout

- `src/domain/`: pure TypeScript business logic, unit tested (`reducer.ts`, `ticket.ts`, `turns.ts`, `report.ts`, `payroll.ts`, `printDoc.ts` for receipt layout). All money is integer cents.
- `src/state/sync.ts`: keeps each device in step with the server: sends actions, applies everyone's changes live, queues while offline. `store.tsx` wraps it for React.
- `server/`: the API that `vite preview` / `vite` serve under `/api` (`plugin.ts`), the shared data file (`sharedState.ts`) and the printer connector (`printer.ts`).
- `src/screens/`: Register, Checkout, Receipt, CheckIn, Customers, GiftCards, Reports, Settings.
- `src/ui/common.tsx`: Modal, Keypad, print preview, sync badge. `codes.tsx`: the owner and staff code screens (`src/state/locks.ts` keeps what is open, `src/domain/access.ts` says what needs which code).
