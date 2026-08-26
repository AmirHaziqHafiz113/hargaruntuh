/**
 * Local development fixture feed.
 *
 * Entirely fictional. No marketplace API, no scraped data, no filesystem or
 * network access — these objects are the feed. Every external identifier is
 * prefixed `fixture-` so fixture rows are obvious in the database.
 *
 * Shape counts (kept honest by construction: the exported arrays below ARE the
 * counts, rather than a comment that can drift):
 *
 *   20 valid  + 3 invalid = 23 received
 *
 * The raw shape is deliberately NOT `NormalizedListing`. It is nested and named
 * differently, the way a real source payload would be, so that the adapter has
 * genuine mapping work to do.
 */

/** One raw item as it would arrive from a source, before normalization. */
export interface LocalFixtureItem {
  marketplace: string;
  productId: string;
  /** Omitted where the source has no variant concept — becomes "default". */
  variantId?: string;
  name: string;
  shop: {
    id: string;
    name: string;
    url?: string;
    official?: boolean;
  };
  brand?: string;
  category?: string;
  blurb?: string;
  price: {
    current: number;
    was?: number;
    currency: string;
  };
  links: {
    product: string;
    affiliate?: string;
    image?: string;
  };
  stock?: string;
  ratings?: {
    average?: number;
    count?: number;
  };
}

/**
 * 20 valid listings across all four marketplace slugs and all eight category
 * slugs.
 *
 * Note items 1 and 2: same marketplace, same `productId`, different variants
 * ("default" and "black"). They must resolve to ONE canonical product with two
 * listings — that is the variant-reuse path in repository.ts.
 */
