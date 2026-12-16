import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { portalMediaLibrary } from "../data/media";
import { demoContext } from "../data/mockTenant";
import { MediaLibraryPage } from "./MediaLibrary";

afterEach(cleanup);

describe("Demo media library", () => {
  it("says uploads and file URLs are not available, without implying a storage connection would add them", () => {
    render(<PortalProvider ctx={demoContext}><MediaLibraryPage /></PortalProvider>);
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Uploads, file URLs and usage links are not available yet.");
    expect(note.textContent).not.toMatch(/connected storage/i);
  });

  it("says inside each metadata disclosure that the asset cannot be changed here, and offers no control", () => {
    render(<PortalProvider ctx={demoContext}><MediaLibraryPage /></PortalProvider>);
    const first = portalMediaLibrary[0]!;
    const article = screen.getByTestId(`asset-${first.asset.id}`);
    const manage = within(article).getByLabelText(`View metadata for ${first.label}`);
    fireEvent.click(manage);
    const panel = manage.closest("details")!;
    expect(panel).toHaveTextContent("Replacing or deleting this asset and copying its file URL are not available yet.");
    expect(panel.querySelectorAll("button, input, select, textarea, a")).toHaveLength(0);
  });
});
