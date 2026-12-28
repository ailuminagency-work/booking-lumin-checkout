import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "../components/ui";
import { useChosen } from "../connected/assistant-place";
import { KitCard, KitIcon } from "./platform/kit";
import "./platform/owner-pages.css";
import "./asset-register.css";

export type Asset = {
  coverServices?: string[];
  id: string;
  label: string;
  altText: string | null;
  mimeType: string;
  bytes?: number;
  width?: number;
  height?: number;
  variantCount?: number;
  src?: string;
  sample?: boolean;
};
type Service = {id: string; name: string; outline?: boolean};
export type AssetChange =
  | { action: "upload"; file: File; src: string; altText: string }
  | { action: "replace"; file: File; src: string; asset: Asset }
  | { action: "delete"; asset: Asset }
  | { action: "cover"; asset: Asset; service: Service; remove?: boolean };
type Props = {
  assets: Asset[];
  services?: Service[];
  scope: string;
  change?: (change: AssetChange) => Promise<string>;
  loading?: boolean;
  error?: string;
  reload?: () => void;
  usage?: (asset: Asset) => ReactNode;
};

const types = ["image/png", "image/jpeg", "image/webp"];
const invalid = "Choose a valid PNG, JPEG or WebP image up to 1.5 MB.";
export class MediaError extends Error {}

export function safeImage(mime: string, base64: string) {
  if (!types.includes(mime) || base64.length > 2_000_000 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64)) return false;
  try {
    const prefix = atob(base64.slice(0, 16));
    return mime === "image/png" ? prefix.startsWith("\x89PNG\r\n\x1a\n") :
      mime === "image/jpeg" ? prefix.startsWith("\xff\xd8\xff") :
        prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP";
  } catch { return false; }
}

async function readImage(file: File) {
  if (!types.includes(file.type) || !file.size || file.size > 1_500_000) throw new MediaError(invalid);
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(new MediaError(invalid));
    reader.readAsDataURL(file);
  });
  if (!safeImage(file.type, src.split(",")[1] ?? "")) throw new MediaError(invalid);
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file).catch(() => { throw new MediaError(invalid); });
    bitmap.close();
  }
  return src;
}

function ImagePicker({label, disabled}: {label:string; disabled?:boolean}) {
  return <label>{label}<input type="file" accept={types.join(",")} required disabled={disabled}
    onPaste={event => {
      const files = event.clipboardData.files;
      if (files.length !== 1 || !files[0]?.type.startsWith("image/")) return;
      event.preventDefault();
      const transfer = new DataTransfer();
      transfer.items.add(files[0]);
      event.currentTarget.files = transfer.files;
    }}/></label>;
}