export const localFixtureValidItems: LocalFixtureItem[] = [
  // -- 1 & 2: the variant pair -----------------------------------------------
  {
    marketplace: "shopee",
    productId: "fixture-earbuds-001",
    variantId: "default",
    name: "Aureus Sonic Air Wireless Earbuds",
    shop: {
      id: "fixture-merchant-aureus",
      name: "Aureus Audio Official Store",
      url: "https://example.com/fixture/shop/aureus",
      official: true,
    },
    brand: "Aureus",
    category: "electronics",
    blurb: "Earbud tanpa wayar dengan ANC dan casing pengecas 30 jam.",
    price: { current: 129.0, was: 249.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/earbuds-001",
      affiliate: "https://example.com/fixture/go/earbuds-001",
      image: "https://example.com/fixture/img/earbuds-001.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.7, count: 1284 },
  },
  {
    marketplace: "shopee",
    productId: "fixture-earbuds-001",
    variantId: "black",
    name: "Aureus Sonic Air Wireless Earbuds (Midnight Black)",
    shop: {
      id: "fixture-merchant-aureus",
      name: "Aureus Audio Official Store",
      url: "https://example.com/fixture/shop/aureus",
      official: true,
    },
    brand: "Aureus",
    category: "electronics",
    blurb: "Warna Midnight Black. Spesifikasi sama seperti versi standard.",
    price: { current: 135.0, was: 249.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/earbuds-001-black",
      affiliate: "https://example.com/fixture/go/earbuds-001-black",
      image: "https://example.com/fixture/img/earbuds-001-black.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.6, count: 412 },
  },

  // -- Shopee ----------------------------------------------------------------
  {
    marketplace: "shopee",
    productId: "fixture-monitor-002",
    name: 'VoltWorks Surge 27" QHD 165Hz Gaming Monitor',
    shop: {
      id: "fixture-merchant-voltworks",
      name: "VoltWorks Gaming Gear",
      url: "https://example.com/fixture/shop/voltworks",
    },
    brand: "VoltWorks",
    category: "gaming",
    blurb: "Panel IPS 1440p, 165Hz, 1ms, sokongan FreeSync Premium.",
    price: { current: 899.0, was: 1299.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/monitor-002",
      affiliate: "https://example.com/fixture/go/monitor-002",
      image: "https://example.com/fixture/img/monitor-002.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.5, count: 318 },
  },
  {
    marketplace: "shopee",
    productId: "fixture-airfryer-003",
    name: "DapurPro Crisp 5.5L Air Fryer",
    shop: {
      id: "fixture-merchant-dapurpro",
      name: "DapurPro Malaysia",
      url: "https://example.com/fixture/shop/dapurpro",
      official: true,
    },
    brand: "DapurPro",
    category: "appliances",
    blurb: "Air fryer 5.5L dengan 8 preset dan bakul tidak melekat.",
    price: { current: 189.0, was: 299.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/airfryer-003",
      affiliate: "https://example.com/fixture/go/airfryer-003",
      image: "https://example.com/fixture/img/airfryer-003.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.8, count: 2610 },
  },
  {
    marketplace: "shopee",
    productId: "fixture-vacuum-004",
    name: "Rumah Bersih R30 Robot Vacuum & Mop",
    shop: {
      id: "fixture-merchant-rumahbersih",
      name: "Rumah Bersih Living",
      url: "https://example.com/fixture/shop/rumahbersih",
    },
    brand: "Rumah Bersih",
    category: "home-living",
    blurb: "Navigasi LiDAR, 4000Pa, tangki air 250ml.",
    price: { current: 749.0, was: 1099.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/vacuum-004",
      affiliate: "https://example.com/fixture/go/vacuum-004",
      image: "https://example.com/fixture/img/vacuum-004.jpg",
    },
    stock: "low_stock",
    ratings: { average: 4.4, count: 187 },
  },
  {
    marketplace: "shopee",
    productId: "fixture-kettle-016",
    name: "DapurPro Suam Swift 1.7L Electric Kettle",
    shop: {
      id: "fixture-merchant-dapurpro",
      name: "DapurPro Malaysia",
      url: "https://example.com/fixture/shop/dapurpro",
      official: true,
    },
    brand: "DapurPro",
    category: "home-living",
    blurb: "Cerek kaca 1.7L dengan lampu LED dan auto cut-off.",
    price: { current: 79.0, was: 129.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/kettle-016",
      affiliate: "https://example.com/fixture/go/kettle-016",
      image: "https://example.com/fixture/img/kettle-016.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.3, count: 903 },
  },

  // -- Lazada ----------------------------------------------------------------
  {
    marketplace: "lazada",
    productId: "fixture-keyboard-005",
    name: "Kekunci K68 Hot-Swap Mechanical Keyboard",
    shop: {
      id: "fixture-merchant-voltworks",
      name: "VoltWorks Gaming Gear",
      url: "https://example.com/fixture/shop/voltworks-lazada",
    },
    brand: "Kekunci",
    category: "electronics",
    blurb: "65% layout, hot-swap, switch linear, RGB per-key.",
    price: { current: 219.0, was: 329.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/keyboard-005",
      affiliate: "https://example.com/fixture/go/keyboard-005",
      image: "https://example.com/fixture/img/keyboard-005.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.6, count: 542 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-skincare-006",
    name: "Seri Ayu Brightening Skincare Set (4 Items)",
    shop: {
      id: "fixture-merchant-seriayu",
      name: "Seri Ayu Beauty",
      url: "https://example.com/fixture/shop/seriayu",
      official: true,
    },
    brand: "Seri Ayu",
    category: "beauty",
    blurb: "Pencuci muka, toner, serum dan pelembap untuk kulit kusam.",
    price: { current: 89.9, was: 149.9, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/skincare-006",
      affiliate: "https://example.com/fixture/go/skincare-006",
      image: "https://example.com/fixture/img/skincare-006.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.9, count: 3877 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-runners-007",
    name: "Langkah Pace 2 Running Shoes",
    shop: {
      id: "fixture-merchant-langkah",
      name: "Langkah Sportswear",
      url: "https://example.com/fixture/shop/langkah",
    },
    brand: "Langkah",
    category: "fashion",
    blurb: "Kasut larian ringan dengan tapak EVA dan bahagian atas berjaring.",
    price: { current: 179.0, was: 259.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/runners-007",
      affiliate: "https://example.com/fixture/go/runners-007",
      image: "https://example.com/fixture/img/runners-007.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.2, count: 264 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-stroller-008",
    name: "Kasih Glide Compact Baby Stroller",
    shop: {
      id: "fixture-merchant-kasih",
      name: "Kasih Baby Store",
      url: "https://example.com/fixture/shop/kasih",
      official: true,
    },
    brand: "Kasih",
    category: "baby-kids",
    blurb: "Lipat satu tangan, muat kabin, berat 6.8kg.",
    price: { current: 459.0, was: 699.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/stroller-008",
      affiliate: "https://example.com/fixture/go/stroller-008",
      image: "https://example.com/fixture/img/stroller-008.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.7, count: 731 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-dashcam-009",
    name: "JalanView D2 Dash Camera 2K",
    shop: {
      id: "fixture-merchant-jalanview",
      name: "JalanView Auto",
      url: "https://example.com/fixture/shop/jalanview",
    },
    brand: "JalanView",
    category: "automotive",
    blurb: "Rakaman 2K, mod letak kereta, sensor malam WDR.",
    price: { current: 249.0, was: 399.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/dashcam-009",
      affiliate: "https://example.com/fixture/go/dashcam-009",
      image: "https://example.com/fixture/img/dashcam-009.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.4, count: 456 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-headset-017",
    name: "VoltWorks Echo 7.1 Gaming Headset",
    shop: {
      id: "fixture-merchant-voltworks",
      name: "VoltWorks Gaming Gear",
      url: "https://example.com/fixture/shop/voltworks-lazada",
    },
    brand: "VoltWorks",
    category: "gaming",
    blurb: "Bunyi surround maya 7.1 dengan mikrofon boleh tanggal.",
    price: { current: 189.0, was: 279.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/lazada/headset-017",
      affiliate: "https://example.com/fixture/go/headset-017",
      image: "https://example.com/fixture/img/headset-017.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.1, count: 209 },
  },

  // -- TikTok Shop -----------------------------------------------------------
  {
    marketplace: "tiktok-shop",
    productId: "fixture-blender-010",
    name: "DapurPro Pusar Max 1200W Blender",
    shop: {
      id: "fixture-merchant-dapurpro",
      name: "DapurPro Malaysia",
      url: "https://example.com/fixture/shop/dapurpro-tiktok",
      official: true,
    },
    brand: "DapurPro",
    category: "appliances",
    blurb: "Motor 1200W, balang kaca 1.5L, 6 bilah keluli.",
    price: { current: 139.0, was: 219.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/blender-010",
      affiliate: "https://example.com/fixture/go/blender-010",
      image: "https://example.com/fixture/img/blender-010.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.5, count: 1102 },
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-smartwatch-011",
    name: "MasaTech Fit 3 Smart Watch",
    shop: {
      id: "fixture-merchant-masatech",
      name: "MasaTech Wearables",
      url: "https://example.com/fixture/shop/masatech",
    },
    brand: "MasaTech",
    category: "electronics",
    blurb: "AMOLED 1.9\", SpO2, bateri 10 hari, kalis air 5ATM.",
    price: { current: 199.0, was: 329.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/smartwatch-011",
      affiliate: "https://example.com/fixture/go/smartwatch-011",
      image: "https://example.com/fixture/img/smartwatch-011.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.3, count: 876 },
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-speaker-012",
    name: "Bunyi Go Portable Bluetooth Speaker",
    shop: {
      id: "fixture-merchant-bunyi",
      name: "Bunyi Audio Lab",
      url: "https://example.com/fixture/shop/bunyi",
    },
    brand: "Bunyi",
    category: "electronics",
    blurb: "IPX7, 20W, main 24 jam, boleh pasangkan dua unit.",
    price: { current: 119.0, was: 189.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/speaker-012",
      affiliate: "https://example.com/fixture/go/speaker-012",
      image: "https://example.com/fixture/img/speaker-012.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.6, count: 1533 },
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-serum-013",
    name: "Seri Ayu 10% Niacinamide Serum 30ml",
    shop: {
      id: "fixture-merchant-seriayu",
      name: "Seri Ayu Beauty",
      url: "https://example.com/fixture/shop/seriayu-tiktok",
      official: true,
    },
    brand: "Seri Ayu",
    category: "beauty",
    blurb: "Serum untuk parut jerawat dan liang besar.",
    price: { current: 45.9, was: 79.9, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/serum-013",
      affiliate: "https://example.com/fixture/go/serum-013",
      image: "https://example.com/fixture/img/serum-013.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.8, count: 5204 },
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-babymonitor-018",
    name: "Kasih Watch 5\" Video Baby Monitor",
    shop: {
      id: "fixture-merchant-kasih",
      name: "Kasih Baby Store",
      url: "https://example.com/fixture/shop/kasih-tiktok",
      official: true,
    },
    brand: "Kasih",
    category: "baby-kids",
    blurb: "Skrin 5 inci, penglihatan malam, komunikasi dua hala.",
    price: { current: 219.0, was: 329.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/babymonitor-018",
      affiliate: "https://example.com/fixture/go/babymonitor-018",
      image: "https://example.com/fixture/img/babymonitor-018.jpg",
    },
    stock: "low_stock",
    ratings: { average: 4.5, count: 341 },
  },

  // -- Zalora ----------------------------------------------------------------
  {
    marketplace: "zalora",
    productId: "fixture-sneakers-014",
    name: "Utara Court Low Sneakers",
    shop: {
      id: "fixture-merchant-utara",
      name: "Utara Label",
      url: "https://example.com/fixture/shop/utara",
    },
    brand: "Utara",
    category: "fashion",
    blurb: "Kasut kulit sintetik potongan rendah, sesuai harian.",
    price: { current: 159.0, was: 239.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/zalora/sneakers-014",
      affiliate: "https://example.com/fixture/go/sneakers-014",
      image: "https://example.com/fixture/img/sneakers-014.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.0, count: 128 },
  },
  {
    marketplace: "zalora",
    productId: "fixture-tote-015",
    name: "Anyam Everyday Woven Tote Bag",
    shop: {
      id: "fixture-merchant-anyam",
      name: "Anyam Craft",
      url: "https://example.com/fixture/shop/anyam",
    },
    brand: "Anyam",
    category: "fashion",
    blurb: "Beg tote anyaman dengan lapisan kanvas dan poket dalam.",
    price: { current: 129.0, was: 199.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/zalora/tote-015",
      affiliate: "https://example.com/fixture/go/tote-015",
      image: "https://example.com/fixture/img/tote-015.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.4, count: 96 },
  },
  {
    marketplace: "zalora",
    productId: "fixture-fragrance-019",
    name: "Melur Eau de Parfum 50ml",
    shop: {
      id: "fixture-merchant-melur",
      name: "Melur Parfum",
      url: "https://example.com/fixture/shop/melur",
      official: true,
    },
    brand: "Melur",
    category: "beauty",
    blurb: "Nota bunga melur, vanila dan kayu cendana.",
    price: { current: 149.0, was: 229.0, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/zalora/fragrance-019",
      affiliate: "https://example.com/fixture/go/fragrance-019",
      image: "https://example.com/fixture/img/fragrance-019.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.6, count: 418 },
  },
];

/**
 * 3 deliberately broken items, one per failure mode. Each is otherwise complete
 * so exactly one validation rule fires:
 *
 *   1. negative `currentPrice`  -> currentPrice:negative
 *   2. unparseable `productUrl` -> productUrl:invalid_url
 *   3. `rating` above 5         -> rating:out_of_range
 *
 * They are structurally well-formed, so the ADAPTER maps them without throwing.
 * Rejecting them is the engine's job, which is the point: this exercises
 * validation and `import_errors`, not adapter error handling.
 */
export const localFixtureInvalidItems: LocalFixtureItem[] = [
  {
    marketplace: "shopee",
    productId: "fixture-invalid-negative-price-101",
    name: "FIXTURE INVALID - Negative Price Test Item",
    shop: {
      id: "fixture-merchant-invalid",
      name: "Fixture Invalid Test Store",
      url: "https://example.com/fixture/shop/invalid",
    },
    category: "electronics",
    blurb: "Sengaja tidak sah: harga negatif.",
    price: { current: -49.9, was: 99.9, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/shopee/invalid-101",
      image: "https://example.com/fixture/img/invalid-101.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.0, count: 12 },
  },
  {
    marketplace: "lazada",
    productId: "fixture-invalid-product-url-102",
    name: "FIXTURE INVALID - Bad Product URL Test Item",
    shop: {
      id: "fixture-merchant-invalid",
      name: "Fixture Invalid Test Store",
      url: "https://example.com/fixture/shop/invalid",
    },
    category: "home-living",
    blurb: "Sengaja tidak sah: URL produk rosak.",
    price: { current: 59.9, was: 99.9, currency: "MYR" },
    links: {
      product: "not-a-valid-url",
      image: "https://example.com/fixture/img/invalid-102.jpg",
    },
    stock: "in_stock",
    ratings: { average: 4.0, count: 8 },
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-invalid-rating-103",
    name: "FIXTURE INVALID - Out Of Range Rating Test Item",
    shop: {
      id: "fixture-merchant-invalid",
      name: "Fixture Invalid Test Store",
      url: "https://example.com/fixture/shop/invalid",
    },
    category: "beauty",
    blurb: "Sengaja tidak sah: penarafan melebihi 5.",
    price: { current: 39.9, was: 69.9, currency: "MYR" },
    links: {
      product: "https://example.com/fixture/tiktok-shop/invalid-103",
      image: "https://example.com/fixture/img/invalid-103.jpg",
    },
    stock: "in_stock",
    ratings: { average: 7.4, count: 33 },
  },
];

/** The full feed: 20 valid followed by 3 invalid = 23 items. */
export const localFixtureItems: LocalFixtureItem[] = [
  ...localFixtureValidItems,
  ...localFixtureInvalidItems,
];
