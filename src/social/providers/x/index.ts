/**
 * Barrel export for the X provider — src/social/publishing/registry.ts is
 * the only intended caller of createXPublisher(). Re-exports
 * isXPublisherConfigured() too, since the registry (and /admin/social's
 * readiness display) need it without reaching into config.ts directly.
 */

export { isXPublisherConfigured, hasXRefreshCredentials } from "./config";
export { XPublisher } from "./publisher";

import { XPublisher } from "./publisher";

export function createXPublisher(): XPublisher {
  return new XPublisher();
}
