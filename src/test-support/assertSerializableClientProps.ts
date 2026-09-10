/**
 * Test-only helper (never imported by any production/runtime code) —
 * regression guard for the production bug where an entire translation
 * `Dictionary` object (which contains formatter FUNCTIONS like
 * `dealCount`/`resultCount`/`priceOptionsDescription`) was passed as a prop
 * into a "use client" component, crashing the homepage with "Functions
 * cannot be passed directly to Client Components unless you explicitly
 * expose it by marking it with 'use server'."
 *
 * React Server Components serialize every Client Component prop value.
 * Only plain, JSON-shaped data survives that boundary: string, number,
 * boolean, null/undefined, and arrays/plain objects built from those. This
 * recursively walks a candidate props object and throws (with the exact
 * path) the moment it finds a function, symbol, or bigint — the three
 * value kinds React Server Components explicitly cannot serialize.
 *
 * Usage: build the EXACT props object a Server Component caller would
 * construct for a given Client Component and call
 * `assertSerializableClientProps(props)` — a passing test proves that
 * specific prop shape can safely cross the RSC boundary; it says nothing
 * about any other component.
 */
export function assertSerializableClientProps(value: unknown, path = "root"): void {
  if (value === null || value === undefined) {
    return;
  }

  const type = typeof value;

  if (type === "string" || type === "number" || type === "boolean") {
    return;
  }

  if (type === "function") {
    throw new Error(`Non-serializable function value at ${path} — cannot cross the Server -> Client boundary.`);
  }

  if (type === "symbol") {
    throw new Error(`Non-serializable symbol value at ${path} — cannot cross the Server -> Client boundary.`);
  }

  if (type === "bigint") {
    throw new Error(`Non-serializable bigint value at ${path} — cannot cross the Server -> Client boundary.`);
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSerializableClientProps(item, `${path}[${index}]`));

    return;
  }

  if (type === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      assertSerializableClientProps(nested, `${path}.${key}`);
    }

    return;
  }

  throw new Error(`Unsupported, non-serializable value type "${type}" at ${path}.`);
}
