// Isolated preview adapter. Never mounted by the app API or connected to a merchant.
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { createManagement } from "./paymentManagement";
export {previewDetails} from "./previewDetails";

export const endpoint = "/preview-api/payments";
const cookie = "__Host-lumin-test";
const ttl = 2 * 60 * 60 * 1000;
const previewOrigin = "https://3000-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app";

export function createPreviewManagement(draftOrigin?:string) {
  if(draftOrigin&&!/^https:\/\/[a-f0-9]{24}--booking-lumin-portal-staging\.netlify\.app$/.test(draftOrigin))
    throw Error('Invalid draft origin');
  const sessions = new Map<string, { nonce:string; expires:number; account:ReturnType<typeof createManagement> }>();
  return async (req:IncomingMessage, res:ServerResponse) => {
    const reply = (status:number, value:unknown) => {
      res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      res.end(JSON.stringify(value));
    };
    const deny = () => reply(403,{message:"Open the demo again to access a test account."});
    if (req.url!==endpoint || req.headers["x-lumin-payments"]!=="demo-only" ||
        req.headers["x-lumin-preview"] || req.headers.authorization ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"]!=="same-origin") ||
        (req.headers.origin && req.headers.origin!==previewOrigin && req.headers.origin!==draftOrigin)) return deny();
    const now=Date.now();
    for(const [id,item] of sessions) if(item.expires<=now) sessions.delete(id);
    const key=req.headers.cookie?.split(/;\s*/).find(x=>x.startsWith(cookie+"="))?.slice(cookie.length+1);
    let session=key?sessions.get(key):undefined;
    if(req.method==="GET") {
      if(!session) {
        if(sessions.size>=200) return reply(503,{message:"Test session capacity reached. Try later."});
        const id=randomUUID();
        session={nonce:randomUUID(),expires:now+ttl,account:createManagement()};
        sessions.set(id,session);
        res.setHeader("Set-Cookie",cookie+"="+id+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+ttl/1000);
      }
      return reply(200,{nonce:session.nonce,state:session.account.read()});
    }
    if(req.method!=="POST" || !session || !req.headers.origin ||
        (req.headers.origin!==previewOrigin&&req.headers.origin!==draftOrigin) ||
        req.headers["content-type"]!=="application/json" || req.headers["x-preview-nonce"]!==session.nonce) return deny();
    try {
      let body="";
      req.setEncoding("utf8");
      for await(const part of req) {
        body+=part;
        if(body.length>2048) return reply(413,{message:"The test request was too large."});
      }
      const data=JSON.parse(body);
      if(!data || Object.keys(data).sort().join(",")!=="action,requestId,revision") return deny();
      if(sessions.get(key!)!==session || session.expires<=Date.now()) return deny();
      const result=session.account.execute(data.action,data.revision,data.requestId);
      return reply(200,{revision:result.revision});
    } catch(error) {
      const stale=error instanceof Error && /stale|refresh|revision|conflict|changed/i.test(error.message);
      return reply(stale?409:422,{message:stale?"The test account changed. Reload its status before continuing.":"This test action is unavailable. Check the account and your selection."});
    }
  };
}
