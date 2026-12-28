import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {Pool, PoolClient} from 'pg';

export const detailingFixtureIdentityOrigin = 'https://detailing-identity.example.test';

type Identity = {
  actor: string;
  tenant: string;
  email: string;
  password: string;
  token: string;
  ownerOrigin: string;
};
type Booking = {
  id: string;
  reference: string;
  mode: 'mobile' | 'shop';
  serviceId: string;
  customerName: string;
  address: {line1:string;city:string;country:string;postalCode:string} | null;
  amount: number;
};

/** The Browser still signs in through the shipped Portal. Only identity is synthesized. */
export function createDetailingFixtureIdentity(pool: Pool, identity: Identity) {
  const bookingList = 'id,tenant_id,reference,state,slot_start,created_at';
  const bookingDetail = bookingList.replace('slot_start,created_at','slot_start,slot_end,created_at')+
    ',selection,pricing,customer_id,payment_id,address,notes,customer:customers(id,tenant_id,name,email,phone),'+
    'payment:payments!bookings_payment_id_fkey(id,tenant_id,booking_id,state,amount,currency,provider),'+
    'history:booking_state_history(booking_id,from_state,to_state,reason,at)';
  return createServer(async (request,response)=>{
    // Playwright can reuse a loopback socket as the server retires it during a
    // paced scenario. Close each fixture reply so no operation needs a retry.
    response.setHeader('Connection','close');
    const send=(status:number,data:unknown)=>{
      response.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      response.end(JSON.stringify(data));
    };
    if(request.headers.origin!==identity.ownerOrigin)return send(403,{error:'origin'});
    response.setHeader('Access-Control-Allow-Origin',identity.ownerOrigin);
    if(request.method==='OPTIONS'){
      response.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'}).end();
      return;
    }
    const url=new URL(request.url??'/','http://127.0.0.1');
    if(request.method==='POST'&&url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password'){
      try {
        let body='';
        for await(const chunk of request){
          body+=chunk;
          if(body.length>1024)return send(400,{error:'login shape'});
        }
        const login=JSON.parse(body);
        if(login.email!==identity.email||login.password!==identity.password)return send(401,{error:'credentials'});
        return send(200,{access_token:identity.token});
      } catch {return send(400,{error:'login shape'});}
    }
    if(request.method!=='GET'||request.headers.authorization!=='Bearer '+identity.token)return send(401,{error:'identity'});
    if(url.pathname==='/auth/v1/user')return send(200,{id:identity.actor});
    const selectedTenant=url.searchParams.get('tenant_id')==='eq.'+identity.tenant;
    const select=url.searchParams.get('select');
    const scopedBooking=url.searchParams.get('id');
    let db:PoolClient|undefined;
    try{
      db=await pool.connect();
      await db.query('begin read only');
      await db.query('set local role authenticated');
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:identity.actor,role:'authenticated'})]);
      let rows:unknown[]|undefined;
      if(url.pathname==='/rest/v1/tenant_members'&&url.searchParams.get('user_id')==='eq.'+identity.actor){
        rows=(await db.query('select tenant_id,role from public.tenant_members where tenant_id=$1 and user_id=$2',[identity.tenant,identity.actor])).rows;
      } else if(url.pathname==='/rest/v1/services'&&selectedTenant){
        rows=(await db.query('select id,tenant_id,name,currency,duration_minutes,base_price::int,active from public.services where tenant_id=$1 order by name',[identity.tenant])).rows;
      } else if(url.pathname==='/rest/v1/bookings'&&selectedTenant&&select===bookingList&&!scopedBooking){
        rows=(await db.query('select id,tenant_id,reference,state,slot_start,created_at from public.bookings where tenant_id=$1 order by created_at desc limit 100',[identity.tenant])).rows;
      } else if(url.pathname==='/rest/v1/bookings'&&selectedTenant&&select===bookingDetail&&
          scopedBooking&&/^eq\.[0-9a-f-]{36}$/.test(scopedBooking)&&url.searchParams.get('limit')==='1'){
        rows=(await db.query(`
          select b.id,b.tenant_id,b.reference,b.state,b.slot_start,b.slot_end,b.created_at,b.selection,b.pricing,
            b.customer_id,b.payment_id,b.address,b.notes,
            case when c.id is not null then jsonb_build_object('id',c.id,'tenant_id',c.tenant_id,'name',c.name,'email',c.email,'phone',c.phone) end customer,
            case when p.id is not null then jsonb_build_object('id',p.id,'tenant_id',p.tenant_id,'booking_id',p.booking_id,'state',p.state,'amount',p.amount,'currency',p.currency,'provider',p.provider) end payment,
            coalesce((select jsonb_agg(jsonb_build_object('booking_id',h.booking_id,'from_state',h.from_state,'to_state',h.to_state,'reason',h.reason,'at',h.at) order by h.at,h.id)
              from public.booking_state_history h where h.booking_id=b.id),'[]') history
          from public.bookings b
          left join public.customers c on c.id=b.customer_id and c.tenant_id=b.tenant_id
          left join public.payments p on p.id=b.payment_id and p.tenant_id=b.tenant_id
          where b.tenant_id=$1 and b.id=$2`,[identity.tenant,scopedBooking.slice(3)])).rows;
      }
      await db.query('commit');
      return rows?send(200,rows):send(404,{error:'fixture route'});
    }catch{
      if(db)await db.query('rollback').catch(()=>{});
      return send(500,{error:'fixture read'});
    }finally{db?.release();}
  });
}

