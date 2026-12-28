import {useEffect, useRef, useState} from "react";
import {SettingsError, type RuntimeClient} from "@lumin/runtime-client";
import {MediaAssets, MediaError, safeImage, type Asset, type AssetChange} from "../pages/MediaAssets";
import type {PictureLibrary} from "./AssistantDestinations";

type Settings = RuntimeClient["settings"];
type Props = {
  client: Pick<Settings, "media" | "mediaContent" | "saveMedia"> & Partial<Pick<Settings, "inventory">>;
  tenantId: string;
  role?: string;
  inventoryEnabled?: boolean;
};

const messages = {
  invalid: "Choose a PNG, JPEG or WebP image up to 1.5 MB.",
  forbidden: "Only a current business owner can manage media.",
  session: "Your session expired. Sign in again to review media.",
  unsupported: "Connected media is unavailable for this business.",
  dependency: "Media could not be loaded. Try again.",
  unknown: "The media change could not be verified. Reload and check the library.",
  stale: "The media library changed. Reload and try again.",
};

// The runtime client checks the envelope. Validate each record before requesting a private file.
export function validateLibrary(library: Awaited<ReturnType<Settings["saveMedia"]>>, tenantId: string) {
  if (library.tenantId !== tenantId) throw new SettingsError("forbidden");
  const seen = new Set<string>();
  for (const item of library.assets) {
    if (!item || typeof item !== "object") throw new SettingsError("dependency");
    if ("tenantId" in item && item.tenantId !== tenantId) throw new SettingsError("forbidden");
    if (typeof item.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(item.id) || seen.has(item.id)
      || !["image/jpeg", "image/png", "image/webp"].includes(item.mimeType)
      || !Number.isInteger(item.bytes) || item.bytes < 1 || item.bytes > 1_500_000
      || (item.altText !== null && (typeof item.altText !== "string" || !item.altText.length || item.altText.length > 200)))
      throw new SettingsError("dependency");
    seen.add(item.id);
  }
  const linked = new Set<string>();
  if (library.covers !== undefined && !Array.isArray(library.covers)) throw new SettingsError("dependency");
  for (const link of library.covers ?? []) {
    if (!link || typeof link.serviceId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(link.serviceId)
      || !seen.has(link.assetId) || linked.has(link.serviceId)) throw new SettingsError("dependency");
    linked.add(link.serviceId);
  }
}

export async function linkedCovers(client:Partial<Pick<Settings,"media"|"mediaContent">>, tenant:string, ids:string[], current=()=>true) {
  const result = new Map<string,{src:string;alt:string;linked:true;assetId:string}>();
  if (!client.media || !client.mediaContent) return result;
  const library = await client.media(tenant);
  validateLibrary(library, tenant);
  const selected = new Set(ids);
  const links = library.covers?.filter(link => selected.has(link.serviceId)) ?? [];
  for (const asset of library.assets) {
    const matches = links.filter(link => link.assetId === asset.id);
    if (!matches.length) continue;
    if (!current()) break;
    try {
      const file = await client.mediaContent(tenant, asset.id);
      if (file.tenantId !== tenant || file.assetId !== asset.id) throw new SettingsError("forbidden");
      if (file.mimeType !== asset.mimeType || !safeImage(file.mimeType, file.contentBase64)
        || atob(file.contentBase64).length !== asset.bytes) continue;
      const src = "data:" + file.mimeType + ";base64," + file.contentBase64;
      for (const match of matches) result.set(match.serviceId, {src,alt:asset.altText ?? "",linked:true,assetId:asset.id});
    } catch (e) {
      if (e instanceof SettingsError && (e.kind === "forbidden" || e.kind === "session")) throw e;
    }
  }
  return result;
}

