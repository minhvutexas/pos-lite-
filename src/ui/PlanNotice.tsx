import type { Plan } from "../domain/plan";
import { t } from "../i18n/lang";

const DEFAULT_CONTACT = { email: "jimmyvu@unijv.com", phone: "(346) 672-9523" };
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/**
 * Shown when the salon has used up (or nearly used up) its customer limit:
 * asks them to move to a paid plan, with who to contact.
 */
export function CustomerLimitNotice({ plan, count }: { plan: Plan | null; count: number }) {
  if (!plan || plan.customerLimit === null) return null;
  const limit = plan.customerLimit;
  const full = count >= limit;
  if (!full && count < Math.floor(limit * 0.9)) return null;
  const contact = plan.contact ?? DEFAULT_CONTACT;
  return (
    <div className={`plan-notice ${full ? "full" : ""}`} role={full ? "alert" : "status"}>
      <b>
        {full
          ? t("You've reached your limit of {limit} customers.", { limit: limit.toLocaleString() })
          : t("You have {n} of {limit} customers.", { n: count.toLocaleString(), limit: limit.toLocaleString() })}
      </b>
      <span>
        {/* The placeholders stay in the text and become links. */}
        {t("Upgrade to a paid plan for more customer storage and support. Contact us at {email} or {phone}.")
          .split(/(\{email\}|\{phone\})/)
          .map((part, i) =>
            part === "{email}" ? <a key={i} href={`mailto:${contact.email}`}>{contact.email}</a>
            : part === "{phone}" ? <a key={i} href={telHref(contact.phone)}>{contact.phone}</a>
            : part,
          )}
      </span>
      {full && <span className="muted small">{t("Existing customers keep working. New clients can still check in as walk-ins.")}</span>}
    </div>
  );
}
