/**
 * Brand identity only. Navigation labels/footer copy are no longer defined
 * here — they are locale-dependent now (see src/i18n/messages/*), built
 * directly in SiteHeader/SiteFooter from the current request's dictionary
 * instead of a single static, unlocalized array.
 */
export const siteConfig = {
  name: "Cheapskit",
  tagline: "Never pay full price again",
  description: "Find deals, price drops and promotions from online stores — all in one place.",
} as const;
