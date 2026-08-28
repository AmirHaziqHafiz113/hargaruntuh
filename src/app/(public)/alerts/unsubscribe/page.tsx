import type { Metadata } from "next";
import Link from "next/link";

import { unsubscribePriceAlert } from "@/alerts/service";
import { Container } from "@/components/ui/Container";
import { getDictionary } from "@/i18n/get-dictionary";
import { NOINDEX_FOLLOW } from "@/lib/seo/metadata";

export const metadata: Metadata = { title: "Unsubscribe from price alert", robots: NOINDEX_FOLLOW };

function firstValue(value: string | string[] | undefined): string {
  const single = Array.isArray(value) ? value[0] : value;

  return single ?? "";
}

/**
 * Public, no-login route. Deliberately STILL a single-step GET (unlike
 * /alerts/confirm, which this hardening pass split into a read-only GET
 * plus an explicit POST): an accidental email-security-scanner prefetch
 * unsubscribing someone is a low-severity, industry-accepted risk for a
 * one-click unsubscribe link (the same reasoning CAN-SPAM-style regulation
 * itself is built on — opting OUT should be as frictionless as possible),
 * the exact opposite of a scanner accidentally CONFIRMING/activating a
 * subscription the visitor never asked to start. See
 * src/alerts/service.ts's unsubscribePriceAlert for the actual token-hash
 * lookup — now against `price_alert_events`, not `price_alerts` (see
 * 0014_price_alerts.sql for why: an unsubscribe token belongs to the
 * specific notification that was emailed, not the alert row directly, so
 * an older email's link stays valid even after a newer notification
 * exists). Repeat visits are a safe no-op (still the success outcome),
 * never an error, per this task's own "safe repeated requests" requirement.
 */
export default async function AlertUnsubscribePage(props: PageProps<"/alerts/unsubscribe">) {
  const searchParams = await props.searchParams;
  const token = firstValue(searchParams.token);

  const [result, { dictionary }] = await Promise.all([unsubscribePriceAlert(token), getDictionary()]);

  const d = dictionary.priceAlert;
  const isSuccess = result.status === "unsubscribed";

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <div className="mx-auto max-w-md rounded-xl border border-line bg-surface p-6 text-center">
          <h1 className="text-lg font-bold text-ink-900">
            {isSuccess ? d.unsubscribeSuccessHeading : d.unsubscribeInvalidHeading}
          </h1>
          <p className="mt-2 text-sm text-ink-700">
            {isSuccess ? d.unsubscribeSuccessBody : d.unsubscribeInvalidBody}
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
          >
            {d.backHomeCta}
          </Link>
        </div>
      </Container>
    </section>
  );
}
