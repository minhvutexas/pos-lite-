import { useState } from "react";
import type { PrintDoc } from "../domain/printDoc";
import { t } from "../i18n/lang";
import { printOnServer, serverPrintingAvailable, ServerPrintingOffError } from "./printing";
import { useStore } from "./store";

/** Prints a receipt or pay slip on the salon's printer, or with this device's print dialog. */
export function usePrinter(makeDoc: () => PrintDoc | null) {
  const { state } = useStore();
  const printer = state.settings.printer;
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  const print = async () => {
    const doc = makeDoc();
    if (!doc) return;
    if (printer.mode === "browser") return window.print();
    setPrinting(true);
    setPrintMsg(null);
    try {
      // A server with printing turned off (the cloud copy) can't reach the salon's printer.
      if (!(await serverPrintingAvailable())) throw new ServerPrintingOffError();
      await printOnServer(printer, doc);
      setPrintMsg({ ok: true, text: t("Sent to the receipt printer.") });
    } catch (e) {
      if (e instanceof ServerPrintingOffError) return window.print();
      setPrintMsg({ ok: false, text: `${t((e as Error).message)} ${t("You can use the print dialog instead.")}` });
    } finally {
      setPrinting(false);
    }
  };

  return { print, printing, printMsg };
}
