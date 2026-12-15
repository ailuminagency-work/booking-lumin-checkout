import assert from 'node:assert/strict';
import {createServer} from 'node:http';

// The names exist only inside Playwright. Chromium cannot resolve public
// hostnames and Node has the repository's network-denial guard installed.
export const syntheticSites=['detailing','rental','charter'].map(key=>'https://'+key+'.wave6.example.test');

export function createWebsiteHost(){
  const documents=new Map<string,string>();
  const assets=new Map<string,string>();
  const server=createServer((request,response)=>{
    const js=assets.get(request.url??'');
    if(request.method==='GET'&&js){
      response.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});
      response.end(js);return;
    }
    const html=documents.get(request.url??'');
    if(request.method!=='GET'||!html){response.writeHead(404);response.end();return;}
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    response.end(html);
  });
  function install(site,snippet:string,path='/'){
    assert.ok(syntheticSites.includes(site.origin));
    const heading=site.key==='detailing'?'Island detailing':site.key==='rental'?'Island car rentals':'Aruba charter';
    const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>'+heading+'</title>'+
      '<style>:root{--primary:#172554;--radius:13px;--font-heading:Georgia}'+
      'body{margin:0;font:16px system-ui;color:#0f172a;background:#f0f4f8}main{margin:auto;padding:6px;max-width:1120px}'+
      'header{padding:1rem;text-align:center}button,input,select{color:magenta!important;min-width:2300px!important}'+
      'h3{display:none!important}</style></head><body><header>'+heading+'</header>'+
      '<main id="booking-region">'+snippet+'</main></body></html>';
    const index=syntheticSites.indexOf(site.origin);
    documents.set('/'+index+path,html);
    return site.origin+path;
  }
  function asset(site,path,source){
    assert.ok(syntheticSites.includes(site.origin));
    assets.set('/'+syntheticSites.indexOf(site.origin)+path,source);
  }
  return {server,install,asset};
}
