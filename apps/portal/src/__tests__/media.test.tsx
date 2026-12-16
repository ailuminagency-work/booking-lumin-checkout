import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { MediaLibraryPage } from "../pages/MediaLibrary";
import { portalMediaLibrary, portalMediaStorage } from "../data/media";
import { createStore, DEMO_TENANT_ID, demoContext } from "../data/mockTenant";

afterEach(cleanup);

function renderMedia(tenantId = DEMO_TENANT_ID) {
  render(<PortalProvider ctx={{ ...demoContext, tenantId }}><MediaLibraryPage /></PortalProvider>);
}

describe("Media Library view", () => {
  it("seeds tenant-scoped metadata and variant plans into mock storage", () => {
    expect(portalMediaLibrary.length).toBeGreaterThan(0);
    for (const entry of portalMediaLibrary) {
      expect(portalMediaStorage.has(DEMO_TENANT_ID, entry.asset.storageKey)).toBe(true);
      expect(entry.variantCount).toBeGreaterThan(0);
    }
  });

  it("filters metadata and binds each metadata disclosure to its own asset", () => {
    renderMedia();
    const first = portalMediaLibrary[0]!;
    fireEvent.change(screen.getByRole("searchbox", { name: "Search media" }), { target: { value: first.label } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    const article = within(screen.getByTestId(`asset-${first.asset.id}`));
    const manage = article.getByLabelText(`View metadata for ${first.label}`);
    fireEvent.click(manage);
    expect(manage.closest("details")).toHaveAttribute("open");
    expect(article.getByTestId(`variants-${first.asset.id}`)).toHaveTextContent(`${first.variantCount} planned`);
    expect(screen.queryByText(first.publicUrl)).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing matches this" } });
    expect(screen.getByText("No matching assets")).toBeInTheDocument();
  });

  it("does not expose demo assets in another workspace or show unsupported writes", () => {
    const other = createStore().tenants.find(tenant => tenant.id !== DEMO_TENANT_ID)!;
    renderMedia(other.id);
    expect(screen.getByText("No assets in this workspace")).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByText(/^(upload|replace|delete|copy url)$/i)).toBeNull();
  });
});
