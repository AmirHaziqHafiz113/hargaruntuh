/**
 * The text identity is extracted from. The product's stored canonical brand is prepended ONLY when the title does not
 * already name it (so "WH-1000XM5 Headphones" + brand "Sony" reads as "Sony WH-1000XM5 Headphones"). Nothing is
 * invented: a model is still only ever taken from the title, and the same KNOWN_BRANDS/query-key rules apply.
 */
export function identityTextFor(product: { name: string; brand: string | null }): string {
  const brand = product.brand?.trim() ?? "";

  if (brand === "" || product.name.toLowerCase().includes(brand.toLowerCase())) {
    return product.name;
  }

  return `${brand} ${product.name}`;
}
