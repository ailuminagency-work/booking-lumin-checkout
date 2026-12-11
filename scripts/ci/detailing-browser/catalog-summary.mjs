import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function summarizeCatalog(r,head,migrations){
 assert.match(head,/^[a-f0-9]{40}$/);assert.match(migrations,/^[1-9][0-9]*$/);
 assert.equal(r.source,head);assert.match(r.portalSha256,/^[a-f0-9]{64}$/);assert.equal(r.status,'PASS');
 assert.match(r.chrome,/^\d+\.\d+\.\d+\.\d+$/);assert.deepEqual(r.widths,[320,375,390,430,768,1024,1280,1440,1920]);
 for(const key of ['readbackAfterReload','failedReadRecovered','unchangedWriteDetected','focusRestored','settingsDirectoryVerified'])assert.equal(r[key],true,key);
 assert.equal(r.mutations,2);assert.deepEqual(r.pageErrors,[]);
 return `Owner Services & Pricing passed on ${head} across 9 widths in Chrome ${r.chrome}. Two changes reconciled with PostgreSQL after ${migrations} migrations. An unchanged update and a failed read were both detected.`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(summarizeCatalog(JSON.parse(readFileSync(process.argv[2],'utf8')),process.argv[3],process.argv[4]));