export async function verifyDetailingOwnerBooking(
  browser,
  fixture:{destinations:Map<string,string>;apiOrigin:string;identity:Identity;booking:Booking;
    blockedExternal:string[];errors:string[];ownerWriteAttempts:string[]},
){
  const {destinations,apiOrigin,identity,booking,blockedExternal,errors,ownerWriteAttempts}=fixture;
  const context=await browser.newContext({viewport:{width:1280,height:920},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  try{
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      const destination=destinations.get(url.origin);
      if(!destination){blockedExternal.push(url.origin);return route.abort();}
      const method=route.request().method();
      const passwordLogin=method==='POST'&&url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token';
      if(!passwordLogin&&method!=='GET'&&method!=='OPTIONS'){
        ownerWriteAttempts.push(method);
        return route.abort();
      }
      const response=await route.fetch({url:destination+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:12000});
      return route.fulfill({response});
    });
    const portal=await context.newPage();
    portal.setDefaultTimeout(15000);
    portal.on('pageerror',error=>errors.push(error.name));
    const password=portal.getByLabel('Password',{exact:true});
    async function signIn(){
      await portal.getByLabel('Email',{exact:true}).fill(identity.email);
      await password.fill(identity.password);
      await portal.getByRole('button',{name:'Sign in',exact:true}).click();
    }
    const heading=portal.getByRole('heading',{name:'Booking '+booking.reference,exact:true});
    const detailResponse=()=>portal.waitForResponse(response=>{
      const url=new URL(response.url());
      return url.origin===apiOrigin&&url.pathname==='/api/bookings/detail'&&
        url.searchParams.get('tenantId')===identity.tenant&&url.searchParams.get('bookingId')===booking.id&&response.request().method()==='GET';
    }).then(async response=>({status:response.status(),body:await response.json()}));
    async function checkDetail(result:Awaited<ReturnType<typeof detailResponse>>){
      assert.equal(result.status,200);
      const {data}=result.body;
      assert.equal(data.tenantId,identity.tenant);
      assert.equal(data.bookingId,booking.id);
      assert.equal(data.booking.id,booking.id);
      assert.equal(data.booking.state,'confirmed');
      assert.deepEqual(data.detailingLocation,{mode:booking.mode,serviceId:booking.serviceId,address:booking.address});
      await heading.waitFor();
      await portal.getByText(booking.customerName,{exact:true}).waitFor();
      await portal.getByText('Status: confirmed',{exact:true}).waitFor();
      await portal.getByText('STAGING TEST — simulated payment',{exact:true}).waitFor();
      await portal.getByText(/Status changed from .* to Confirmed\./).waitFor();
      const display=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(booking.amount/100);
      assert.ok(await portal.getByText(display,{exact:true}).count()>=2);
      if(booking.address){
        await portal.getByText('Mobile service',{exact:true}).waitFor();
        const address=portal.locator('address');
        await address.getByText(booking.address.line1,{exact:true}).waitFor();
        assert.equal(await address.getByText(booking.address.city+', '+booking.address.postalCode,{exact:true}).count(),1);
        assert.equal(await address.getByText(booking.address.country,{exact:true}).count(),1);
      }else{
        await portal.getByText('Shop appointment',{exact:true}).waitFor();
        await portal.getByText('The service takes place at the shop.',{exact:true}).waitFor();
        assert.equal(await portal.locator('address').count(),0);
      }
      await portal.setViewportSize({width:320,height:920});
      assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await portal.setViewportSize({width:1280,height:920});
    }
    await portal.goto(identity.ownerOrigin+'/bookings',{waitUntil:'domcontentloaded'});
    await signIn();
    const link=portal.getByRole('link',{name:booking.reference,exact:true});
    await link.waitFor();
    assert.equal(await link.getAttribute('href'),'/bookings/'+booking.id);
    const opened=detailResponse();
    await link.click();
    await checkDetail(await opened);
    await portal.reload({waitUntil:'domcontentloaded'});
    await password.waitFor();
    const reloaded=detailResponse();
    await signIn();
    await checkDetail(await reloaded);
    return {bookingLink:true,matchedAuthorizedBooking:true,exactLocation:true,reloadedWithFreshSignIn:true,viewport320:true};
  }finally{await context.close();}
}
