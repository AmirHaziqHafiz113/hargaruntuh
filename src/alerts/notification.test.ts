import { describe, expect, it, vi } from "vitest";

import { buildConfirmationNotification, buildTriggerNotification, DevNotificationSender } from "./notification";

describe("buildTriggerNotification — Cheapskit URL, never a marketplace/affiliate URL", () => {
  it("body contains an absolute cheapskit.com product URL, never a marketplace domain", () => {
    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: 'Samsung 27" Gaming Monitor',
      productSlug: "samsung-27-gaming-monitor",
      currentPrice: 599,
      targetPrice: 600,
      eventType: "target_price",
      unsubscribeToken: "raw-unsub-token",
    });

    expect(message.body).toContain("https://cheapskit.com/products/samsung-27-gaming-monitor");
    expect(message.body).not.toMatch(/shopee\.com|lazada\.com|tiktok\.com/i);
  });

  it("body contains a cheapskit.com unsubscribe URL carrying the raw token", () => {
    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: "Product",
      productSlug: "product",
      currentPrice: 100,
      targetPrice: null,
      eventType: "any_price_drop",
      unsubscribeToken: "raw-unsub-token",
    });

    expect(message.body).toContain("https://cheapskit.com/alerts/unsubscribe?token=raw-unsub-token");
  });

  it("sets the subject to include the product name", () => {
    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: "Cool Gadget",
      productSlug: "cool-gadget",
      currentPrice: 100,
      targetPrice: null,
      eventType: "any_price_drop",
      unsubscribeToken: "tok",
    });

    expect(message.subject).toBe("Price alert: Cool Gadget");
  });
});

describe("buildTriggerNotification — MYR price display", () => {
  it("formats prices using the site's canonical RM formatter", () => {
    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: "Product",
      productSlug: "product",
      currentPrice: 599,
      targetPrice: 600,
      eventType: "target_price",
      unsubscribeToken: "tok",
    });

    expect(message.body).toContain("RM 599.00");
    expect(message.body).toContain("RM 600.00");
  });

  it("omits the target-price line for a non-target-price event", () => {
    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: "Product",
      productSlug: "product",
      currentPrice: 599,
      targetPrice: null,
      eventType: "any_price_drop",
      unsubscribeToken: "tok",
    });

    expect(message.body).not.toContain("Your alert target was");
  });
});

describe("buildConfirmationNotification", () => {
  it("body contains an absolute cheapskit.com confirmation URL carrying the raw token", () => {
    const message = buildConfirmationNotification({
      toEmail: "foo@example.com",
      productName: "Product",
      confirmationToken: "raw-confirm-token",
    });

    expect(message.body).toContain("https://cheapskit.com/alerts/confirm?token=raw-confirm-token");
    expect(message.subject).toContain("Product");
  });
});

describe("DevNotificationSender — no external network call, ever", () => {
  it("records the message instead of sending it anywhere", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const sender = new DevNotificationSender();

    const message = buildTriggerNotification({
      toEmail: "foo@example.com",
      productName: "Product",
      productSlug: "product",
      currentPrice: 100,
      targetPrice: null,
      eventType: "any_price_drop",
      unsubscribeToken: "tok",
    });

    const result = await sender.send(message);

    expect(result.status).toBe("sent");
    expect(sender.sent).toEqual([message]);
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});
