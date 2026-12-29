// Launch, verify and dispose of a private loopback cluster. Never read ambient database credentials.
import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {mkdtemp,realpath,rm,writeFile,unlink} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {runLocalMigrations} from './phase-a-local-migrate.mjs';

async function loopbackPort(){
  const listener=createServer();
  await new Promise((ok,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',()=>ok()));
  const {port}=listener.address();
  await new Promise((ok,reject)=>listener.close(err=>err?reject(err):ok()));
  return port;
}

export async function withWaveOneDatabase(test){
  // This helper cannot be aimed at an existing DB even by changing environment variables.
  assert.ok(!Object.keys(process.env).some(k=>/^(DATABASE_URL|PG[A-Z_]+)$/i.test(k)),'Remove database overrides first');
  const host='127.0.0.1', port=await loopbackPort(), database='lumin_phase_a_wave1_'+randomBytes(6).toString('hex');
  const user='postgres', password=randomBytes(32).toString('hex');
  const directory=await mkdtemp(join(await realpath(tmpdir()),'lumin-wave1-'));
  const data=join(directory,'pgdata'), pwfile=join(directory,'pwfile');
  const options=(program,extra={})=>({
    windowsHide:true,encoding:'utf8',maxBuffer:8_000_000,timeout:90_000,
    // The Windows postgres grandchild would keep Node's inherited pipes open.
    stdio:program==='pg_ctl'?'ignore':'pipe',
    env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|comspec|temp|tmp|home|userprofile|systemdrive|windir|lang)$/i.test(k))),...extra},
  });
  const exec=(program,args,extra)=>execFileSync(program,args,options(program,extra));
  let pool, started=false;
  try{
    await writeFile(pwfile,password+'\n',{flag:'wx',mode:0o600});
    exec('initdb',['-D',data,'--no-sync','-E','UTF8','--locale=C','-U',user,'--auth=scram-sha-256','--pwfile='+pwfile]);
    await unlink(pwfile);
    exec('pg_ctl',['-w','-t','30','-D',data,'-l',join(directory,'postgres.log'),'-o','-F -h '+host+' -p '+port+' -c max_connections=24 -c unix_socket_directories=','start']);
    started=true;
    const config={host,port,user,password,max:6,connectionTimeoutMillis:5000,statement_timeout:20000};
    const bootstrap=new Pool({...config,database:'postgres'});
    let version;
    try{
      const state=(await bootstrap.query("select host(inet_server_addr()) as host,inet_server_port() as port,current_setting('data_directory') as dir,current_setting('server_version') as version")).rows[0];
      assert.deepEqual([state.host,state.port,await realpath(state.dir)],[host,port,await realpath(data)]);
      version=state.version;
      await bootstrap.query('create database '+database);
    }finally{await bootstrap.end();}
    pool=new Pool({...config,database});
    const files=await runLocalMigrations({PHASE_A_LOCAL_MIGRATE:'1',PGHOST:host,PGUSER:user,PGPORT:String(port),PGDATABASE:database},
      {log:()=>{},apply:()=>{}}); // Get the exact same ordered list, then replay in one password-bound process.
    const args=['-X','-v','ON_ERROR_STOP=1','-q','-w','-h',host,'-p',String(port),'-U',user,'-d',database];
    exec('psql',[...args,...files.flatMap(file=>['-f',relative(process.cwd(),file)])],{PGPASSWORD:password,PGCLIENTENCODING:'UTF8'});
    assert.deepEqual((await pool.query('select (select count(*)::int from public.tenants) tenants,(select count(*)::int from auth.users) users')).rows,[{tenants:0,users:0}]);
    const info={version,head:files.at(-1).split(/[\\/]/).at(-1),migrations:files.length-1};
    console.log('Fresh loopback PostgreSQL migration replay',info);
    return await test(pool,info);
  }finally{
    try{await pool?.end();}
    finally{
      // pg-pool can resolve end() before PostgreSQL has processed every disconnect.
      // Fast shutdown in that window terminates idle clients with SQLSTATE 57P01.
      let shutdownFailure;
      if(started){
        // Keep the event loop free to flush Terminate messages during the wait.
        const stop=mode=>promisify(execFile)('pg_ctl',['-D',data,'-w','-t','30','-m',mode,'stop'],options('pg_ctl'));
        try{await stop('smart');}
        catch(error){
          // Clean up a leaked connection without turning a shutdown failure into a pass.
          shutdownFailure=error;
          await stop('fast');
        }
      }
      assert.ok(directory.startsWith(join(await realpath(tmpdir()),'lumin-wave1-'))&&await realpath(directory)===directory);
      await rm(directory,{recursive:true,maxRetries:4,retryDelay:200});
      if(shutdownFailure)throw shutdownFailure;
    }
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  await withWaveOneDatabase(async pool=>assert.equal((await pool.query('select current_user as actor')).rows[0].actor,'postgres'));
}
