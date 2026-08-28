import { describe, expect, it } from "vitest";

import { isPriceAlertDeliveryConfigured } from "./delivery-config";

describe("isPriceAlertDeliveryConfigured", () => {
  it("is false when the provider API key is absent", () => {
    expect(isPriceAlertDeliveryConfigured({})).toBe(false);
  });

  it("is false when the provider API key is an empty string", () => {
    expect(isPriceAlertDeliveryConfigured({ PRICE_ALERT_EMAIL_PROVIDER_API_KEY: "" })).toBe(false);
  });

  it("is false when the provider API key is only whitespace", () => {
    expect(isPriceAlertDeliveryConfigured({ PRICE_ALERT_EMAIL_PROVIDER_API_KEY: "   " })).toBe(false);
  });

  it("is true when a non-empty provider API key is present", () => {
    expect(isPriceAlertDeliveryConfigured({ PRICE_ALERT_EMAIL_PROVIDER_API_KEY: "re_123abc" })).toBe(true);
  });

  it("does not depend on NODE_ENV at all", () => {
    expect(isPriceAlertDeliveryConfigured({ NODE_ENV: "production" })).toBe(false);
    expect(
      isPriceAlertDeliveryConfigured({ NODE_ENV: "development", PRICE_ALERT_EMAIL_PROVIDER_API_KEY: "key" })
    ).toBe(true);
  });
});
