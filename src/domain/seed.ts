import type { PosState } from "./types";

/** Fills in fields added after a state was saved (old backups, old browser data). */
export function normalizeState(raw: Partial<PosState>): PosState {
  const seed = seedState();
  return {
    ...seed,
    ...raw,
    settings: {
      ...seed.settings,
      ...raw.settings,
      printer: { ...seed.settings.printer, ...raw.settings?.printer },
    },
  };
}

const svc = (id: string, category: string, name: string, price: number, durationMin: number) => ({
  id, category, name, priceCents: price * 100, durationMin,
});

/**
 * How a new salon (or an erased one) starts: settings only, no services or technicians.
 * The salon adds its own in Settings.
 */
export function seedState(): PosState {
  return { ...demoState(), services: [], staff: [] };
}

/** A filled-in nail salon, for tests and demos. */
export function demoState(): PosState {
  return {
    settings: {
      salonName: "POS UniJV Nail Spa",
      address: "123 Main St, Houston, TX 77036",
      phone: "(555) 123-4567",
      taxRatePct: 0,
      rewardsEnabled: true,
      pointsPerVisit: 0,
      pointsPerDollar: 1,
      pointValueCents: 5,
      halfTurnBelowCents: 2000,
      managerPin: "1234",
      staffPin: "",
      receiptFooter: "Thank you! See you again soon.",
      receiptLang: "en",
      payPeriodStart: "2026-12-21", // a Monday
      payOvertime: true,
      printer: { mode: "browser", host: "", port: 9100, cupsName: "", paperWidthMm: 80, autoPrint: false },
    },
    services: [
      svc("s-mani", "Manicure", "Classic Manicure", 20, 30),
      svc("s-gelmani", "Manicure", "Gel Manicure", 35, 45),
      svc("s-ped", "Pedicure", "Classic Pedicure", 30, 40),
      svc("s-delped", "Pedicure", "Deluxe Pedicure", 45, 60),
      svc("s-gelped", "Pedicure", "Gel Pedicure", 45, 50),
      svc("s-acfull", "Acrylic", "Acrylic Full Set", 40, 60),
      svc("s-acfill", "Acrylic", "Acrylic Fill", 30, 45),
      svc("s-dipfull", "Dip Powder", "Dip Powder Full Set", 45, 60),
      svc("s-dipcolor", "Dip Powder", "Dip Color", 38, 45),
      svc("s-polish", "Add-ons", "Polish Change", 12, 15),
      svc("s-design", "Add-ons", "Nail Design (per nail)", 5, 10),
      svc("s-soak", "Add-ons", "Soak Off", 10, 15),
      svc("s-brow", "Waxing", "Eyebrow Wax", 12, 10),
      svc("s-lip", "Waxing", "Lip Wax", 8, 10),
    ],
    staff: [
      { id: "t-anna", name: "Anna", color: "#e11d48", commissionPct: 60, active: true },
      { id: "t-kim", name: "Kim", color: "#7c3aed", commissionPct: 60, active: true },
      { id: "t-linh", name: "Linh", color: "#0891b2", commissionPct: 55, active: true },
      { id: "t-tony", name: "Tony", color: "#ea580c", commissionPct: 55, active: true },
      { id: "t-vy", name: "Vy", color: "#16a34a", commissionPct: 50, active: true },
    ],
    customers: [],
    tickets: [],
    giftCards: [],
    turnDay: "",
    turns: [],
    shifts: [],
    payrollPayments: [],
  };
}
