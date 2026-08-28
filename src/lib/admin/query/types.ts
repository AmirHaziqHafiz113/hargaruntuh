/**
 * Shared shape for raw, untrusted Next.js `searchParams` — identical to
 * src/lib/deals/filters.ts's own `RawSearchParams`, redeclared here (not
 * imported from there) so this module has no dependency on the public deals
 * area. Every admin filter module already treats this same shape as its
 * parsing input; this is just its common name for the admin/query helpers
 * below.
 */
export type RawSearchParams = Record<string, string | string[] | undefined>;
