import { useState } from "react";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import { portalMediaLibrary } from "../data/media";
import { KitCard, KitIcon, KitPill } from "./platform/kit";
import "./platform/owner-pages.css";

export function MediaLibraryPage() {
  const { ctx } = usePortal();
  return <MediaRegister key={ctx.tenantId} tenantId={ctx.tenantId} />;
}

function MediaRegister({ tenantId }: { tenantId: string }) {
  const [search, setSearch] = useState("");
  const assets = portalMediaLibrary.filter(({ asset }) => asset.tenantId === tenantId);
  const query = search.trim().toLowerCase();
  const visible = assets.filter(({ label, asset }) => [label, asset.mimeType, asset.altText].some(value => value?.toLowerCase().includes(query)));

  return (
    <div className="owp">
      <PageHeader title="Media library" subtitle="Review your workspace’s service images and brand assets." />
      <p className="owp-scope" role="note">
        Local demo · Only sample asset metadata is available. Uploads, file URLs and usage links are not available yet.
      </p>
      <KitCard icon="media" title="Assets" description="Browse the sample records and review planned image sizes and available metadata." actions={<KitPill>Demo metadata</KitPill>}>
        {assets.length > 0 && <fieldset className="owp-filters"><legend>Find assets</legend>
          <label>Search media<input type="search" value={search} placeholder="Name, file type or alt text" onChange={e => setSearch(e.target.value)} /></label>
        </fieldset>}
        <p className="owp-results" role="status">{visible.length} of {assets.length} asset records</p>
        {visible.length === 0 ? <div className="owp-empty">
          <strong>{assets.length ? "No matching assets" : "No assets in this workspace"}</strong>
          <p>{assets.length ? "Try another name, file type or alt text." : "No sample metadata is available for the selected workspace."}</p>
        </div> : <div className="owp-media-grid">
          {visible.map(({ asset, label, variantCount }) => (
            <article className="owp-asset" key={asset.id} data-testid={`asset-${asset.id}`}>
              <div className="owp-asset-top">
                <span className="owp-asset-icon" aria-hidden="true"><KitIcon name="image" size={20} /></span>
                <span><strong>{label}</strong><small>{asset.mimeType} · {asset.width}×{asset.height}px</small></span>
              </div>
              <details className="owp-details">
                <summary aria-label={`View metadata for ${label}`}>View metadata</summary>
                <dl>
                  <dt>Alt text</dt><dd>{asset.altText || "Not recorded"}</dd>
                  <dt>File size</dt><dd>Not recorded</dd>
                  <dt>Usage</dt><dd>Not recorded</dd>
                  <dt>Responsive variants</dt><dd data-testid={`variants-${asset.id}`}>{variantCount} planned</dd>
                </dl>
                <p className="owp-note">Replacing or deleting this asset and copying its file URL are not available yet. Only recorded details are shown.</p>
              </details>
            </article>
          ))}
        </div>}
      </KitCard>
    </div>
  );
}
