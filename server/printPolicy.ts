import net from "node:net";

/**
 * Which printers the server may talk to. Read once from the environment:
 *
 *   POS_SERVER_PRINTING=off       No network or CUPS printing at all (use this in the cloud).
 *                                 Devices then print with their own print dialog.
 *   POS_PRINTER_HOSTS=...         Comma list of IP addresses or CIDR ranges a network printer
 *                                 may have. Default: the private LAN ranges
 *                                 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16.
 *   POS_PRINTER_PORTS=...         Comma list of allowed TCP ports. Default: 9100,9101,9102.
 *   POS_CUPS_PRINTERS=...         Comma list of CUPS queue names the server may print to.
 *                                 Default: any queue installed in CUPS.
 */
export type PrintPolicy = {
  enabled: boolean;
  hosts: net.BlockList;
  hostsLabel: string;
  ports: number[];
  cupsNames: string[] | null;
};

export const DEFAULT_PRINTER_HOSTS = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";
export const DEFAULT_PRINTER_PORTS = "9100,9101,9102";

const list = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

function parseHosts(spec: string): net.BlockList {
  const bl = new net.BlockList();
  for (const rule of list(spec)) {
    const [addr, bits, extra] = rule.split("/");
    const type = net.isIP(addr);
    if (!type || extra !== undefined) throw new Error(`POS_PRINTER_HOSTS: "${rule}" is not an IP address or CIDR range.`);
    const family = type === 4 ? "ipv4" : "ipv6";
    if (bits === undefined) {
      bl.addAddress(addr, family);
    } else {
      const prefix = Number(bits);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > (type === 4 ? 32 : 128))
        throw new Error(`POS_PRINTER_HOSTS: "${rule}" has a bad prefix length.`);
      bl.addSubnet(addr, prefix, family);
    }
  }
  return bl;
}

function parsePorts(spec: string): number[] {
  return list(spec).map((p) => {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`POS_PRINTER_PORTS: "${p}" is not a port number.`);
    return n;
  });
}

export function makePrintPolicy(opts: { enabled?: boolean; hosts?: string; ports?: string; cupsNames?: string | null } = {}): PrintPolicy {
  const hostsLabel = opts.hosts ?? DEFAULT_PRINTER_HOSTS;
  const cups = opts.cupsNames == null ? null : list(opts.cupsNames);
  return {
    enabled: opts.enabled ?? true,
    hosts: parseHosts(hostsLabel),
    hostsLabel,
    ports: parsePorts(opts.ports ?? DEFAULT_PRINTER_PORTS),
    cupsNames: cups && cups.length ? cups : null,
  };
}

export function printPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): PrintPolicy {
  const flag = (env.POS_SERVER_PRINTING ?? "on").trim().toLowerCase();
  return makePrintPolicy({
    enabled: !["off", "0", "false", "no"].includes(flag),
    hosts: env.POS_PRINTER_HOSTS?.trim() || undefined,
    ports: env.POS_PRINTER_PORTS?.trim() || undefined,
    cupsNames: env.POS_CUPS_PRINTERS?.trim() || null,
  });
}

/** "::ffff:192.168.1.5" -> "192.168.1.5", so IPv4 rules also cover mapped addresses. */
function unmap(ip: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1] : ip;
}

export function hostAllowed(policy: PrintPolicy, ip: string): boolean {
  const addr = unmap(ip);
  const type = net.isIP(addr);
  if (!type) return false;
  return policy.hosts.check(addr, type === 4 ? "ipv4" : "ipv6");
}

/** CUPS queue names: letters, digits, `_ . -`, and not starting with `-` (it would read as an `lp` option). */
export const CUPS_NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,126}$/;

export function cupsNameAllowed(policy: PrintPolicy, name: string): boolean {
  if (!CUPS_NAME.test(name)) return false;
  return policy.cupsNames === null || policy.cupsNames.includes(name);
}
