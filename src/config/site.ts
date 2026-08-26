export interface NavItem {
  label: string;
  href: string;
}

export interface FooterGroup {
  title: string;
  items: NavItem[];
}

export const siteConfig = {
  name: "HargaRuntuh",
  domain: "hargaruntuh.com",
  tagline: "Malaysia's deal discovery platform",
  description:
    "Cari deal, price drop dan promosi terbaik dari kedai online Malaysia — semua dalam satu tempat.",
} as const;

/** Header navigation. Most entries are still anchors; "Deals" and "Produk" are real routes. */
export const mainNav: NavItem[] = [
  { label: "Deals", href: "/deals" },
  { label: "Produk", href: "/products" },
  { label: "Categories", href: "#categories" },
  { label: "Trending", href: "#trending" },
  { label: "How It Works", href: "#how-it-works" },
];

export const footerNav: FooterGroup[] = [
  {
    title: "Deals",
    items: [
      { label: "Trending Deals", href: "#trending" },
      { label: "Biggest Price Drops", href: "#price-drops" },
      { label: "Latest Deals", href: "#latest-deals" },
      { label: "Categories", href: "#categories" },
    ],
  },
  {
    title: "HargaRuntuh",
    items: [
      { label: "How It Works", href: "#how-it-works" },
      { label: "Deal Alerts", href: "#deal-alerts" },
      { label: "Tentang Kami", href: "#" },
      { label: "Hubungi Kami", href: "#" },
    ],
  },
  {
    title: "Legal",
    items: [
      { label: "Terma Penggunaan", href: "#" },
      { label: "Dasar Privasi", href: "#" },
      { label: "Pendedahan Afiliat", href: "#" },
    ],
  },
];
