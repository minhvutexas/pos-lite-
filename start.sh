#!/usr/bin/env bash
# Start POS UniJV on a Linux (Ubuntu) server.
#
#   ./start.sh                      install, build if needed, serve on port 4173
#   ./start.sh --port 8080          serve on another port
#   ./start.sh --rebuild            force a fresh build
#   ./start.sh --install-service    start automatically at boot (systemd, needs sudo)
#   ./start.sh --uninstall-service  remove the boot service
#   ./start.sh --check              find out why other devices can't connect
#   ./start.sh --tunnel pos.unijv.com   put it on the internet at that address (Cloudflare Tunnel)
#   ./start.sh --help
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="pos-unijv"
NODE_MIN=20
PORT="${PORT:-4173}"
REBUILD=0
ACTION="start"

log()  { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m==>\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)              PORT="${2:?--port needs a number}"; shift 2 ;;
    --port=*)            PORT="${1#*=}"; shift ;;
    --rebuild)           REBUILD=1; shift ;;
    --install-service)   ACTION="install-service"; shift ;;
    --uninstall-service) ACTION="uninstall-service"; shift ;;
    --check)             ACTION="check"; shift ;;
    --tunnel)            ACTION="tunnel"; TUNNEL_HOST="${2:?--tunnel needs an address, e.g. pos.unijv.com}"; shift 2 ;;
    --tunnel=*)          ACTION="tunnel"; TUNNEL_HOST="${1#*=}"; shift ;;
    -h|--help)           usage; exit 0 ;;
    *)                   usage; die "Unknown option: $1" ;;
  esac
done
[[ "$PORT" =~ ^[0-9]+$ ]] || die "Port must be a number, got '$PORT'"

cd "$APP_DIR"

# Settings kept between runs, also used by the boot service. See pos.env.example.
ENV_FILE="$APP_DIR/pos.env"
if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

# --- Node.js -----------------------------------------------------------------

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

install_node() {
  command -v apt-get >/dev/null || die "Install Node.js $NODE_MIN+ yourself (https://nodejs.org), then run this again."
  if [[ -t 0 ]]; then
    read -r -p "Node.js $NODE_MIN+ is required. Install Node.js 22 from NodeSource now? [Y/n] " answer
    [[ -z "$answer" || "$answer" =~ ^[Yy] ]] || die "Node.js $NODE_MIN+ is required."
  else
    die "Node.js $NODE_MIN+ is required. Run ./start.sh once in a terminal to install it."
  fi
  log "Installing Node.js 22..."
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
}

if ! command -v node >/dev/null || (( $(node_major) < NODE_MIN )); then
  install_node
fi
(( $(node_major) >= NODE_MIN )) || die "Node.js $NODE_MIN+ is required, found $(node -v)."

# --- systemd service ---------------------------------------------------------

if [[ "$ACTION" == "install-service" ]]; then
  command -v systemctl >/dev/null || die "systemd was not found on this machine."
  unit="/etc/systemd/system/$SERVICE_NAME.service"
  log "Writing $unit"
  sudo tee "$unit" >/dev/null <<EOF
[Unit]
Description=POS UniJV
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$(id -un)
WorkingDirectory=$APP_DIR
Environment=PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env bash $APP_DIR/start.sh --port $PORT
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now "$SERVICE_NAME"
  log "Service installed and started. It will also start at boot."
  echo "    Status:  sudo systemctl status $SERVICE_NAME"
  echo "    Logs:    journalctl -u $SERVICE_NAME -f"
  echo "    Restart: sudo systemctl restart $SERVICE_NAME"
  exit 0
fi

if [[ "$ACTION" == "uninstall-service" ]]; then
  sudo systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
  sudo rm -f "/etc/systemd/system/$SERVICE_NAME.service"
  sudo systemctl daemon-reload
  log "Service removed."
  exit 0
fi

# --- Internet address (Cloudflare Tunnel) -------------------------------------
# The server connects out to Cloudflare, and Cloudflare serves the app at
# https://<address>. No router port-forward, no fixed public IP, free HTTPS.

