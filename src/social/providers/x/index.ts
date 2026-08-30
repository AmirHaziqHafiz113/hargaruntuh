/**
 * Barrel export for the X provider — src/social/publishing/registry.ts is
 * the only intended caller of createXPublisher(). Re-exports
 * isXPublisherConfigured() too, since the registry (and
 * src/social/publishing/readiness.ts) need it without reaching into
 * config.ts directly. OAuth-specific exports (isXAppConfigured,
 * getXConnectionSummary, createXPublisher's underlying token provider,
 * etc.) live under ./oauth and are imported directly from there by the
 * admin routes/UI that need them — not re-exported here, to keep this
 * barrel's surface matching exactly what the publishing pipeline itself
 * needs.
 */

export { isXPublisherConfigured } from "./config";
export { XPublisher } from "./publisher";

import { XPublisher } from "./publisher";

export function createXPublisher(): XPublisher {
  return new XPublisher();
}
