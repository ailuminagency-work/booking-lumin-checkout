import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// RTL only auto-cleans when the runner exposes a global afterEach;
// vitest without `globals: true` does not, so register it explicitly.
afterEach(() => {
  cleanup();
  localStorage.removeItem("lumin.demo.embed-catalog.v1");
  localStorage.removeItem("lumin.demo.embed-bookings.v1");
  localStorage.removeItem("lumin.demo.embed-latest.v1");
  document.cookie = "booking-lumin-demo-embed-meta=; Path=/; Max-Age=0";
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  for (let index = 0; index < 40; index += 1) {
    document.cookie = `booking-lumin-demo-embed-${index}=; Path=/; Max-Age=0`;
  }
});
