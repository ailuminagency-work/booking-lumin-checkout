import { StrictMode, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDrawerFocus } from "./useDrawerFocus";

afterEach(cleanup);

function Panel({ onClose, swallowEscape = false }: { onClose: () => void; swallowEscape?: boolean }) {
  const ref = useDrawerFocus(onClose);
  return (
    <aside role="dialog" aria-label="Panel" tabIndex={-1} ref={ref}>
      <input
        aria-label="Note"
        onKeyDown={(event) => {
          if (swallowEscape && event.key === "Escape") event.preventDefault();
        }}
      />
      <button type="button" onClick={onClose}>
        Close panel
      </button>
    </aside>
  );
}

function Page({ onClose, swallowEscape }: { onClose?: () => void; swallowEscape?: boolean }) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState(true);
  return (
    <main tabIndex={-1}>
      <input type="search" aria-label="Search" />
      {/* Stands in for a filter that takes the opened row out of the list. */}
      <button type="button" onClick={() => setListed(false)}>
        Filter the row out
      </button>
      {listed ? (
        <button type="button" onClick={() => setOpen(true)}>
          Open panel
        </button>
      ) : null}
      {open ? (
        <Panel
          swallowEscape={swallowEscape}
          onClose={() => {
            onClose?.();
            setOpen(false);
          }}
        />
      ) : null}
    </main>
  );
}

function openPanel() {
  const opener = screen.getByRole("button", { name: "Open panel" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

const panel = () => screen.queryByRole("dialog", { name: "Panel" });

describe("useDrawerFocus", () => {
  it("moves focus into the drawer when it opens", () => {
    render(<Page />);
    openPanel();
    expect(panel()).toHaveFocus();
  });

  it("closes on Escape pressed inside the drawer and returns focus to the opener", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    const opener = openPanel();

    const inside = screen.getByRole("button", { name: "Close panel" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("ignores Escape pressed in a form control outside the drawer", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    openPanel();

    const search = screen.getByRole("searchbox", { name: "Search" });
    search.focus();
    fireEvent.keyDown(search, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it("ignores Escape pressed on another button outside the drawer", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    const opener = openPanel();

    opener.focus();
    fireEvent.keyDown(opener, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
  });

  it("closes on Escape when focus is on the page itself rather than on a control", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    openPanel();

    const main = screen.getByRole("main");
    main.focus();
    fireEvent.keyDown(main, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    // Focus was on the page, not lost, so it stays where the person put it.
    expect(main).toHaveFocus();
  });

  it("leaves an Escape alone that a control inside the drawer has already handled", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} swallowEscape />);
    openPanel();

    const note = screen.getByRole("textbox", { name: "Note" });
    note.focus();
    fireEvent.keyDown(note, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
  });

  it("ignores other keys", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    openPanel();

    fireEvent.keyDown(screen.getByRole("button", { name: "Close panel" }), { key: "Enter" });

    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
  });

  it("does not take focus back when the person has already moved it elsewhere", () => {
    render(<Page />);
    openPanel();

    const search = screen.getByRole("searchbox", { name: "Search" });
    search.focus();
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));

    expect(panel()).toBeNull();
    expect(search).toHaveFocus();
  });

  it("gives focus to the page's main region when the opener no longer exists", () => {
    render(<Page />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Filter the row out" }));
    expect(screen.queryByRole("button", { name: "Open panel" })).toBeNull();

    const inside = screen.getByRole("button", { name: "Close panel" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "Escape" });

    expect(panel()).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("stops listening once the drawer is closed", () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("remembers the opener when React runs the effect twice in strict mode", () => {
    render(
      <StrictMode>
        <Page />
      </StrictMode>,
    );
    const opener = openPanel();
    expect(panel()).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("button", { name: "Close panel" }), { key: "Escape" });

    expect(panel()).toBeNull();
    expect(opener).toHaveFocus();
  });
});