/** The same library beside the page, for the assistant's cards and composer. Every answer is checked like on the page. */
export function pictureLibrary(client: Pick<Settings, "media" | "mediaContent" | "saveMedia">, tenant: string): PictureLibrary {
  return {
    async open(id) {
      const file = await client.mediaContent(tenant, id);
      if (file.tenantId !== tenant || file.assetId !== id) throw new SettingsError("forbidden");
      if (!safeImage(file.mimeType, file.contentBase64)) throw new SettingsError("dependency");
      return "data:" + file.mimeType + ";base64," + file.contentBase64;
    },
    async add(src, description) {
      let sent = false;
      try {
        const before = await client.media(tenant), [header = "", contentBase64] = src.split(",");
        validateLibrary(before, tenant);
        sent = true;
        const receipt = await client.saveMedia(tenant, {action:"upload", mimeType:header.slice(5, -7), contentBase64, altText:description});
        validateLibrary(receipt, tenant);
        if (receipt.assets.filter(a => a.altText === description && !before.assets.some(old => old.id === a.id)).length !== 1)
          throw new SettingsError("unknown");
      } catch (e) {
        const kind = e instanceof SettingsError ? e.kind : "unknown";
        // Once it has left, a failure says nothing about whether it arrived.
        throw new MediaError(messages[sent && kind === "dependency" ? "unknown" : kind]);
      }
    },
  };
}

export function OwnerMediaPage(props: Props) {
  if (props.role !== "BUSINESS_OWNER") return <p role="alert">{messages.forbidden}</p>;
  return <Library key={props.tenantId} {...props} />;
}

