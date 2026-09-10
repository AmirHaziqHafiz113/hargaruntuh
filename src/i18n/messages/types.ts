/**
 * The typed shape every locale dictionary must implement. English
 * (en.ts) is the canonical/base language — see src/i18n/messages/en.ts.
 * ms.ts and zh-CN.ts are each checked against this exact same shape via
 * `: Dictionary`, so a missing key is a compile error, never a silent
 * fallback to raw English text in the wrong language.
 *
 * Functions (not template strings) are used wherever word order legitimately
 * differs by language (e.g. "Showing 1–20 of 340 deals" vs "显示 340 个优惠中的
 * 1–20 个") — each locale's own function decides its own word order.
 */

import type { CategorySlug } from "@/types";

/**
 * Shared shape for a simple static content page (About, Contact, Terms,
 * Privacy, Affiliate Disclosure) — a short intro paragraph followed by named
 * sections, each with its own heading and body. Every field is a plain
 * string (no functions): this is long-form, locale-authored copy, not
 * data-templated UI text.
 */
export interface StaticContentPageCopy {
  pageTitle: string;
  metaDescription: string;
  intro: string;
  sections: Array<{ heading: string; body: string }>;
}

export interface Dictionary {
  common: {
    searchLabel: string;
    searchPlaceholder: string;
    applyFilters: string;
    clearFilters: string;
    sortBy: string;
    previous: string;
    next: string;
    pageOf: (page: number, totalPages: number) => string;
    save: string;
    view: string;
    cheapest: string;
    yes: string;
    no: string;
    options: (count: number) => string;
    marketplaceCount: (count: number) => string;
    loadingError: string;
    noLimit: string;
    homeLinkLabel: (siteName: string) => string;
    all: string;
    /** Mobile filter-sheet trigger button, e.g. "Filters". */
    filters: string;
    /** Close button aria-label for the mobile filter sheet. */
    closeFilters: string;
    /** e.g. "3 filters applied" — shown above results when hasActiveFilters. */
    activeFilterCount: (count: number) => string;
  };

  nav: {
    deals: string;
    products: string;
    categories: string;
    trending: string;
    howItWorks: string;
    mainNavLabel: string;
    mainNavMobileLabel: string;
  };

  languageSwitcher: {
    label: string;
    englishLabel: string;
    malayLabel: string;
    chineseLabel: string;
  };

  footer: {
    description: string;
    copyright: (year: number, name: string) => string;
    priceDisclaimer: string;
    dealsGroupTitle: string;
    trendingDeals: string;
    biggestPriceDrops: string;
    latestDeals: string;
    categoriesLink: string;
    aboutGroupTitle: string;
    howItWorks: string;
    aboutUs: string;
    contactUs: string;
    legalGroupTitle: string;
    termsOfUse: string;
    privacyPolicy: string;
    affiliateDisclosure: string;
    /** Visible disclosure sentence shown in the footer bottom bar on every page, e.g. "Cheapskit may earn a commission when you buy through our links." */
    affiliateDisclosureText: string;
  };

  home: {
    heroBadge: string;
    heroTitle: string;
    heroTitleHighlight: string;
    heroSubtitle: string;
    heroCtaPrimary: string;
    heroCtaSecondary: string;
    comingSoon: (marketplaceNames: string) => string;
    /** Small label above the hero Trending Deal slider (UX pass, section 2) — distinct from `trendingTitle` (the homepage section's own, longer heading further down the page). */
    heroSliderHeading: string;
    heroSliderPreviousLabel: string;
    heroSliderNextLabel: string;
    heroSliderGoToSlideLabel: (index: number) => string;
    howItWorksTitle: (siteName: string) => string;
    howItWorksDescription: string;
    step1Title: string;
    step1Body: string;
    step2Title: string;
    step2Body: string;
    step3Title: string;
    step3Body: string;
    categoriesTitle: string;
    categoriesDescription: string;
    trendingTitle: string;
    trendingDescription: string;
    trendingAction: string;
    priceDropsTitle: string;
    priceDropsDescription: string;
    priceDropsAction: string;
    latestDealsTitle: string;
    latestDealsDescription: string;
    loadMoreDeals: string;
    marketplacesTitle: string;
    marketplacesDescription: string;
    featuredBadge: string;
    dealCount: (count: number) => string;
    emptyDeals: (siteName: string) => string;
    errorDeals: string;
  };

  /** Public-facing category name/description, keyed by CategorySlug — see src/config/categories.ts, whose own `name`/`description` fields are internal/unlocalized. A category absent here (should never happen) falls back to the config value. */
  categories: Record<CategorySlug, { name: string; description: string }>;

  deals: {
    pageTitle: string;
    marketplace: string;
    allMarketplaces: string;
    category: string;
    allCategories: string;
    minDiscountPercent: string;
    minPrice: string;
    maxPrice: string;
    sortTrending: string;
    sortBiggestDrop: string;
    sortLowestPrice: string;
    sortHighestPrice: string;
    sortNewest: string;
    resultCount: (from: number, to: number, total: number) => string;
    emptyDefault: string;
    emptyFiltered: string;
    errorLoading: string;
  };

