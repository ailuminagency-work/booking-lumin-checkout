import {randomBytes, createHash, timingSafeEqual} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {tenant,StayError} from './stays.mjs';
const digest=s=>createHash('sha256').update(s).digest();
export function localOwnerAccess(port) {
  const grant=randomBytes(32).toString('hex'),session=randomBytes(32).toString('hex');
  const cookie='island_owner_'+port;
  const path=join(homedir(),'.booking-lumin-local/island-stays-v1','owner-'+port+'.html');
  const launch='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Island Stays owner access</title><form method="post" action="http://127.0.0.1:'+port+'/owner/sign-in"><input type="hidden" name="grant" value="'+grant+'"><button>Open private Island Stays ledger</button></form><script>document.forms[0].submit()</script></html>';
  writeFileSync(path,launch,{mode:0o600});
  return {
    allowed(req){const value=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1)||'';return timingSafeEqual(digest(value),digest(session));},
    async login(req,res) {
      if(req.headers.origin!=='null'||req.headers['content-type']!=='application/x-www-form-urlencoded') throw new StayError('Open the private owner shortcut from this computer.',403);
      let body='';for await(const part of req){body+=part;if(body.length>180)throw new StayError('Invalid owner grant.',403);}
      if(!timingSafeEqual(digest(new URLSearchParams(body).get('grant')||''),digest(grant)))throw new StayError('Owner access denied.',403);
      res.writeHead(303,{Location:'/owner','Set-Cookie':cookie+'='+session+'; Path=/; HttpOnly; SameSite=Lax'});res.end();
    }
  };
}
export async function ownerBookings(pool){
  const rows=(await pool.query(`select l.trip,l.ordinal,t.guests,h.island,s.name property,b.reference,b.state,b.slot_start,b.slot_end,c.name guest,
   to_char(b.slot_start at time zone 'America/Aruba','YYYY-MM-DD') arrival,to_char(b.slot_end at time zone 'America/Aruba','YYYY-MM-DD') departure,
   p.amount::int amount,p.currency,p.state payment from island_preview.trips t join island_preview.legs l on l.trip=t.id
   join island_preview.homes h on h.slug=l.home join public.services s on s.id=h.service and s.tenant_id=$1
   join public.bookings b on b.id=l.booking and b.tenant_id=$1 join public.customers c on c.id=b.customer_id and c.tenant_id=$1
   join public.payments p on p.id=b.payment_id and p.booking_id=b.id and p.tenant_id=$1
   where b.state='confirmed' and p.provider='staging_mock' order by t.created_at desc,l.ordinal`,[tenant])).rows;
  const trips=new Map();
  for(const row of rows){
    if(!trips.has(row.trip))trips.set(row.trip,{reference:'ISL-'+row.trip.slice(0,8).toUpperCase(),guest:row.guest,guests:row.guests,total:0,legs:[]});
    const t=trips.get(row.trip);t.legs.push(row);t.total+=row.amount;
  }
  return [...trips.values()];
}
