// This private cluster contains synthetic rental inventory only.
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, realpathSync, openSync, closeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

export const folder = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(folder, '../..');
const root = join(homedir(), '.booking-lumin-local', 'island-stays-v1');
const cluster = join(root, 'postgres');
const passwordFile = join(root, 'cluster-key');
const port = 55439;
const bin = process.env.ISLAND_PG_BIN || (process.platform === 'win32' ? join(homedir(), 'scoop/apps/postgresql/current/bin') : '');
function run(tool, args, password) {
  const command = bin ? join(bin, tool + (process.platform === 'win32' ? '.exe' : '')) : tool;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME: homedir(), PGPASSWORD: password };
  if (tool === 'pg_ctl' && args.includes('start')) {
    // A detached Windows postmaster may retain a pipe inherited from pg_ctl.
    const log = openSync(join(root, 'controller.log'),'a',0o600);
    try { return execFileSync(command,args,{env,windowsHide:true,stdio:['ignore',log,log]}); }
    finally { closeSync(log); }
  }
  return execFileSync(command, args, {env, windowsHide: true, encoding: 'utf8', stdio: ['ignore','pipe','pipe']});
}
export async function openDatabase(test = false) {
  mkdirSync(root, {recursive:true, mode:0o700});
  if (!existsSync(passwordFile)) writeFileSync(passwordFile, randomBytes(32).toString('hex'), {flag:'wx', mode:0o600});
  const password = readFileSync(passwordFile,'utf8').trim();
  if (!existsSync(join(cluster,'PG_VERSION'))) run('initdb',['-D',cluster,'-U','postgres','-A','scram-sha-256','--pwfile',passwordFile,'--no-locale','--encoding=UTF8'],password);
  try { run('pg_ctl',['-D',cluster,'status'],password); }
  catch { run('pg_ctl',['-D',cluster,'-l',join(root,'postgres.log'),'-o',"-h 127.0.0.1 -p "+port+" -c unix_socket_directories=","-w","start"],password); }
  const connection = {host:'127.0.0.1', port, user:'postgres',password, database:'postgres', connectionTimeoutMillis:5000};
  const admin = new pg.Client(connection);
  await admin.connect();
  const runId = test ? process.env.ISLAND_TEST_RUN : undefined;
  if (runId && !/^[a-z0-9]{1,20}$/.test(runId)) throw Error('Invalid disposable test name.');
  const name = test ? 'lumin_islands_test' + (runId ? '_'+runId : '') : 'lumin_islands_preview';
  try {
    const actual = (await admin.query("select current_setting('data_directory') path")).rows[0].path;
    if (realpathSync(actual) !== realpathSync(cluster)) throw Error('Unexpected local database cluster.');
    if (!(await admin.query('select 1 from pg_database where datname=$1',[name])).rowCount) await admin.query('create database '+name);
  } finally { await admin.end(); }
  const pool = new pg.Pool({...connection,database:name,max:8});
  const guard = await pool.connect();
  try {
    await guard.query('select pg_advisory_lock(55001455)');
    await guard.query('create schema if not exists island_preview; create table if not exists island_preview.applied(name text primary key)');
    const migrations = join(repo,'supabase/migrations');
    const files = [join(repo,'supabase/tests/local_harness.sql'),...readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort().map(n=>join(migrations,n))];
    const applied = new Set((await guard.query('select name from island_preview.applied')).rows.map(x=>x.name));
    for (const file of files) {
      if (applied.has(basename(file))) continue;
      run('psql',['-X','-q','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','postgres','-d',name,'-f',file],password);
      await guard.query('insert into island_preview.applied values($1)',[basename(file)]);
    }
  } finally { await guard.query('select pg_advisory_unlock(55001455)'); guard.release(); }
  return pool;
}
if (process.argv.includes('--prepare')) {
  const pool = await openDatabase(process.argv.includes('--test'));
  console.log('Isolated database ready:',(await pool.query('select count(*) n from island_preview.applied')).rows[0].n,'schema files');
  await pool.end();
}