  products: {
    pageTitle: string;
    pageDescription: (siteName: string) => string;
    category: string;
    allCategories: string;
    marketplace: string;
    allMarketplaces: string;
    sortNewest: string;
    sortName: string;
    sortLowestPrice: string;
    sortHighestPrice: string;
    sortBestDeal: string;
    resultCount: (from: number, to: number, total: number) => string;
    emptyDefault: string;
    emptyFiltered: string;
  };

  search: {
    pageTitle: string;
    promptDefault: string;
    promptWithQuery: (query: string) => string;
    inputLabel: string;
    inputPlaceholder: string;
    submit: string;
    sortRelevance: string;
    sortLowestPrice: string;
    sortHighestPrice: string;
    sortNewest: string;
    resultCount: (from: number, to: number, total: number) => string;
    promptEmptyState: string;
    noResults: (query: string) => string;
    /** Shown alongside the empty-query/no-results states, above quick links to browse deals/categories instead. */
    suggestionsIntro: string;
    errorLoading: string;
    metaTitleDefault: string;
    metaDescriptionDefault: (siteName: string) => string;
    metaTitleWithQuery: (query: string) => string;
    metaDescriptionWithQuery: (query: string, siteName: string) => string;
  };

  productDetail: {
    metaTitleSuffix: string;
    priceHistoryHeading: string;
    priceOptionsHeading: string;
    priceOptionsDescription: (siteName: string) => string;
    noActiveSeller: string;
    beforeThisPrice: string;
    savedAmount: string;
    dealScoreLabel: string;
    lowestRecordedPrice: string;
    priceRecordedBeforeNote: string;
    priceLabelNewLow: string;
    priceLabelReturningLow: string;
    priceLabelAboveLow: string;
    statPreviousPrice: string;
    statLowestPrice: string;
    statHighestPrice: string;
    statFirstRecordedPrice: string;
    statPriceChangeCount: string;
    statReachedThisPriceBefore: string;
    tableDate: string;
    tablePrice: string;
    tableChange: string;
    noHistory: (siteName: string) => string;
    cheapestBadge: string;
    ratingCount: (count: number) => string;
    viewCta: string;
    descriptionByBrand: (productName: string, brand: string) => string;
    descriptionNoBrand: (productName: string) => string;
    descriptionAvailableAt: (marketplaceNames: string) => string;
    descriptionNoActiveSeller: string;
    descriptionTracksHistory: (siteName: string) => string;
    /** Hero CTA button, e.g. "View Deal at Shopee". */
    viewDealCta: (marketplaceName: string) => string;
    /** <details> summary label toggling the full price-history table under the chart. */
    priceHistoryTableToggle: string;
    /** Accessible sr-only summary of the price chart — word order is locale-specific, hence a function. */
    priceChartSummary: (lowPrice: string, highPrice: string, currentPrice: string) => string;
    /** Shown instead of a chart when only one price has ever been recorded. */
    priceChartSingleObservation: string;
    /**
     * Malaysia Price Comparison section (rendered only when a listing's
     * active deal carries stored `marketBenchmark` evidence — see
     * MarketComparisonSection.tsx). Visually distinct from the Price
     * History section above it.
     */
    marketComparisonHeading: string;
    marketComparisonSubheading: string;
    /** Sub-group heading for the Shopee-side stats (current price, seller-original price) — kept visually separate from the retail-market group (task: "Separate: Shopee current price / Shopee seller-original price / Typical Malaysia retail / Lowest verified retail"). */
    marketComparisonOnShopeeGroup: string;
    /** Sub-group heading for the independently-sourced retail-market stats (typical/lowest/official RRP). */
    marketComparisonRetailGroup: string;
    marketComparisonShopeePrice: string;
    marketComparisonTypicalRetail: string;
    marketComparisonLowestRetail: string;
    marketComparisonOfficialRrp: string;
    /** Shopee's OWN seller-listed "original price" — deliberately labelled distinctly from marketComparisonTypicalRetail, never conflated with it. */
    marketComparisonSellerOriginalPrice: string;
    marketComparisonRealSavings: string;
    marketComparisonOffTypicalRetail: string;
    marketComparisonConfidenceLabel: string;
    marketComparisonConfidenceHigh: string;
    marketComparisonConfidenceMedium: string;
    marketComparisonConfidenceLow: string;
    /** Flag shown when the lowest VERIFIED retail price beats the current Shopee price (task: "If lowest verified retailer < Shopee: flag 'Cheaper elsewhere'"). */
    marketComparisonCheaperElsewhere: string;
    marketComparisonCheaperElsewhereDetail: (price: string) => string;
    /** "Compared as of {date}" — the deal's `marketVerifiedAt` freshness (NEVER `deals.last_evaluated_at`), so a savings claim is never shown as if it were current with no way to tell how old it actually is (task: "Do not calculate 'You save' against a stale comparison"). */
    marketComparisonVerifiedAsOf: (date: string) => string;
    /** Shown instead of a date when no reliable market-verification timestamp exists at all (a legacy deal with neither the explicit marker nor any observation date) — a truthful non-dated note, never a fabricated "Compared as of" date. */
    marketComparisonBasedOnStoredObservations: string;
    marketComparisonSourcesHeading: string;
    marketComparisonSourceMerchant: string;
    marketComparisonSourcePrice: string;
    marketComparisonSourceObserved: string;
    marketComparisonViewSource: string;
    /** Visible breadcrumb nav's "Home" link (SEO/organic-discovery readiness task, section 7). */
    breadcrumbHome: string;
    /** Shown on the price panel when the product has an active seller/listing but currently no qualifying deal — distinct from `noActiveSeller` (no listing at all). Never implies a stale/expired discount is still current. */
    noActiveDealNotice: string;
    /** Link to the primary listing's marketplace landing page, e.g. "More on Shopee". */
    visitMarketplaceCta: (marketplaceName: string) => string;
    /** "Price checked {relative time}" — from the listing's real `last_seen_at`, never fabricated. */
    freshnessLabel: (timeAgo: string) => string;
    relatedProductsHeading: string;
  };

