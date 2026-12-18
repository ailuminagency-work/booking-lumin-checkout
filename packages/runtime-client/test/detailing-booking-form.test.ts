import {expect,it,vi} from 'vitest';
import {createDetailingBookingFormOperations} from '../src/detailing-booking-form';

const id=(index:number)=>'da000000-0000-4000-8000-'+String(index).padStart(12,'0');
const tenant=id(1),flow=id(2),service=id(3),version=id(4),installation=id(5);
const draft={serviceId:service,expectedRevision:1,name:'Detailing form',presentation:{accentColor:'#4f46e5',layout:'stacked'}} as const;
const saved={...draft,schemaVersion:1,businessType:'AUTO_DETAILING',flowId:flow,revision:2};
const {expectedRevision,...draftReceipt}=saved;
const policy={schemaVersion:2,expectedDraftRevision:2,allowedOrigins:['https://checkout.example.test'],
 fulfillmentPolicy:{schemaVersion:1,locations:[{locationId:'shop',mode:'shop'}]}} as const;
const publication={flowId:flow,draftRevision:2,publication:{
 versionId:version,installationId:installation,renderSchemaVersion:7,hostedPath:'/checkout/detailing/flow/'+installation,
}};
const ok=(data:unknown)=>({status:200,value:{ok:true,data}});

it('loads only the requested tenant workspace and rejects an unrelated response',async()=>{
 const payload={schemaVersion:1,tenantId:tenant,offers:[],drafts:[],installations:[]};
 const send=vi.fn().mockResolvedValueOnce(ok(payload)).mockResolvedValueOnce(ok({...payload,tenantId:id(9)}));
 const client=createDetailingBookingFormOperations(send);
 await expect(client.readDetailingBookingFormWorkspace(tenant)).resolves.toEqual(payload);
 expect(send).toHaveBeenCalledWith({tenantId:tenant,path:'/api/detailing-booking-form-workspace',signal:undefined});
 await expect(client.readDetailingBookingFormWorkspace(tenant)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('saves an exact revision and refuses stale or substituted draft receipts',async()=>{
 const send=vi.fn().mockResolvedValueOnce(ok(draftReceipt)).mockResolvedValueOnce(ok({...draftReceipt,revision:1}));
 const client=createDetailingBookingFormOperations(send);
 await expect(client.saveDetailingBookingFormDraft(tenant,flow,draft)).resolves.toEqual(draftReceipt);
 expect(send).toHaveBeenCalledWith({tenantId:tenant,path:'/api/detailing-flows/'+flow+'/draft',body:draft,signal:undefined});
 await expect(client.saveDetailingBookingFormDraft(tenant,flow,draft)).rejects.toMatchObject({delivery:'unverified'});
});

it('validates the exact revision and explicit V2 link instead of a legacy route',async()=>{
 const send=vi.fn().mockResolvedValueOnce(ok(publication)).mockResolvedValueOnce(ok({
  ...publication,publication:{...publication.publication,hostedPath:'/checkout/flow/'+installation},
 }));
 const client=createDetailingBookingFormOperations(send);
 const input={...policy,allowedOrigins:[...policy.allowedOrigins],fulfillmentPolicy:{
  ...policy.fulfillmentPolicy,locations:policy.fulfillmentPolicy.locations.map(location=>({...location})),
 }};
 await expect(client.publishDetailingBookingForm(tenant,flow,input)).resolves.toEqual(publication);
 expect(send).toHaveBeenCalledWith({tenantId:tenant,path:'/api/detailing-flows/'+flow+'/fulfillment-publication',body:input,signal:undefined});
 await expect(client.publishDetailingBookingForm(tenant,flow,input)).rejects.toMatchObject({delivery:'unverified'});
});

it('distinguishes no current publication from a disabled gate or unverified response',async()=>{
 const send=vi.fn().mockResolvedValueOnce({status:404,value:{ok:false,code:'NOT_AVAILABLE'}})
  .mockResolvedValueOnce({status:422,value:{ok:false,code:'UNSUPPORTED_CONFIG'}})
  .mockResolvedValueOnce({status:404,value:{ok:false,code:'FORBIDDEN'}});
 const client=createDetailingBookingFormOperations(send);
 await expect(client.readDetailingBookingFormPublication(tenant,flow)).resolves.toBeNull();
 await expect(client.readDetailingBookingFormPublication(tenant,flow)).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG',delivery:'rejected'});
 await expect(client.readDetailingBookingFormPublication(tenant,flow)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('continues by the verified cursor and refreshes only the requested draft on any page',async()=>{
 const workspace={schemaVersion:1,tenantId:tenant,offers:[],drafts:[draftReceipt],installations:[],nextCursor:null};
 const send=vi.fn().mockResolvedValueOnce(ok(workspace)).mockResolvedValueOnce(ok(workspace))
  .mockResolvedValueOnce(ok({...workspace,drafts:[{...draftReceipt,flowId:id(9)}]}));
 const client=createDetailingBookingFormOperations(send);
 await expect(client.readDetailingBookingFormWorkspace(tenant,undefined,'draft:'+id(1))).resolves.toEqual(workspace);
 expect(send.mock.calls[0]?.[0].query).toEqual({cursor:'draft:'+id(1)});
 await expect(client.readDetailingBookingFormDraftWorkspace(tenant,flow)).resolves.toEqual(workspace);
 expect(send.mock.calls[1]?.[0].query).toEqual({flowId:flow});
 await expect(client.readDetailingBookingFormDraftWorkspace(tenant,flow)).rejects.toMatchObject({code:'UNVERIFIED'});
});
