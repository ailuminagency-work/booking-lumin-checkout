import { MOBILE_OPTIMIZATION_NOTE } from "@lumin/media";
import { PortalIcon } from "../components/icons";
import { PageHeader } from "../components/ui";
import { LxPill } from "./platform/shared";
import { portalMediaLibrary } from "../data/media";
import "./platform/owner-pages.css";

/**
 * Owner 27 — Media library. Business-owned service images and brand assets.
 * Honest state: assets come from the in-memory mock storage provider only.
 * Uploads, replacement and deletion need a connected storage service, so no
 * write control is offered. Usage links (service cover, brand logo, …) are not
 * recorded for these assets, and the mock provider stores no image data, so no
 * thumbnails are rendered.
 */
export function MediaLibraryPage() {
  return (
    <div className="owp">
      <PageHeader
        title="Media Library"
        subtitle="Tenant images and their responsive variant plan (mock storage, no processing)."
      />
      <p className="muted">{MOBILE_OPTIMIZATION_NOTE}</p>
      <p className="owp-scope" role="note">
        Local demo · mock in-memory storage. Upload, replace and delete are not offered: no connected storage
        service exists, and assets are not tagged with a usage (service cover, brand logo, gallery image…), so
        usage links are not recorded.
      </p>

      <section aria-labelledby="media-assets-heading">
        <header className="owp-panel-head">
          <span className="owp-icon"><PortalIcon name="media" size={19} /></span>
          <div>
            <h2 id="media-assets-heading">Assets</h2>
            <p>{portalMediaLibrary.length} stored asset records with metadata</p>
          </div>
          <LxPill tone="grey">Mock storage</LxPill>
        </header>
        <div className="owp-media-grid">
          {portalMediaLibrary.map(entry => (
            <article className="owp-asset" key={entry.asset.id} data-testid={`asset-${entry.asset.id}`}>
              <div className="owp-asset-top">
                <span className="owp-asset-icon" aria-hidden="true"><PortalIcon name="image" size={20} /></span>
                <span>
                  <strong>{entry.label}</strong>
                  <small>{entry.asset.mimeType} · {entry.asset.width}×{entry.asset.height}px</small>
                </span>
                <LxPill tone="grey">Stored</LxPill>
              </div>
              <dl>
                <div><dt>Type</dt><dd>{entry.asset.kind}</dd></div>
                <div><dt>Size</dt><dd>{entry.asset.width}×{entry.asset.height}px</dd></div>
                <div><dt>Alt text</dt><dd>{entry.asset.altText}</dd></div>
                <div><dt>Responsive variants</dt><dd data-testid={`variants-${entry.asset.id}`}>{entry.variantCount}</dd></div>
                <div><dt>Usage</dt><dd>Not recorded</dd></div>
                <div><dt>Storage key</dt><dd><code>{entry.asset.storageKey}</code></dd></div>
                <div><dt>URL</dt><dd><code>{entry.publicUrl}</code></dd></div>
              </dl>
            </article>
          ))}
        </div>
        <p className="owp-note">
          File sizes, thumbnails and signed URLs are not available from the mock provider. The variant counts come
          from the shared responsive variant plan; no pixels are processed.
        </p>
      </section>
    </div>
  );
}