set_env() { # set_env KEY VALUE: write KEY=VALUE into pos.env
  touch "$ENV_FILE"
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi
}

if [[ "$ACTION" == "tunnel" ]]; then
  [[ "$TUNNEL_HOST" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || die "Give an address like pos.unijv.com, got '$TUNNEL_HOST'"
  TUNNEL_NAME="pos-unijv"
  CF_DIR="$HOME/.cloudflared"

  if ! command -v cloudflared >/dev/null; then
    command -v apt-get >/dev/null || die "Install cloudflared yourself (https://developers.cloudflare.com/tunnel/downloads/), then run this again."
    read -r -p "cloudflared (Cloudflare's tunnel program) is needed. Install it now? [Y/n] " answer
    [[ -z "$answer" || "$answer" =~ ^[Yy] ]] || die "cloudflared is required for --tunnel."
    log "Installing cloudflared..."
    sudo mkdir -p --mode=0755 /usr/share/keyrings
    curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
    echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" |
      sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
    sudo apt-get update && sudo apt-get install -y cloudflared
  fi

  if [[ ! -f "$CF_DIR/cert.pem" ]]; then
    log "Sign in to Cloudflare: open the link below, log in, and pick ${TUNNEL_HOST#*.}"
    cloudflared tunnel login
  fi

  tunnel_id() {
    cloudflared tunnel list --name "$TUNNEL_NAME" --output json 2>/dev/null |
      node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const t=JSON.parse(s||"[]");process.stdout.write((t&&t[0]&&t[0].id)||"")})'
  }
  id="$(tunnel_id)"
  if [[ -z "$id" ]]; then
    log "Creating the tunnel '$TUNNEL_NAME'..."
    cloudflared tunnel create "$TUNNEL_NAME"
    id="$(tunnel_id)"
  fi
  [[ -n "$id" ]] || die "Couldn't find the tunnel '$TUNNEL_NAME'. Check: cloudflared tunnel list"
  [[ -f "$CF_DIR/$id.json" ]] ||
    die "The tunnel's key $CF_DIR/$id.json is missing. Delete the tunnel (cloudflared tunnel delete $TUNNEL_NAME) and run this again."

  log "Pointing $TUNNEL_HOST at the tunnel..."
  cloudflared tunnel route dns --overwrite-dns "$TUNNEL_NAME" "$TUNNEL_HOST"

  config="$CF_DIR/config.yml"
  log "Writing $config"
  printf '%s\n' \
    "tunnel: $id" \
    "credentials-file: $CF_DIR/$id.json" \
    "ingress:" \
    "  - hostname: $TUNNEL_HOST" \
    "    service: http://localhost:$PORT" \
    "  - service: http_status:404" > "$config"

  # Visitors now come through Cloudflare: count wrong passwords per real
  # visitor, and send the sign-in cookie over HTTPS only.
  set_env POS_TRUST_PROXY cloudflare
  set_env POS_COOKIE_SECURE 1
  set_env POS_PUBLIC_URL "https://$TUNNEL_HOST"

  if command -v systemctl >/dev/null; then
    log "Starting the tunnel now and at every boot..."
    if [[ -f /etc/systemd/system/cloudflared.service ]]; then
      sudo mkdir -p /etc/cloudflared && sudo cp "$config" /etc/cloudflared/config.yml
      sudo systemctl restart cloudflared
    else
      sudo cloudflared --config "$config" service install
    fi
    if systemctl is-enabled --quiet "$SERVICE_NAME" 2>/dev/null; then
      sudo systemctl restart "$SERVICE_NAME"
    else
      warn "Also run ./start.sh --install-service so the app itself starts at boot."
    fi
  else
    warn "No systemd here. Keep the tunnel running with: cloudflared tunnel run $TUNNEL_NAME"
  fi

  log "Done. In a minute or two, open https://$TUNNEL_HOST  (kiosk: https://$TUNNEL_HOST/?kiosk)"
  echo "    No port-forward on the router is needed. Keep port $PORT closed to the internet."
  echo "    Tunnel status: sudo systemctl status cloudflared"
  exit 0
fi

# --- Network ------------------------------------------------------------------

