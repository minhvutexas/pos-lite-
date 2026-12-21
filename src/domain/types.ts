import type { Lang } from "../i18n/i18n";

// All money is stored as integer cents.

export type Service = {
  id: string;
  name: string;
  category: string;
  priceCents: number;
  durationMin: number;
  archived?: boolean;
};

export type Staff = {
  id: string;
  name: string;
  color: string;
  commissionPct: number;
  active: boolean;
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  birthday?: string; // MM-DD
  notes?: string;
  points: number;
  visits: number;
  totalSpentCents: number;
  createdAt: string;
};

export type TicketLine = {
  id: string;
  serviceId: string;
  name: string;
  priceCents: number;
  staffId: string | null;
};

export type PaymentMethod = "cash" | "card" | "giftcard";

export type Payment = {
  method: PaymentMethod;
  amountCents: number; // amount applied to the ticket
  tenderedCents?: number; // cash handed over (>= amountCents)
  giftCardCode?: string;
};

export type TicketStatus = "open" | "paid" | "void";

export type Ticket = {
  id: string;
  number: number; // daily sequence
  customerId: string | null;
  customerName: string;
  status: TicketStatus;
  lines: TicketLine[];
  createdAt: string;
  // Filled at checkout
  discountCents: number;
  pointsRedeemed: number;
  pointsDiscountCents: number;
  tips: Record<string, number>; // staffId -> cents
  taxCents: number;
  totalCents: number;
  payments: Payment[];
  paidAt?: string;
  voidedAt?: string;
  voidReason?: string;
  pointsEarned: number;
  turnCredits: Record<string, number>; // staffId -> turns credited
};

export type GiftCardEvent = {
  at: string;
  deltaCents: number;
  kind: "sold" | "reload" | "redeem" | "refund";
  method?: PaymentMethod; // how a sale/reload was paid
  ticketId?: string;
};

export type GiftCard = {
  code: string;
  balanceCents: number;
  customerName: string;
  createdAt: string;
  history: GiftCardEvent[];
};

export type TurnEntry = {
  staffId: string;
  clockInAt: string;
  turns: number;
};

/**
 * Where receipts go. "browser" uses the print dialog of the device showing the
 * receipt; "network" (ESC/POS on TCP, usually port 9100) and "cups" (a printer
 * installed on the Ubuntu server) are printed by the server.
 */
export type PrinterSettings = {
  mode: "browser" | "network" | "cups";
  host: string;
  port: number;
  cupsName: string;
  paperWidthMm: 58 | 80;
  autoPrint: boolean;
};

export type Settings = {
  salonName: string;
  address: string;
  phone: string;
  taxRatePct: number;
  /** Off: no points are earned or used, and points are hidden on every screen. */
  rewardsEnabled: boolean;
  /** Points every paid visit earns, on top of the points per dollar. */
  pointsPerVisit: number;
  pointsPerDollar: number;
  pointValueCents: number;
  halfTurnBelowCents: number;
  managerPin: string;
  receiptFooter: string;
  /** Language of printed receipts (they are for customers). Each device picks its own screen language. */
  receiptLang: Lang;
  printer: PrinterSettings;
};

export type PosState = {
  settings: Settings;
  services: Service[];
  staff: Staff[];
  customers: Customer[];
  tickets: Ticket[];
  giftCards: GiftCard[];
  turnDay: string; // local YYYY-MM-DD the turn list belongs to
  turns: TurnEntry[];
};
