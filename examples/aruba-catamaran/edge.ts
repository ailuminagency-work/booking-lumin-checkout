// Private test adapter. Every reservation mutation goes through the Booking Lumin staging RPC.
import { entryDigest, ownerDigest, allowedOrigins } from "./deployment.ts";

const project = "https://hqgtjztrsizjrsidtlqt.supabase.co";
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const digest = async (value: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const operations = new Set(["catalog", "hold", "confirm", "read"]);
const serviceOperations = new Set(["service_catalog", "service_request", "service_read"]);
const ownerOperations = new Set(["owner_read", "service_owner_read", "service_owner_review"]);
const statuses: Record<string, number> = {INVALID_INPUT:422,UNAVAILABLE:409,EXPIRED:409,NOT_FOUND:404,CONFLICT:409};

async function sign(value: string, key: string) {
    const derived = await crypto.subtle.digest("SHA-256", encoder.encode("aruba-life-pilot-v1/" + key));
    const hmac = await crypto.subtle.importKey("raw", derived, {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", hmac, encoder.encode(value)));
}

function same(left: string, right: string) {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
    return difference === 0;
}

async function limitedBody(req: Request) {
    const reader = req.body?.getReader();
    if (!reader) throw Error();
    const decoder = new TextDecoder("utf-8", {fatal:true});
    let text = "", bytes = 0;
    try {
        for (;;) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.length;
            if (bytes > 8192) { await reader.cancel(); throw Error(); }
            text += decoder.decode(part.value, {stream:true});
        }
        return JSON.parse(text + decoder.decode());
    } finally { reader.releaseLock(); }
}

Deno.serve(async (req: Request) => {
    const origin = req.headers.get("Origin");
    const headers = new Headers({"Cache-Control":"no-store","Vary":"Origin","X-Content-Type-Options":"nosniff","Content-Type":"application/json"});
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers});
    const fail = (error: string, status: number) => json({error}, status);
    if (origin && !allowedOrigins.includes(origin)) return fail("ORIGIN_DENIED",403);
    if (origin) {
        headers.set("Access-Control-Allow-Origin",origin);
        headers.set("Access-Control-Allow-Headers","authorization,content-type");
        headers.set("Access-Control-Allow-Methods","POST,OPTIONS");
    }
    if (req.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED",405);
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail("INVALID_INPUT",415);
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"") !== project || !key || !entryDigest) return fail("TEST_UNAVAILABLE",503);
    let body;
    try { body = await limitedBody(req); } catch { return fail("INVALID_INPUT",400); }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["operation","payload"].includes(k)) ||
        !body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) return fail("INVALID_INPUT",422);
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const now = Math.floor(Date.now()/1000);
    if (body.operation === "session") {
        if (Object.keys(body.payload).length || !/^[a-f0-9]{64}$/.test(token) || !same(await digest(token),entryDigest)) return fail("INVITATION_REQUIRED",401);
        const payload = crypto.randomUUID() + "." + (now + 86400);
        return json({data:{token:payload+"."+await sign(payload,key)}});
    }
    let rpc: string;
    let args: Record<string, unknown>;
    if (ownerOperations.has(body.operation)) {
        if (!/^[a-f0-9]{64}$/.test(token) ||
            !ownerDigest || !same(await digest(token),ownerDigest)) return fail("OWNER_INVITATION_REQUIRED",403);
        if (body.operation === "service_owner_review") {
            rpc = "aruba_life_service_review";
            args = {payload:body.payload};
        } else {
            if (Object.keys(body.payload).length) return fail("INVALID_INPUT",422);
            rpc = body.operation === "owner_read" ? "aruba_catamaran_pilot_owner" : "aruba_life_service_owner";
            args = {};
        }
    } else {
        if (!operations.has(body.operation) && !serviceOperations.has(body.operation)) return fail("UNKNOWN_OPERATION",400);
        const match = /^([a-f0-9-]{36})\.(\d{10})\.([a-f0-9]{64})$/.exec(token);
        if (!match || Number(match[2]) <= now || !same(await sign(match[1]+"."+match[2],key),match[3])) return fail("SESSION_EXPIRED",401);
        rpc = serviceOperations.has(body.operation) ? "aruba_life_service_pilot" : "aruba_catamaran_pilot";
        args = {operation:body.operation,payload:body.payload,guest_session:await digest(match[1])};
    }
    try {
        const reply = await fetch(project+"/rest/v1/rpc/"+rpc, {
            method:"POST",
            headers:{"Content-Type":"application/json",apikey:key,Authorization:"Bearer "+key},
            body:JSON.stringify(args),
            signal:AbortSignal.timeout(9000)
        });
        const result = await reply.json();
        if (!reply.ok) {
            const code = String(result?.message);
            if (Object.hasOwn(statuses,code)) return fail(code,statuses[code]);
            return fail("CHECK_STATUS",503);
        }
        return json({data:result});
    } catch { return fail("CHECK_STATUS",503); }
});
