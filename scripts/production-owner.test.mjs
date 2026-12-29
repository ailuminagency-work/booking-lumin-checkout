import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler,{config} from '../apps/portal/netlify/functions/portal-session.mjs';

test('production session requires the configured host, matching origin and same-origin fetch',async t=>{
  const owner='https://portal.example.com', staging='https://booking-lumin-portal-staging.netlify.app';
  const vars={BOOKING_LUMIN_ENV:'production',BOOKING_LUMIN_OWNER_ORIGIN:owner,BOOKING_LUMIN_PRODUCTION_OWNER:'1'};
  for(const [key,value] of Object.entries(vars)){
    const before=process.env[key];
    t.after(()=>{if(before===undefined)delete process.env[key];else process.env[key]=before;});
    process.env[key]=value;
  }
  const run=(host=owner,origin=owner,site='same-origin')=>handler(new Request(host+config.path,{
    method:'POST',headers:{origin,'sec-fetch-site':site,'x-portal-session':'begin'},
  }));
  const good=await run();
  assert.equal(good.status,200);
  assert.match(good.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/);
  assert.equal(good.headers.get('cache-control'),'no-store');
  assert.equal((await run(owner,staging)).status,403);
  assert.equal((await run(owner,owner,'cross-site')).status,403);
  assert.equal((await run(staging,staging)).status,403);
  process.env.BOOKING_LUMIN_OWNER_ORIGIN=staging;
  assert.equal((await run(staging,staging)).status,403);
  delete process.env.BOOKING_LUMIN_PRODUCTION_OWNER;
  assert.equal((await run()).status,403);
  assert.equal((await run(staging,staging)).status,403);
});
