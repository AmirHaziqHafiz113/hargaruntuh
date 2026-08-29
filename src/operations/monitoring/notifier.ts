/**
 * Future alerting interface ONLY (task section 11) — no provider is
 * implemented here, and NoopOperationalNotifier makes no network calls of
 * any kind. A later task may add an email (ZeptoMail — already used
 * elsewhere in this codebase for transactional mail), Slack, Telegram, or
 * generic-webhook implementation of this interface; none of that exists
 * yet, and record-event.ts does not call any notifier today.
 */

import type { OperationalEvent } from "./types";

export interface OperationalNotifier {
  /**
   * Best-effort: implementations must never throw, and must never block or
   * fail the caller. Mirrors recordOperationalEvent()'s own contract —
   * notification delivery is always secondary to the event being recorded.
   */
  notify(event: OperationalEvent): Promise<void>;
}

/** Default/current notifier: does nothing. Satisfies the interface without making any network call, sending any message, or requiring any provider configuration. */
export class NoopOperationalNotifier implements OperationalNotifier {
  async notify(_event: OperationalEvent): Promise<void> {
    // Intentionally empty — no provider is wired up yet.
  }
}
