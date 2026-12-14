/**
 * The curated initial Malaysian discovery pool. Deliberately small and specific (a keyword Shopee MY search
 * answers well) rather than broad: every entry costs one day of exploration before it earns or loses weight.
 * Spread across consumer categories — not only electronics — so category diversity is real.
 *
 * Single source of truth for the seed rows of migration 0032 (a test keeps the two identical). Admins can
 * disable/re-prioritise any of these, and add others, from /admin/discovery.
 */

export interface SeedTarget {
  keyword: string;
  category: string;
}

export const SEED_TARGETS: readonly SeedTarget[] = [
  // power & charging
  { keyword: "power bank", category: "power_charging" },
  { keyword: "usb c charger", category: "power_charging" },
  { keyword: "usb c cable", category: "power_charging" },
  // audio
  { keyword: "earbuds", category: "audio" },
  { keyword: "headphones", category: "audio" },
  { keyword: "bluetooth speaker", category: "audio" },
  // peripherals & computing
  { keyword: "mechanical keyboard", category: "peripherals" },
  { keyword: "webcam", category: "peripherals" },
  { keyword: "monitor", category: "computing" },
  { keyword: "tablet accessories", category: "computing" },
  { keyword: "laptop stand", category: "computing" },
  // storage & networking
  { keyword: "ssd", category: "storage" },
  { keyword: "external hard drive", category: "storage" },
  { keyword: "memory card", category: "storage" },
  { keyword: "wifi router", category: "networking" },
  // wearables
  { keyword: "smart watch", category: "wearables" },
  { keyword: "fitness band", category: "wearables" },
  // home appliances
  { keyword: "air fryer", category: "home_appliances" },
  { keyword: "vacuum cleaner", category: "home_appliances" },
  { keyword: "fan", category: "home_appliances" },
  { keyword: "water filter", category: "home_appliances" },
  { keyword: "electric kettle", category: "home_appliances" },
  // kitchen
  { keyword: "rice cooker", category: "kitchen" },
  { keyword: "blender", category: "kitchen" },
  { keyword: "cookware", category: "kitchen" },
  // home living
  { keyword: "storage box", category: "home_living" },
  { keyword: "led lighting", category: "home_living" },
  // bags, travel, footwear
  { keyword: "backpack", category: "bags_travel" },
  { keyword: "luggage", category: "bags_travel" },
  { keyword: "running shoes", category: "footwear" },
  { keyword: "sports shoes", category: "footwear" },
  // sports
  { keyword: "yoga mat", category: "sports" },
  { keyword: "dumbbell", category: "sports" },
  { keyword: "badminton racket", category: "sports" },
  // personal care
  { keyword: "electric shaver", category: "personal_care" },
  { keyword: "hair dryer", category: "personal_care" },
  { keyword: "hair trimmer", category: "personal_care" },
  // gaming
  { keyword: "gaming headset", category: "gaming" },
  { keyword: "game controller", category: "gaming" },
  { keyword: "gaming keyboard", category: "gaming" },
  { keyword: "gaming mouse", category: "gaming" },
  { keyword: "gaming chair", category: "gaming" },
];
