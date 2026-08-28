"use client";

import { useActionState } from "react";
import Link from "next/link";

import type { Dictionary } from "@/i18n/get-dictionary";
import { confirmPriceAlertFormAction } from "@/lib/alerts/actions";
import { IDLE_CONFIRM_ALERT_STATE } from "@/lib/alerts/types";

interface ConfirmAlertFormProps {
  token: string;
  siteName: string;
  dictionary: Dictionary["priceAlert"];
}

/**
 * The explicit, human-pressed step this hardening pass requires: the GET
 * page render (src/app/(public)/alerts/confirm) already proved the token is
 * currently valid (read-only — see checkConfirmationToken) before this
 * component is even rendered, but NOTHING is activated until the visitor
 * presses this button. The submit posts to confirmPriceAlertFormAction,
 * which independently re-validates the token from scratch (fresh hash
 * lookup, fresh status/expiry check) before ever mutating — this component
 * never assumes the GET check is still true by the time of the click.
 */
export function ConfirmAlertForm({ token, siteName, dictionary }: ConfirmAlertFormProps) {
  const boundAction = confirmPriceAlertFormAction.bind(null, token);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_CONFIRM_ALERT_STATE);

  if (state.status === "confirmed") {
    return (
      <>
        <h1 className="text-lg font-bold text-ink-900">{dictionary.confirmSuccessHeading}</h1>
        <p className="mt-2 text-sm text-ink-700">{dictionary.confirmSuccessBody.replace("{siteName}", siteName)}</p>
        <Link
          href="/"
          className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          {dictionary.backHomeCta}
        </Link>
      </>
    );
  }

  if (state.status === "invalid" || state.status === "error") {
    return (
      <>
        <h1 className="text-lg font-bold text-ink-900">{dictionary.confirmInvalidHeading}</h1>
        <p className="mt-2 text-sm text-ink-700">{dictionary.confirmInvalidBody}</p>
        <Link
          href="/"
          className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          {dictionary.backHomeCta}
        </Link>
      </>
    );
  }

  return (
    <form action={formAction}>
      <h1 className="text-lg font-bold text-ink-900">{dictionary.confirmPromptHeading}</h1>
      <p className="mt-2 text-sm text-ink-700">{dictionary.confirmPromptBody}</p>
      <button
        type="submit"
        disabled={isPending}
        className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
      >
        {isPending ? dictionary.confirmSubmitPending : dictionary.confirmSubmitButton}
      </button>
    </form>
  );
}