export function MediaAssets({assets, scope, change, services, loading, error, reload, usage}: Props) {
  const [search, setSearch] = useState("");
  const [manage, setManage] = useState("");
  // The assistant knows which picture "this" is.
  useChosen("picture", manage);
  const [deleting, setDeleting] = useState("");
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState("");
  const [failure, setFailure] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const query = search.trim().toLowerCase();
  const visible = assets.filter(a => [a.label, a.mimeType, a.altText].some(v => v?.toLowerCase().includes(query)));
  const disabled = busy || loading;
  function clear() {
    setSuccess("");
    setFailure("");
    setDeleting("");
  }
  async function submit(build: () => Promise<AssetChange>, form?: HTMLFormElement) {
    if (!change || disabled) return;
    setBusy(true);
    clear();
    try {
      const request = await build();
      if (!mounted.current) return;
      const message = await change(request);
      if (!mounted.current) return;
      setSuccess(message);
      setSearch("");
      setManage("");
      form?.reset();
    } catch(e) {
      if (mounted.current) setFailure(e instanceof MediaError ? e.message : "Could not verify this change. Reload and check your library.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return <div className="owp asset-register">
    <PageHeader title="Media library" subtitle="Manage service images and brand assets.">
      {reload && <button className="kit-btn" disabled={disabled} onClick={() => { clear(); setManage(""); reload(); }}>Reload library</button>}
    </PageHeader>
    <p className="owp-scope" role="note">{scope}</p>
    <KitCard icon="media" title="Assets" description="PNG, JPEG or WebP · up to 1.5 MB per image">
      {change && <form className="register-upload" onSubmit={e => {
        e.preventDefault();
        const form = e.currentTarget;
        const file = form.querySelector("input")?.files?.[0];
        const alt = String(new FormData(form).get("alt") ?? "").trim();
        if (file) void submit(async () => ({action:"upload", file, src:await readImage(file),
          altText:alt || file.name.slice(0, 200)}), form);
      }}>
        <fieldset className="owp-filters" disabled={disabled}>
          <ImagePicker label="Upload image"/>
          <small>Choose a file or paste an image into the file field.</small>
          <label>Alt text<input type="text" name="alt" maxLength={200} placeholder="Describe the image" /></label>
        </fieldset>
        <button disabled={disabled} className="kit-btn kit-btn-primary">Add asset</button>
      </form>}
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {loading || busy ? <p role="status">{busy ? "Saving…" : "Loading media…"}</p> : success && <p role="status">{success}</p>}
      {assets.length > 0 && <fieldset className="owp-filters"><legend>Find assets</legend>
        <label>Search media<input type="search" value={search} placeholder="Name, file type or alt text"
          onChange={e => { setSearch(e.target.value); setManage(""); clear(); }} /></label>
      </fieldset>}
      {!loading && !error && <p className="owp-results" role="status">{visible.length} of {assets.length} asset records</p>}
      {!visible.length && !loading && !error && <div className="owp-empty">
        <strong>{assets.length ? "No matching assets" : "No assets in this workspace"}</strong>
        {query && <button className="kit-btn" onClick={() => setSearch("")}>Clear search</button>}
      </div>}
      <div className="owp-media-grid">
        {visible.map(asset => <article key={asset.id} className="owp-asset" data-testid={"asset-" + asset.id}>
          {asset.src ? <img src={asset.src} alt={asset.altText ?? asset.label} loading="lazy" /> :
            <span className="owp-asset-icon" aria-hidden="true"><KitIcon name="image" size={20} /></span>}
          <div className="owp-asset-top"><span><strong>{asset.label}</strong>
            <small>{asset.mimeType}{asset.width && asset.height ? " · " + asset.width + "×" + asset.height + "px" : ""}
              {asset.sample ? " · Sample metadata" : !asset.src ? " · Preview unavailable" : ""}</small></span>
          </div>
          <details className="owp-details">
            <summary aria-label={"View metadata for " + asset.label}>View metadata</summary>
            <dl>
              <dt>Alt text</dt><dd>{asset.altText || "Not recorded"}</dd>
              <dt>File size</dt><dd>{asset.bytes ? asset.bytes.toLocaleString() + " bytes" : "Not recorded"}</dd>
              {usage && <><dt>Matching service covers</dt><dd>{usage(asset)}</dd></>}
              {asset.variantCount !== undefined && <><dt>Responsive variants</dt><dd data-testid={"variants-" + asset.id}>{asset.variantCount} planned</dd></>}
            </dl>
          </details>
          <div className="register-actions">
            {change && <button className="kit-btn" disabled={disabled} aria-expanded={manage === asset.id}
              onClick={() => { clear(); setManage(manage === asset.id ? "" : asset.id); }}>{manage === asset.id ? "Close" : "Manage"}</button>}
            {asset.src && <a href={asset.src} download={asset.id + "." + asset.mimeType.split("/")[1]} className="owp-open">Download</a>}
          </div>
          {change && manage === asset.id && <>
            {asset.sample && <p className="owp-note">This sample has no file. Replace it to use or download an image.</p>}
            {services?.filter(s => asset.coverServices?.includes(s.id)).map(service =>
              <button className="kit-btn" key={service.id} type="button" disabled={disabled}
                onClick={() => void submit(async () => ({action:"cover", asset, service, remove:true}))}>
                Remove cover from {service.name}
              </button>)}
            {asset.src && services?.some(s=>!s.outline) && <form onSubmit={event => {
              event.preventDefault();
              const id = new FormData(event.currentTarget).get("service");
              const service = services.find(s => s.id === id);
              if (service) void submit(async () => ({action:"cover", asset, service}));
            }}>
              <label>Service<select name="service" required disabled={disabled}>
                <option value="">Choose a service</option>
                {services.filter(s=>!s.outline).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
              <p className="owp-note">{asset.coverServices
                ? "This updates the service cover for this business. Replacing the image updates every linked service. Published pages stay unchanged."
                : "This replaces the service cover in this browser. Future library changes will leave the copy intact."}</p>
              <button className="kit-btn" disabled={disabled}>Use as cover</button>
            </form>}
            <form onSubmit={e => {
              e.preventDefault();
              const file = e.currentTarget.querySelector("input")?.files?.[0];
              if (file) void submit(async () => ({action:"replace", asset, file, src:await readImage(file)}));
            }}>
              <ImagePicker label={"Replace "+asset.label} disabled={disabled}/>
              <button disabled={disabled} className="kit-btn">Replace image</button>
            </form>
            {deleting === asset.id ? <>
              <p>Remove {asset.label} from this library?</p>
              <div className="register-actions">
                <button className="kit-btn" disabled={disabled} onClick={() => void submit(async () => ({action:"delete", asset}))}>Confirm delete</button>
                <button className="kit-btn" disabled={disabled} onClick={() => setDeleting("")}>Cancel</button>
              </div>
            </> : asset.coverServices?.length ? <p>Remove the service covers before deleting this image.</p> :
              <button className="kit-btn" disabled={disabled} onClick={() => setDeleting(asset.id)}>Delete</button>}
          </>}
        </article>)}
      </div>
    </KitCard>
  </div>;
}
