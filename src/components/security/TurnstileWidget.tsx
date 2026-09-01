"use client";

import { useEffect, useId, useRef } from "react";

/**
 * Reusable Turnstile challenge boundary for any future public form — not
 * redesigned/branded, just the minimal widget container this task asks
 * for ("Prepare a reusable component/boundary for future forms"). Used
 * today only by PriceAlertTrigger, and only when its own gating condition
 * (delivery configured AND Turnstile configured) is true — which is never,
 * in this task's shipped state, since neither is ever configured (see
 * src/alerts/delivery-config.ts / src/security/turnstile/config.ts). This
 * component is written to actually work once a real site key exists, not
 * as a placeholder — but is never mounted before that.
 *
 * Uses Turnstile's explicit-rendering API (`window.turnstile.render(...)`)
 * rather than the implicit `data-sitekey` auto-render mode, so the token
 * callback is wired directly to THIS instance without relying on a global
 * callback function name — safe to mount more than one at a time if a
 * future page ever needs to.
 *
 * No verification token is ever persisted by this component — `onToken`
 * hands the raw token to the caller (which puts it straight into a hidden
 * form field for the Server Action to consume once, per token treated as
 * single-use — see src/security/turnstile/provider.ts) and this component
 * itself never stores it in state, a ref, localStorage, or anywhere else.
 */

declare global {
  interface Window {
    turnstile?: {
      render(container: HTMLElement, options: TurnstileRenderOptions): string;
      remove(widgetId: string): void;
    };
  }
}

interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const TURNSTILE_SCRIPT_ID = "cf-turnstile-script";

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) {
    return Promise.resolve();
  }

  const existing = document.getElementById(TURNSTILE_SCRIPT_ID);

  if (existing) {
    return new Promise((resolve) => existing.addEventListener("load", () => resolve(), { once: true }));
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Failed to load Turnstile script")), { once: true });
    document.head.appendChild(script);
  });
}

interface TurnstileWidgetProps {
  siteKey: string;
  onToken: (token: string) => void;
  /** Called when Cloudflare expires a previously-issued token — the caller should clear whatever token it was holding and disable submission again until a fresh one arrives. */
  onExpire?: () => void;
}

export function TurnstileWidget({ siteKey, onToken, onExpire }: TurnstileWidgetProps) {
  const containerId = useId();
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    loadTurnstileScript()
      .then(() => {
        if (cancelled) {
          return;
        }

        const container = document.getElementById(containerId);

        if (!container || !window.turnstile) {
          return;
        }

        widgetIdRef.current = window.turnstile.render(container, {
          sitekey: siteKey,
          callback: onToken,
          "expired-callback": onExpire,
        });
      })
      .catch((error: unknown) => {
        console.error("[turnstile-widget] failed to load challenge script:", error instanceof Error ? error.message : "unknown error");
      });

    return () => {
      cancelled = true;

      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- siteKey/onToken/onExpire are effectively stable for this component's lifetime (a single form render); re-running on every callback identity change would tear down and re-render the live widget unnecessarily.
  }, [containerId]);

  return <div id={containerId} />;
}
