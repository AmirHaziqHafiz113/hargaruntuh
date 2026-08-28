/**
 * Notification abstraction for price alerts — a stable contract to code
 * against before any real email provider is wired up. This task explicitly
 * forbids sending real email or integrating an external provider; this file
 * contains neither. `DevNotificationSender` (below) is the only
 * implementation today, and it never makes a network call.
 *
 * Two kinds of email this feature needs — a confirmation request (creation
 * flow, service.ts) and a trigger notification (evaluate-service.ts) — both
 * reduce to the exact same generic `EmailMessage {toEmail, subject, body}`
 * a real provider's send() would take; nothing about the interface needs to
 * know WHY an email is being sent. Body content is built fresh at send time
 * from already-stored structured facts (an alert row, an event row) — this
 * task's own "do not store rendered HTML if structured event data is
 * enough" rule, applied by simply never persisting a rendered body anywhere.
 *
 * Every link built here goes through `absoluteUrl` (src/lib/seo/site-url.ts,
 * the same canonical https://cheapskit.com builder every other feature
 * uses — see src/social/destination.ts for the identical precedent) and
 * NEVER a marketplace/affiliate URL — an emailed link always routes the
 * visitor back through Cheapskit's own product intelligence.
 */

import { formatPrice } from "@/lib/format";
import { absoluteUrl } from "@/lib/seo/site-url";

import type { AlertTriggerEventType } from "./types";

export interface EmailMessage {
  toEmail: string;
  subject: string;
  body: string;
}

export interface SendResult {
  status: "sent" | "failed";
  /** Safe, non-sensitive diagnostic — never echoes the recipient's email or any token back. */
  detail?: string;
}

/** The contract a real provider (Resend, SES, ...) implements later. Nothing in this codebase calls a real implementation of this today — see this task's own "do not integrate an external notification provider" constraint. */
export interface NotificationSender {
  send(message: EmailMessage): Promise<SendResult>;
}

/**
 * The only implementation wired up today. Never performs any network I/O —
 * it records what WOULD have been sent (for tests/local development
 * visibility) and returns a synthetic success. Swapping this for a real
 * provider later is a one-line change at whichever call site constructs a
 * `NotificationSender` — nothing about `EmailMessage` or the caller's code
 * needs to change.
 */
export class DevNotificationSender implements NotificationSender {
  public readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<SendResult> {
    this.sent.push(message);

    return { status: "sent", detail: "dev-notification-sender: no external call made" };
  }
}

// -----------------------------------------------------------------------------
// Confirmation email — the creation flow (src/alerts/service.ts)
// -----------------------------------------------------------------------------

export interface BuildConfirmationNotificationInput {
  toEmail: string;
  productName: string;
  /** The RAW confirmation token — never the hash, never persisted here; this function only builds the URL the recipient would click. */
  confirmationToken: string;
}

export function buildConfirmationNotification(input: BuildConfirmationNotificationInput): EmailMessage {
  const confirmUrl = absoluteUrl(`/alerts/confirm?token=${encodeURIComponent(input.confirmationToken)}`);

  return {
    toEmail: input.toEmail,
    subject: `Confirm your Cheapskit price alert for ${input.productName}`,
    body: [
      `Confirm your price alert for ${input.productName}:`,
      "",
      confirmUrl,
      "",
      "If you didn't request this, you can safely ignore this email.",
    ].join("\n"),
  };
}

// -----------------------------------------------------------------------------
// Trigger notification — the evaluation/delivery flow (src/alerts/evaluate-service.ts)
// -----------------------------------------------------------------------------

export interface BuildTriggerNotificationInput {
  toEmail: string;
  productName: string;
  productSlug: string;
  currentPrice: number;
  /** Only set for a target_price event — the target the visitor asked for. */
  targetPrice: number | null;
  eventType: AlertTriggerEventType;
  /** The RAW unsubscribe token — never the hash, never persisted here. */
  unsubscribeToken: string;
}

export function buildTriggerNotification(input: BuildTriggerNotificationInput): EmailMessage {
  const productUrl = absoluteUrl(`/products/${input.productSlug}`);
  const unsubscribeUrl = absoluteUrl(`/alerts/unsubscribe?token=${encodeURIComponent(input.unsubscribeToken)}`);

  const lines = [`${input.productName} is now ${formatPrice(input.currentPrice)}.`];

  if (input.targetPrice !== null) {
    lines.push(`Your alert target was ${formatPrice(input.targetPrice)}.`);
  }

  lines.push("", "View:", productUrl, "", "Unsubscribe:", unsubscribeUrl);

  return {
    toEmail: input.toEmail,
    subject: `Price alert: ${input.productName}`,
    body: lines.join("\n"),
  };
}
