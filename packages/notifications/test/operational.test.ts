import { describe, expect, it } from "vitest";
import {
  buildVariables, dueReminders, planNotifications, providerTemplateFor, sendNotifications,
} from "../src";
import { NOW, baseConfig, bookingContext, flakyProvider } from "./fixtures";

describe("booking communication boundaries", () => {
  it("never renders, plans or schedules messages with another business's rules", () => {
    const config = baseConfig({ tenantId: "22222222-2222-2222-2222-222222222222" });
    const ctx = bookingContext();
    expect(() => buildVariables(ctx, config, "en-US")).toThrow("NOTIFICATION_TENANT_MISMATCH");
    expect(planNotifications("booking.confirmed", ctx, config, NOW)).toEqual([]);
    expect(dueReminders(ctx, config, "2026-03-19T15:00:00Z", 60)).toEqual([]);
  });

  it("does not announce a stale confirmation, cancellation, or refund", () => {
    const cancelled = bookingContext({ state: "cancelled" });
    expect(planNotifications("booking.confirmed", cancelled, baseConfig(), NOW)).toEqual([]);
    expect(planNotifications("booking.cancelled", bookingContext(), baseConfig(), NOW)).toEqual([]);
    expect(planNotifications("booking.refunded", cancelled, baseConfig(), NOW)).toEqual([]);
    expect(planNotifications("booking.cancelled", cancelled, baseConfig(), NOW)[0]?.providerTemplate)
      .toBe("booking_cancelled");
  });

  it("does not substitute a confirmation or cancellation template for unsupported events", () => {
    for (const event of ["payment.succeeded", "payment.failed", "booking.pending_payment", "booking.failed", "integration.delivery_failed"] as const) {
      const config = baseConfig({
        events: [{ event, channels: ["email"] }],
        templates: [{ trigger: event, locale: "en-US", channel: "email", body: "Update" }],
      });
      const state = event === "booking.failed" ? "failed" : "pending_payment";
      expect(providerTemplateFor(event)).toBeUndefined();
      expect(planNotifications(event, bookingContext({ state }), config, NOW)).toEqual([]);
    }
  });

  it("rejects invalid reminder windows and avoids duplicate reminder plans", () => {
    const rule = baseConfig().reminders[0]!;
    const config = baseConfig({ reminders: [rule, rule, { ...rule, id: "bad", offsetMinutes: NaN }] });
    const when = "2026-03-19T15:00:00Z";
    for (const window of [NaN, Infinity, -1]) {
      expect(dueReminders(bookingContext(), config, when, window)).toEqual([]);
    }
    expect(dueReminders(bookingContext(), config, when, 0)).toHaveLength(1);
  });

  it("attempts each key once even on a lost response and never logs recipient data in errors", async () => {
    const messages = planNotifications("booking.confirmed", bookingContext(), baseConfig(), NOW);
    const accepted = new Set<string>();
    let attempts = 0;
    const result = await sendNotifications({
      providerName: "test",
      async send(input) {
        attempts++;
        if (input.channel === "email") throw new Error("lost response for " + input.to);
        return { messageId: " " };
      },
    }, [...messages, ...messages], accepted);
    expect(attempts).toBe(2);
    expect(accepted.size).toBe(0);
    expect(result.sent).toEqual([]);
    expect(result.skipped).toEqual(messages);
    expect(result.failed.map(item => item.error)).toEqual([
      "PROVIDER_OUTCOME_UNKNOWN", "MISSING_PROVIDER_ACKNOWLEDGEMENT",
    ]);
    const success = await sendNotifications(flakyProvider(), messages, accepted);
    expect(success.sent.map(item => item.messageId)).toEqual(["msg_1", "msg_2"]);
    expect(accepted.size).toBe(2);
  });
});
