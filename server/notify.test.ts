// @vitest-environment node
import net from "node:net";
import { describe, expect, it } from "vitest";
import { mailSettingsFromEnv, signupEmail, smtpNotifier } from "./notify";
import type { SalonRecord } from "./salons";

const SALON: SalonRecord = {
  id: "00007", name: "Amazing Nails", ownerName: "Lan Tran", email: "lan@example.com", phone: "713-555-0101",
  username: "lan", status: "pending", createdAt: "2026-12-21T15:00:00Z", dir: "salons/00007",
};

/** A pretend mail server that accepts one message and keeps it. */
function fakeSmtp(): Promise<{ port: number; message: Promise<string>; close: () => void }> {
  return new Promise((resolve) => {
    let got: (m: string) => void;
    const message = new Promise<string>((r) => (got = r));
    const server = net.createServer((sock) => {
      let inData = false;
      let data = "";
      let buf = "";
      sock.write("220 fake ESMTP\r\n");
      sock.on("data", (chunk) => {
        buf += chunk.toString();
        let i: number;
        while ((i = buf.indexOf("\r\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (inData) {
            if (line === ".") { inData = false; got(data); sock.write("250 queued\r\n"); } else data += line + "\n";
          } else if (/^EHLO/i.test(line)) sock.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
          else if (/^AUTH/i.test(line)) sock.write("235 ok\r\n");
          else if (/^DATA/i.test(line)) { inData = true; sock.write("354 go\r\n"); }
          else if (/^QUIT/i.test(line)) { sock.write("221 bye\r\n"); sock.end(); }
          else sock.write("250 ok\r\n");
        }
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as net.AddressInfo).port, message, close: () => server.close() }));
  });
}

describe("sign-up emails", () => {
  it("are off unless POS_NOTIFY_EMAIL is set, and say what's missing", () => {
    expect(mailSettingsFromEnv({})).toEqual({ settings: null });
    expect(mailSettingsFromEnv({ POS_NOTIFY_EMAIL: "me@x.com", POS_SMTP_HOST: "smtp.gmail.com" }).problem)
      .toBe("POS_NOTIFY_EMAIL is set, but POS_SMTP_USER, POS_SMTP_PASS are missing in pos.env");
    const { settings } = mailSettingsFromEnv({
      POS_NOTIFY_EMAIL: "me@x.com", POS_SMTP_HOST: "smtp.gmail.com", POS_SMTP_USER: "me@x.com",
      POS_SMTP_PASS: "abcd efgh ijkl mnop", POS_PUBLIC_URL: "https://pos.unijv.com/",
    });
    expect(settings).toMatchObject({ port: 465, pass: "abcdefghijklmnop", from: "me@x.com", publicUrl: "https://pos.unijv.com" });
  });

  it("list the salon's details and a link to approve it", () => {
    const { subject, text } = signupEmail(SALON, "https://pos.unijv.com");
    expect(subject).toBe("New salon sign-up: Amazing Nails (00007)");
    expect(text).toContain("Owner:     Lan Tran");
    expect(text).toContain("Email:     lan@example.com");
    expect(text).toContain("https://pos.unijv.com/admin");
  });

  it("are sent through the SMTP server", async () => {
    const smtp = await fakeSmtp();
    try {
      await smtpNotifier({ to: "owner@x.com", from: "bot@x.com", host: "127.0.0.1", port: smtp.port, user: "bot@x.com", pass: "secret", publicUrl: "" })(SALON);
      const msg = await smtp.message;
      expect(msg).toContain("To: owner@x.com");
      expect(msg).toContain("Reply-To: lan@example.com");
      expect(msg).toContain("Subject: New salon sign-up: Amazing Nails (00007)");
      expect(msg).toContain("Salon ID:  00007");
    } finally {
      smtp.close();
    }
  });
});
