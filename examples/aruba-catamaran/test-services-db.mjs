import assert from "node:assert/strict";

// Called only by test-db.mjs inside its newly created private PostgreSQL cluster.
export async function testServiceRequests({psql, sql, quote, expected, target, guestA, guestB}) {
  const file = "examples/aruba-catamaran/services.sql";
  await assert.rejects(psql("-f",file),expected("STAGING_TARGET_REQUIRED"));
  await psql("-c",target,"-f",file,"-f",file);
  const rpcQuery = (operation,payload,session) =>
    "select public.aruba_life_service_pilot("+[operation,JSON.stringify(payload),session].map(quote).join(",")+")";
  const ownerQuery = "select public.aruba_life_service_owner()";
  const reviewQuery = payload => "select public.aruba_life_service_review("+quote(JSON.stringify(payload))+")";
  const asService = async query => JSON.parse(await sql("set role service_role; "+query));
  const rpc = (operation,payload,session=guestA) => asService(rpcQuery(operation,payload,session));
  const read = (reference,session=guestA) => rpc("service_read",{reference},session);
  const owner = () => asService(ownerQuery);
  const date = await sql("select ((now() at time zone 'America/Aruba')::date+2)::text");
  const baseline = await sql("select (select count(*) from public.bookings),(select count(*) from public.payments),"+
    "(select count(*) from public.resource_reservations)");
  assert.deepEqual(await owner(),{requests:[]});
  const ids = ["jet-ski","private-charter","the-bonanza-lounge","party-bus","waterpark-transport"];
  const {services} = await rpc("service_catalog",{});
  assert.deepEqual(services.map(s=>s.id), ids);
  const form = {serviceId:ids[0],date,guests:3,name:"Staging Guest",email:"Aruba@Example.org",notes:"Test group",requestKey:"request-service-test-00"};
  for (const change of [{name:" "},{guests:0},{guests:1.5},{guests:"2"},{guests:1000},{serviceId:"catamaran"},
    {date:"2025-02-31"},{date:"1900-01-01"},{date:"2999-01-01"},{email:"user@livebusiness.com"},{notes:"x".repeat(1001)},
    {paid:true},{status:"confirmed"},{requestKey:""}]) {
    await assert.rejects(rpc("service_request",{...form,...change}),expected("INVALID_INPUT"));
  }
  const receipts=[];
  for (const {id,name} of services) {
    const request = {...form,serviceId:id,requestKey:"aruba-synthetic-"+id};
    const results = await Promise.all([rpc("service_request",request),rpc("service_request",request)]);
    const first=results[0];
    assert.deepEqual(results[1],first);
    assert.deepEqual(first,{serviceId:id,serviceName:name,date,guests:3,status:"requested",reference:first.reference});
    assert.match(first.reference,/^[a-f0-9-]{36}$/);
    assert.deepEqual(await read(first.reference),first);
    await assert.rejects(read(first.reference,guestB),expected("NOT_FOUND"));
    await assert.rejects(rpc("service_request",{...request,notes:"different notes"}),expected("CONFLICT"));
    const row = (await owner()).requests.find(r=>r.reference===first.reference);
    assert.deepEqual(row,{...first,name:form.name,email:"aruba@example.org",notes:"Test group"});
    const reviewed={...first,status:"reviewed"};
    assert.deepEqual(await asService(reviewQuery({reference:first.reference})),reviewed);
    const stamp = await sql("select reviewed_at from aruba_life_services_staging.requests where reference="+quote(first.reference));
    assert.deepEqual(await asService(reviewQuery({reference:first.reference})),reviewed);
    assert.equal(await sql("select reviewed_at from aruba_life_services_staging.requests where reference="+quote(first.reference)),stamp);
    assert.deepEqual(await read(first.reference),reviewed);
    assert.deepEqual(await rpc("service_request",request),reviewed);
    receipts.push(first.reference);
  }
  const rows = (await owner()).requests;
  assert.equal(rows.length,5);
  assert.equal(new Set(receipts).size,5);
  assert.ok(rows.every(r=>r.status==="reviewed"));
  assert.deepEqual(await sql("select (select count(*) from public.bookings),(select count(*) from public.payments),"+
    "(select count(*) from public.resource_reservations)"),baseline);
  await assert.rejects(rpc("service_owner_review",{reference:receipts[0]}),expected("INVALID_INPUT"));
  await assert.rejects(asService(reviewQuery({reference:receipts[0],status:"confirmed"})),expected("INVALID_INPUT"));
  for (const role of ["anon","authenticated"]) {
    for (const [query,fn] of [[rpcQuery("service_catalog",{},guestA),"aruba_life_service_pilot"],
      [ownerQuery,"aruba_life_service_owner"],[reviewQuery({reference:receipts[0]}),"aruba_life_service_review"]]) {
      await assert.rejects(sql("set role "+role+"; "+query),expected("permission denied for function "+fn));
    }
  }
  await assert.rejects(sql("set role service_role; select * from aruba_life_services_staging.requests"),
    expected("permission denied for schema aruba_life_services_staging"));
  console.log("Verified five persisted service enquiries, concurrent retries, isolated reads, owner review/readback, and unchanged booking, payment and reservation counts.");
}
