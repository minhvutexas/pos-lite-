import { execFile, spawn } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import { charsPerLine, layoutLines, type PrintDoc } from "../src/domain/printDoc";
import type { PrinterSettings } from "../src/domain/types";
import { cupsNameAllowed, hostAllowed, printPolicyFromEnv, type PrintPolicy } from "./printPolicy";

const ESC = 0x1b;
const GS = 0x1d;

/** Thermal printers only know plain ASCII by default: "Nguyễn Thị Đào" -> "Nguyen Thi Dao". */
export function toPrinterText(text: string): string {
  return text
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e]/g, "?");
}

/** ESC/POS bytes for a document: init, the lines, feed, then a partial cut. */
export function encodeEscPos(doc: PrintDoc, paperWidthMm: PrinterSettings["paperWidthMm"]): Buffer {
  const bytes: number[] = [ESC, 0x40]; // initialize
  for (const line of layoutLines(doc, charsPerLine(paperWidthMm))) {
    bytes.push(ESC, 0x45, line.bold ? 1 : 0); // bold on/off
    bytes.push(GS, 0x21, line.big ? 0x11 : 0x00); // double width+height on/off
    for (const ch of toPrinterText(line.text)) bytes.push(ch.charCodeAt(0));
    bytes.push(0x0a);
  }
  bytes.push(ESC, 0x45, 0, GS, 0x21, 0);
  bytes.push(GS, 0x56, 0x42, 0x03); // feed 3 lines and partial cut
  return Buffer.from(bytes);
}

export class PrinterError extends Error {}
/** The address, port or queue isn't on the server's allowed list. Sent as 403. */
export class PrinterNotAllowedError extends PrinterError {}
/** Network and CUPS printing are turned off on this server (POS_SERVER_PRINTING=off). Sent as 403. */
export class ServerPrintingOffError extends PrinterError {
  constructor() {
    super("This server doesn't print to network or USB printers. Use this device's print dialog instead.");
  }
}

let envPolicy: PrintPolicy | undefined;
/** The policy from the environment, read once. */
export function defaultPrintPolicy(): PrintPolicy {
  return (envPolicy ??= printPolicyFromEnv());
}

function requireEnabled(policy: PrintPolicy) {
  if (!policy.enabled) throw new ServerPrintingOffError();
}

/**
 * Checks the printer address against the policy and returns the IP to connect to.
 * A name is looked up once here and the checked IP is what we connect to, so a
 * DNS answer can't switch to another address between the check and the connect.
 */
export async function resolveNetworkTarget(p: PrinterSettings, policy: PrintPolicy = defaultPrintPolicy()): Promise<string> {
  requireEnabled(policy);
  const host = typeof p.host === "string" ? p.host.trim() : "";
  if (!host) throw new PrinterError("Enter the printer's IP address.");
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) throw new PrinterError("Port must be 1-65535 (usually 9100).");
  if (!policy.ports.includes(p.port))
    throw new PrinterNotAllowedError(`Port ${p.port} isn't allowed for printers on this server (allowed: ${policy.ports.join(", ")}).`);
  let ip = host;
  if (!net.isIP(host)) {
    try {
      ip = (await dns.lookup(host)).address;
    } catch {
      throw new PrinterError(`Can't connect to ${host}:${p.port}: that name or address doesn't exist.`);
    }
  }
  if (!hostAllowed(policy, ip))
    throw new PrinterNotAllowedError(
      `${host} isn't an allowed printer address. Use the printer's IP on the salon network (allowed: ${policy.hostsLabel}).`);
  return ip;
}

/** Opens a TCP connection to the printer and, if data is given, sends it. */
export async function sendToNetworkPrinter(
  p: PrinterSettings,
  data?: Buffer,
  opts: { timeoutMs?: number; policy?: PrintPolicy } = {},
): Promise<void> {
  const ip = await resolveNetworkTarget(p, opts.policy);
  const timeoutMs = opts.timeoutMs ?? 5000;
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: ip, port: p.port });
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(timeoutMs, () =>
      finish(new PrinterError(`No answer from ${p.host}:${p.port}. Check the printer is on and the IP address is right.`)));
    socket.on("error", (e: NodeJS.ErrnoException) => {
      const why = e.code === "ECONNREFUSED" ? "the printer refused the connection (wrong port?)"
        : e.code === "EHOSTUNREACH" || e.code === "ENETUNREACH" ? "the address can't be reached from the server"
        : e.message;
      finish(new PrinterError(`Can't connect to ${p.host}:${p.port}: ${why}.`));
    });
    socket.on("connect", () => {
      if (!data) return finish();
      socket.end(data, () => finish());
    });
  });
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5000 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr: String(stderr) }));
      else resolve(String(stdout));
    });
  });
}

