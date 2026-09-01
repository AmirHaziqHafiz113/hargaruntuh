import { describe, expect, it } from "vitest";

import { countJsonLdEntities } from "./jsonld-entity-count";

describe("countJsonLdEntities", () => {
  it("counts bare JSON-LD Product blocks", () => {
    const html = `
      <script type="application/ld+json">{ "@type": "Product", "name": "Samsung TV" }</script>
      <script type="application/ld+json">{ "@type": "Product", "name": "LG Fridge" }</script>
    `;

    expect(countJsonLdEntities(html)).toEqual({ productCount: 2, itemListCount: 0 });
  });

  it("counts an ItemList and every Product nested under itemListElement[].item", () => {
    const html = `<script type="application/ld+json">
      {
        "@type": "ItemList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "item": { "@type": "Product", "name": "Widget A" } },
          { "@type": "ListItem", "position": 2, "item": { "@type": "Product", "name": "Widget B" } }
        ]
      }
    </script>`;

    expect(countJsonLdEntities(html)).toEqual({ productCount: 2, itemListCount: 1 });
  });

  it("counts nodes nested under @graph", () => {
    const html = `<script type="application/ld+json">
      { "@graph": [ { "@type": "Product", "name": "A" }, { "@type": "ItemList", "itemListElement": [] } ] }
    </script>`;

    expect(countJsonLdEntities(html)).toEqual({ productCount: 1, itemListCount: 1 });
  });

  it("skips a malformed block without failing the whole count", () => {
    const html = `
      <script type="application/ld+json">{ not valid json </script>
      <script type="application/ld+json">{ "@type": "Product", "name": "OK" }</script>
    `;

    expect(countJsonLdEntities(html)).toEqual({ productCount: 1, itemListCount: 0 });
  });

  it("returns zero counts for a page with no JSON-LD at all", () => {
    expect(countJsonLdEntities("<html><body>Hello</body></html>")).toEqual({ productCount: 0, itemListCount: 0 });
  });
});
