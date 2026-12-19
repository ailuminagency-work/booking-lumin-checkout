import { afterEach, describe, expect, it } from "vitest";
import { publishDemoDailyLimit, readDemoDailyShare } from "./dailyAvailabilityShare";

afterEach(() => {
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
});

describe("demo daily availability share", () => {
  it("publishes the car detailing count under the names checkout can match", () => {
    publishDemoDailyLimit("Premium Detail Package", 1);
    const share = readDemoDailyShare();
    expect(share.limits["Premium Detail Package"]).toBe(1);
    expect(share.limits["Car Detailing"]).toBe(1);
    expect(share.limits["car-detailing"]).toBe(1);
  });

  it("clears the published count and keeps checkout booked tallies", () => {
    document.cookie = `booking-lumin-demo-daily-availability=${encodeURIComponent(
      JSON.stringify({ limits: { "car-detailing": 1 }, booked: { "svc:2030-02-04": 1 } }),
    )}; Path=/`;
    publishDemoDailyLimit("Premium Detail Package", null);
    const share = readDemoDailyShare();
    expect(share.limits["car-detailing"]).toBeUndefined();
    expect(share.booked["svc:2030-02-04"]).toBe(1);
  });
});