const CUPS_MISSING = "CUPS is not installed on the server. Install it with: sudo apt install cups";

/** Printers installed in CUPS on the server, with their status line. */
export async function listCupsPrinters(
  policy: PrintPolicy = defaultPrintPolicy(),
): Promise<{ installed: boolean; printers: { name: string; status: string }[] }> {
  requireEnabled(policy);
  let out: string;
  try {
    out = await run("lpstat", ["-p"]);
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") return { installed: false, printers: [] };
    // "lpstat: No destinations added." exits non-zero on some versions.
    if (/no destinations/i.test(err.stderr ?? "")) return { installed: true, printers: [] };
    throw new PrinterError(`Can't list printers: ${(err.stderr || err.message).trim()}`);
  }
  return { installed: true, printers: parseLpstat(out).filter((x) => cupsNameAllowed(policy, x.name)) };
}

/** Parses `lpstat -p` output: "printer NAME is idle.  enabled since ..." */
export function parseLpstat(out: string): { name: string; status: string }[] {
  return out.split("\n").flatMap((line) => {
    const m = /^printer\s+(\S+)\s+(.*)$/.exec(line.trim());
    return m ? [{ name: m[1], status: m[2].replace(/\s+/g, " ").trim() }] : [];
  });
}

function checkCupsName(p: PrinterSettings, policy: PrintPolicy): string {
  requireEnabled(policy);
  const name = typeof p.cupsName === "string" ? p.cupsName : "";
  if (!name) throw new PrinterError("Pick a printer from the list.");
  if (!cupsNameAllowed(policy, name)) throw new PrinterNotAllowedError(`Printing to "${name}" isn't allowed on this server.`);
  return name;
}

export async function checkCupsPrinter(p: PrinterSettings, policy: PrintPolicy = defaultPrintPolicy()): Promise<string> {
  checkCupsName(p, policy);
  const { installed, printers } = await listCupsPrinters(policy);
  if (!installed) throw new PrinterError(CUPS_MISSING);
  const found = printers.find((x) => x.name === p.cupsName);
  if (!found) throw new PrinterError(`The server has no printer named "${p.cupsName}". Install it in CUPS first.`);
  if (/disabled/i.test(found.status)) throw new PrinterError(`${p.cupsName} is paused in CUPS: ${found.status}`);
  return found.status;
}

/**
 * Sends raw ESC/POS bytes to a CUPS queue with `lp -o raw`. The queue must be
 * allowed and actually installed, so a made-up name never reaches `lp`.
 */
export async function sendToCupsPrinter(p: PrinterSettings, data: Buffer, policy: PrintPolicy = defaultPrintPolicy()): Promise<void> {
  await checkCupsPrinter(p, policy);
  const name = p.cupsName;
  return new Promise((resolve, reject) => {
    const child = spawn("lp", ["-d", name, "-o", "raw"], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(new PrinterError(e.code === "ENOENT" ? CUPS_MISSING : e.message)));
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new PrinterError(`Printing failed: ${stderr.trim() || `lp exited with ${code}`}`)));
    child.stdin.end(data);
  });
}

/** The most lines one print job may have: a long receipt is ~60. Stops a stray request from emptying the paper roll. */
export const MAX_PRINT_LINES = 400;

export async function checkPrinter(p: PrinterSettings, policy: PrintPolicy = defaultPrintPolicy()): Promise<string> {
  if (p?.mode === "network") {
    await sendToNetworkPrinter(p, undefined, { policy });
    return `Connected to ${p.host}:${p.port}.`;
  }
  if (p?.mode === "cups") return `${p.cupsName}: ${await checkCupsPrinter(p, policy)}`;
  throw new PrinterError("Browser printing is done by each device, not the server.");
}

export async function printDocument(p: PrinterSettings, doc: PrintDoc, policy: PrintPolicy = defaultPrintPolicy()): Promise<void> {
  if (doc.length > MAX_PRINT_LINES) throw new PrinterError(`That's too long to print (over ${MAX_PRINT_LINES} lines).`);
  if (p?.mode !== "network" && p?.mode !== "cups") throw new PrinterError("Browser printing is done by each device, not the server.");
  requireEnabled(policy);
  const width = p.paperWidthMm === 58 ? 58 : 80;
  const data = encodeEscPos(doc, width);
  if (p.mode === "network") return sendToNetworkPrinter(p, data, { policy });
  return sendToCupsPrinter(p, data, policy);
}
