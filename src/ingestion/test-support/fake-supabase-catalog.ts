/**
 * A minimal, purpose-built in-memory fake for the EXACT Supabase-js query
 * shapes `src/ingestion/repository.ts` and
 * `src/catalog/product-identity/candidates.ts` use against `products` and
 * `listings` — not a general SQL engine. Lets integration tests exercise
 * the REAL, unmocked `persistListing`/`resolveCanonicalProductIdentity`/
 * `findCanonicalProductCandidates` business logic across multiple
 * sequential calls (so a canonical product created by call #1 is a real
 * candidate for call #2), while still needing no real database
 * (production-safety hardening pass, task section 1: "exercise the actual
 * persistListing / persistNormalizedListingObservation path... do not test
 * only the resolver in isolation").
 */

type FakeRow = Record<string, unknown>;
type FilterOp = "eq" | "neq" | "ilike";
interface Filter {
  col: string;
  op: FilterOp;
  val: unknown;
}

let nextId = 1;

function genId(prefix: string): string {
  return `${prefix}-${nextId++}`;
}

function matchesFilter(row: FakeRow, filter: Filter): boolean {
  const value = row[filter.col];

  switch (filter.op) {
    case "eq":
      return value === filter.val;
    case "neq":
      return value !== filter.val;
    case "ilike": {
      const pattern = String(filter.val).toLowerCase();
      const haystack = String(value ?? "").toLowerCase();

      if (pattern.startsWith("%") && pattern.endsWith("%")) {
        return haystack.includes(pattern.slice(1, -1));
      }

      return haystack === pattern;
    }
    default:
      return true;
  }
}

export function createFakeCatalog() {
  const products: FakeRow[] = [];
  const listings: FakeRow[] = [];

  function tableFor(table: string): FakeRow[] {
    if (table === "products") return products;
    if (table === "listings") return listings;
    throw new Error(`fake-supabase-catalog: unsupported table "${table}"`);
  }

  function from(table: string) {
    const filters: Filter[] = [];
    let limit: number | undefined;
    let insertResult: { data: FakeRow | null; error: { message: string } | null } | null = null;
    let updatePayload: FakeRow | null = null;

    const rows = tableFor(table);

    const api = {
      select() {
        return api;
      },
      eq(col: string, val: unknown) {
        filters.push({ col, op: "eq", val });

        return api;
      },
      neq(col: string, val: unknown) {
        filters.push({ col, op: "neq", val });

        return api;
      },
      ilike(col: string, val: unknown) {
        filters.push({ col, op: "ilike", val });

        return api;
      },
      limit(n: number) {
        limit = n;

        return api;
      },
      async maybeSingle() {
        // A shallow clone, not the live row reference — a real Supabase
        // response is a fresh snapshot, decoupled from any later mutation;
        // without cloning here, `updateExistingListing`'s own
        // "read `existing.current_price` after already awaiting the
        // update" ordering would see the NEW price, not the old one it
        // needs for its price-changed comparison.
        const matched = rows.filter((row) => filters.every((filter) => matchesFilter(row, filter)));

        return { data: matched[0] ? { ...matched[0] } : null, error: null };
      },
      async single() {
        return insertResult ?? { data: null, error: { message: "fake-supabase-catalog: no insert result" } };
      },
      insert(payload: FakeRow) {
        const row: FakeRow = { id: genId(table), status: "active", is_active: true, ...payload };

        rows.push(row);
        insertResult = { data: row, error: null };

        return api;
      },
      update(payload: FakeRow) {
        updatePayload = payload;

        return api;
      },
      then(resolve: (value: { data: FakeRow[] | null; error: null }) => void) {
        if (updatePayload) {
          for (const row of rows.filter((entry) => filters.every((filter) => matchesFilter(entry, filter)))) {
            Object.assign(row, updatePayload);
          }

          resolve({ data: null, error: null });

          return;
        }

        let matched = rows.filter((row) => filters.every((filter) => matchesFilter(row, filter)));

        if (limit !== undefined) {
          matched = matched.slice(0, limit);
        }

        resolve({ data: matched.map((row) => ({ ...row })), error: null });
      },
    };

    return api;
  }

  return { products, listings, supabaseAdmin: { from } };
}
