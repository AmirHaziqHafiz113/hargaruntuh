import type { Dictionary } from "./types";

/**
 * English — the canonical/base dictionary for Cheapskit's public site.
 * Every other locale is written to match this shape exactly (see
 * src/i18n/messages/types.ts). English is also the default for both
 * Malaysia and every other country outside China.
 */
export const en: Dictionary = {
  common: {
    searchLabel: "Search deals",
    searchPlaceholder: "Search products, brands or stores…",
    applyFilters: "Apply Filters",
    clearFilters: "Clear Filters",
    sortBy: "Sort By",
    previous: "Previous",
    next: "Next",
    pageOf: (page, totalPages) => `Page ${page} of ${totalPages}`,
    save: "Save",
    view: "View",
    cheapest: "Cheapest",
    yes: "Yes",
    no: "No",
    options: (count) => (count === 1 ? "1 option" : `${count} options`),
    marketplaceCount: (count) => (count === 1 ? "1 marketplace" : `${count} marketplaces`),
    loadingError: "This couldn't be loaded right now. Please try again shortly.",
    noLimit: "No limit",
    homeLinkLabel: (siteName) => `${siteName} — homepage`,
    all: "All",
    filters: "Filters",
    closeFilters: "Close filters",
    activeFilterCount: (count) => (count === 1 ? "1 filter applied" : `${count} filters applied`),
  },

  nav: {
    deals: "Deals",
    products: "Products",
    categories: "Categories",
    trending: "Trending",
    howItWorks: "How It Works",
    mainNavLabel: "Main navigation",
    mainNavMobileLabel: "Main navigation (mobile)",
  },

  languageSwitcher: {
    label: "Language",
    englishLabel: "English",
    malayLabel: "Bahasa Melayu",
    chineseLabel: "中文",
  },

  footer: {
    description:
      "We track deals and price drops from online stores so you never pay full price.",
    copyright: (year, name) => `© ${year} ${name}. All rights reserved.`,
    priceDisclaimer: "Prices are estimates and may change at any time at the original store.",
    dealsGroupTitle: "Deals",
    trendingDeals: "Trending Deals",
    biggestPriceDrops: "Biggest Price Drops",
    latestDeals: "Latest Deals",
    categoriesLink: "Categories",
    aboutGroupTitle: "About",
    howItWorks: "How It Works",
    aboutUs: "About Us",
    contactUs: "Contact Us",
    legalGroupTitle: "Legal",
    termsOfUse: "Terms of Use",
    privacyPolicy: "Privacy Policy",
    affiliateDisclosure: "Affiliate Disclosure",
    affiliateDisclosureText: "Cheapskit may earn a commission when you buy through our links.",
  },

  home: {
    heroBadge: "Deal discovery, done right",
    heroTitle: "Never Pay Full Price",
    heroTitleHighlight: "Again.",
    heroSubtitle:
      "Find the best deals, price drops and promotions from online stores — all in one place.",
    heroCtaPrimary: "Find Deals",
    heroCtaSecondary: "See Trending",
    comingSoon: (marketplaceNames) => `Coming soon: ${marketplaceNames} & more online stores.`,
    howItWorksTitle: (siteName) => `How ${siteName} Works`,
    howItWorksDescription: "Three simple steps, zero extra work for you.",
    step1Title: "We watch prices",
    step1Body: "Prices from online stores are checked continuously so real price drops never slip through.",
    step2Title: "We verify discounts",
    step2Body: "The current price is compared against real price history. Fake discounts don't make the list.",
    step3Title: "You buy at the real price",
    step3Body: "Click straight through to the original store, with the current price and your total savings shown upfront.",
    categoriesTitle: "Popular Categories",
    categoriesDescription: "Jump straight to the category you're after.",
    trendingTitle: "Trending Deals",
    trendingDescription: "The highest-scoring deals today.",
    trendingAction: "All trending",
    priceDropsTitle: "Biggest Price Drops",
    priceDropsDescription: "The deepest cuts against their previous price.",
    priceDropsAction: "All price drops",
    latestDealsTitle: "Latest Deals",
    latestDealsDescription: "Freshly detected — updated throughout the day.",
    loadMoreDeals: "Load more deals",
    marketplacesTitle: "Browse Marketplaces",
    marketplacesDescription: "Jump straight to deals from one store.",
    featuredBadge: "Featured",
    dealCount: (count) => (count === 1 ? "1 deal" : `${count} deals`),
    emptyDeals: (siteName) => `No active deals right now. ${siteName} is watching for price changes.`,
    errorDeals: "Deals couldn't be loaded right now. Please try again shortly.",
  },

  categories: {
    electronics: { name: "Electronics", description: "Phones, laptops, audio" },
    "home-living": { name: "Home & Living", description: "Furniture, kitchen, decor" },
    beauty: { name: "Beauty", description: "Skincare, makeup, fragrance" },
    fashion: { name: "Fashion", description: "Clothing, shoes, bags" },
    gaming: { name: "Gaming", description: "Consoles, PC, accessories" },
    appliances: { name: "Appliances", description: "Fridges, washing machines" },
    "baby-kids": { name: "Baby & Kids", description: "Diapers, formula, toys" },
    automotive: { name: "Automotive", description: "Car & motorcycle accessories" },
  },

  deals: {
    pageTitle: "All Deals",
    marketplace: "Marketplace",
    allMarketplaces: "All Marketplaces",
    category: "Category",
    allCategories: "All Categories",
    minDiscountPercent: "Min. Discount (%)",
    minPrice: "Min. Price (RM)",
    maxPrice: "Max. Price (RM)",
    sortTrending: "Trending",
    sortBiggestDrop: "Biggest Drop",
    sortLowestPrice: "Lowest Price",
    sortHighestPrice: "Highest Price",
    sortNewest: "Newest",
    resultCount: (from, to, total) => `Showing ${from}–${to} of ${total} deals`,
    emptyDefault: "No active deals right now. We're watching for price changes.",
    emptyFiltered: "No deals match these filters.",
    errorLoading: "Deals couldn't be loaded right now. Please try again shortly.",
  },

  products: {
    pageTitle: "Products on Deal",
    pageDescription: (siteName) => `Products on deal right now, tracked by ${siteName} across supported online stores.`,
    category: "Category",
    allCategories: "All Categories",
    marketplace: "Marketplace",
    allMarketplaces: "All Marketplaces",
    sortNewest: "Newest",
    sortName: "Name A-Z",
    sortLowestPrice: "Lowest Price",
    sortHighestPrice: "Highest Price",
    sortBestDeal: "Best Deal",
    resultCount: (from, to, total) => `Showing ${from}–${to} of ${total} products`,
    emptyDefault: "No products are on deal right now. We're watching for price drops.",
    emptyFiltered: "No deal products match these filters.",
  },

  search: {
    pageTitle: "Search Products",
    promptDefault: "Type a product name, brand or store to start searching.",
    promptWithQuery: (query) => `Results for "${query}"`,
    inputLabel: "Search",
    inputPlaceholder: "Search products, brands or stores…",
    submit: "Search",
    sortRelevance: "Most Relevant",
    sortLowestPrice: "Lowest Price",
    sortHighestPrice: "Highest Price",
    sortNewest: "Newest",
    resultCount: (from, to, total) => `Showing ${from}–${to} of ${total} products`,
    promptEmptyState: "Enter a keyword to start searching for products.",
    noResults: (query) => `No products found for "${query}". Try a different keyword or browse all active deals.`,
    suggestionsIntro: "Try browsing instead:",
    errorLoading: "This couldn't be loaded right now. Please try again shortly.",
    metaTitleDefault: "Search Products & Deals",
    metaDescriptionDefault: (siteName) => `Search products and active deals from online stores on ${siteName}.`,
    metaTitleWithQuery: (query) => `${query} Search Results`,
    metaDescriptionWithQuery: (query, siteName) =>
      `Search results for "${query}" — current prices, active deals and marketplace options on ${siteName}.`,
  },

  productDetail: {
    metaTitleSuffix: "Price & Deals",
    priceHistoryHeading: "Price History",
    priceOptionsHeading: "Price Options",
    priceOptionsDescription: (siteName) => `Every active price ${siteName} has detected for this product.`,
    noActiveSeller: "No active seller for this product right now.",
    beforeThisPrice: "Before this",
    savedAmount: "Save",
    dealScoreLabel: "Deal Score:",
    lowestRecordedPrice: "Lowest recorded price:",
    priceRecordedBeforeNote: "This price has been recorded before.",
    priceLabelNewLow: "Lowest Price Recorded",
    priceLabelReturningLow: "Back to Lowest Price",
    priceLabelAboveLow: "Above Lowest Recorded Price",
    statPreviousPrice: "Previous Price",
    statLowestPrice: "Lowest Price",
    statHighestPrice: "Highest Price",
    statFirstRecordedPrice: "First Recorded Price",
    statPriceChangeCount: "Number of Price Changes",
    statReachedThisPriceBefore: "Reached This Price Before",
    tableDate: "Date",
    tablePrice: "Price",
    tableChange: "Change",
    noHistory: (siteName) => `${siteName} doesn't have enough price history recorded for this product yet.`,
    cheapestBadge: "Cheapest",
    ratingCount: (count) => (count === 1 ? "1 review" : `${count} reviews`),
    viewCta: "View",
    descriptionByBrand: (productName, brand) => `${productName} by ${brand}.`,
    descriptionNoBrand: (productName) => `${productName}.`,
    descriptionAvailableAt: (marketplaceNames) => `Available at ${marketplaceNames}.`,
    descriptionNoActiveSeller: "No active seller recorded right now.",
    descriptionTracksHistory: (siteName) => `${siteName} tracks this product's price history over time.`,
    viewDealCta: (marketplaceName) => `View Deal at ${marketplaceName}`,
    priceHistoryTableToggle: "View full price history table",
    priceChartSummary: (lowPrice, highPrice, currentPrice) =>
      `Price ranged from ${lowPrice} to ${highPrice}. Current price: ${currentPrice}.`,
    priceChartSingleObservation: "Only one price has been recorded so far.",
  },

  categoryPage: {
    titleSuffix: "Deals",
    metaTitleSuffix: "Deals",
    metaDescription: (categoryName, siteName) =>
      `Find the latest deals and price drops for ${categoryName}, detected from real price changes by ${siteName}.`,
    emptyDeals: "No active deals in this category yet.",
  },

  marketplacePage: {
    titleSuffix: "Deals",
    description: (marketplaceLabel, siteName) => `The latest active deals from ${marketplaceLabel}, updated by ${siteName}.`,
    metaTitleSuffix: "Malaysia Deals & Price Drops",
    metaDescription: (marketplaceLabel, siteName) =>
      `The latest deals and price drops from ${marketplaceLabel}, detected from real price changes by ${siteName}.`,
    emptyDeals: (marketplaceLabel) => `No active deals from ${marketplaceLabel} right now.`,
  },

  priceAlert: {
    triggerButton: "Track Price",
    modalHeading: "Set a price alert",
    modalDescription: "{siteName} checks prices periodically and can email you when this product's price moves.",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    alertTypeLabel: "Alert type",
    alertTypeTargetPrice: "Notify me when price reaches",
    alertTypeAnyDrop: "Notify me on any price drop",
    alertTypeAllTimeLow: "Notify me at a new all-time low",
    targetPriceLabel: "Target price (RM)",
    targetPricePlaceholder: "e.g. 599",
    targetPriceAlreadyMet:
      "The current price ({currentPrice}) is already at or below your target ({targetPrice}) — you'll be notified once this alert is confirmed.",
    submitButton: "Set alert",
    submitPending: "Saving…",
    cancelButton: "Cancel",
    successHeading: "Almost done",
    successBody: "If that email can receive alerts, check your inbox for a confirmation link.",
    notInstantNote: "Prices are checked periodically, not instantly — this is not a real-time alert.",
    errorInvalidEmail: "Enter a valid email address.",
    errorInvalidTargetPrice: "Enter a target price greater than RM0.",
    errorGeneric: "Something went wrong. Please try again.",
    confirmPromptHeading: "Confirm your price alert",
    confirmPromptBody: "Press the button below to activate this price alert.",
    confirmSubmitButton: "Confirm price alert",
    confirmSubmitPending: "Confirming…",
    confirmSuccessHeading: "Alert confirmed",
    confirmSuccessBody: "Your price alert is now active. {siteName} will email you when it triggers.",
    confirmInvalidHeading: "Link not valid",
    confirmInvalidBody: "This confirmation link is invalid, expired, or has already been used.",
    unsubscribeSuccessHeading: "Unsubscribed",
    unsubscribeSuccessBody: "You will no longer receive emails for this price alert.",
    unsubscribeInvalidHeading: "Link not valid",
    unsubscribeInvalidBody: "This unsubscribe link is invalid or has already been used.",
    deliveryUnavailableHeading: "Price alerts are coming soon",
    deliveryUnavailableBody: "Email delivery isn't connected yet, so we can't send alerts right now. Please check back later.",
    backToProductCta: "Back to product",
    backHomeCta: "Back to home",
  },

  about: {
    pageTitle: "About Cheapskit",
    metaDescription:
      "Cheapskit is a Malaysia-focused deal discovery site that checks whether a discount is genuinely worth it before it ever reaches you.",
    intro:
      "Cheapskit exists for one reason: online store discounts aren't always what they look like. We track prices and check them against real evidence before calling anything a deal, so you don't have to.",
    sections: [
      {
        heading: "What We Do",
        body: "We watch prices from online stores and marketplaces, and — where evidence is available — compare the current price against typical retail prices in Malaysia. A listing only shows up as a deal on Cheapskit once that comparison actually supports it, not just because a store put a discount badge on it.",
      },
      {
        heading: "How We Make Money",
        body: "Some of the links on Cheapskit are affiliate links. If you buy through one, we may earn a small commission from the store or marketplace — this does not increase the price you pay. Whether something is shown as a deal is decided before any commission is considered.",
      },
      {
        heading: "Not the Seller",
        body: "Cheapskit is a discovery and comparison site, not a retailer or marketplace. When you click through, you're buying from the original store or marketplace — such as Shopee or a listed retailer — and their listing, stock and final price apply, not ours.",
      },
    ],
  },

  contact: {
    pageTitle: "Contact",
    metaDescription: "How to reach Cheapskit and where to find answers in the meantime.",
    intro:
      "Cheapskit doesn't run a dedicated support inbox yet. Here's what's available right now, and where to look while that's being built out.",
    sections: [
      {
        heading: "Something Look Wrong?",
        body: "Deal information is checked at the time it's published, but prices and stock change fast, and mistakes are possible. If a price or discount looks off, treat the store's own listing as the source of truth — Cheapskit's price and savings figures are a guide, not a guarantee.",
      },
      {
        heading: "In the Meantime",
        body: "You can browse active deals, read how Cheapskit works, or check our Terms of Use, Privacy Policy and Affiliate Disclosure for more on how the site operates.",
      },
    ],
  },

  terms: {
    pageTitle: "Terms of Use",
    metaDescription: "The terms that apply to using Cheapskit, in plain language.",
    intro:
      "These terms cover your use of Cheapskit. This is a practical, MVP-level summary of how the site works, not formal legal advice. By using Cheapskit, you agree to the points below.",
    sections: [
      {
        heading: "What Cheapskit Is",
        body: "Cheapskit is a deal discovery and price-comparison site covering online stores and marketplaces available in Malaysia. We do not sell, ship or fulfil any product ourselves, and we are not a party to any purchase you make through a link on this site.",
      },
      {
        heading: "Affiliate Links",
        body: "Many links on Cheapskit are affiliate links. Clicking one and completing a purchase may earn Cheapskit a commission from the store or marketplace. This never increases the price you're charged. See our Affiliate Disclosure for more detail.",
      },
      {
        heading: "Accuracy of Information",
        body: "Prices, discounts, stock levels and deal scores shown on Cheapskit are based on information available at the time they were last checked, and can change at the store or marketplace at any moment, including after you click through. Always confirm the final price, availability and terms on the retailer's or marketplace's own page before buying.",
      },
      {
        heading: "No Warranty",
        body: "Cheapskit is provided \"as is,\" without warranties of any kind, express or implied, including as to the accuracy, completeness or timeliness of any price, discount or product information shown.",
      },
      {
        heading: "Limitation of Liability",
        body: "To the fullest extent permitted by law, Cheapskit is not liable for any loss or damage arising from your reliance on information shown on this site, or from your dealings with any third-party store or marketplace linked from it.",
      },
      {
        heading: "Changes to These Terms",
        body: "We may update these terms as Cheapskit changes. Continuing to use the site after an update means you accept the revised terms.",
      },
    ],
  },

  privacy: {
    pageTitle: "Privacy Policy",
    metaDescription: "What Cheapskit collects, why, and how it's used.",
    intro:
      "This is a practical, MVP-level summary of what Cheapskit collects and why, not a substitute for formal legal advice. We collect as little as we reasonably can to run the site.",
    sections: [
      {
        heading: "What We Collect",
        body: "If you set up a price alert, we collect the email address you provide and the product/price you asked to be notified about, solely to send that alert. Standard technical information, such as pages visited, may also be collected to keep the site running reliably and to understand overall usage.",
      },
      {
        heading: "How We Use It",
        body: "Price alert emails are used only to notify you when your chosen price condition is met, and to let you confirm or unsubscribe from that alert. We do not sell your personal information.",
      },
      {
        heading: "Cookies & Analytics",
        body: "Cheapskit may use basic, privacy-conscious analytics to understand how the site is used, and functional cookies needed for the site itself to work correctly, such as remembering your language preference.",
      },
      {
        heading: "Third-Party & Affiliate Links",
        body: "Clicking through to a store or marketplace takes you to a third party with its own privacy practices, separate from Cheapskit's. We encourage you to review their policies before providing any information there.",
      },
      {
        heading: "Data Security",
        body: "We take reasonable, practical steps to protect the limited information we hold, but no online service can guarantee complete security.",
      },
      {
        heading: "Contact",
        body: "Cheapskit doesn't run a dedicated privacy inbox yet — see our Contact page for what's currently available.",
      },
    ],
  },

  affiliateDisclosure: {
    pageTitle: "Affiliate Disclosure",
    metaDescription: "How Cheapskit uses affiliate links, and what that does and doesn't mean for you.",
    intro: "Cheapskit is reader-supported through affiliate links. Here's exactly what that means.",
    sections: [
      {
        heading: "What Is an Affiliate Link?",
        body: "An affiliate link is a tracked link to a store or marketplace. If you click through and make a purchase, that store or marketplace may pay Cheapskit a small commission, at no extra cost to you.",
      },
      {
        heading: "It Doesn't Cost You More",
        body: "Using an affiliate link never increases the price you pay. The price shown on the store or marketplace's own page is the price you're charged, commission or not.",
      },
      {
        heading: "Deals Are Judged Independently",
        body: "Whether something is shown as a deal on Cheapskit is decided by comparing its price against available evidence, not by which links pay a commission. A product isn't promoted more, or held to a lower standard, because it happens to be an affiliate link.",
      },
      {
        heading: "Not the Seller",
        body: "Cheapskit does not sell, ship or handle payment for any product shown on the site, unless a page explicitly states otherwise. The store or marketplace you're directed to is the seller, and their terms, stock and pricing apply.",
      },
    ],
  },
};
