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
    heroSliderHeading: "Trending Now",
    heroSliderPreviousLabel: "Previous deal",
    heroSliderNextLabel: "Next deal",
    heroSliderGoToSlideLabel: (index) => `Go to deal ${index}`,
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
    marketComparisonHeading: "Malaysia Price Comparison",
    marketComparisonSubheading: "Checked against other independently verified Malaysian retailers.",
    marketComparisonOnShopeeGroup: "On Shopee",
    marketComparisonRetailGroup: "Malaysia retail market",
    marketComparisonShopeePrice: "Shopee price",
    marketComparisonTypicalRetail: "Typical Malaysia retail price",
    marketComparisonLowestRetail: "Lowest verified retail price",
    marketComparisonOfficialRrp: "Official Malaysia RRP",
    marketComparisonSellerOriginalPrice: "Shopee-listed original price (seller-claimed)",
    marketComparisonRealSavings: "Real savings:",
    marketComparisonOffTypicalRetail: "off typical retail",
    marketComparisonConfidenceLabel: "Confidence:",
    marketComparisonConfidenceHigh: "High",
    marketComparisonConfidenceMedium: "Medium",
    marketComparisonConfidenceLow: "Low",
    marketComparisonCheaperElsewhere: "Cheaper elsewhere",
    marketComparisonCheaperElsewhereDetail: (price) => `A verified Malaysian retailer sells this for as low as ${price}.`,
    marketComparisonVerifiedAsOf: (date) => `Compared as of ${date}`,
    marketComparisonBasedOnStoredObservations: "Comparison based on stored verified retailer observations",
    marketComparisonSourcesHeading: "Retailer sources",
    marketComparisonSourceMerchant: "Retailer",
    marketComparisonSourcePrice: "Price",
    marketComparisonSourceObserved: "Observed",
    marketComparisonViewSource: "View source",
    breadcrumbHome: "Home",
    noActiveDealNotice: "No active deal on this product right now — showing the current listed price.",
    visitMarketplaceCta: (marketplaceName) => `More on ${marketplaceName}`,
    freshnessLabel: (timeAgo) => `Price checked ${timeAgo}`,
    relatedProductsHeading: "You Might Also Like",
  },

  categoryPage: {
    titleSuffix: "Deals",
    metaTitleSuffix: "Deals",
    metaDescription: (categoryName, siteName) =>
      `Find the latest deals and price drops for ${categoryName}, detected from real price changes by ${siteName}.`,
    emptyDeals: "No active deals in this category yet.",
    relatedCategoriesHeading: "Browse Other Categories",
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
    metaDescription: "The terms that apply to using Cheapskit — plain-English explanations alongside the legally careful clauses.",
    intro:
      "These Terms of Use (\"Terms\") govern your access to and use of Cheapskit (the \"Service\"). By visiting or using Cheapskit, you agree to these Terms. If you do not agree, please do not use the Service. These Terms are written to be genuinely readable, but they are still a legal document — where a plain-English explanation and a more careful legal clause both appear, both apply together.",
    sections: [
      {
        heading: "1. Introduction and Acceptance",
        body: "By accessing or using Cheapskit in any way — browsing deals, setting a price alert, or following a link to a retailer — you accept these Terms, our Privacy Policy and our Affiliate Disclosure, all of which form part of this agreement. If you are using Cheapskit on behalf of an organisation, you confirm you have authority to bind that organisation.",
      },
      {
        heading: "2. About Cheapskit",
        body: "Cheapskit is a deal-discovery and price-comparison service focused on online stores and marketplaces available to shoppers in Malaysia. We surface products, compare prices across sources, and highlight offers that our methodology identifies as genuinely worthwhile.",
      },
      {
        heading: "3. Eligibility",
        body: "Cheapskit is intended for general audiences and does not itself sell age-restricted products. If a specific product or retailer requires you to meet an age or legal-capacity requirement, that requirement is set and enforced by the retailer, not by Cheapskit.",
      },
      {
        heading: "4. Nature of the Service",
        body: "Cheapskit is an information and discovery service. We do not operate a marketplace, warehouse, checkout, or payment system of our own. Every purchase you make after visiting Cheapskit is completed entirely on a third-party retailer's or marketplace's own platform, under that platform's own terms.",
      },
      {
        heading: "5. Deal Discovery and Price-Comparison Methodology",
        body: "Cheapskit identifies deals using a combination of automated price tracking, independently sourced Malaysia retail price comparisons where available, and — for a subset of listings — AI-assisted analysis that helps judge whether a price movement is commercially meaningful (see Section 16). This methodology is designed to be evidence-based, but it remains an automated best-effort process, not a guarantee of the best possible price anywhere.",
      },
      {
        heading: "6. Prices, Availability and Timestamps",
        body: "Every price, discount, stock status and \"deal score\" shown on Cheapskit reflects information as it stood the last time it was checked, and is timestamped accordingly where shown. Prices and availability at a retailer or marketplace can change at any time, including in the moments between our last check and when you actually click through or complete checkout.",
      },
      {
        heading: "7. Retailer and Source Information",
        body: "Where Cheapskit compares a price against other Malaysian retailers, those comparison figures come from retailer pages we (or our automated tools) have checked and, where shown, link to. We do our best to identify credible, relevant sources, but we do not control, audit or guarantee the accuracy of any third-party retailer's own listing.",
      },
      {
        heading: "8. Marketplace and Seller-Original Prices",
        body: "Some marketplace listings display a seller-claimed \"original price\" or a percentage discount set by the seller. This is a claim made by that seller or marketplace, not a fact independently verified by Cheapskit, and it is always shown separately from — and must never be confused with — Cheapskit's own independently sourced Malaysia retail price comparison, where one exists for that product.",
      },
      {
        heading: "9. Market Benchmarks and Their Limitations",
        body: "Where Cheapskit shows a \"typical Malaysia retail price\" or similar market benchmark, it is derived from a limited, automatically gathered set of retailer observations at a point in time, not an exhaustive market survey. A benchmark's stated confidence level reflects how much corroborating evidence was found, and a low-confidence or unavailable benchmark means exactly that — limited evidence, not a confirmed \"no better price exists.\"",
      },
      {
        heading: "10. Affiliate Links and Commissions",
        body: "Many links on Cheapskit are affiliate links. If you click one and complete a qualifying purchase, the retailer or marketplace may pay Cheapskit a commission, at no additional cost to you. See our Affiliate Disclosure for full detail on how this works and what it does not influence.",
      },
      {
        heading: "11. Cheapskit Is Not the Retailer or Seller",
        body: "Cheapskit is not the seller, retailer, or marketplace operator for any product shown on the Service, and does not take title to, ship, warrant, or fulfil any product, unless a specific page expressly states otherwise.",
      },
      {
        heading: "12. Your Purchase Is With the Merchant, Not Cheapskit",
        body: "When you follow a link from Cheapskit and make a purchase, your contract of sale is with the retailer or marketplace merchant, not with Cheapskit. That merchant's own terms of service, refund policy, warranty terms and shipping practices govern your purchase in full. Cheapskit is not a party to that contract and has no ability to process your order, refund, or dispute on the merchant's behalf.",
      },
      {
        heading: "13. No Guarantee of the Lowest Price",
        body: "Cheapskit aims to surface genuinely good deals using the methodology described above, but we do not claim, and you should not assume, that any price shown is the single lowest price available anywhere for that product at that moment.",
      },
      {
        heading: "14. Accuracy and Availability Disclaimer",
        body: "While we take reasonable care in how Cheapskit gathers and presents pricing information, the Service and all information on it are provided on an \"as is\" and \"as available\" basis, without any representation or warranty — express, implied or statutory — as to the accuracy, completeness, reliability or currency of any price, discount, availability status, market benchmark, or deal score, except to the extent such a warranty cannot lawfully be excluded.",
      },
      {
        heading: "15. Third-Party Terms, Refunds, Warranties and Shipping",
        body: "Refunds, returns, product warranties, shipping timelines and customer service for any purchase are entirely governed by the retailer's or marketplace's own policies. Please review those policies on the merchant's own site before purchasing, and direct any post-purchase issue to that merchant, not to Cheapskit.",
      },
      {
        heading: "16. AI-Assisted Analysis and Automated Deal Judgement",
        body: "For certain listings, Cheapskit uses an AI-assisted process to help judge whether a price change represents a genuinely worthwhile deal, based on the factual pricing data our systems have already gathered. The AI component only ever assesses commercial significance from facts computed deterministically beforehand — it does not independently source prices, and its assessment does not create any additional warranty about accuracy or value.",
      },
      {
        heading: "17. Your Responsibility to Verify the Final Price",
        body: "You are responsible for reviewing and confirming the actual price, applicable taxes/fees, shipping cost, stock availability, and terms shown by the retailer at checkout before completing any purchase. Cheapskit is not responsible if the price you are ultimately charged differs from what was last shown on our site.",
      },
      {
        heading: "18. Price Alerts",
        body: "If you set up a price alert, you provide an email address and a target price/product so we can notify you when that condition is met. Price alerts are a best-effort notification feature, not a guarantee that you will be notified before a price changes again, or that the alerted price will still be available when you click through.",
      },
      {
        heading: "19. Acceptable Use",
        body: "You agree not to misuse Cheapskit — including by attempting to scrape, reverse-engineer, or interfere with the Service beyond normal browsing, by circumventing any access or rate limitation, or by using the Service for any unlawful purpose, including under applicable Malaysian law.",
      },
      {
        heading: "20. Intellectual Property",
        body: "The Cheapskit name, logo, design, and original content (excluding third-party product images, names and trademarks, which remain the property of their respective owners) belong to Cheapskit or its licensors. You may view and share Cheapskit pages for personal, non-commercial use, but may not reproduce or redistribute the Service's own content at scale without permission.",
      },
      {
        heading: "21. Third-Party Websites",
        body: "Cheapskit links to third-party retailer and marketplace websites for your convenience. We do not control, endorse, or accept responsibility for the content, security, or practices of any third-party site, and linking to a site does not imply any partnership beyond an affiliate relationship where one exists.",
      },
      {
        heading: "22. Service Modification and Suspension",
        body: "We may modify, suspend, or discontinue any part of Cheapskit at any time, including a specific feature (such as price alerts), without liability to you for doing so, though we will try to avoid unnecessary disruption.",
      },
      {
        heading: "23. Disclaimer of Warranties",
        body: "To the fullest extent permitted by applicable law, Cheapskit disclaims all warranties of any kind, whether express, implied or statutory, including implied warranties of merchantability, fitness for a particular purpose, and non-infringement, in each case except where such a disclaimer is not permitted by mandatory law, in which case that mandatory law applies instead.",
      },
      {
        heading: "24. Limitation of Liability",
        body: "To the fullest extent permitted by applicable law, Cheapskit and its operators will not be liable for any indirect, incidental, special, consequential or punitive damages, or any loss of profit, savings or data, arising from your use of the Service or your reliance on any information shown on it, or from your dealings with any third-party retailer or marketplace. Nothing in these Terms excludes or limits liability that cannot lawfully be excluded or limited under applicable Malaysian law.",
      },
      {
        heading: "25. Indemnity",
        body: "Where legally appropriate and not otherwise prohibited by applicable law, you agree to hold Cheapskit harmless from claims arising directly from your own breach of these Terms or your misuse of the Service. This section does not require you to indemnify Cheapskit for Cheapskit's own wrongdoing.",
      },
      {
        heading: "26. Governing Law and Disputes",
        body: "These Terms are governed by the laws of Malaysia, without regard to conflict-of-law principles, where applicable. Any dispute arising from these Terms or your use of the Service should first be raised with us using the contact procedure below, in accordance with applicable Malaysian law.",
      },
      {
        heading: "27. Dispute and Contact Procedure",
        body: "If you have a concern about these Terms or the Service, please raise it via our Contact page in the first instance so we can try to resolve it directly.",
      },
      {
        heading: "28. Changes to These Terms",
        body: "We may update these Terms from time to time as Cheapskit's features and methodology evolve. The \"Last updated\" date below reflects the most recent revision. Continuing to use Cheapskit after an update constitutes acceptance of the revised Terms.",
      },
      {
        heading: "29. Effective Date",
        body: "These Terms were last updated on 8 September 2026 and apply to your use of Cheapskit from that date onward.",
      },
    ],
  },

  privacy: {
    pageTitle: "Privacy Policy",
    metaDescription: "What personal data Cheapskit actually collects, why, and how it's used and protected.",
    intro:
      "This Privacy Policy explains what personal data Cheapskit collects, why, and how it is used — described truthfully, based on how the Service actually operates today, not aspirationally. Where a practice does not currently apply to Cheapskit, we say so directly rather than leaving it ambiguous.",
    sections: [
      {
        heading: "1. Who This Policy Applies To",
        body: "This Policy applies to anyone who visits or uses Cheapskit, including visitors who never create an account or submit any information at all.",
      },
      {
        heading: "2. Personal Data We Actually Collect",
        body: "Cheapskit does not require you to create an account to browse deals. The main personal data we collect directly from you is the email address you provide when setting up a price alert. We do not currently collect your name, phone number, or physical address through the public site.",
      },
      {
        heading: "3. Account and Admin Data",
        body: "Cheapskit's public site does not offer visitor accounts. Internal administrative access used to operate Cheapskit is separately authenticated and is not personal data about you as a visitor.",
      },
      {
        heading: "4. Email and Price-Alert Data",
        body: "When you request a price alert, we store the email address you provide together with the product and target price you asked to be notified about, so we can send that notification and let you confirm or unsubscribe. This information is used solely to operate the price-alert feature.",
      },
      {
        heading: "5. IP Address, Device and Log Information",
        body: "Like most websites, the infrastructure that serves Cheapskit (including our hosting/CDN provider) may process technical information such as IP address, browser type, and request logs as an ordinary part of serving web pages and maintaining security. Cheapskit does not currently build a marketing profile from this information. Where Cheapskit itself measures affiliate-link clicks (see section 7 below), your IP address may be processed transiently, together with your browser's device/user-agent information, to generate a short-lived, non-reversible hash used only to approximate how many clicks came from distinct visitors — that raw IP address is not retained by Cheapskit for this purpose, and the hash itself rotates daily so it cannot be used to build a lasting profile of you across days.",
      },
      {
        heading: "6. Cookies and Local Storage",
        body: "Cheapskit uses functional browser storage — such as remembering your selected language — needed for the site to work as intended. Where analytics cookies are used, they are limited to understanding overall, aggregate site usage rather than tracking you individually across other sites.",
      },
      {
        heading: "7. Affiliate Click and Referral Information",
        body: "When you click an affiliate link on Cheapskit, our redirect passes a referral/tracking identifier to the destination retailer or affiliate network so that a resulting purchase can be attributed to Cheapskit for commission purposes. That identifier does not itself contain your name or email address. Cheapskit's own redirect also records, for the click itself, which product/listing was clicked, when, and — where available — high-level context such as an approximate traffic source (e.g. a social platform), the referring website's domain, a coarse device type (mobile/tablet/desktop), your country (where our hosting provider makes this available), and the short-lived, non-reversible visitor hash described in section 5, used only to approximate how many clicks were from distinct visitors. We do not store your precise location or your raw IP address for this purpose.",
      },
      {
        heading: "8. Analytics",
        body: "If and where Cheapskit uses website analytics, it is used only to understand overall traffic and feature usage in aggregate, to help us improve the Service — never to build an individual advertising profile of you for sale to third parties. This includes the affiliate-click analytics described in section 7, which approximates unique clicks using a short-lived, non-reversible hash rather than a persistent visitor identifier or cookie — we do not claim this makes a visitor fully anonymous, only that we do not retain a raw IP address or a stable cross-day identifier for this purpose.",
      },
      {
        heading: "9. Why We Process Your Information",
        body: "We process the limited personal data described above to operate the price-alert feature you asked for, to keep Cheapskit secure and reliable, to understand aggregate usage so we can improve it, and to attribute affiliate purchases so our affiliate commissions function correctly.",
      },
      {
        heading: "10. How We Obtain Information and Consent",
        body: "We obtain your email address directly from you when you choose to set up a price alert, which is a voluntary action on your part. Where applicable Malaysian law requires notice or consent for a particular kind of processing, we aim to provide that notice at the point you provide the information.",
      },
      {
        heading: "11. Service Providers We Use",
        body: "Cheapskit relies on third-party infrastructure and service providers to operate — for example, database/backend hosting and email delivery for price alerts. We only disclose the specific data such a provider needs to perform its function, and only where doing so is appropriate to disclose.",
      },
      {
        heading: "12. Third-Party Retailer Links",
        body: "Cheapskit links to third-party retailer and marketplace websites. Once you leave Cheapskit, that retailer's or marketplace's own privacy policy governs any information you provide there — we encourage you to review it.",
      },
      {
        heading: "13. Affiliate Networks",
        body: "Where Cheapskit participates in an affiliate programme, the relevant affiliate network or retailer may independently process referral/click data under its own privacy practices, separate from Cheapskit's own processing described here.",
      },
      {
        heading: "14. Cross-Border Processing",
        body: "Where a service provider we use (such as hosting infrastructure) operates servers outside Malaysia, your information may be processed outside Malaysia as a result, in accordance with applicable Malaysian law governing such transfers where applicable.",
      },
      {
        heading: "15. Data Retention",
        body: "We retain price-alert email addresses for as long as the alert remains active or until you unsubscribe, and otherwise keep personal data only for as long as reasonably necessary for the purposes described in this Policy, or as required by applicable law.",
      },
      {
        heading: "16. Security Measures",
        body: "We take reasonable, practical technical and organisational measures appropriate to the limited personal data we hold, to help protect it against unauthorised access, loss, or misuse. No online service can be guaranteed to be 100% secure, and we do not claim otherwise.",
      },
      {
        heading: "17. Your Rights Under the Personal Data Protection Act 2010",
        body: "Where the Malaysian Personal Data Protection Act 2010 [Act 709] (as amended) applies to Cheapskit's processing of your personal data, you may have rights to access, correct, or request the limitation of processing of your personal data, in accordance with that Act and its applicable guidance. To exercise a right under this section, please use our Contact page.",
      },
      {
        heading: "18. Withdrawal of Consent",
        body: "Where our processing of your information relies on your consent — such as a price alert you signed up for — you may withdraw that consent at any time, including via the unsubscribe option provided with each alert, or by contacting us.",
      },
      {
        heading: "19. Complaints and Contact",
        body: "If you have a question or concern about this Policy or how your information is handled, please raise it via our Contact page in the first instance.",
      },
      {
        heading: "20. Children and Minors",
        body: "Cheapskit is not directed at children and we do not knowingly collect personal data from children. If you believe a child has provided us with personal data (for example, via a price alert), please contact us so it can be addressed.",
      },
      {
        heading: "21. Data Breach Handling",
        body: "If we become aware of a security incident affecting personal data we hold, we will take reasonable steps to investigate and address it, and to comply with any applicable notification obligations under Malaysian law. We cannot guarantee that any specific outcome or timeline will apply to every incident.",
      },
      {
        heading: "22. Policy Changes",
        body: "We may update this Privacy Policy as Cheapskit's features and data practices evolve. The \"Last updated\" date below reflects the most recent revision.",
      },
      {
        heading: "23. Effective Date",
        body: "This Privacy Policy was last updated on 8 September 2026.",
      },
    ],
  },

  affiliateDisclosure: {
    pageTitle: "Affiliate Disclosure",
    metaDescription: "How Cheapskit uses affiliate links and commissions, and what that does and doesn't mean for the deals you see.",
    intro:
      "Cheapskit participates in affiliate programmes, including with Shopee and, in future, other partners. This page explains exactly what that means, and — just as importantly — what it does not mean.",
    sections: [
      {
        heading: "Cheapskit Participates in Affiliate Programmes",
        body: "Cheapskit is a participant in affiliate marketing programmes, including Shopee's affiliate programme, and may participate in additional retailer or marketplace affiliate programmes in future, where applicable.",
      },
      {
        heading: "We May Earn a Commission",
        body: "When you follow a qualifying link from Cheapskit and complete a purchase, the retailer or marketplace may pay Cheapskit a commission. This applies across our current and future affiliate partners where applicable.",
      },
      {
        heading: "Commission Does Not Increase Your Price",
        body: "A retailer's commission arrangement with Cheapskit is normally not added to the price you are charged — the price shown on the retailer's own checkout applies regardless of whether you arrived via an affiliate link. That said, final checkout terms (including price, taxes, and shipping) are always set and controlled by the merchant, not by Cheapskit.",
      },
      {
        heading: "Affiliate Eligibility Does Not Make a Deal Genuine",
        body: "A product being available through an affiliate link does not, by itself, establish that it is a genuine deal. Cheapskit's deal scoring is based primarily on verified pricing and value facts — price history, and where available, independently sourced Malaysia retail price comparisons — not on which links happen to pay a commission.",
      },
      {
        heading: "Commission Is Never Presented as Price Evidence",
        body: "While the availability of affiliate commission may be considered commercially by Cheapskit as a business, it is never used or presented as evidence that a price is competitive, and never substitutes for the factual pricing/market-comparison evidence described in our Terms of Use.",
      },
      {
        heading: "The Retailer or Marketplace Remains the Seller",
        body: "Following an affiliate link to a retailer or marketplace does not make Cheapskit the seller of that product. The retailer or marketplace you are directed to remains the seller, and Cheapskit is not responsible for their fulfilment, refunds, or warranty obligations.",
      },
      {
        heading: "Cookies and Tracking Identifiers",
        body: "Affiliate and tracking links may set cookies or use tracking identifiers, according to the relevant retailer's, marketplace's, or affiliate network's own practices, so that a resulting purchase can be attributed to Cheapskit. See our Privacy Policy for more detail on affiliate click information.",
      },
      {
        heading: "Prices Can Change After We Verify Them",
        body: "Cheapskit verifies prices at a point in time; a retailer's price, stock, or promotion can change afterwards, including in the time between our last check and your checkout. Always verify the final price at the retailer's own checkout before completing your purchase.",
      },
      {
        heading: "This Disclosure Applies to Current and Future Partners",
        body: "This disclosure applies to Shopee's affiliate programme today and will apply equally to any additional affiliate partner Cheapskit adds in future, where applicable, without needing a separate disclosure for each.",
      },
    ],
  },

  howItWorksPage: {
    pageTitle: "How Cheapskit Works",
    metaDescription: "How Cheapskit discovers, verifies, and judges deals before they appear on the site — in plain terms, with no invented capabilities.",
    intro:
      "Cheapskit surfaces deals through a factual, largely automated process. Here is exactly what happens between a price changing somewhere and a deal appearing on Cheapskit.",
    sections: [
      {
        heading: "1. Cheapskit Discovers Deals",
        body: "Cheapskit continuously tracks prices across the online stores and marketplaces it covers — both dedicated marketplace listings and ordinary retailer websites. When a price drops or a new offer appears, our systems pick it up automatically; nothing needs to be submitted by hand.",
      },
      {
        heading: "2. We Verify the Underlying Facts",
        body: "Before anything is judged as a deal, Cheapskit checks the basic facts: the current price, the product it belongs to, and (where genuinely available) a real previous or reference price. We do not act on a price we have not actually observed.",
      },
      {
        heading: "3. Marketplace Listings Are Compared Against Malaysia Retail Evidence",
        body: "For listings on marketplaces like Shopee, Lazada, TikTok Shop, and Zalora, Cheapskit also looks for independently sourced Malaysia retail price evidence — what the same or an equivalent product genuinely sells for elsewhere — so a marketplace \"discount\" can be checked against real market prices, not just a seller's own claimed original price. This independent comparison step does not run for ordinary retailer or official-store websites, whose own listed price and price history are already the direct, first-party facts — there is no third marketplace price to compare them against in the same way.",
      },
      {
        heading: "4. Our Decision Engine Judges Whether It's Worth Surfacing",
        body: "With the factual price data gathered, Cheapskit's decision engine (we call it DealJudge internally) determines whether a price movement is commercially meaningful enough to show — for example, distinguishing a genuine, worthwhile drop from routine price noise or a trivial change. This step only ever assesses facts that were already gathered beforehand; it does not invent prices or source them on its own.",
      },
      {
        heading: "5. A Qualifying Deal Appears Publicly",
        body: "Once a deal passes that judgement, it appears on Cheapskit — on the homepage, in category and marketplace pages, and on the product's own page — with the price, savings, and evidence we actually have, never more than that.",
      },
      {
        heading: "6. Prices Can Change, and We Recheck Periodically",
        body: "A price we showed you can change at the retailer at any time, including before your own checkout. Cheapskit rechecks listings periodically rather than in true real time, and updates or expires a deal once our systems observe that it is no longer active or no longer meaningfully different from the regular price. Always confirm the final price at the retailer's own checkout.",
      },
      {
        heading: "7. Affiliate Disclosure",
        body: "Many of the links on Cheapskit are affiliate links — if you make a purchase after following one, Cheapskit may earn a commission from the retailer or marketplace, at no extra cost to you. Affiliate eligibility never influences which deals we surface or how we score them; see our Affiliate Disclosure page for the full detail.",
      },
    ],
  },
};
