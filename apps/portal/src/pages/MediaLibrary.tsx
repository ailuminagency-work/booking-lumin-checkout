import { useState } from "react";
import { Link } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { portalMediaLibrary } from "../data/media";
import { DEMO_TENANT_ID } from "../data/mockTenant";
import { listServices, serviceImage, setServiceImage } from "../data/api";
import { syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { demoServiceImageSaved, saveDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { MediaAssets, MediaError, safeImage, type Asset, type AssetChange } from "./MediaAssets";

const key = (tenantId: string) => "lumin.demo.media.v1:" + tenantId;
function library(tenantId: string): Asset[] | null {
  try {
    const raw = localStorage.getItem(key(tenantId));
    if (!raw) return portalMediaLibrary.filter(row => row.asset.tenantId === tenantId).map(({asset, label, variantCount}) => ({
      id: asset.id, label, altText: asset.altText ?? null, mimeType: asset.mimeType, sample: true,
      width: asset.width, height: asset.height, variantCount,
    }));
    const saved = JSON.parse(raw);
    if (saved.tenantId !== tenantId || !Array.isArray(saved.assets)) return null;
    const ids = new Set<string>();
    for (const asset of saved.assets) {
      if (typeof asset.id !== "string" || ids.has(asset.id) || typeof asset.label !== "string" ||
          typeof asset.altText !== "string" || typeof asset.mimeType !== "string") return null;
      ids.add(asset.id);
      if (asset.sample) {
        if (asset.src || !portalMediaLibrary.some(row => row.asset.tenantId === tenantId && row.asset.id === asset.id)) return null;
      } else {
        const prefix = "data:" + asset.mimeType + ";base64,";
        if (!asset.src.startsWith(prefix) || !safeImage(asset.mimeType, asset.src.slice(prefix.length))) return null;
      }
    }
    return saved.assets;
  } catch { return null; }
}

export function MediaLibraryPage() {
  const { ctx } = usePortal();
  return <MediaRegister key={ctx.tenantId} />;
}

function MediaRegister() {
  const { ctx, store } = usePortal();
  const { tenantId } = ctx;
  const [assets, setAssets] = useState(() => library(tenantId));
  const services = listServices(ctx, store);
  async function change(request: AssetChange) {
    if (!assets || JSON.stringify(library(tenantId)) !== JSON.stringify(assets)) {
      throw new MediaError("This library changed. Reload the library and try again.");
    }
    if (request.action === "cover") {
      const {asset, service} = request;
      if (!asset.src || tenantId !== DEMO_TENANT_ID || !services.some(s => s.id === service.id)) {
        throw new MediaError("Choose a service and an image in this workspace.");
      }
      const previous = serviceImage(ctx, service.id, store);
      setServiceImage(ctx, service.id, asset.src, store);
      saveDemoPortalServices(store);
      if (!demoServiceImageSaved(service.id, asset.src)) {
        setServiceImage(ctx, service.id, previous ?? "", store);
        throw new MediaError("Could not save this cover. Check browser storage or use a smaller file.");
      }
      syncEmbedCatalogFromStore(ctx, store);
      return "Cover saved for " + service.name + " in this browser.";
    }
    let next: Asset[];
    if (request.action === "delete") {
      next = assets.filter(a => a.id !== request.asset.id);
    } else {
      const {file, src} = request;
      const replacement: Asset = {
        id: request.action === "replace" ? request.asset.id : crypto.randomUUID(),
        label: file.name, altText: request.action === "replace" ? file.name : request.altText,
        mimeType: file.type, bytes: file.size, src,
      };
      next = request.action === "upload" ? [replacement, ...assets] : assets.map(a => a.id === replacement.id ? replacement : a);
    }
    try {
      const body = JSON.stringify({tenantId, assets:next});
      localStorage.setItem(key(tenantId), body);
      if (localStorage.getItem(key(tenantId)) !== body) throw Error();
    } catch {
      throw new MediaError("Could not save the library. Check browser storage or use a smaller image.");
    }
    setAssets(next);
    return request.action === "delete" ? "Asset removed from this browser." : "Image saved in this browser.";
  }

  return <MediaAssets assets={assets ?? []} change={ctx.role === "BUSINESS_OWNER" && assets ? change : undefined}
    services={tenantId === DEMO_TENANT_ID ? services : []}
    scope="Local demo · Images stay in this browser. Use public photos only. Sample records contain metadata only."
    error={assets ? "" : "Could not read this workspace’s library. Check browser storage and reload."}
    reload={() => setAssets(library(tenantId))}
    usage={asset => {
      const matches = services.filter(s => asset.src && serviceImage(ctx, s.id, store) === asset.src);
      return matches.length ? matches.map(s => <div key={s.id}><Link to={"/services/" + s.id}>{s.name}</Link></div>) : "None";
    }}
  />;
}
