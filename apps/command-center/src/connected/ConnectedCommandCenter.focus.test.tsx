import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectedCommandCenter } from "./ConnectedCommandCenter";

/**
 * The team's keyboard-focus tests from 932ec90 (origin/fix/command-hosted-controls),
 * adapted to the aggregate explorer markup. They drive the real runtime client
 * through a stubbed fetch, exactly as the original tests did.
 */

const user = "11111111-1111-4111-8111-111111111111";
const config = { url: "https://staging.example.test", publishableKey: "sb_publishable_fixture", tenantId: "", allowMembershipDiscovery: true };

function enterCredentials(password = "synthetic-test-password") {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "platform-admin@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("returns keyboard focus to the cleared password after rejected credentials", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "invalid_credentials" }, { status: 400 })));
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to sign in");
  expect(screen.getByLabelText("Password")).toHaveFocus();
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(screen.getByLabelText("Email")).toHaveValue("platform-admin@example.test");
});

it("returns keyboard focus to Email when the fresh admin check no longer confirms the role", async () => {
  let admin = true;
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/auth/v1/token") return Response.json({ access_token: "synthetic-session" });
    if (path === "/auth/v1/user") return Response.json({ id: user });
    if (path === "/rest/v1/platform_admins") return Response.json(admin ? [{ user_id: user }] : []);
    if (path.startsWith("/rest/v1/platform_")) return Response.json([]);
    throw new Error("Unexpected request in Command Center test");
  }));
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });

  admin = false;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
  expect(screen.getByLabelText("Email")).toHaveFocus();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
});
