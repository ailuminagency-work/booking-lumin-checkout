import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectedRouteLoader } from "../connected/ConnectedRouteLoader";
import { ConnectedSignIn } from "../connected/ConnectedSignIn";
import { PortalStart } from "./PortalStart";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("announces real startup and offers recovery only while pending", () => {
  vi.useFakeTimers();
  const { unmount } = render(<PortalStart label="Checking your sign-in…" />);
  expect(screen.getByRole("status")).toHaveTextContent("Checking your sign-in…");
  expect(screen.queryByRole("button")).toBeNull();
  act(() => vi.advanceTimersByTime(20_000));
  expect(screen.getByRole("button", { name: "Reload portal" })).toBeEnabled();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not restart authentication or leave its indicator active when login stalls or fails", () => {
  vi.useFakeTimers();
  const props = {
    email: "", password: "", error: "", staging: false,
    onEmailChange: vi.fn(), onPasswordChange: vi.fn(), onEmailSignIn: vi.fn(), onGoogleSignIn: vi.fn(),
  };
  const { container, rerender } = render(<ConnectedSignIn {...props} busy />);
  expect(container.querySelector(".lumin-mark.is-loading")).toBeTruthy();
  act(() => vi.advanceTimersByTime(20_000));
  expect(screen.getByRole("button", { name: "Reload portal" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  expect(container.querySelector(".lumin-mark.is-loading")).toBeNull();
  rerender(<ConnectedSignIn {...props} busy={false} error="Session expired" />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("Session expired");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(props.onEmailSignIn).not.toHaveBeenCalled();
  expect(props.onGoogleSignIn).not.toHaveBeenCalled();
});

it("ignores a late route module once the reload guard has taken over", async () => {
  vi.useFakeTimers();
  let finish!: (component: () => JSX.Element) => void;
  const load = () => new Promise<() => JSX.Element>(resolve => { finish = resolve; });
  const reload = vi.fn();
  render(<ConnectedRouteLoader title="Services" pageProps={{}} load={load} reloadPage={reload} />);
  await act(async () => vi.advanceTimersByTimeAsync(20_000));
  expect(screen.getByRole("alert")).toHaveTextContent("could not be opened");
  expect(reload).not.toHaveBeenCalled();
  await act(async () => finish(() => <p>Late route</p>));
  expect(screen.queryByText("Late route")).toBeNull();
  expect(screen.getByRole("button", { name: "Reload portal" })).toBeEnabled();
});