function Library({client, tenantId, inventoryEnabled}: Props) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [services, setServices] = useState<{id:string; name:string; outline:boolean}[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const sequence = useRef(0);

  async function read(seq: number) {
    const library = await client.media(tenantId);
    validateLibrary(library, tenantId);
    const next: Asset[] = [];
    for (const item of library.assets) {
      if (sequence.current !== seq) return [];
      const asset: Asset = {id:item.id, mimeType:item.mimeType, bytes:item.bytes, altText:item.altText,
        coverServices:library.covers?.filter(c => c.assetId === item.id).map(c => c.serviceId),
        label:item.altText ?? "Image " + item.id.slice(0, 8)};
      try {
        const content = await client.mediaContent(tenantId, item.id);
        if (content.tenantId !== tenantId || content.assetId !== item.id) throw new SettingsError("forbidden");
        if (content.mimeType === item.mimeType && safeImage(content.mimeType, content.contentBase64))
          asset.src = "data:" + content.mimeType + ";base64," + content.contentBase64;
      } catch (e) {
        // Keep other records usable when this file is missing. Access changes invalidate the whole view.
        if (e instanceof SettingsError && (e.kind === "session" || e.kind === "forbidden")) throw e;
      }
      next.push(asset);
    }
    return next;
  }

  useEffect(() => {
    const seq = ++sequence.current;
    setLoading(true);
    setError("");
    setAssets([]);
    setServices([]);
    void read(seq).then(next => {
      if (seq === sequence.current) setAssets(next);
    }, e => {
      if (seq === sequence.current) setError(messages[e instanceof SettingsError ? e.kind : "dependency"]);
    }).finally(() => { if (seq === sequence.current) setLoading(false); });
    if (inventoryEnabled && client.inventory) {
      void client.inventory(tenantId).then(data => {
        if (seq === sequence.current && data.tenantId === tenantId) {
          setServices(data.services.map(({id,name,mode}) => ({id,name,outline:mode==="RESERVATION_GROUP"})));
        }
      }, e => {
        // A failed inventory request can reveal a lost session after a successful media read.
        if (seq === sequence.current && e instanceof SettingsError && (e.kind === "session" || e.kind === "forbidden")) {
          sequence.current++;
          setAssets([]);
          setError(messages[e.kind]);
          setLoading(false);
        }
      });
    }
    return () => { sequence.current++; };
  }, [client, tenantId, refresh, inventoryEnabled]);

  async function change(request: AssetChange) {
    const seq = sequence.current;
    if (request.action === "cover") {
      const {asset, service} = request;
      if ((!asset.src && !request.remove) || !services.some(s => s.id === service.id)) throw new MediaError("Choose an available service and image.");
      if (asset.coverServices) {
        const expectedAssetId = assets.find(a => a.coverServices?.includes(service.id))?.id ?? null;
        const assetId = request.remove ? null : asset.id;
        try {
          if (request.remove && expectedAssetId !== asset.id) throw new SettingsError("stale");
          const receipt = await client.saveMedia(tenantId, {action:"setCover", serviceId:service.id, assetId, expectedAssetId});
          if (seq !== sequence.current) throw new SettingsError("unknown");
          validateLibrary(receipt, tenantId);
          const next = await read(seq);
          if (seq !== sequence.current || !receipt.covers || !next.some(a => a.id === asset.id && a.coverServices)
            || (receipt.covers.find(c => c.serviceId === service.id)?.assetId ?? null) !== assetId
            || (next.find(a => a.coverServices?.includes(service.id))?.id ?? null) !== assetId)
            throw new SettingsError("unknown");
          setAssets(next);
          return (request.remove ? "Cover removed from " : "Cover saved for ") + service.name + ".";
        } catch (e) {
          const message = messages[e instanceof SettingsError ? e.kind : "unknown"];
          if (seq === sequence.current) { setAssets([]); setError(message); }
          throw new MediaError(message);
        }
      }
      if (!asset.src || request.remove) throw new MediaError(messages.unsupported);
      try {
        const {preparePhoto, saveServiceCover} = await import("./JourneyAppearanceEditor");
        const bytes = Uint8Array.from(atob(asset.src.split(",")[1]!), char => char.charCodeAt(0));
        const photo = await preparePhoto(new File([bytes], asset.label, {type:asset.mimeType}));
        if (seq !== sequence.current) throw Error();
        await saveServiceCover(tenantId, service.id, {...photo, alt:asset.altText?.slice(0, 100) ?? ""});
        return "Cover saved for " + service.name + " in this browser.";
      } catch {
        throw new MediaError("Could not save the cover. Check browser storage and space in the service gallery.");
      }
    }
    const body = request.action === "delete" ? {action:"delete", assetId:request.asset.id} :
      {action:request.action, mimeType:request.file.type, contentBase64:request.src.split(",")[1],
        ...(request.action === "upload" ? {altText:request.altText} : {assetId:request.asset.id})};
    try {
      const receipt = await client.saveMedia(tenantId, body);
      if (seq !== sequence.current) throw new SettingsError("unknown");
      validateLibrary(receipt, tenantId);
      const next = await read(seq);
      if (seq !== sequence.current) throw new SettingsError("unknown");
      const verified = request.action === "delete"
        ? !next.some(a => a.id === request.asset.id) && !receipt.assets.some(a => a.id === request.asset.id)
        : next.some(a => a.src === request.src && a.bytes === request.file.size &&
          receipt.assets.some(saved => saved.id === a.id) && (request.action === "replace"
            ? a.id === request.asset.id : a.altText === request.altText && !assets.some(old => old.id === a.id)));
      if (!verified) throw new SettingsError("unknown");
      setAssets(next);
      return request.action === "delete" ? "Asset deleted." : "Image saved and verified.";
    } catch (e) {
      if (seq !== sequence.current) throw new MediaError(messages.unknown);
      if (e instanceof SettingsError && e.kind === "invalid") throw new MediaError(messages.invalid);
      const message = messages[e instanceof SettingsError && e.kind !== "dependency" ? e.kind : "unknown"];
      setAssets([]);
      setError(message);
      throw new MediaError(message);
    }
  }
  return <MediaAssets key={refresh + error} assets={assets} services={services} loading={loading} error={error}
    change={!error ? change : undefined} reload={() => setRefresh(v => v + 1)}
    scope="Images belong to this business. Changing a cover does not publish a booking form." />;
}