  categoryPage: {
    titleSuffix: string;
    metaTitleSuffix: string;
    metaDescription: (categoryName: string, siteName: string) => string;
    emptyDeals: string;
    /** Internal-linking cross-navigation to other category pages (SEO/organic-discovery readiness task, section 6/9). */
    relatedCategoriesHeading: string;
  };

  marketplacePage: {
    titleSuffix: string;
    description: (marketplaceLabel: string, siteName: string) => string;
    metaTitleSuffix: string;
    metaDescription: (marketplaceLabel: string, siteName: string) => string;
    emptyDeals: (marketplaceLabel: string) => string;
  };

  priceAlert: {
    triggerButton: string;
    modalHeading: string;
    /**
     * Contains a literal "{siteName}" token, substituted client-side (see
     * PriceAlertTrigger.tsx) — a plain string, not a function: this whole
     * `priceAlert` slice is passed as a prop into a "use client" component,
     * and a function value cannot cross that Server->Client boundary
     * ("Functions cannot be passed directly to Client Components"). A
     * token-templated string keeps each locale's own word order (the token
     * sits wherever that language puts it) while staying serializable data.
     */
    modalDescription: string;
    emailLabel: string;
    emailPlaceholder: string;
    alertTypeLabel: string;
    alertTypeTargetPrice: string;
    alertTypeAnyDrop: string;
    alertTypeAllTimeLow: string;
    targetPriceLabel: string;
    targetPricePlaceholder: string;
    /** Contains literal "{currentPrice}"/"{targetPrice}" tokens — see modalDescription's doc on why this is a template string, not a function. */
    targetPriceAlreadyMet: string;
    submitButton: string;
    submitPending: string;
    cancelButton: string;
    successHeading: string;
    successBody: string;
    notInstantNote: string;
    errorInvalidEmail: string;
    errorInvalidTargetPrice: string;
    errorGeneric: string;
    /** Shown on GET, when the token is still valid — a real "Confirm" press is still required (see src/app/(public)/alerts/confirm). */
    confirmPromptHeading: string;
    confirmPromptBody: string;
    confirmSubmitButton: string;
    confirmSubmitPending: string;
    confirmSuccessHeading: string;
    /** Contains a literal "{siteName}" token — see modalDescription's doc; ConfirmAlertForm.tsx is also a "use client" component. */
    confirmSuccessBody: string;
    confirmInvalidHeading: string;
    confirmInvalidBody: string;
    unsubscribeSuccessHeading: string;
    unsubscribeSuccessBody: string;
    unsubscribeInvalidHeading: string;
    unsubscribeInvalidBody: string;
    deliveryUnavailableHeading: string;
    deliveryUnavailableBody: string;
    backToProductCta: string;
    backHomeCta: string;
  };

  /** /about — footer "About Us" link. */
  about: StaticContentPageCopy;
  /** /contact — footer "Contact Us" link. No support inbox exists yet, so this stays purely informational (see the copy itself). */
  contact: StaticContentPageCopy;
  /** /terms — footer "Terms of Use" link. */
  terms: StaticContentPageCopy;
  /** /privacy — footer "Privacy Policy" link. */
  privacy: StaticContentPageCopy;
  /** /affiliate-disclosure — footer "Affiliate Disclosure" link. */
  affiliateDisclosure: StaticContentPageCopy;
  /** /how-it-works — navbar "How It Works" link (cleanup task section 2: its own page, not a homepage anchor). Distinct from `home.howItWorks*` (the homepage's own shorter 3-step teaser section, which stays as-is). */
  howItWorksPage: StaticContentPageCopy;
}
