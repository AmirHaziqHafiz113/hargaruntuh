/**
 * Pure "which part of the site is this" classification — the one thing
 * src/proxy.ts needs to decide whether to run its Supabase auth-refresh
 * logic and which value to stamp into SECTION_HEADER_NAME (config.ts). No
 * database, no Next.js request types — takes a plain pathname string so it
 * can be unit-tested without constructing a NextRequest.
 */

const ADMIN_PATH_PREFIX = "/admin";

/**
 * True for `/admin` itself and any `/admin/...` sub-path. False for
 * everything else, including a path that merely starts with "/admin" as a
 * substring without being a real segment boundary (e.g. "/admincenter").
 */
export function isAdminPath(pathname: string): boolean {
  return pathname === ADMIN_PATH_PREFIX || pathname.startsWith(`${ADMIN_PATH_PREFIX}/`);
}
