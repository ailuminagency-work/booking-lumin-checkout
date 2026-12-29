import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {createPreviewManagement,endpoint,previewDetails} from "./management-handler.mjs";
// Copy this launcher next to the two development builds and the bundled QA handler.
// Only the existing Base44 development proxy should serve the loopback listener.
const revision=process.env.PREVIEW_REVISION;
if(!/^[0-9a-f]{40}$/.test(revision??"")||process.env.PREVIEW_ENV!=="development")throw Error("Development revision required");
const management=createPreviewManagement(process.env.PREVIEW_DRAFT_ORIGIN);
const mime={".js":"text/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml",".html":"text/html",".woff2":"font/woff2",".webp":"image/webp",".jpg":"image/jpeg"};
createServer((req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  const preview=req.headers["x-lumin-preview"]==="connected-fixture"?"connected":"demo";
  res.setHeader("Cache-Control","private, no-store");
  res.setHeader("Vary","X-Lumin-Preview");
  res.setHeader("X-Lumin-Revision",revision);
  res.setHeader("X-Lumin-Mode",preview);
  res.setHeader("Content-Security-Policy","connect-src 'self' https://identity.invalid https://business.invalid; form-action 'none'; object-src 'none'; base-uri 'none'");
  if(path===endpoint)return void management(req,res);
  if(req.url==="/preview-api/details"&&req.method==="GET"&&preview==="demo"&&!req.headers.authorization){
    res.setHeader("Content-Type","application/json");
    res.setHeader("X-Lumin-Data","synthetic");
    return void previewDetails().then(data=>res.end(JSON.stringify(data))).catch(()=>{
      res.writeHead(503);res.end('{"ok":false}');
    });
  }
  if(path.startsWith("/preview-api/")){res.writeHead(404);res.end();return}
  if(!["HEAD","GET"].includes(req.method)){res.writeHead(405);res.end();return}
  const name=/^\/assets\/[A-Za-z0-9_\-.]+$/.test(path)?path:/^\/[a-z0-9_\/-]*$/i.test(path)&&!path.startsWith('/api/')?"/index.html":"";
  if(!name||!mime[extname(name)]){res.writeHead(404);res.end();return}
  try{
    const bytes=readFileSync(preview+name);
    res.writeHead(200,{"Content-Type":mime[extname(name)],"Content-Length":bytes.length});
    res.end(req.method==="GET"?bytes:undefined)
  }catch{res.writeHead(404);res.end()}
}).listen(3000,"127.0.0.1",()=>console.log("Development preview started",revision));
