import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App, { ErrorBoundary } from "./App";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function openCommandCenter() {
  render(<MemoryRouter><App /></MemoryRouter>);
}

describe("Command Center runtime truth", () => {
  it("does not infer a public demo from missing environment settings", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "");
    vi.stubEnv("VITE_RUNTIME_MODE", "");

    openCommandCenter();

    expect(screen.getByRole("alert")).toHaveTextContent("Command Center unavailable");
    expect(screen.queryByText(/Active businesses/i)).not.toBeInTheDocument();
  });

  it("withholds sample platform totals when staging is configured for mock mode", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "staging");
    vi.stubEnv("VITE_RUNTIME_MODE", "mock");

    openCommandCenter();

    expect(screen.getByRole("alert")).toHaveTextContent("Command Center unavailable");
    expect(screen.queryByText(/Active businesses/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/PLATFORM_ADMIN/i)).not.toBeInTheDocument();
  });

  it("withholds sample totals when hosted configuration is invalid", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "staging");
    vi.stubEnv("VITE_RUNTIME_MODE", "demo");

    openCommandCenter();

    expect(screen.getByRole("alert")).toHaveTextContent("Command Center unavailable");
    expect(screen.queryByText(/Active businesses/i)).not.toBeInTheDocument();
  });

  it("shows only the sign-in gate before any connected aggregate request", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "staging");
    vi.stubEnv("VITE_RUNTIME_MODE", "supabase");
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    const requests = vi.spyOn(globalThis, "fetch");

    openCommandCenter();

    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByText(/Active businesses/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/DEMO · SAMPLE DATA/i)).not.toBeInTheDocument();
    expect(requests).not.toHaveBeenCalled();
    requests.mockRestore();
  });

  it("labels intentionally enabled demo aggregates as sample data", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "demo");
    vi.stubEnv("VITE_RUNTIME_MODE", "demo");

    openCommandCenter();

    expect(screen.getByRole("status")).toHaveTextContent("SAMPLE DATA");
    expect(screen.getByRole("status")).toHaveTextContent("not connected");
  });
});

it("logs only a fixed diagnostic code, never thrown private values or component stacks", () => {
  const log=vi.spyOn(console,"error").mockImplementation(()=>{});
  const boundary=new ErrorBoundary({children:null});
  (boundary.componentDidCatch as (...args:unknown[])=>void)(new Error("private-token"),{componentStack:"private-customer"});
  expect(log.mock.calls).toEqual([["COMMAND_CENTER_RENDER_ERROR"]]);
});
