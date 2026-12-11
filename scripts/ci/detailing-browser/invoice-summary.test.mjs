import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeInvoice} from './invoice-summary.mjs';

const head='9'.repeat(40);
const receipt=()=>({commit:head,tree:'a'.repeat(40),portalSha256:'b'.repeat(64),downloadSha256:'c'.repeat(64),
  status:'PASS',unexpectedWrites:[],blockedExternal:[],pageErrors:[],issuance:1,documentRows:1,inspection:3,
  downloadBytes:380,lostAcknowledgementRecovered:true,expiredSessionRecovered:true,reloginReconciled:true,fits320:true,
  financialAndBookingRowsUnchanged:true,note:'private-contact@example.test',
  print:{nativeInvocations:1,pdfBytes:9500,pdfSha256:'d'.repeat(64),pdfPages:1,unissuedHidden:true,missingHidden:true,
    openerCleared:true,focusVerified:true,printMediaVerified:true,closedOnNavigation:true,closedOnReload:true,
    rowsUnchanged:true,fits320:true}});

test('discloses only public verification results',()=>{
  const summary=summarizeInvoice(receipt(),head,'157');
  assert.ok(summary.includes(head));
  assert.ok(!summary.includes('example.test'));
  assert.ok(summary.includes('one-page PDF'));
});

test('requires evidence from the actual print view',()=>{
  const {print,...rest}=receipt();
  assert.throws(()=>summarizeInvoice(rest,head,'157'));
  for(const [key,value] of Object.entries({nativeInvocations:0,pdfBytes:0,pdfSha256:'missing',pdfPages:0,
    unissuedHidden:false,missingHidden:false,openerCleared:false,focusVerified:false,printMediaVerified:false,
    closedOnNavigation:false,closedOnReload:false,rowsUnchanged:false,fits320:false})){
    assert.throws(()=>summarizeInvoice({...rest,print:{...print,[key]:value}},head,'157'));
  }
});

for(const [key,value] of Object.entries({commit:'f'.repeat(40),issuance:2,documentRows:0,downloadBytes:0,downloadSha256:'missing',
  inspection:1,lostAcknowledgementRecovered:false,expiredSessionRecovered:false,reloginReconciled:false,financialAndBookingRowsUnchanged:false,
  fits320:false,unexpectedWrites:['POST'],blockedExternal:['network'],pageErrors:['failed']})){
  test('rejects insufficient invoice evidence for '+key,()=>{
    assert.throws(()=>summarizeInvoice({...receipt(),[key]:value},head,'157'));
  });
}