lan_ips() {
  local ip
  for ip in $(hostname -I 2>/dev/null || true); do
    [[ "$ip" == *:* ]] || echo "$ip"   # skip IPv6
  done
}

# Works without sudo: ufw's config file is world-readable.
firewall_hint() {
  if grep -qs '^ENABLED=yes' /etc/ufw/ufw.conf &&
     ! sudo -n ufw status 2>/dev/null | grep -qE "^$PORT(/tcp)?[[:space:]]+ALLOW"; then
    warn "The ufw firewall is on and may block other devices. Allow them with: sudo ufw allow $PORT/tcp"
  fi
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    warn "firewalld is on and may block other devices. Allow them with:"
    warn "  sudo firewall-cmd --permanent --add-port=$PORT/tcp && sudo firewall-cmd --reload"
  fi
}

answers() {
  node -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(3000) })
    .then((r) => r.json()).then((j) => process.exit(j.app === "pos-unijv" ? 0 : 1), () => process.exit(1))' \
    "http://$1:$PORT/api/health"
}

if [[ "$ACTION" == "check" ]]; then
  if answers localhost; then
    log "The app is running on this machine (port $PORT)."
  else
    warn "Nothing answers on port $PORT here. Start it with ./start.sh"
    warn "(as a service: sudo systemctl status $SERVICE_NAME, logs: journalctl -u $SERVICE_NAME -e)"
    exit 1
  fi
  ips="$(lan_ips)"
  [[ -n "$ips" ]] || warn "This machine has no network address. Is it connected?"
  for ip in $ips; do
    if answers "$ip"; then log "Answers on http://$ip:$PORT  (kiosk: http://$ip:$PORT/?kiosk)"
    else warn "Does NOT answer on http://$ip:$PORT"; fi
  done
  firewall_hint
  cat <<EOF

If the addresses above answer but the tablet still can't open the page:
  - Type the address exactly, with http:// and :$PORT (not https://).
  - Put the tablet on the same network as the server. Guest Wi-Fi usually
    stops devices from reaching each other.
  - From the tablet's browser, try http://<server-ip>:$PORT/api/health
  - Cloud server (AWS, DigitalOcean, ...): open TCP port $PORT in the
    provider's firewall / security group and use the server's PUBLIC IP.
EOF
  exit 0
fi

# --- Dependencies ------------------------------------------------------------

# node_modules copied from Windows/macOS holds the wrong native binaries
# (esbuild, rollup), so reinstall whenever the platform or lockfile changes.
platform="$(uname -sm) node$(node_major)"
marker="node_modules/.installed-for"
if [[ ! -f "$marker" || "$(cat "$marker")" != "$platform" || package-lock.json -nt "$marker" ]]; then
  log "Installing dependencies..."
  rm -rf node_modules
  npm ci --no-audit --no-fund
  echo "$platform" > "$marker"
  REBUILD=1
fi

# --- Build -------------------------------------------------------------------

if [[ ! -f dist/index.html ]] ||
   [[ -n "$(find src public index.html package.json vite.config.ts server -newer dist/index.html -print -quit 2>/dev/null)" ]]; then
  REBUILD=1
fi

if (( REBUILD )); then
  log "Building the app..."
  npm run build
fi

# --- Serve -------------------------------------------------------------------

export POS_DATA_DIR="${POS_DATA_DIR:-$APP_DIR/data}"
log "POS UniJV is running. Press Ctrl+C to stop."
echo "    Salon data:       $POS_DATA_DIR (daily copies in backups/)"
echo "    On this machine:  http://localhost:$PORT"
for ip in $(lan_ips); do
  echo "    On the network:   http://$ip:$PORT    (kiosk: http://$ip:$PORT/?kiosk)"
done
if [[ -n "${POS_PUBLIC_URL:-}" ]]; then
  echo "    On the internet:  $POS_PUBLIC_URL    (kiosk: $POS_PUBLIC_URL/?kiosk)"
fi
echo "    Can't connect from a tablet? Run: ./start.sh --check"
firewall_hint

exec ./node_modules/.bin/vite preview --port "$PORT"
