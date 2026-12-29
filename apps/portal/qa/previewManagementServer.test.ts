// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createPreviewManagement, endpoint } from "./previewManagementServer";

const origin = "https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app";
const add = () => ({revision:0, requestId:randomUUID(),
  action:{type:"addDomain",host:"client.example.test",channel:"embedded"}});

function harness() {
  const handler = createPreviewManagement();
  async function send(method:string, extra:Record<string,string|undefined> = {}, data:unknown = "", url=endpoint) {
    const raw = typeof data === "string" ? data : JSON.stringify(data);
    const req = Object.assign(Readable.from([raw]), {
      method, url, headers:{"x-lumin-payments":"demo-only", "sec-fetch-site":"same-origin", ...extra},
    });
    let status=0, body="";
    const headers:Record<string,string>={};
    const res = {
      setHeader(name:string,value:string) { headers[name]=value; },
      writeHead(code:number, values:Record<string,string>) { status=code; Object.assign(headers,values); },
      end(value:string) { body=value; },
    };
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    expect(headers["Cache-Control"]).toBe("no-store");
    expect(headers["Content-Type"]).toBe("application/json");
    return {status,headers,data:JSON.parse(body)};
  }
  async function open() {
    const reply=await send("GET");
    expect(reply.status).toBe(200);
    const cookie=reply.headers["Set-Cookie"]!;
    expect(cookie).toMatch(/^__Host-lumin-test=[\w-]+; Path=\/; Secure; HttpOnly; SameSite=Strict;/);
    return {cookie:cookie.split(";")[0]!, "x-preview-nonce":String(reply.data.nonce), origin, "content-type":"application/json"};
  }
  return {send,open};
}

describe("development payment management HTTP boundary", () => {
  it("isolates two demo owners and exposes a saved edit only on fresh scoped readback", async () => {
    const {send,open}=harness();
    const a=await open(), b=await open();
    expect(a.cookie).not.toBe(b.cookie);
    expect(a["x-preview-nonce"]).not.toBe(b["x-preview-nonce"]);
    const request=add();
    const saved=await send("POST",a,request);
    expect(saved.status).toBe(200);
    expect(saved.data).toEqual({revision:1});
    expect((await send("POST",a,request)).data).toEqual(saved.data);
    expect((await send("POST",a,add())).status).toBe(409);
    const read=await send("GET",{cookie:"unrelated=test; "+a.cookie});
    expect(read.headers["Set-Cookie"]).toBeUndefined();
    expect(read.data.state).toMatchObject({revision:1,environment:"test",
      domains:[{host:"client.example.test",channel:"embedded",status:"pending"}]});
    expect((await send("GET",b)).data.state).toMatchObject({revision:0,domains:[]});
  });

  it("rejects connected, authenticated and cross-site traffic before issuing a session", async () => {
    const {send}=harness();
    for(const headers of [
      {"x-lumin-payments":undefined}, {"x-lumin-payments":"connected"},
      {"x-lumin-preview":"connected-fixture"}, {authorization:"Bearer synthetic"},
      {"sec-fetch-site":"cross-site"}, {origin:"https://other.invalid"},
    ]){
      const reply=await send("GET",headers);
      expect(reply.status).toBe(403);
      expect(reply.headers["Set-Cookie"]).toBeUndefined();
      expect(Object.keys(reply.data)).toEqual(["message"]);
    }
    expect((await send("GET",{},"",endpoint+"?live=true")).status).toBe(403);
  });

  it("binds writes to a demo session, exact origin, nonce and JSON request", async () => {
    const {send,open}=harness();
    const owner=await open(), other=await open();
    for(const change of [
      {cookie:undefined}, {cookie:other.cookie}, {"x-preview-nonce":undefined},
      {"x-preview-nonce":other["x-preview-nonce"]}, {origin:undefined}, {origin:origin+".other.invalid"},
      {"content-type":"text/plain"}, {"sec-fetch-site":"same-site"},
      {"x-lumin-preview":"connected-fixture"}, {authorization:"Bearer synthetic"},
    ]) expect((await send("POST",{...owner,...change},add())).status).toBe(403);
    expect((await send("DELETE",owner,add())).status).toBe(403);
    expect((await send("POST",owner,{...add(),tenant:"other"})).status).toBe(403);
    expect((await send("POST",owner,"x".repeat(2049))).status).toBe(413);
    expect((await send("POST",owner,"{")).status).toBe(422);
    expect((await send("GET",owner)).data.state.revision).toBe(0);
  });

  it("does not expose live switching, provider writes or user-supplied redirect destinations", async () => {
    const {send,open}=harness();
    const owner=await open();
    for(const action of [
      {type:"environment",mode:"live"}, {type:"dashboard",url:"https://other.invalid"},
      {type:"refund"}, {type:"payout"}, {type:"disconnect",confirmation:"wrong"},
    ]){
      const response=await send("POST",owner,{...add(),action});
      expect(response.status).toBe(422);
      expect(Object.keys(response.data)).toEqual(["message"]);
      expect(response.headers.Location).toBeUndefined();
    }
    expect((await send("GET",owner)).data.state).toMatchObject({connected:true,environment:"test",revision:0});
  });

  it("expires the session and creates a clean test account on the next read", async () => {
    const {send,open}=harness();
    const owner=await open();
    expect((await send("POST",owner,add())).status).toBe(200);
    const later=Date.now()+2*60*60*1000+1;
    const clock=vi.spyOn(Date,"now").mockReturnValue(later);
    try{
      expect((await send("POST",owner,{...add(),revision:1})).status).toBe(403);
      const next=await send("GET",owner);
      expect(next.data.nonce).not.toBe(owner["x-preview-nonce"]);
      expect(next.data.state).toMatchObject({revision:0,domains:[]});
    }finally{clock.mockRestore();}
  });
});
