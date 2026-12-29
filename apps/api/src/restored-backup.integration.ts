// A database restored from a backup passes the same checks as its original.
// Dumps the given disposable database, restores it next to it and removes the copy again.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import {createMigrationAttestationReader,MIGRATION_ATTESTATION_HEAD} from './migration-attestation';
import {checkOwnerSchema} from './production-owner';

assert.equal(process.env.RESTORED_BACKUP_LOCAL_TEST,'1');
if(process.env.CI==='true'){assert.equal(process.env.PGHOST,'localhost');assert.equal(process.env.PGPORT,'5432');}
else{assert.equal(process.env.PGHOST,'127.0.0.1');assert.equal(process.env.PGPORT,'55436');}
const source=process.env.PGDATABASE??'',copy=source+'_copy';
assert.match(source,/^lumin_restored_backup_[a-z0-9]+$/);
for(const key of ['DATABASE_URL','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS'])assert.ok(!process.env[key]);

const constraint='payment_attempt_intents_provider_intent_id_check',tenant='86000000-0000-4000-8000-000000000001',service='86000000-0000-4000-8000-000000000002';
const step=await readFile(new URL('../../../supabase/migrations/0186_restorable_payment_contract.sql',import.meta.url),'utf8');
const [before,after]=[/previous text := '([0-9a-f]{32})'/,/previous, '([0-9a-f]{32})'/].map(part=>step.match(part)![1]!);
const run=(command:string,...args:string[])=>execFileSync(command,args,{stdio:['ignore','ignore','inherit']});
const accepted=async(pool:Pool)=>{
 const read=createMigrationAttestationReader(pool);
 assert.equal((await read()).migrationHead,MIGRATION_ATTESTATION_HEAD);
 await checkOwnerSchema(pool,read);await checkOwnerSchema(pool,read,true);
};
const refused=async(pool:Pool)=>{
 const read=createMigrationAttestationReader(pool);
 await assert.rejects(read(),/MIGRATION_ATTESTATION_SCHEMA_MISMATCH/);
 await assert.rejects(checkOwnerSchema(pool,read),/Production owner schema not verified/);
};

const admin=new Pool({database:'postgres',max:1}),original=new Pool({max:2}),folder=await mkdtemp(join(tmpdir(),'lumin-backup-'));
let restored:Pool|undefined;
try{
 await original.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Backup','restored-backup','UTC','USD')",[tenant]);
 await original.query("insert into public.services(id,tenant_id,archetype,name,currency,base_price) values($1,$2,'simple','Backup','USD',5000)",[service,tenant]);
 await original.query("insert into public.service_addons(tenant_id,service_id,addon_key,name,price) values($1,$2,'extra','Extra',900)",[tenant,service]);
 await accepted(original);

 const file=join(folder,'backup.dump');
 run('pg_dump','-Fc','-f',file,'-d',source);
 await admin.query(`create database ${copy} template template0`);
 run('pg_restore','--exit-on-error','-d',copy,file);
 restored=new Pool({database:copy,max:2});
 assert.deepEqual((await restored.query('select s.name,s.base_price::int price,a.name extra from public.services s join public.service_addons a on a.service_id=s.id where s.tenant_id=$1',[tenant])).rows,
  [{name:'Backup',price:5000,extra:'Extra'}]);
 await accepted(restored);
 console.log('PASS restored backup: data, schema attestation and production start check');

 // The condition is the one from 0104, and the contract is as strict as before.
 await restored.query('create table public.intent_samples(like public.payment_attempt_intents including constraints)');
 const allowed=async(value:string)=>restored!.query('insert into public.intent_samples values(gen_random_uuid(),gen_random_uuid(),$1,now())',[value]).then(()=>true,error=>{assert.equal(error.code,'23514');return false;});
 const samples:[string,boolean][]=[['a',true],['a'.repeat(255),true],['pi_a b',true],['',false],['a'.repeat(256),false],[' a',false],['a ',false],['a\nb',false],['a\u007fb',false]];
 for(const [value,ok] of samples)assert.equal(await allowed(value),ok,JSON.stringify(value.slice(0,8))+' '+value.length);
 await restored.query('drop table public.intent_samples');
 const rewrite=(condition:string)=>restored!.query(`alter table public.payment_attempt_intents drop constraint if exists ${constraint}, add constraint ${constraint} check(${condition})`);
 const same="provider_intent_id=btrim(provider_intent_id) and provider_intent_id !~ '[[:cntrl:]]'";
 await rewrite(`length(provider_intent_id)>=1 and length(provider_intent_id)<=256 and ${same}`);await refused(restored);
 await restored.query(`alter table public.payment_attempt_intents drop constraint ${constraint}`);await refused(restored);
 await rewrite(`length(provider_intent_id)>=1 and length(provider_intent_id)<=255 and ${same}`);await accepted(restored);
 console.log('PASS same condition; a longer or missing check is refused on the copy');

 // A copy of an older backup already has the short text, but still expects the long one.
 const {rows:[contract]}=await restored.query("select pg_get_functiondef('lumin.payment_readiness_contract()'::regprocedure) definition");
 assert.equal(contract.definition.split(after).length,2);
 await restored.query(contract.definition.replace(after,before));await refused(restored);
 await restored.query(step);await accepted(restored);
 console.log('PASS the step repairs a copy that was restored from an older backup');
}finally{
 await rm(folder,{recursive:true,force:true});
 await restored?.end();await original.end();
 // The server waits for connections that are just closing. Forcing it would end them under the pool.
 await admin.query(`drop database if exists ${copy}`);await admin.end();
}
