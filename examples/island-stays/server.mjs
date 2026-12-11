import {createServer} from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {folder,openDatabase} from './local-db.mjs';
import {seed,transaction,catalog,quote,publicQuote,hold,settle,readTrip,StayError} from './stays.mjs';
import {localOwnerAccess,ownerBookings} from './owner.mjs';
const test=process.argv.includes('--test');
const port=test?Number(process.env.ISLAND_TEST_PORT ?? 4198):4197;
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid local test port.');
const origin='http://127.0.0.1:'+port;
const pool=await openDatabase(test);
await seed(pool);
let owner;
const assets=new Map([['/',['index.html','text/html; charset=utf-8']],['/app.js',['app.js','application/javascript']],['/style.css',['style.css','text/css']],...['aruba','curacao','bonaire'].map(id=>['/'+id+'.webp',[id+'.webp','image/webp']])]);
const staffAssets = new Map([
  ['/owner.css', [join(folder,'public/owner.css'), 'text/css']],
  ['/internal-theme.css', [join(folder,'../../packages/ui/internal-theme.css'), 'text/css']],
  ['/fonts/dm-sans-latin.woff2', [join(folder,'../../packages/ui/fonts/dm-sans-latin.woff2'), 'font/woff2']],
  ['/fonts/dm-sans-OFL.txt', [join(folder,'../../packages/ui/fonts/OFL.txt'), 'text/plain']],
]);
const cookieName=test?'island_guest_test':'island_guest';
async function json(req){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new StayError('Send a JSON request.',415);
  let body='';for await(const part of req){body+=part;if(body.length>8192)throw new StayError('Request too large.',413);}
  try{return JSON.parse(body);}catch{throw new StayError('Invalid request.',400);}
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
    if(req.headers.host!=='127.0.0.1:'+port)throw new StayError('Local preview only.',403);
    const path=new URL(req.url,origin).pathname, asset=assets.get(path);
    if(path==='/owner/sign-in' && req.method==='POST'){await owner.login(req,res);return;}
    if(path==='/owner'||path==='/api/owner/trips'){
      if(req.method!=='GET'||!owner.allowed(req))throw new StayError('Use the private Island Stays owner shortcut on this computer.',403);
      if(path==='/owner'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await readFile(join(folder,'public','owner.html')));}
      else {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await ownerBookings(pool)));}
      return;
    }
    if(req.method==='GET'&&asset){res.setHeader('Content-Type',asset[1]);res.end(await readFile(join(folder,'public',asset[0])));return;}
    if (req.method === 'GET' && staffAssets.has(path)) {
      const [file, mime] = staffAssets.get(path);
      res.setHeader('Content-Type', mime);
      res.end(await readFile(file));
      return;
    }
    if(!path.startsWith('/api/'))throw new StayError('Page unavailable.',404);
    const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    let key=cookie;
    if(!key||!/^[0-9a-f]{64}$/.test(key)){
      if(req.method!=='GET'||path!=='/api/catalog')throw new StayError('Reopen the preview to start a session.',403);
      key=randomBytes(32).toString('hex');res.setHeader('Set-Cookie',cookieName+'='+key+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000');
    }
    const session=createHash('sha256').update(key).digest('hex');
    let result;
    if(req.method==='GET'&&path==='/api/catalog'){
      result={homes:(await catalog(pool)).map(h=>({slug:h.slug,island:h.island,name:h.name,guests:h.guests,rate:h.rental.pricePerPeriod})),today:(await pool.query("select to_char(now() at time zone 'America/Aruba','YYYY-MM-DD') today")).rows[0].today};
    }else if(req.method==='GET'&&path==='/api/trips'){
      result=await transaction(pool,async c=>{
        const ids=(await c.query('select id from island_preview.trips where session_hash=$1 order by created_at desc',[session])).rows;
        const trips=[];
        for(const {id} of ids) trips.push(await readTrip(c,session,id));
        return trips;
      });
    }else if(req.method==='POST'&&req.headers.origin===origin){
      const body=await json(req);
      if(path==='/api/quote')result=publicQuote(await quote(pool,body));
      else if(path==='/api/hold')result=await transaction(pool,c=>hold(c,session,body));
      else{
        const match=/^\/api\/trips\/([a-f0-9-]+)\/(confirm|release)$/.exec(path);
        if(!match)throw new StayError('Operation unavailable.',404);
        result=await transaction(pool,c=>settle(c,session,match[1],match[2],body));
      }
    }else throw new StayError('Operation unavailable.',403);
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));
  }catch(e){
    const conflict=['40001','55P03','40P01','23505','P0001'].includes(e.code);
    if(!(e instanceof StayError)&&!conflict) console.error('Island booking operation failed', e.code||e.name);
    res.writeHead(e.status||(conflict?409:500),{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.status?e.message:conflict?'The stay changed. Check the itinerary before retrying.':'The reservation service is unavailable. Reopen your trips to check the result.'}));
  }
});
server.listen(port,'127.0.0.1',()=>{
  owner=localOwnerAccess(port);
  console.log('Island Stays ready at '+origin);
});
