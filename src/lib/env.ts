/**
 * Reads a required environment variable, or throws.
 *
 * Existing to the codebase's pre-existing `if (!x) throw` guard pattern
 * (see src/lib/supabase.ts / src/lib/supabase-admin.ts) works fine when the
 * resulting value is used immediately at module scope, but TypeScript's
 * control-flow narrowing does not carry a `const`'s narrowed type into a
 * function declared later in the same module — exactly the shape the
 * Supabase SSR clients need (a factory function called per-request). This
 * gives the result its own real `string` type from the point of
 * declaration, independent of narrowing.
 */
export function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing ${name}`);
  }

  return value;
}
