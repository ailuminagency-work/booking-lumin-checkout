import {expect,it,vi} from 'vitest';
import {withRestoreCopy} from './restored-backup-copy';

it.each(['42P04','ECONNRESET'])('never restores or drops after CREATE fails with %s',async code=>{
 const error=Object.assign(new Error('CREATE failed'),{code});
 const query=vi.fn().mockRejectedValueOnce(error);
 const verify=vi.fn();
 await expect(withRestoreCopy(query,verify)).rejects.toBe(error);
 expect(query).toHaveBeenCalledTimes(1);
 expect(query).toHaveBeenCalledWith(expect.stringMatching(/^create database lumin_restore_copy_[0-9a-f]{32} template template0$/));
 expect(verify).toHaveBeenCalledTimes(0);
});

it.each([false,true])('cleans up exactly the created copy (restore failure = %s)',async fail=>{
 const events:string[]=[];
 const run=withRestoreCopy(async sql=>{events.push(sql);},async name=>{
  events.push(name);
  if(fail)throw new Error('restore failed');
 });
 if(fail)await expect(run).rejects.toThrow('restore failed');
 else await run;
 const name=events[1];
 expect(name).toMatch(/^lumin_restore_copy_[0-9a-f]{32}$/);
 expect(events).toEqual([`create database ${name} template template0`,name,`drop database ${name}`]);
});
