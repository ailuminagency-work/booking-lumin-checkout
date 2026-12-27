// Copied into the unpublished Netlify draft with the verified Base44 revision.
export const config = {path:["/preview-api/payments", "/preview-api/details"]};
const siteId = "cc6d9a61-f8b5-426b-b604-611021202094";
const backend = "https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app";
const revision = "__BUILD_REVISION__";
const session = "__Host-lumin-test=";
const attributes = "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7200";
// The Base44 development proxy partitions the upstream cookie for its embedded editor.
// Only accept the two known forms. On Netlify always issue the stricter first-party form.
const partitioned = "; Path=/; HttpOnly; Max-Age=7200; SameSite=None; Secure; Partitioned";
const uuid = value => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const counter = value => Number.isSafeInteger(value) && value >= 0;
const keys = (obj, ...fields) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === fields.length && fields.every(field => Object.hasOwn(obj, field));

function allowed(payload) {
  if (!keys(payload,"revision","requestId","action") || !counter(payload.revision) || !uuid(payload.requestId)) return false;
  const a = payload.action;
  switch (a?.type) {
    case "dashboard": case "readiness": case "restoreTestConnection":
      return keys(a,"type");
    case "addDomain": case "checkDomain": case "removeDomain":
      return keys(a,"type","channel","host") && (
        (a.channel === "hosted" && a.host === "booking.example.test") ||
        (a.channel === "embedded" && a.host === "client.example.test"));
    case "methods":
      return keys(a,"type","methods") && keys(a.methods,"applePay","googlePay","card") &&
        Object.values(a.methods).every(v => typeof v === "boolean") && Object.values(a.methods).some(Boolean);
    case "routing":
      return keys(a,"type","country","currency","primary","fallback") && a.fallback === false &&
        ["auto","mock-merchant-a"].includes(a.primary) &&
        ((a.country === "US" && a.currency === "USD") || (a.country === "DE" && a.currency === "EUR"));
    case "disconnect":
      return keys(a,"type","confirmation") && a.confirmation === "Demo Services Co";
    default: return false;
  }
}

async function readBody(request) {
  if (!request.body || Number(request.headers.get("content-length")) > 2048) return null;
  const bytes = new Uint8Array(2048);
  let size = 0;
  for await (const chunk of request.body) {
    if (chunk.length + size > bytes.length) return null;
    bytes.set(chunk, size);
    size += chunk.length;
  }
  const data = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,size)));
  return allowed(data) ? JSON.stringify(data) : null;
}

const privacy = {"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex"};
const reject = (status=403) => Response.json({message:"Preview request unavailable."},{status,headers:privacy});

export default async function bridge(request, context) {
  const deploy = context?.deploy;
  if (context?.site?.id !== siteId || deploy?.published !== false || !/^[0-9a-f]{24}$/.test(deploy.id) ||
      !/^[0-9a-f]{40}$/.test(revision)) return reject(404);
  const origin = "https://" + deploy.id + "--booking-lumin-portal-staging.netlify.app";
  const path = new URL(request.url).pathname;
  if (!config.path.includes(path) || request.url !== origin + path) return reject(404);
  const input = request.headers;
  const details = path === "/preview-api/details";
  const post = request.method === "POST";
  if (request.method !== "GET" && (!post || details)) return reject(405);
  if (input.has("authorization") || input.has("x-lumin-preview") ||
      ((post || input.has("origin")) && input.get("origin") !== origin) ||
      ((post || input.has("sec-fetch-site")) && input.get("sec-fetch-site") !== "same-origin")) return reject();

  // Construct a fresh request. No platform credentials, referrer or arbitrary visitor headers travel upstream.
  const headers = new Headers({Accept:"application/json"});
  let body;
  if (!details) {
    if (input.get("x-lumin-payments") !== "demo-only") return reject();
    headers.set("x-lumin-payments","demo-only");
    const cookies = (input.get("cookie") ?? "").split(/;\s*/).filter(s => s.startsWith(session));
    if (cookies.length > 1 || (cookies.length && !uuid(cookies[0].slice(session.length)))) return reject();
    if (cookies.length) headers.set("cookie",cookies[0]);
    if (post) {
      const nonce = input.get("x-preview-nonce");
      if (!cookies.length || !uuid(nonce) || input.get("content-type") !== "application/json") return reject();
      try { body = await readBody(request); } catch { return reject(400); }
      if (!body) return reject(400);
      headers.set("origin",input.get("origin"));
      headers.set("content-type","application/json");
      headers.set("x-preview-nonce",nonce);
    }
  }

  try {
    const response = await fetch(backend + path,{
      method:request.method, headers, body, redirect:"error", signal:AbortSignal.timeout(8000),
    });
    if (response.redirected || response.headers.get("x-lumin-revision") !== revision ||
        response.headers.get("x-lumin-mode") !== "demo") return reject(502);
    if (response.status !== 200) return reject([400,403,409,413,422,503].includes(response.status) ? response.status : 502);
    if (response.headers.get("content-type")?.split(";")[0] !== "application/json") return reject(502);
    const data = await response.json();
    const result = new Headers({...privacy,"X-Lumin-Revision":revision,"X-Lumin-Mode":"demo"});
    if (details) {
      if (response.headers.get("x-lumin-data") !== "synthetic" ||
          data?.ok !== true || data.data?.mode !== "SANDBOX" || data.data?.provider !== "stripe") return reject(502);
      result.set("X-Lumin-Data","synthetic");
    } else if (post) {
      if (!keys(data,"revision") || !counter(data.revision)) return reject(502);
    } else {
      if (!keys(data,"nonce","state") || !uuid(data.nonce) || data.state?.environment !== "test" ||
          !counter(data.state.revision)) return reject(502);
      const issued = response.headers.getSetCookie().filter(value => value.startsWith(session));
      if (issued.length > 1) return reject(502);
      if (issued.length) {
        const id = issued[0].slice(session.length).split(";")[0];
        if (!uuid(id) || ![attributes,partitioned].some(suffix=>issued[0]===session+id+suffix)) return reject(502);
        result.set("set-cookie",session + id + attributes);
      }
    }
    return Response.json(data, {headers:result});
  } catch { return reject(502); }
}
