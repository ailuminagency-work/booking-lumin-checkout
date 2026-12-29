// Run with the existing local-only network guard. This never loads cloud credentials.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {createOwnerMediaApi} from '../apps/api/src/owner-media';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
const image='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMuIAAAAASUVORK5CYII=';
const replacement='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const {detail,shared}=await prepareRuntimeFixtures(pool,'https://checkout.wave8.example.test');
  const {actor,tenant}=detail.owner,serviceId=detail.service.id;
  const media=createOwnerMediaApi(pool);
  const upload={action:'upload',mimeType:'image/png',contentBase64:image,altText:'Service photo'};
  const write=body=>media.write(actor,tenant,body);
  const assetId=(await write(upload)).assets[0].id;
  const other=(await media.write(shared.owner.actor,shared.owner.tenant,upload)).assets[0].id;
  const bind={action:'setCover',serviceId,assetId,expectedAssetId:null};
  await assert.rejects(write({...bind,assetId:other}),{code:'NOT_AVAILABLE'});
  await assert.rejects(write({...bind,serviceId:shared.service.id}),{code:'NOT_AVAILABLE'});
  await assert.rejects(media.content(shared.owner.actor,tenant,assetId),{code:'FORBIDDEN'});
  const race=await Promise.allSettled([write(bind),write(bind)]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.find(r=>r.status==='rejected').reason.code,'CONFLICT');
  await assert.rejects(write({action:'delete',assetId}),{code:'CONFLICT'});
  await write({action:'replace',assetId,mimeType:'image/png',contentBase64:replacement});
  const fresh=createOwnerMediaApi(pool);
  assert.deepEqual((await fresh.read(actor,tenant)).covers,[{serviceId,assetId}]);
  assert.equal((await fresh.content(actor,tenant,assetId)).contentBase64,replacement);
  assert.deepEqual((await write({...bind,expectedAssetId:assetId,assetId:null})).covers,[]);
  const attached=await write({...upload,cover:{serviceId,expectedAssetId:null}});
  assert.equal(attached.assets.length,2);
  const linked=attached.covers[0].assetId;
  assert.notEqual(linked,assetId);
  await assert.rejects(write({...upload,cover:{serviceId,expectedAssetId:null}}),{code:'CONFLICT'});
  assert.equal((await fresh.read(actor,tenant)).assets.length,2);
  assert.equal((await pool.query('select count(*)::int n from public.media_object_bytes where tenant_id=$1',[tenant])).rows[0].n,2);
  await write({...bind,expectedAssetId:linked,assetId:null});
  await write({action:'delete',assetId:linked});
  assert.equal((await write({action:'delete',assetId})).assets.length,0);
  assert.deepEqual(await detail.read(),detail.initial);
  assert.equal((await fresh.content(shared.owner.actor,shared.owner.tenant,other)).contentBase64,image);
  console.log('PASS private media CRUD, assignment race, tenant isolation and unchanged published journey');
});
