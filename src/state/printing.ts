import type { PrintDoc } from "../domain/printDoc";
import type { PrinterSettings } from "../domain/types";

/** The server has network and CUPS printing turned off (e.g. the cloud copy): use the print dialog. */
export class ServerPrintingOffError extends Error {}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Can't reach the POS server.");
  }
  const data = await res.json().catch(() => null);
  if (data?.code === "server_printing_off") throw new ServerPrintingOffError(data.error);
  if (!res.ok) throw new Error(data?.error ?? "Printing needs the POS server (start.sh).");
  return data as T;
}

/** Prints on a network or server (CUPS) printer through the POS server. */
export function printOnServer(printer: PrinterSettings, doc: PrintDoc): Promise<void> {
  return post("/api/printer/print", { printer, doc });
}

export async function checkPrinter(printer: PrinterSettings): Promise<string> {
  return (await post<{ message: string }>("/api/printer/check", { printer })).message;
}

export async function listServerPrinters(): Promise<{ installed: boolean; printers: { name: string; status: string }[] }> {
  const res = await fetch("/api/printers").catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data) throw new Error(data?.error ?? "Can't reach the POS server.");
  return data;
}

let serverPrinting: Promise<boolean> | undefined;
/**
 * Whether this server prints to network/CUPS printers. False when there is no
 * server, or it runs with POS_SERVER_PRINTING=off. Asked once per page load.
 */
export function serverPrintingAvailable(): Promise<boolean> {
  return (serverPrinting ??= fetch("/api/health")
    .then((r) => (r.ok ? r.json() : null))
    // Older servers don't send the flag; they print, so treat missing as on.
    .then((b) => b?.app === "pos-unijv" && b.serverPrinting !== false)
    .catch(() => false));
}
