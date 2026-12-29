// @vitest-environment node
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";

const revision = "9".repeat(40);
const context = {site:{id:"cc6d9a61-f8b5-426b-b604-611021202094"}, deploy:{id:"f".repeat(24),published:false}};
const origin = "https://" + context.deploy.id + "--booking-lumin-portal-staging.netlify.app";
const backend = "https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app";
const payments = "/preview-api/payments", details = "/preview-api/details";
const nonce = randomUUID(), cookie = "__Host-lumin-test=" + randomUUID();
const issued = cookie + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7200";
const demo = {"x-lumin-payments":"demo-only"};
const postHeaders = {...demo,origin,cookie,"sec-fetch-site":"same-origin","x-preview-nonce":nonce,"content-type":"application/json"};
const read = {nonce,state:{environment:"test",revision:0}};
const payload = {requestId:randomUUID(),revision:0,action:{type:"dashboard"}};
const get = (path=payments,headers:HeadersInit=demo) => new Request(origin+path,{headers});
const post = (body=JSON.stringify(payload),headers:HeadersInit=postHeaders) =>
  new Request(origin+payments,{method:"POST",body,headers});
const mock = vi.fn<typeof fetch>();
function ok(data:unknown, extra:Record<string,string>={},status=200) {
  mock.mockResolvedValueOnce(Response.json(data,{status,headers:{"x-lumin-revision":revision,"x-lumin-mode":"demo",...extra}}));
}

// Match packaging exactly and exercise the default handler with an in-memory module.
const source = readFileSync(new URL("./paymentDraftBridge.mjs",import.meta.url),"utf8");
const script = "data:text/javascript;base64," + Buffer.from(source.replace("__BUILD_REVISION__",revision)).toString("base64");
const {default:handle,config} = await import(/* @vite-ignore */ script);
beforeEach(()=>{mock.mockReset();vi.stubGlobal("fetch",mock)});
afterEach(()=>vi.unstubAllGlobals());

