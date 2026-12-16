import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {ownerSetupCapabilities,type OwnerSetupDocument} from '@lumin/contracts';
import {createFlowHttpServer} from './http';
import {createBusinessApi} from './business';
import {createOwnerSetupApi} from './owner-setup';
import {extractOwnerSetupDiscovery} from './website-discovery';

/** Called only by the existing CI business harness or by the local
 * disposable Wave 1 database. Never accept a remote database. */
export async function testOwnerSetup(pool:Pool){
  // CI publishes the Postgres service on loopback, but inet_server_addr()
  // inside that service is its isolated container address.
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  const db=(await pool.query('select current_database() as name')).rows[0];
  assert.match(db.name,/^lumin_phase_a_(business|wave1)_/);
  const a=randomUUID(),b=randomUUID(),c=randomUUID(),absent=randomUUID();
  await pool.query('insert into auth.users(id,email) select id,id::text||$2 from unnest($1::uuid[]) t(id)',[[a,b,c],'@example.test']);
  const origin='https://portal.example.test';
  const before=Number((await pool.query('select count(*) from public.tenants')).rows[0].count);
  let scans=0;
  const server=createFlowHttpServer({
    repository:{call:async()=>{throw new Error('unexpected RPC');}},
    ownerOrigins:[origin],customerOrigins:[],businessOnboarding:true,
    ownerSetup:createOwnerSetupApi(pool),businessCreate:createBusinessApi(pool).create,
    ownerSetupDiscovery:async url=>{
      scans++;
      return extractOwnerSetupDiscovery(url,'<title>Îles</title><h2>Private catamaran</h2><p>USD 90 per person</p>');
    },
    authenticateOwner:async token=>[a,b,c,absent].some(id=>id===token)?token:null,
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port;
  async function call(token:string,body?:unknown,path='/api/owner-setup',requestOrigin=origin){
    const res=await fetch(base+path,{
      method:body===undefined?'GET':'POST',headers:{origin:requestOrigin,authorization:'Bearer '+token,'content-type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    assert.equal(res.headers.get('cache-control'),'no-store');
    const response=await res.json();
    return {status:res.status,data:response.data};
  }
  const scan=(token:string,websiteUrl='https://island.example.test/')=>call(token,{websiteUrl},'/api/owner-setup/discover');
  try{
    for(const role of ['anon','authenticated','service_role']){
      const access=await pool.query("select has_table_privilege($1,'public.owner_setup_documents','SELECT, INSERT, UPDATE, DELETE') as direct, has_function_privilege($1,'public.owner_setup(uuid,text,integer,jsonb,jsonb)','EXECUTE') as rpc",[role]);
      assert.deepEqual(access.rows,[{direct:false,rpc:role==='service_role'}]);
    }
    const initial={status:200,data:{revision:0,document:null,profile:null,capabilities:[],discoveryEnabled:true}};
    assert.deepEqual(await call(a),initial);
    assert.equal((await call(absent)).status,403);
    assert.equal((await call('invalid-token-123456')).status,401);
    assert.equal((await call(a,undefined,'/api/owner-setup?tenantId='+b)).status,400);
    assert.equal((await call(a,undefined,'/api/owner-setup','https://other.example.test')).status,403);
    assert.equal((await scan(absent)).status,403);
    assert.equal((await scan(a,'https://127.0.0.1/')).status,400);
    assert.equal(scans,0);
    const discovery=await scan(a);
    assert.equal(discovery.status,200);
    assert.deepEqual(await call(a),initial);
    const doc:OwnerSetupDocument={
      step:'type',source:'website',websiteUrl:discovery.data.websiteUrl,businessType:null,
      name:'',slug:'',timezone:'',currency:'',answers:{},facts:discovery.data.facts,
    };
    const save={action:'save',revision:0,document:doc};
    for(const extra of [{actor:b},{tenantId:b},{capabilities:[]},{profile:{}},{role:'BUSINESS_OWNER'}]){
      assert.equal((await call(a,{...save,...extra})).status,400);
    }
    const first=await Promise.all([call(a,save),call(a,save)]);
    assert.deepEqual(first[0],first[1]);
    assert.equal(first[0].data.revision,1);
    assert.deepEqual(await call(a),first[0]);
    assert.deepEqual(await call(b),initial);
    assert.equal((await call(a,{...save,document:{...doc,name:'Changed'}})).status,409);
    const reviewed:OwnerSetupDocument={
      ...doc,step:'review',businessType:'TOURS_EXPERIENCES',name:'Îles',slug:'setup-'+a,timezone:'America/Aruba',currency:'USD',
      answers:{allocation:'Both',schedule:'Mixed',maxGuests:'60',paymentPolicy:'Deposit'},
      facts:doc.facts.map(f=>({...f,status:'confirmed'})),
    };
    const review={action:'save',revision:1,document:reviewed};
    const create={...review,action:'create',revision:2};
    assert.equal((await call(a,{...create,revision:1})).status,409);
    assert.equal((await call(a,{...review,document:{...reviewed,answers:{}}})).status,400);
    assert.equal((await call(a,{...review,document:{...reviewed,facts:doc.facts}})).status,400);
    assert.equal((await call(a,review)).data.revision,2);
    assert.equal((await call(a,{...create,document:{...reviewed,slug:'replaced'}})).status,409);
    const attempts=await Promise.all([call(a,create),call(a,create)]);
    assert.equal(attempts[0].status,200);
    assert.deepEqual(attempts[0],attempts[1]);
    const tenant=attempts[0].data.profile.tenantId;
    assert.equal(attempts[0].data.revision,3);
    assert.deepEqual(await call(a),attempts[0]);
    assert.deepEqual(await call(a,create),attempts[0]);
    assert.equal((await call(a,{...create,document:{...reviewed,timezone:'UTC'}})).status,409);
    assert.equal((await call(a,{...review,revision:3})).status,409);
    assert.equal((await scan(a)).status,403);
    assert.equal(scans,1);
    const persisted=await pool.query(
      'select d.revision,d.document,d.capabilities,m.role,t.name,t.slug,t.timezone,t.currency,b.business_type '
      +'from public.owner_setup_documents d join public.tenant_members m using(tenant_id) '
      +'join public.tenants t on t.id=d.tenant_id join public.business_profiles b on b.tenant_id=d.tenant_id '
      +'where d.actor_id=$1 and m.user_id=$1 and d.tenant_id=$2',[a,tenant]);
    assert.deepEqual(persisted.rows,[{
      revision:3,document:reviewed,capabilities:ownerSetupCapabilities('TOURS_EXPERIENCES'),role:'BUSINESS_OWNER',
      name:reviewed.name,slug:reviewed.slug,timezone:reviewed.timezone,currency:reviewed.currency,business_type:reviewed.businessType,
    }]);
    assert.equal(Number((await pool.query('select count(*) from public.tenants')).rows[0].count),before+1);
    await pool.query("update public.tenant_members set role='BUSINESS_STAFF' where user_id=$1",[a]);
    assert.equal((await call(a)).status,403);
    assert.equal((await call(a,create)).status,403);
    await pool.query("update public.tenant_members set role='BUSINESS_OWNER' where user_id=$1",[a]);
    assert.deepEqual(await call(a),attempts[0]);

    // A duplicate slug rolls back everything. The original draft is editable.
    assert.equal((await call(b,{...review,revision:0})).data.revision,1);
    assert.equal((await call(b,{...create,revision:1})).status,409);
    assert.equal((await call(b)).data.profile,null);
    const updated={...reviewed,slug:'setup-'+b};
    assert.equal((await call(b,{...review,document:updated})).data.revision,2);
    const concurrent=await Promise.all([
      call(b,{...create,document:updated}),
      call(b,{name:'Legacy',slug:'legacy-'+b,timezone:'UTC',currency:'USD',businessType:'HOUSEKEEPING',idempotencyKey:'legacy-'+b},'/api/businesses'),
    ]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,403]);
    assert.equal(Number((await pool.query('select count(*) from public.tenants')).rows[0].count),before+2);
    assert.equal(Number((await pool.query('select count(*) from public.tenant_members where user_id=$1',[b])).rows[0].count),1);

    const competing=await Promise.all([call(c,save),call(c,{...save,document:{...doc,name:'Second tab'}})]);
    assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await call(c),competing.find(r=>r.status===200));
    console.log('PASS owner setup HTTP + PostgreSQL: actor isolation, CAS, review binding, immutable readback, lost acknowledgment, legacy race and rollback');
  }finally{
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
}
