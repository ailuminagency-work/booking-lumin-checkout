import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalIcon } from "./icons";

afterEach(cleanup);

/** The shapes drawn inside the icon's svg. */
function drawing(name: string) {
  const svg = render(<PortalIcon name={name} />).container.querySelector("svg");
  if (!svg) throw new Error(`No svg rendered for icon "${name}"`);
  return svg.innerHTML;
}

describe("PortalIcon", () => {
  it("draws its own users icon instead of the fallback grid", () => {
    const users = drawing("users");

    expect(users).not.toBe("");
    expect(users).not.toBe(drawing("dashboard"));
    // A group of people, and not a copy of the people icons the navigation already uses.
    expect(users.match(/<circle/g)).toHaveLength(3);
    expect(users).not.toBe(drawing("customers"));
    expect(users).not.toBe(drawing("workforce"));
  });

  it("still handles an unknown icon name by drawing the fallback grid", () => {
    const fallback = drawing("dashboard");

    expect(fallback).toContain("<rect");
    expect(drawing("no-such-icon")).toBe(fallback);
    expect(drawing("")).toBe(fallback);
  });

  it("draws the users icon as a decorative svg in the shared stroke style", () => {
    const svg = render(<PortalIcon name="users" size={16} />).container.querySelector("svg");

    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
    expect(svg).toHaveAttribute("width", "16");
    expect(svg).toHaveAttribute("stroke", "currentColor");
    expect(svg).toHaveAttribute("fill", "none");
  });
});