describe("unpublished portal preview bridge",()=>{
  it("matches exact draft, site, path, method and query-free URLs only",async()=>{
    expect(config.path).toEqual([payments,details]);
    for(const bad of [{...context,site:{id:"wrong"}},{...context,deploy:{...context.deploy,published:true}},
        {...context,deploy:{id:context.deploy.id}},{...context,deploy:{id:"main",published:false}}]) {
      expect((await handle(get(),bad)).status).toBe(404);
    }
    for(const target of ["https://booking-lumin-portal-staging.netlify.app","https://example.test",origin.replace("ff","df"),origin.replace("https","http")]){
      expect((await handle(new Request(target+payments,{headers:demo}),context)).status).toBe(404);
    }
    for(const req of [get(payments+"?extra=1"),get(details+"?id=1"),get("/other"),get(payments+"/")]){
      expect((await handle(req,context)).status).toBe(404);
    }
    for(const req of [new Request(origin+payments,{method:"PATCH"}),new Request(origin+details,{method:"POST"})]){
      expect((await handle(req,context)).status).toBe(405);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it("keeps details anonymous and refuses an unexpected provider or environment",async()=>{
    const valid = {ok:true,data:{mode:"SANDBOX",provider:"stripe"}};
    ok(valid,{"set-cookie":issued,"x-lumin-data":"synthetic"});
    const out = await handle(get(details,{cookie,"x-preview-nonce":nonce}),context);
    expect(await out.json()).toEqual(valid);
    expect(out.headers.get("x-lumin-data")).toBe("synthetic");
    expect(out.headers.has("set-cookie")).toBe(false);
    const [url,init]=mock.mock.calls[0]!;
    expect(url).toBe(backend+details);
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({accept:"application/json"});
    ok(valid);
    expect((await handle(get(details,{}),context)).status).toBe(502);
    for(const data of [{mode:"LIVE",provider:"stripe"},{mode:"SANDBOX",provider:"other"}]) {
      ok({ok:true,data},{"x-lumin-data":"synthetic"});
      expect((await handle(get(details,{}),context)).status).toBe(502);
    }
  });

  it("translates only the exact partitioned Base44 sample cookie to the strict draft cookie",async()=>{
    const upstream=cookie+"; Path=/; HttpOnly; Max-Age=7200; SameSite=None; Secure; Partitioned";
    ok(read,{"set-cookie":upstream});
    expect((await handle(get(),context)).headers.getSetCookie()).toEqual([issued]);
    for(const unsafe of [upstream+"; Domain=example.test",upstream.replace("; Secure",""),upstream.replace("7200","10800")]){
      ok(read,{"set-cookie":unsafe});
      expect((await handle(get(),context)).status).toBe(502);
    }
  });

  it("reissues the sample cookie only on a test GET and does not relay unrelated headers",async()=>{
    const response=Response.json(read,{headers:{"x-lumin-revision":revision,"x-lumin-mode":"demo","set-cookie":issued,"x-extra":"private"}});
    response.headers.append("set-cookie","other=unrelated");
    mock.mockResolvedValueOnce(response);
    const out=await handle(get(),context);
    expect(await out.json()).toEqual(read);
    expect(out.headers.getSetCookie()).toEqual([issued]);
    expect(out.headers.has("x-extra")).toBe(false);
    expect(out.headers.get("cache-control")).toContain("no-store");
    ok(read,{"set-cookie":cookie+"; Path=/"});
    expect((await handle(get(),context)).status).toBe(502);
    ok({nonce,state:{environment:"live",revision:0}});
    expect((await handle(get(),context)).status).toBe(502);
  });

  it("forwards only the exact sandbox payload, origin, session and nonce",async()=>{
    ok({revision:0},{"set-cookie":issued});
    const out = await handle(post(undefined,{...postHeaders,cookie:"other=unrelated; "+cookie,"x-personal":"private"}),context);
    expect(out.status).toBe(200);
    expect(out.headers.has("set-cookie")).toBe(false);
    const [url,init] = mock.mock.calls[0]!;
    expect(url).toBe(backend+payments);
    expect(init).toMatchObject({method:"POST",redirect:"error",body:JSON.stringify(payload)});
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({accept:"application/json",...demo,origin,cookie,
      "x-preview-nonce":nonce,"content-type":"application/json"});
  });

  it("rejects unauthenticated, cross-origin, malformed and out-of-scope writes before transport",async()=>{
    for(const [name,value] of Object.entries({origin:"https://example.test","sec-fetch-site":"cross-site",cookie:cookie+"; "+cookie,
      "x-preview-nonce":"wrong",authorization:"blocked","x-lumin-preview":"connected-fixture","x-lumin-payments":"live","content-type":"text/plain"})){
      expect((await handle(post(undefined,{...postHeaders,[name]:value}),context)).status).toBe(403);
    }
    for(const key of Object.keys(postHeaders)){
      const headers=new Headers(postHeaders);headers.delete(key);
      expect((await handle(post(undefined,headers),context)).status).toBe(403);
    }
    for(const action of [{type:"refund"},{type:"dashboard",amount:1},{type:"disconnect",confirmation:"another"},
      {type:"routing",country:"US",currency:"USD",primary:"auto",fallback:true},
      {type:"methods",methods:{card:false,applePay:false,googlePay:false}},
      {type:"addDomain",channel:"hosted",host:"unowned.example.test"}]) {
      expect((await handle(post(JSON.stringify({...payload,action})),context)).status).toBe(400);
    }
    for(const body of ["{"," ".repeat(2048)+JSON.stringify(payload),JSON.stringify({...payload,extra:true})]){
      expect((await handle(post(body),context)).status).toBe(400);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it("preserves conflicts and fails closed on wrong revision, mode, redirect or outage",async()=>{
    ok({message:"internal"},{},409);
    const conflict=await handle(post(),context);
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).not.toContain("internal");
    ok(read,{"x-lumin-revision":"0".repeat(40)});
    ok(read,{"x-lumin-mode":"connected"});
    mock.mockResolvedValueOnce(Response.redirect("https://example.test"));
    mock.mockRejectedValueOnce(new Error("offline"));
    for(let i=0;i<4;i++)expect((await handle(get(),context)).status).toBe(502);
  });
});
