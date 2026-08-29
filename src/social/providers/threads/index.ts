/**
 * Barrel export for the Threads provider — src/social/publishing/registry.ts
 * is the only intended caller of createThreadsPublisher().
 */

export { isThreadsPublisherConfigured, getThreadsUserId } from "./config";
export { ThreadsPublisher } from "./publisher";

import { ThreadsPublisher } from "./publisher";

export function createThreadsPublisher(): ThreadsPublisher {
  return new ThreadsPublisher();
}
