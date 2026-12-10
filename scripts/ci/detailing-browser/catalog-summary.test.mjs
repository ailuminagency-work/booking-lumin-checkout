import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarizeCatalog} from './catalog-summary.mjs';
const head='a'.repeat(40),sample={source:head,portalSha256:'b'.repeat(64),status:'PASS',chrome:'158.0.0.0',widths:[320,375,390,430,768,1024,1280,1440,1920],mutations:2,pageErrors:[],readbackAfterReload:true,failedReadRecovered:true,unchangedWriteDetected:true,focusRestored:true,settingsDirectoryVerified:true};
test('qualifies the exact successful catalog receipt',()=>assert.match(summarizeCatalog(sample,head,'157'),/9 widths/));
for(const [key,value] of Object.entries({source:'c'.repeat(40),portalSha256:'',status:'PENDING',chrome:'',widths:[390],mutations:1,pageErrors:['error'],readbackAfterReload:false,failedReadRecovered:false,unchangedWriteDetected:false,focusRestored:false,settingsDirectoryVerified:false})){
 test('rejects incorrect '+key,()=>assert.throws(()=>summarizeCatalog({...sample,[key]:value},head,'157')));
}
