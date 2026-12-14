/**
 * The identity key observations are stored and looked up under: a normalised brand|model|variant fingerprint that
 * the Shopee candidate and a refresh job can both compute LOCALLY (no request). A product without a confident
 * brand AND model has no key — it gets no cached evidence (similar != same).
 */

export function buildQueryKey(query: { brand?: string | null; model?: string | null; variant?: string | null; modelNumber?: string | null }): string | null {
  const clean = (value: string | null | undefined): string => (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const brand = clean(query.brand);
  const model = clean(query.model);

  if (brand === "" || model === "") {
    return null;
  }

  // An explicit model code is part of the identity: two products sharing the same leading title words but different codes
  // must never share cached evidence. Keys for products without a code are unchanged.
  const code = clean(query.modelNumber).replace(/ /g, "");

  return `${brand}|${model}|${clean(query.variant)}${code === "" ? "" : `|${code}`}`;
}
