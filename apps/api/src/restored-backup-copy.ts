import {randomUUID} from 'node:crypto';

export async function withRestoreCopy(query:(sql:string)=>Promise<unknown>,verify:(name:string)=>Promise<void>){
 // Independent of the source name and below PostgreSQL's 63-byte identifier limit.
 const name='lumin_restore_copy_'+randomUUID().replaceAll('-','');
 // A collision or uncertain CREATE outcome must never trigger cleanup.
 await query(`create database ${name} template template0`);
 try{
  await verify(name);
 }finally{
  await query(`drop database ${name}`);
 }
}
