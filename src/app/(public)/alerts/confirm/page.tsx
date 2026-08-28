import type { Metadata } from "next";
import Link from "next/link";

import { checkConfirmationToken } from "@/alerts/service";
import { ConfirmAlertForm } from "@/components/products/ConfirmAlertForm";
import { Container } from "@/components/ui/Container";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import { NOINDEX_FOLLOW } from "@/lib/seo/metadata";

export const metadata: Metadata = { title: "Confirm price alert", robots: NOINDEX_FOLLOW };

function firstValue(value: string | string[] | undefined): string {
  const single = Array.isArray(value) ? value[0] : value;

  return single ?? "";
}

/**
 * Public, no-login route. GET-only: this render calls ONLY the read-only
 * checkConfirmationToken (src/alerts/service.ts) — there is no `.update()`
 * anywhere in this file's call graph, so an automated email-security-
 * scanner prefetch of this exact URL can never activate an alert or
 * consume the token. Actual activation happens only via ConfirmAlertForm's
 * explicit POST (src/components/products/ConfirmAlertForm.tsx), which the
 * visitor must press themselves. Never echoes the token, the alert id, or
 * any email address back into the page.
 */
export default async function AlertConfirmPage(props: PageProps<"/alerts/confirm">) {
  const searchParams = await props.searchParams;
  const token = firstValue(searchParams.token);

  const [result, { dictionary }] = await Promise.all([checkConfirmationToken(token), getDictionary()]);

  const d = dictionary.priceAlert;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <div className="mx-auto max-w-md rounded-xl border border-line bg-surface p-6 text-center">
          {result.status === "valid" ? (
            <ConfirmAlertForm token={token} siteName={siteConfig.name} dictionary={d} />
          ) : (
            <>
              <h1 className="text-lg font-bold text-ink-900">{d.confirmInvalidHeading}</h1>
              <p className="mt-2 text-sm text-ink-700">{d.confirmInvalidBody}</p>
              <Link
                href="/"
                className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
              >
                {d.backHomeCta}
              </Link>
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
