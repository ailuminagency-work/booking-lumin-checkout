// Run with "node examples/aruba-catamaran/test-db.mjs". PostgreSQL server and
// client tools must be on PATH, or set CHARTER_PG_BIN to their bin directory.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { testServiceRequests } from "./test-services-db.mjs";

const runFile = promisify(execFile);
const repo = fileURLToPath(new URL("../../", import.meta.url));
const tempRoot = realpathSync(tmpdir());
const root = mkdtempSync(join(tempRoot, "lumin-charter-test-"));
const data = join(root, "postgres");
const database = "lumin_charter_regression";
const tenant = "68aae252-b39c-46b7-93af-9827b496ca01";
const guestA = "a".repeat(64);
const guestB = "b".repeat(64);
const contact = {name:"Test Charter Guest", email:"charter@example.com"};
const target = "set aruba_catamaran.target = 'booking-lumin-staging'";
const owner = "select public.aruba_catamaran_pilot_owner()";
const example = "examples/aruba-catamaran";
const privateLog = openSync(join(root, "controller.log"), "a", 0o600);
const env = {...process.env};
for (const key of Object.keys(env)) if (/^PG/i.test(key)) delete env[key];
Object.assign(env, {
  PGHOST:"127.0.0.1", PGUSER:"postgres", PGDATABASE:database, PGPASSWORD:randomBytes(32).toString("hex"),
  PGCONNECT_TIMEOUT:"5", PGOPTIONS:"-c statement_timeout=60000 -c lock_timeout=10000",
  LC_MESSAGES:"C", LANG:"C",
});
function binary(name) {
  if (!process.env.CHARTER_PG_BIN) return name;
  return join(process.env.CHARTER_PG_BIN, name + (process.platform === "win32" ? ".exe" : ""));
}
const options = {cwd:repo, env, windowsHide:true, timeout:90000, maxBuffer:8*1024*1024, encoding:"utf8"};
async function psql(...args) {
  const {stdout} = await runFile(binary("psql"), ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", ...args], options);
  return stdout.trim();
}
function sql(query) { return psql("-c", query); }
function quote(value) { return "'" + value.replaceAll("'", "''") + "'"; }
function asGuest(op, payload, session) {
  return "select public.aruba_catamaran_pilot(" + [op,JSON.stringify(payload),session].map(quote).join(",") + ")";
}
async function rpc(op, payload, session = guestA) {
  return JSON.parse(await sql("set role service_role; " + asGuest(op, payload, session)));
}
const ownerBookings = async () => (JSON.parse(await sql("set role service_role; " + owner))).bookings;
function expected(code) {
  return error => typeof error.stderr === "string" && error.stderr.split(/\r?\n/).some(line => line.includes("ERROR:") && line.trimEnd().endsWith(code));
}
async function choosePort() {
  const socket = createServer();
  await new Promise((ok, fail) => { socket.once("error", fail); socket.listen(0, "127.0.0.1", ok); });
  const port = socket.address().port;
  await new Promise((ok, fail) => socket.close(e => e ? fail(e) : ok()));
  return String(port);
}
function control(args) {
  // A Windows postmaster can retain pipe handles from a successful controller.
  const run = spawnSync(binary("pg_ctl"), ["-D",data,"-w","-t","30",...args], {...options,stdio:["ignore",privateLog,privateLog]});
  if (run.error) throw run.error;
  assert.equal(run.status, 0, "PostgreSQL controller failed: " + args.at(-1));
}

let initialized = false;
try {
  env.PGPORT = await choosePort();
  const pwfile = join(root,"password");
  writeFileSync(pwfile, env.PGPASSWORD + "\n", {flag:"wx",mode:0o600});
  await runFile(binary("initdb"), ["-D",data,"-U","postgres","-A","scram-sha-256","--pwfile",pwfile,"--no-locale","--encoding=UTF8"], options);
  initialized = true;
  control(["-l",join(root,"postgres.log"),"-o","-h 127.0.0.1 -p " + env.PGPORT + " -c unix_socket_directories=","start"]);
  // This test creates the database only inside the cluster it just initialized.
  const actualData = await psql("-d","postgres","-c","show data_directory");
  assert.equal(realpathSync(actualData), realpathSync(data));
  await psql("-d","postgres","-c","create database " + database);
  const migrations = readdirSync(join(repo,"supabase/migrations")).filter(n => /^\d{4}_.+\.sql$/.test(n)).sort();
  // Each numbered migration commits its own transaction and attests the shared schema.
  await psql("-f","supabase/tests/local_harness.sql", ...migrations.flatMap(n => ["-f", "supabase/migrations/"+n]));
  console.log("Applied the local auth harness and " + migrations.length + " shared migrations.");

  await assert.rejects(psql("-f", example+"/domain.sql"), expected("STAGING_TARGET_REQUIRED"));
  await psql("-c",target,"-f",example+"/domain.sql");
  await assert.rejects(psql("-f", example+"/owner-read.sql"), expected("STAGING_TARGET_REQUIRED"));
  await psql("-c",target,"-f",example+"/domain.sql","-f",example+"/owner-read.sql","-f",example+"/owner-read.sql");
  await testServiceRequests({psql, sql, quote, expected, target, guestA, guestB});
  for (const role of ["anon","authenticated"]) {
    await assert.rejects(sql("set role "+role+"; "+owner), expected("permission denied for function aruba_catamaran_pilot_owner"));
    await assert.rejects(sql("set role "+role+"; "+asGuest("catalog",{},guestA)), expected("permission denied for function aruba_catamaran_pilot"));
  }
  await assert.rejects(sql("set role service_role; select 1 from aruba_life_charter_staging.charters"),
    expected("permission denied for schema aruba_life_charter_staging"));
  await assert.rejects(rpc("catalog",{},"short"), expected("INVALID_INPUT"));
  assert.deepEqual(await ownerBookings(), []);
  const {departures} = await rpc("catalog",{});
  assert.ok(departures.length >= 58 && departures.length <= 60);
  assert.equal(new Set(departures.map(d => d.id)).size, departures.length);
  const vessels = new Map([["Sea Glass", ["sea-glass","09",2,42,84000]], ["Blue Horizon", ["blue-horizon","14",3,60,126000]]]);
  for (const d of departures) {
    const [slug,hour,hours,capacity,price] = vessels.get(d.vessel);
    const local = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Aruba",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(d.start));
    const parts = Object.fromEntries(local.map(({type,value}) => [type,value]));
    assert.equal(d.id, slug+":"+parts.year+"-"+parts.month+"-"+parts.day);
    assert.equal(parts.hour+parts.minute, hour+"00");
    assert.equal(Date.parse(d.end)-Date.parse(d.start), hours*3600000);
    assert.deepEqual([d.capacity,d.totalCents,d.currency,d.available],[capacity,price,"USD",true]);
  }
  const [first,second,third] = departures.slice(4,7);
  const hold = {departureId:first.id,guests:first.capacity,attempt:"private-charter-01"};
  await assert.rejects(rpc("hold",{...hold,totalCents:1}), expected("INVALID_INPUT"));
  await assert.rejects(rpc("hold",{...hold,guests:first.capacity+1}), expected("INVALID_INPUT"));
  const competing = await Promise.allSettled([guestA,guestB].map(session => rpc("hold",hold,session)));
  assert.equal(competing.filter(r => r.status === "fulfilled").length, 1);
  assert.ok(expected("UNAVAILABLE")(competing.find(r => r.status === "rejected").reason));
  const winner = competing[0].status === "fulfilled" ? guestA : guestB;
  const stranger = winner === guestA ? guestB : guestA;
  const held = competing.find(r => r.status === "fulfilled").value;
  assert.deepEqual([held.state,held.paymentState,held.guests,held.totalCents,held.guest],["held","unpaid",first.capacity,first.totalCents,null]);
  assert.deepEqual(await rpc("hold",hold,winner),held);
  assert.deepEqual(await ownerBookings(), []);
  const lookup = {reference:held.reference};
  await assert.rejects(rpc("read",lookup,stranger),expected("NOT_FOUND"));
  await assert.rejects(rpc("confirm",{...lookup,...contact},stranger),expected("NOT_FOUND"));
  await assert.rejects(rpc("hold",{...hold,guests:1},winner),expected("CONFLICT"));
  await assert.rejects(rpc("confirm",{...lookup,...contact,email:"guest@live-domain.com"},winner),expected("INVALID_INPUT"));
  const confirm = () => rpc("confirm",{...lookup,...contact},winner);
  const [receipt,duplicate] = await Promise.all([confirm(),confirm()]);
  assert.deepEqual(receipt,duplicate);
  assert.deepEqual([receipt.state,receipt.paymentState,receipt.guest],["confirmed","succeeded",contact]);
  assert.deepEqual(await rpc("read",lookup,winner),receipt);
  await assert.rejects(rpc("confirm",{...lookup,...contact,name:"Another Test Guest"},winner),expected("CONFLICT"));
  const [ownerReceipt] = await ownerBookings();
  assert.deepEqual(ownerReceipt,{
    reference:held.reference,vessel:first.vessel,start:first.start,end:first.end,guests:first.capacity,guest:contact,
    totalCents:first.totalCents,currency:"USD",state:"confirmed",paymentState:"succeeded",allocation:"consumed",
  });
  const bookedRow = "tenant_id=" + quote(tenant) + " and reference=" + quote(held.reference);
  // Mutate one fact per transaction. The expected failure closes the connection
  // and rolls the change back; the actual guest still owns the original receipt.
  for (const mutation of [
    "update public.bookings set state='completed' where " + bookedRow,
    "update public.bookings set state='cancelled' where " + bookedRow,
    "update public.payments set amount=amount+1 where id=(select payment_id from public.bookings where "+bookedRow+")",
  ]) {
    await assert.rejects(sql("begin; "+mutation+"; set local role service_role; "+asGuest("read",lookup,winner)+"; rollback"), expected("PILOT_UNAVAILABLE"));
  }
  assert.deepEqual(await rpc("read",lookup,winner),receipt);
  assert.equal(await sql("select (select count(*) from public.bookings where tenant_id='"+tenant+"'), (select count(*) from public.payments where tenant_id='"+tenant+"'), (select count(*) from public.durable_outbox where tenant_id='"+tenant+"')"),"1|1|1");
  console.log("Verified RPC permissions, catalog, exclusive holds, session binding, confirmation retries, owner readback and refusal of unsupported receipts.");

  const newHold = {departureId:second.id,guests:2,attempt:"expired-charter-02"};
  const expiring = await rpc("hold",newHold);
  await sql("update public.resource_reservations rr set expires_at=clock_timestamp()-interval '1 second' from public.bookings b where rr.booking_id=b.id and b.tenant_id='"+tenant+"' and b.reference="+quote(expiring.reference));
  assert.equal((await rpc("read",{reference:expiring.reference})).state,"expired");
  await assert.rejects(rpc("confirm",{reference:expiring.reference,...contact}),expected("EXPIRED"));
  assert.equal((await rpc("hold",newHold)).state,"expired");
  assert.equal((await rpc("hold",{...newHold,attempt:"fresh-charter-03"},guestB)).state,"held");
  const retryHold = {departureId:third.id,guests:1,attempt:"repeat-charter-04"};
  const sameAttempt = await Promise.all([rpc("hold",retryHold),rpc("hold",retryHold)]);
  assert.deepEqual(sameAttempt[0],sameAttempt[1]);
  assert.equal((await ownerBookings()).length,1);
  // Exercise the owner limit using ordinary charter checkouts in this disposable DB.
  // A single transaction gives the 50 new payments equal timestamps, testing the tie-break too.
  await sql(`set role service_role; do $$
    declare d jsonb; receipt jsonb; n integer:=0; session_key constant text := repeat('c',64);
    begin
      for d in select value from jsonb_array_elements(public.aruba_catamaran_pilot('catalog','{}',session_key)->'departures')
        where (value->>'available')::boolean and (value->>'start')::timestamptz>now()+interval '2 hours' limit 50
      loop
        n:=n+1;
        receipt:=public.aruba_catamaran_pilot('hold',jsonb_build_object('departureId',d->>'id','guests',1,'attempt','bounded-owner-'||n),session_key);
        perform public.aruba_catamaran_pilot('confirm',jsonb_build_object('reference',receipt->>'reference','name','Test Owner Guest','email','bound@example.org'),session_key);
      end loop;
      if n<>50 then raise exception 'expected 50 additional synthetic bookings'; end if;
    end $$`);
  const bounded = await ownerBookings();
  assert.equal(bounded.length,50);
  assert.ok(bounded.every(r => r.reference !== held.reference && r.paymentState === "succeeded" && r.allocation === "consumed"));
  assert.equal(new Set(bounded.map(r => r.reference)).size,50);
  assert.deepEqual(await ownerBookings(),bounded);
  console.log("Verified expiry, departure reclamation, simultaneous same-attempt retry and the 50-confirmation owner limit.");
} finally {
  try {
    if (initialized) {
      const status = spawnSync(binary("pg_ctl"),["-D",data,"status"],{...options,stdio:"ignore"});
      if (status.error) throw status.error;
      if (status.status === 0) control(["-m","fast","stop"]);
      else assert.equal(status.status, 3, "Could not verify that the disposable server stopped.");
    }
  } finally {
    closeSync(privateLog);
  }
  const resolved = realpathSync(root);
  assert.equal(dirname(resolved), tempRoot);
  assert.ok(basename(resolved).startsWith("lumin-charter-test-") && resolved === resolve(root));
  rmSync(resolved,{recursive:true,force:true,maxRetries:3});
}
