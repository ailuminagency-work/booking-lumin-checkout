import {expect,it} from 'vitest';
import {OwnerBookingFormAnswers} from './index';

const id=(n:number)=>`14100000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const answers=[{fieldId:'custom_access',label:'Saved entry instructions',value:'Side door'}];
const saved={schemaVersion:1,tenantId:id(1),bookingId:id(2),status:'recorded',
 provenance:{flowId:id(3),versionId:id(4),draftRevision:1,renderSchemaVersion:9},answers};

it.each([5,6,9])('accepts a pinned historical result for version %s',renderSchemaVersion=>{
 const value={...saved,provenance:{...saved.provenance,renderSchemaVersion}};
 expect(OwnerBookingFormAnswers.parse(value)).toEqual(value);
});

it.each([
 {...saved,provenance:{...saved.provenance,renderSchemaVersion:8}},
 {...saved,provenance:{...saved.provenance,sessionId:id(5)}},
 {...saved,answers:[...answers,{...answers[0]}]},
 {...saved,answers:[{...answers[0],value:'x'.repeat(1001)}]},
 {...saved,customer:{email:'sample@example.test'}},
])('rejects unrecognized provenance, duplicate or oversized answers, and extra payloads',value=>{
 expect(OwnerBookingFormAnswers.safeParse(value).success).toBe(false);
});
