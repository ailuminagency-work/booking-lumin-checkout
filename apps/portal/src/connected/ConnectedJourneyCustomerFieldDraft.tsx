import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {ConnectedConditionalCustomerDraftPreview} from './ConnectedConditionalCustomerDraftPreview';
import {CopyInstallationSnippet} from './CopyInstallationSnippet';
import './booking-form-editor.css';
import {BusinessProfile} from '@lumin/contracts';
import {PaidJourneyCustomerFieldForm,PaidJourneyCustomerFieldRender} from '@lumin/workflow';
import {PAID_SIMPLE_ACCENT_COLORS,PaidJourneyDraftError,PublicationError,type RuntimeClient,type ServiceRow,type PaidJourneyCustomerFieldOwnerDraft,type PaidJourneyCustomerFieldOwnerPublication} from '@lumin/runtime-client';
export type JourneyCustomerFieldDraftClient=Pick<RuntimeClient,'businessProfile'|'authContextRevision'|'simpleOfferLocked'|'savePaidJourneyCustomerFieldDraft'|'loadPaidJourneyCustomerFieldDraft'|'paidJourneyCustomerFieldDraftState'>&Partial<Pick<RuntimeClient,'publishPaidJourneyCustomerFieldDraft'|'readPaidJourneyCustomerFieldOwnerPublication'|'paidJourneyCustomerFieldPublicationState'>>;
type Props={client:JourneyCustomerFieldDraftClient;tenantId:string;role?:string;staging:boolean;services:ServiceRow[];catalogLoading:boolean};
type Mutable<T>=T extends readonly (infer V)[]?Mutable<V>[]:T extends object?{ -readonly [K in keyof T]:Mutable<T[K]>}:T;
type Form=Mutable<PaidJourneyCustomerFieldForm>;
type Input={schemaVersion:2;serviceId:string;expectedRevision:number;form:Form};
const uuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const copy=<T,>(value:unknown):T=>JSON.parse(JSON.stringify(value)) as T;
const initialForm=():Form=>({name:'',presentation:{accentColor:'#4f46e5',layout:'stacked'},journey:{schemaVersion:1,stages:(['service','options','schedule','information','review_payment','confirmation'] as const).map(kind=>({id:kind,kind,label:kind==='information'?'Customer information':kind.replaceAll('_',' '),enabled:kind!=='options'}))},customerFields:[],fieldBindings:[]});
const blank=():Input=>({schemaVersion:2,serviceId:'',expectedRevision:0,form:initialForm()});
const storageKey=(tenant:string)=>'lumin.journey-fields:'+tenant;
function locator(tenant:string){try{const value=sessionStorage.getItem(storageKey(tenant));return value&&uuid(value)?value:'';}catch{return '';}}
function remember(tenant:string,id:string){try{if(id&&uuid(id))sessionStorage.setItem(storageKey(tenant),id);else sessionStorage.removeItem(storageKey(tenant));}catch{/* Locator storage is optional; no draft content is stored. */}}
function exact(value:unknown,keys:string[]):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');}
function verifiedDraft(value:unknown,tenant:string,flow:string):PaidJourneyCustomerFieldOwnerDraft|undefined{if(!exact(value,['schemaVersion','tenantId','flowId','serviceId','revision','form'])||value.schemaVersion!==2||value.tenantId!==tenant||value.flowId!==flow||typeof value.serviceId!=='string'||!uuid(value.serviceId)||!Number.isSafeInteger(value.revision)||Number(value.revision)<1)return;const form=PaidJourneyCustomerFieldForm.safeParse(value.form);if(form.success)return {schemaVersion:2,tenantId:tenant,flowId:flow,serviceId:value.serviceId,revision:Number(value.revision),form:form.data};}
function draftInput(value:PaidJourneyCustomerFieldOwnerDraft):Input{return {schemaVersion:2,serviceId:value.serviceId,expectedRevision:value.revision,form:copy<Form>(value.form)};}
function origins(value:string):string[]|undefined{const result=value.split(',').map(v=>v.trim());if(result.length<1||result.length>20||new Set(result).size!==result.length||result.some(v=>{try{return v.length>2048||v.includes('*')||new URL(v).protocol!=='https:'||new URL(v).origin!==v;}catch{return true;}}))return;return result;}
function verifiedPublication(value:unknown,tenant:string,flow:string):PaidJourneyCustomerFieldOwnerPublication|undefined{if(!exact(value,['schemaVersion','tenantId','flowId','draftRevision','versionId','installationId','renderSchemaVersion','allowedOrigins','render'])||value.schemaVersion!==2||value.tenantId!==tenant||value.flowId!==flow||!Number.isSafeInteger(value.draftRevision)||Number(value.draftRevision)<1||typeof value.versionId!=='string'||!uuid(value.versionId)||typeof value.installationId!=='string'||!uuid(value.installationId)||value.renderSchemaVersion!==9||!Array.isArray(value.allowedOrigins)||value.allowedOrigins.some(v=>typeof v!=='string')||(!origins(value.allowedOrigins.join(','))||JSON.stringify(origins(value.allowedOrigins.join(',')))!==JSON.stringify(value.allowedOrigins)))return;const parsed=PaidJourneyCustomerFieldRender.safeParse(value.render);if(!parsed.success||parsed.data.versionId!==value.versionId)return;return Object.freeze({...value,allowedOrigins:Object.freeze([...value.allowedOrigins]),render:parsed.data}) as unknown as PaidJourneyCustomerFieldOwnerPublication;}
function duplicatedInformationStep(form:Form,stageId:string):Form|undefined{
 if(!PaidJourneyCustomerFieldForm.safeParse(form).success||form.journey.stages.length>=16)return;
 const next=copy<Form>(form),index=next.journey.stages.findIndex(stage=>stage.id===stageId),source=next.journey.stages[index];
 if(source?.kind!=='informational')return;
 const selected=next.customerFields.filter((_field,position)=>next.fieldBindings[position]!.stageId===stageId);
 if(next.customerFields.length+selected.length>10)return;
 let n=1;while(next.journey.stages.some(stage=>stage.id==='informational_'+n))n++;const newStageId='informational_'+n;
 const ids=new Set(next.customerFields.map(field=>field.id)),mapping=new Map<string,string>();
 for(const field of selected){let number=1;while(ids.has('custom_field_'+number))number++;const id='custom_field_'+number;ids.add(id);mapping.set(field.id,id);}
 const fields=selected.map(field=>{const cloned=copy<typeof field>(field);cloned.id=mapping.get(field.id)!;if(cloned.when&&mapping.has(cloned.when.fieldId))cloned.when.fieldId=mapping.get(cloned.when.fieldId)!;return cloned;});
 const last=next.fieldBindings.map(binding=>binding.stageId).lastIndexOf(stageId),position=last+1;
 next.journey.stages.splice(index+1,0,{...source,id:newStageId});
 next.customerFields.splice(position,0,...fields);next.fieldBindings.splice(position,0,...fields.map(field=>({fieldId:field.id,stageId:newStageId})));
 return PaidJourneyCustomerFieldForm.safeParse(next).success?next:undefined;
}
function reorderedInformationStep(form:Form,stageId:string,direction:-1|1):Form|undefined{
 if(!PaidJourneyCustomerFieldForm.safeParse(form).success)return;
 const next=copy<Form>(form),stages=next.journey.stages,index=stages.findIndex(stage=>stage.id===stageId),destination=index+direction;
 if(stages[index]?.kind!=='informational'||stages[destination]?.kind!=='informational')return;
 [stages[index],stages[destination]]=[stages[destination]!,stages[index]!];
 const positions=new Map(stages.map((stage,position)=>[stage.id,position]));
 const ordered=next.customerFields.map((field,position)=>({field,binding:next.fieldBindings[position]!,position})).sort((a,b)=>positions.get(a.binding.stageId)!-positions.get(b.binding.stageId)!||a.position-b.position);
 next.customerFields=ordered.map(item=>item.field);next.fieldBindings=ordered.map(item=>item.binding);
 return PaidJourneyCustomerFieldForm.safeParse(next).success?next:undefined;
}
/** A draft-only staging editor; its preview never reserves, publishes or takes payment. */
export function ConnectedJourneyCustomerFieldDraft(props:Props){const fences=useRef(new Set<string>()),auth=props.client.authContextRevision();if(!props.staging||props.role!=='BUSINESS_OWNER'||!uuid(props.tenantId))return null;return <Editor key={props.tenantId+':'+auth} {...props} auth={auth} fences={fences.current}/>;}
function Editor({client,tenantId,role,staging,services,catalogLoading,auth,fences}:Props&{auth:number;fences:Set<string>}){
 const stepAdviceId=useId();
 const formId=stepAdviceId+'-form';
 const [selectedStep,setSelectedStep]=useState('information');
 const [activeSection,setActiveSection]=useState('Build');
 const initial=()=>({client,tenantId,auth,verified:false,flowId:locator(tenantId),input:blank(),baseline:undefined as PaidJourneyCustomerFieldOwnerDraft|undefined,dirty:false,conflict:false,notice:'',error:''});
 const [snapshot,setSnapshot]=useState(initial),[busy,setBusy]=useState(false),[review,setReview]=useState<'reload'|'discard'|{id:string}>(),[viewport,setViewport]=useState<'Mobile'|'Tablet'|'Desktop'>('Mobile');
 const [originText,setOriginText]=useState(''),[publishReview,setPublishReview]=useState<{flowId:string;revision:number;origins:string[]}>(),[publication,setPublication]=useState<PaidJourneyCustomerFieldOwnerPublication>(),[publicationConflict,setPublicationConflict]=useState(false);
 const epoch=useRef(0),pending=useRef(false),context=useRef({client,tenantId,auth,role,staging});context.current={client,tenantId,auth,role,staging};
 useEffect(()=>{setOriginText('');setPublishReview(undefined);setPublication(undefined);setPublicationConflict(false);},[client,tenantId,auth,role,staging]);
 useEffect(()=>{epoch.current++;pending.current=false;setSnapshot(initial());setBusy(false);setReview(undefined);return()=>{epoch.current++;};},[client,tenantId,auth,role,staging]);
 const view=snapshot.client===client&&snapshot.tenantId===tenantId&&snapshot.auth===auth?snapshot:initial();
 const publicationSupported=!!(client.publishPaidJourneyCustomerFieldDraft&&client.readPaidJourneyCustomerFieldOwnerPublication&&client.paidJourneyCustomerFieldPublicationState),publicationState=client.paidJourneyCustomerFieldPublicationState?.(tenantId);
 const state=client.paidJourneyCustomerFieldDraftState(tenantId),unknown=(!busy&&fences.has(tenantId))||state.phase==='unverified'||publicationState?.phase==='unknown';
 const warnBeforeLeaving=view.dirty||unknown||fences.has(tenantId)||state.phase==='saving'||publicationState?.phase==='publishing';
 useEffect(()=>{if(!warnBeforeLeaving)return;const listener=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',listener);return()=>window.removeEventListener('beforeunload',listener);},[warnBeforeLeaving]);
 const live=(at:number)=>at===epoch.current&&context.current.client===client&&context.current.tenantId===tenantId&&context.current.auth===auth&&context.current.role==='BUSINESS_OWNER'&&context.current.staging&&client.authContextRevision()===auth;
 const allowed=()=>staging&&role==='BUSINESS_OWNER'&&uuid(tenantId)&&!catalogLoading&&client.authContextRevision()===auth;
 const lockedNow=()=>{const latest=client.paidJourneyCustomerFieldDraftState(tenantId);return fences.has(tenantId)||['unverified','saving','loading'].includes(latest.phase)||client.simpleOfferLocked();};
 const blocked=busy||catalogLoading||unknown||publicationConflict||['saving','loading'].includes(state.phase)||client.simpleOfferLocked();
 const eligible=services.filter(s=>s.tenant_id===tenantId&&s.active&&uuid(s.id)&&Number.isSafeInteger(s.base_price)&&s.base_price>0&&s.duration_minutes>=5&&s.duration_minutes<=1440);
 const validation=PaidJourneyCustomerFieldForm.safeParse(view.input.form),ready=validation.success&&eligible.some(s=>s.id===view.input.serviceId);
 const publishable=publicationSupported&&view.verified&&!view.dirty&&!view.conflict&&!publicationConflict&&view.input.expectedRevision>0&&ready&&!blocked&&publicationState?.phase!=='conflict'&&['loaded','saved'].includes(state.phase);
 function reviewPublish(){if(pending.current||!publishable||lockedNow()||!allowed())return;const approved=origins(originText);if(!approved){setSnapshot({...view,error:'Enter unique exact HTTPS Checkout origins. The server must approve every origin.'});return;}setPublishReview({flowId:view.flowId,revision:view.input.expectedRevision,origins:approved});}
 async function publish(){const selected=publishReview;if(!selected||!publishable||pending.current||lockedNow()||!allowed()||selected.flowId!==view.flowId||selected.revision!==view.input.expectedRevision||JSON.stringify(selected.origins)!==JSON.stringify(origins(originText)))return;const at=++epoch.current;pending.current=true;fences.add(tenantId);setBusy(true);setPublishReview(undefined);setSnapshot({...view,error:'',notice:''});try{const receipt=await client.publishPaidJourneyCustomerFieldDraft!(tenantId,selected.flowId,{schemaVersion:2,expectedDraftRevision:selected.revision,allowedOrigins:selected.origins});if(live(at)){if(!exact(receipt,['schemaVersion','tenantId','flowId','draftRevision','versionId','installationId','renderSchemaVersion','replayed'])||receipt.schemaVersion!==2||receipt.tenantId!==tenantId||receipt.flowId!==selected.flowId||receipt.draftRevision!==selected.revision||receipt.renderSchemaVersion!==9||typeof receipt.versionId!=='string'||!uuid(receipt.versionId)||typeof receipt.installationId!=='string'||!uuid(receipt.installationId)||typeof receipt.replayed!=='boolean')setSnapshot({...view,error:'Publication outcome is unverified. Do not repeat or replace this write.'});else{fences.delete(tenantId);setPublication(undefined);setSnapshot({...view,error:'',notice:`Published immutable customer questions revision ${receipt.draftRevision}. Version ${receipt.versionId}. Installation ${receipt.installationId}. Open Install to read the verified staging booking link. Checkout checks whether test booking is enabled.`});}}}catch(error){if(live(at)){const known=error instanceof PublicationError&&['not_sent','rejected'].includes(error.delivery);if(known)fences.delete(tenantId);setPublicationConflict(known&&error.delivery==='rejected');setSnapshot({...view,error:known?'Publication was not accepted. Preserve your edits and explicitly reload the same draft before reviewing publication again.':'Publication outcome is unverified. Do not repeat or replace this write.'});}}finally{if(live(at)){pending.current=false;setBusy(false);}}}
 async function readPublication(){if(!publicationSupported||pending.current||!view.verified||!allowed()||!uuid(view.flowId))return;const at=++epoch.current;pending.current=true;setBusy(true);setPublishReview(undefined);try{const response=await client.readPaidJourneyCustomerFieldOwnerPublication!(tenantId,view.flowId);if(live(at)){const value=verifiedPublication(response,tenantId,view.flowId);setPublication(value);setSnapshot({...view,error:value?'':'The current publication could not be verified. No writer was settled.',notice:value?'Current immutable publication read. No save or publication outcome was reconciled.':''});}}catch{if(live(at)){setPublication(undefined);setSnapshot({...view,error:'The current publication could not be read. No writer was settled.'});}}finally{if(live(at)){pending.current=false;setBusy(false);}}}
 function edit(action:(input:Input)=>void){if(pending.current||blocked||lockedNow()||!view.verified||!allowed())return;const input=copy<Input>(view.input);action(input);setReview(undefined);setPublishReview(undefined);setSnapshot({...view,input,dirty:true,notice:'Unsaved conditional journey edits.',error:''});}
 function identity(id:string){if(pending.current||blocked||lockedNow()||!allowed())return;remember(tenantId,id);setReview(undefined);setPublishReview(undefined);setPublication(undefined);setSnapshot({...view,flowId:id,input:blank(),baseline:undefined,dirty:false,conflict:false,error:'',notice:'Draft identity selected. Explicitly load to verify stored fields.'});}
 async function check(){if(pending.current||blocked||lockedNow()||!allowed())return;const at=++epoch.current;pending.current=true;setBusy(true);setReview(undefined);setSnapshot({...view,verified:false,error:'',notice:''});try{const value=await client.businessProfile(tenantId),profile=value.status==='initialized'?BusinessProfile.safeParse(value.profile):undefined;if(live(at))setSnapshot({...view,verified:!!(profile?.success&&profile.data.tenantId===tenantId&&profile.data.businessType==='HOUSEKEEPING'),notice:'',error:profile?.success&&profile.data.tenantId===tenantId&&profile.data.businessType==='HOUSEKEEPING'?'':'Conditional journey drafting requires a verified Housekeeping business.'});}catch{if(live(at))setSnapshot({...view,verified:false,error:'Business profile could not be verified. No draft was changed.'});}finally{if(live(at)){pending.current=false;setBusy(false);}}}
 async function load(){const recover=(publicationConflict||publicationState?.phase==='conflict')&&!unknown&&!['saving','loading','unverified'].includes(state.phase);if(pending.current||((blocked||lockedNow())&&!recover)||!view.verified||!allowed()||!uuid(view.flowId))return;const at=++epoch.current;pending.current=true;setBusy(true);setReview(undefined);setSnapshot({...view,error:'',notice:''});try{const response=await client.loadPaidJourneyCustomerFieldDraft(tenantId,view.flowId),draft=verifiedDraft(response,tenantId,view.flowId);if(live(at)){if(!draft||!eligible.some(s=>s.id===draft.serviceId))setSnapshot({...view,error:'Stored conditional journey could not be verified. Your edits were retained.'});else{remember(tenantId,draft.flowId);setPublicationConflict(false);setSnapshot({...view,input:draftInput(draft),baseline:draft,dirty:false,conflict:false,error:'',notice:`Loaded conditional journey revision ${draft.revision}.`});}}}catch{if(live(at))setSnapshot({...view,error:'Stored conditional journey could not be read. Your edits were retained; no save was sent.'});}finally{if(live(at)){pending.current=false;setBusy(false);}}}
 async function save(event:FormEvent){event.preventDefault();if(pending.current||blocked||lockedNow()||!view.verified||!allowed()||!ready||!view.dirty||view.conflict||client.paidJourneyCustomerFieldDraftState(tenantId).phase==='conflict'||(view.flowId&&!uuid(view.flowId)))return;const at=++epoch.current,id=view.flowId||crypto.randomUUID(),input=copy<Input>(view.input);pending.current=true;fences.add(tenantId);remember(tenantId,id);setBusy(true);setReview(undefined);setSnapshot({...view,flowId:id,error:'',notice:''});try{const receipt=await client.savePaidJourneyCustomerFieldDraft(tenantId,id,input);if(live(at)){if(!exact(receipt,['schemaVersion','tenantId','flowId','revision'])||receipt.schemaVersion!==2||receipt.tenantId!==tenantId||receipt.flowId!==id||receipt.revision!==input.expectedRevision+1||!Number.isSafeInteger(receipt.revision))setSnapshot({...view,flowId:id,error:'Save outcome is unverified. Do not repeat or replace this write.'});else{fences.delete(tenantId);setSnapshot({...view,flowId:id,input:{...input,expectedRevision:receipt.revision},baseline:undefined,dirty:false,conflict:false,error:'',notice:`Saved conditional journey revision ${receipt.revision}. Reload explicitly to verify stored fields.`});}}}catch(error){if(live(at)){const known=error instanceof PaidJourneyDraftError&&['not_sent','rejected','conflict'].includes(error.delivery);if(known)fences.delete(tenantId);setSnapshot({...view,flowId:id,conflict:known&&error.delivery==='conflict',error:known?error.delivery==='conflict'?'The stored draft changed. Keep your edits and explicitly reload before saving.':'No verified save was accepted. Keep your edits and check service compatibility or pending operations.':'Save outcome is unverified. Do not repeat or replace this write.'});}}finally{if(live(at)){pending.current=false;setBusy(false);}}}
 function discard(){if(blocked||lockedNow()||!view.baseline||!allowed())return;setSnapshot({...view,input:draftInput(view.baseline),dirty:false,error:'',notice:'Unsaved edits discarded locally. No save was sent.'});setReview(undefined);}
 function addField(){edit(input=>{if(input.form.customerFields.length>=10)return;let n=1;while(input.form.customerFields.some(f=>f.id==='custom_field_'+n))n++;const id='custom_field_'+n;input.form.customerFields.push({id,kind:'text',label:'Additional information '+n,required:false,maxLength:100});input.form.fieldBindings.push({fieldId:id,stageId:input.form.fieldBindings.at(-1)?.stageId??'information'});});}
 function duplicateField(index:number){edit(input=>{if(input.form.customerFields.length>=10)return;const source=input.form.customerFields[index],binding=input.form.fieldBindings[index];if(!source||!binding||binding.fieldId!==source.id)return;let n=1;while(input.form.customerFields.some(field=>field.id==='custom_field_'+n))n++;const id='custom_field_'+n;input.form.customerFields.splice(index+1,0,{...copy<typeof source>(source),id});input.form.fieldBindings.splice(index+1,0,{fieldId:id,stageId:binding.stageId});});}
 function canMoveField(index:number,direction:number){const fields=[...view.input.form.customerFields],destination=index+direction;if(destination<0||destination>=fields.length)return false;[fields[index],fields[destination]]=[fields[destination]!,fields[index]!];const positions=new Map(fields.map((f,i)=>[f.id,i]));return !fields.some((f,i)=>f.when&&(positions.get(f.when.fieldId)??Infinity)>=i);}
 function moveField(index:number,direction:number){edit(input=>{const destination=index+direction;if(destination<0||destination>=input.form.customerFields.length)return;const fields=input.form.customerFields;[fields[index],fields[destination]]=[fields[destination]!,fields[index]!];const positions=new Map(fields.map((f,i)=>[f.id,i]));if(fields.some((f,i)=>f.when&&(positions.get(f.when.fieldId)??Infinity)>=i)){input.form=copy<Form>(view.input.form);return;}const slots=input.form.fieldBindings.map(b=>b.stageId);input.form.fieldBindings=fields.map((f,i)=>({fieldId:f.id,stageId:slots[i]!}));});}
 function conditionAdvice(index:number){const field=view.input.form.customerFields[index],source=view.input.form.customerFields.slice(0,index).find(item=>item.id===field?.when?.fieldId);if(!field?.when)return;if(!field.when.equals.trim())return 'Enter a non-blank exact match value or choose Always shown.';if(source&&field.when.equals.length>source.maxLength)return 'This condition is longer than the source question allows. Shorten the condition or increase the source question maximum length before saving.';}
 function stepAdvice(stageId:string){const stage=view.input.form.journey.stages.find(item=>item.id===stageId),bound=view.input.form.fieldBindings.some(binding=>binding.stageId===stageId);if(stage?.kind!=='informational')return;return stage.enabled&&!bound?'Add or move a field to this step, or hide it, before saving.':!stage.enabled&&bound?'Move or remove this step\'s fields, or show it, before saving.':undefined;}
 function duplicateStep(stageId:string){edit(input=>{const next=duplicatedInformationStep(input.form,stageId);if(next)input.form=next;});}
 function moveStep(stageId:string,direction:-1|1){edit(input=>{const next=reorderedInformationStep(input.form,stageId,direction);if(next)input.form=next;});}
 function removeStep(stageId:string){edit(input=>{const stage=input.form.journey.stages.find(item=>item.id===stageId);if(stage?.kind!=='informational'||input.form.fieldBindings.some(binding=>binding.stageId===stageId))return;input.form.journey.stages=input.form.journey.stages.filter(item=>item.id!==stageId);});}
 function addStep(){edit(input=>{if(input.form.journey.stages.length>=16||input.form.customerFields.length>=10)return;let n=1;while(input.form.journey.stages.some(s=>s.id==='informational_'+n))n++;const stageId='informational_'+n;input.form.journey.stages.splice(input.form.journey.stages.findIndex(s=>s.kind==='review_payment'),0,{id:stageId,kind:'informational',label:'Additional information '+n,enabled:true});let f=1;while(input.form.customerFields.some(field=>field.id==='custom_field_'+f))f++;const fieldId='custom_field_'+f;input.form.customerFields.push({id:fieldId,kind:'text',label:'Additional information '+f,required:false,maxLength:100});input.form.fieldBindings.push({fieldId,stageId});});}
 if(!staging||role!=='BUSINESS_OWNER'||!uuid(tenantId))return null;

 const form=view.input.form;
 const steps=form.journey.stages;
 const currentStep=steps.some(step=>step.id===selectedStep)?selectedStep:'information';
 const canSave=!blocked&&ready&&view.dirty&&!view.conflict&&state.phase!=='conflict'&&(!view.flowId||uuid(view.flowId));
 const sectionNames=publicationSupported?['Build','Design','Preview','Publish','Install']:['Build','Design','Preview'];
 const status=unknown?'Save status unverified. Keep your edits; do not repeat the write.':
   state.phase==='saving'?'Saving draft…':
   view.dirty?'Unsaved draft changes. Save before publishing.':
   view.input.expectedRevision>0?`Saved draft revision ${view.input.expectedRevision}. No unsaved changes. Publishing is a separate action.`:
   'New draft. Make changes, then save.';
 const sectionId=(area:string)=>stepAdviceId+'-area-'+area.toLowerCase();
 function goToArea(area:string){
   setActiveSection(area);
   document.getElementById(sectionId(area))?.focus();
 }
 function selectStep(stepId:string){
   setSelectedStep(stepId);
   const step=document.getElementById(stepAdviceId+'-stage-'+stepId);
   (step?.querySelector<HTMLInputElement>('input:not(:disabled)')??step)?.focus();
 }

 return <section className="booking-form-editor" aria-label="Conditional journey draft" aria-busy={busy}>
   <header className="booking-form-editor__hero">
     <div>
       <p className="booking-form-editor__context">Housekeeping / Staging</p>
       <h2>Customer questions draft</h2>
       <p>Build the questions and steps customers see when booking a Housekeeping service.</p>
     </div>
     <button className="booking-form-editor__secondary" type="button" disabled={blocked} onClick={()=>void check()}>
       Check customer questions editor
     </button>
   </header>

   {view.verified&&<>
     <div className="booking-form-editor__toolbar">
       <div className="booking-form-editor__draft-state">
         <p className="booking-form-editor__draft-title">{form.name.trim()||'Untitled form'}</p>
         <p role="status" aria-label="Customer questions draft save status" data-draft-state={unknown?'unknown':view.dirty?'dirty':'ready'}>{status}</p>
       </div>
       <div className="booking-form-editor__actions">
         <button type="button" disabled={blocked||!view.dirty||!view.baseline} onClick={()=>setReview('discard')}>
           Discard customer questions edits
         </button>
         <button className="booking-form-editor__primary" type="submit" form={formId} disabled={!canSave}>
           Save customer questions draft
         </button>
       </div>
     </div>
     {unknown&&<p role="alert" className="booking-form-editor__message" data-tone="attention">Conditional save outcome is unverified. Saving, reloading, replacing and discarding remain locked. No read or preview can settle this write.</p>}
     {view.notice&&<p role="status" className="booking-form-editor__message">{view.notice}</p>}
     {view.error&&<p role="alert" className="booking-form-editor__message" data-tone="attention">{view.error}</p>}
     <nav className="booking-form-editor__nav" aria-label="Customer questions workspace">
       {sectionNames.map(area=><button key={area} type="button" aria-current={activeSection===area?'location':undefined}
         aria-controls={sectionId(area)} onClick={()=>goToArea(area)}>{area}</button>)}
     </nav>

     {review&&<section className="booking-form-editor__review" aria-label="Review customer questions replacement">
       <p>This replaces unsaved draft edits locally. No save or publication is sent.</p>
       <div className="booking-form-editor__actions">
         <button type="button" disabled={blocked&&!(publicationConflict||publicationState?.phase==='conflict')}
           onClick={()=>review==='reload'?void load():review==='discard'?discard():identity(review.id)}>
           Discard edits and {review==='reload'?'reload customer questions':review==='discard'?'restore saved questions':'change customer questions ID'}
         </button>
         <button type="button" onClick={()=>setReview(undefined)}>Keep customer questions edits</button>
       </div>
     </section>}

     <form id={formId} aria-label="Save conditional journey draft" onSubmit={event=>void save(event)}>
       <fieldset disabled={blocked} className="booking-form-editor__fieldset" aria-label="Conditional journey draft">
         <section id={sectionId('Build')} tabIndex={-1} onFocus={()=>setActiveSection('Build')} className="booking-form-editor__panel" aria-labelledby={sectionId('Build')+'-title'}>
           <header className="booking-form-editor__section-header">
             <h3 id={sectionId('Build')+'-title'}>Build</h3>
             <p>Choose a service, give the form a name, and edit its booking steps.</p>
           </header>
           <div className="booking-form-editor__form-grid">
             <label><span>Form name</span><input aria-label="Customer questions form name" maxLength={200} value={form.name}
               onChange={event=>edit(input=>{input.form.name=event.target.value;})} /></label>
             <label><span>Service</span><select aria-label="Customer questions service" value={view.input.serviceId}
               onChange={event=>edit(input=>{input.serviceId=event.target.value;})}>
               <option value="">Choose a service</option>
               {eligible.map(service=><option key={service.id} value={service.id}>{service.name}</option>)}
             </select></label>
           </div>
           {!catalogLoading&&!eligible.length&&<p role="status">There are no eligible active services for this Housekeeping form.</p>}

           <div className="booking-form-editor__build">
             <nav className="booking-form-editor__step-nav" aria-label="Customer journey steps">
               <h4>Customer journey</h4>
               <ol>{steps.map((step,index)=><li key={step.id}>
                 <button type="button" aria-current={currentStep===step.id?'step':undefined}
                   onClick={()=>selectStep(step.id)}>
                   <span className="booking-form-editor__step-number" aria-hidden="true">{index+1}</span>
                   <span>{step.label.trim()||'Untitled step'}{!step.enabled&&<small>Hidden</small>}</span>
                 </button>
               </li>)}</ol>
             </nav>
             <div className="booking-form-editor__step-work">
               <h4>Step settings</h4>
               <p>Core steps stay in place. Additional information steps can move past one another when their conditions allow it.</p>
               <ul className="booking-form-editor__step-panels">{steps.map((stage,index)=>{
                 const advice=stepAdvice(stage.id);
                 const containsFields=form.fieldBindings.some(binding=>binding.stageId===stage.id);
                 return <li key={stage.id} id={stepAdviceId+'-stage-'+stage.id} tabIndex={-1}
                   className="booking-form-editor__step-panel" data-selected={currentStep===stage.id}
                   onFocus={()=>setSelectedStep(stage.id)}>
                   <div className="booking-form-editor__step-header">
                     <h5>{stage.label.trim()||'Untitled step'}</h5>
                     <span>{stage.kind==='informational'?'Additional step':'Core step'}</span>
                   </div>
                   <label><span>Step title</span><input aria-label={stage.id+' question step label'} maxLength={80} value={stage.label}
                     onChange={event=>edit(input=>{input.form.journey.stages[index]!.label=event.target.value;})} /></label>
                   {stage.kind==='informational'&&<>
                     <label className="booking-form-editor__check"><input type="checkbox" aria-invalid={!!advice||undefined}
                       aria-describedby={advice?stepAdviceId+'-'+index:undefined} checked={stage.enabled}
                       onChange={event=>edit(input=>{input.form.journey.stages[index]!.enabled=event.target.checked;})} />
                       Show {stage.label} step</label>
                     {advice&&<p id={stepAdviceId+'-'+index}>{advice}</p>}
                     <div className="booking-form-editor__actions">
                       <button type="button" disabled={!duplicatedInformationStep(form,stage.id)} onClick={()=>duplicateStep(stage.id)}>Duplicate {stage.id} question step</button>
                       <button type="button" disabled={!reorderedInformationStep(form,stage.id,-1)} onClick={()=>moveStep(stage.id,-1)}>Move {stage.id} question step earlier</button>
                       <button type="button" disabled={!reorderedInformationStep(form,stage.id,1)} onClick={()=>moveStep(stage.id,1)}>Move {stage.id} question step later</button>
                       <button type="button" disabled={containsFields} onClick={()=>removeStep(stage.id)}>Remove {stage.id} question step</button>
                     </div>
                     {containsFields&&<p>Move or remove this step's fields before removing the step.</p>}
                   </>}
                 </li>;
               })}</ul>
               <button type="button" aria-describedby={stepAdviceId+'-field-capacity '+stepAdviceId+'-step-capacity'}
                 disabled={form.customerFields.length>=10||steps.length>=16} onClick={addStep}>Add customer information step</button>
             </div>
           </div>

           <section className="booking-form-editor__questions" aria-labelledby={stepAdviceId+'-questions'}>
             <div className="booking-form-editor__section-header">
               <h4 id={stepAdviceId+'-questions'}>Questions</h4>
               <p>Assign questions to an information step. Conditions can reference an earlier question.</p>
             </div>
             <section className="booking-form-editor__capacity" aria-label="Customer questions draft capacity">
               <p id={stepAdviceId+'-field-capacity'}>Customer fields: {form.customerFields.length} of 10 used.{form.customerFields.length>=10&&' Field limit reached. Remove an unused field before adding another.'}</p>
               <p id={stepAdviceId+'-step-capacity'}>Journey steps: {steps.length} of 16 used, including core and hidden steps.{steps.length>=16&&' Step limit reached. Remove an unused step before adding another.'} Adding an information step needs one free step and one free field.</p>
             </section>
             <button type="button" aria-describedby={stepAdviceId+'-field-capacity'} disabled={form.customerFields.length>=10}
               onClick={addField}>Add customer text field</button>
             {!form.customerFields.length&&<p>There are no custom questions yet.</p>}
             <ol className="booking-form-editor__field-panels">{form.customerFields.map((field,index)=>{
               const dependentFields=form.customerFields.map((dependent,position)=>({dependent,position}))
                 .filter(({dependent})=>dependent.when?.fieldId===field.id);
               const fieldAdvice=conditionAdvice(index);
               return <li key={field.id} className="booking-form-editor__field-panel">
                 <h5>Customer field {index+1}</h5>
                 <div className="booking-form-editor__form-grid">
                   <label>Field {index+1} label<input maxLength={100} value={field.label}
                     onChange={event=>edit(input=>{input.form.customerFields[index]!.label=event.target.value;})} /></label>
                   <label>Field {index+1} maximum length<input type="number" min={1} max={1000} value={field.maxLength}
                     onChange={event=>edit(input=>{input.form.customerFields[index]!.maxLength=Number(event.target.value);})} /></label>
                   <label>Field {index+1} step<select value={form.fieldBindings[index]?.stageId??''}
                     onChange={event=>edit(input=>{input.form.fieldBindings[index]!.stageId=event.target.value;})}>
                     {steps.filter(step=>step.enabled&&(step.kind==='information'||step.kind==='informational'))
                       .map(step=><option key={step.id} value={step.id}>Step {steps.findIndex(item=>item.id===step.id)+1}: {step.label}</option>)}
                   </select></label>
                   <label>Field {index+1} show when<select value={field.when?.fieldId??''} onChange={event=>edit(input=>{
                     const value=input.form.customerFields[index]!;
                     if(event.target.value)value.when={fieldId:event.target.value,equals:value.when?.equals??'yes'};
                     else delete value.when;
                   })}>
                     <option value="">Always shown</option>
                     {form.customerFields.slice(0,index).map((source,sourceIndex)=><option key={source.id} value={source.id}>Field {sourceIndex+1}: {source.label}</option>)}
                   </select></label>
                   {field.when&&<label>Field {index+1} condition value<input maxLength={1000} aria-invalid={!!fieldAdvice||undefined}
                     aria-describedby={fieldAdvice?stepAdviceId+'-condition-'+index:undefined} value={field.when.equals}
                     onChange={event=>edit(input=>{input.form.customerFields[index]!.when!.equals=event.target.value;})} /></label>}
                 </div>
                 {fieldAdvice&&<p id={stepAdviceId+'-condition-'+index}>{fieldAdvice}</p>}
                 <label className="booking-form-editor__check"><input type="checkbox" checked={field.required}
                   onChange={event=>edit(input=>{input.form.customerFields[index]!.required=event.target.checked;})} />Field {index+1} required</label>
                 <div className="booking-form-editor__actions">
                   <button type="button" disabled={form.customerFields.length>=10} onClick={()=>duplicateField(index)}>Duplicate field {index+1}</button>
                   <button type="button" disabled={!canMoveField(index,-1)} onClick={()=>moveField(index,-1)}>Move field {index+1} earlier</button>
                   <button type="button" disabled={!canMoveField(index,1)} onClick={()=>moveField(index,1)}>Move field {index+1} later</button>
                   <button type="button" aria-describedby={dependentFields.length?stepAdviceId+'-dependents-'+index:undefined}
                     disabled={dependentFields.length>0} onClick={()=>edit(input=>{
                       const stageId=input.form.fieldBindings[index]!.stageId;
                       input.form.customerFields.splice(index,1);
                       input.form.fieldBindings.splice(index,1);
                       if(!input.form.fieldBindings.some(binding=>binding.stageId===stageId)){
                         const empty=input.form.journey.stages.find(step=>step.id===stageId);
                         if(empty?.kind==='informational')empty.enabled=false;
                       }
                     })}>Remove field {index+1}</button>
                 </div>
                 {dependentFields.length>0&&<p id={stepAdviceId+'-dependents-'+index}>Before removing this question, clear or change the conditions on: {dependentFields.map(({dependent,position})=>'Field '+(position+1)+': '+dependent.label).join('; ')}. No dependent question is removed automatically.</p>}
               </li>;
             })}</ol>
           </section>
           <div className="booking-form-editor__draft-access">
             <h4>Saved drafts</h4>
             <div className="booking-form-editor__actions">
               <button type="button" onClick={()=>view.dirty?setReview({id:''}):identity('')}>Start new customer questions draft</button>
               <button type="button" disabled={!uuid(view.flowId)} onClick={()=>view.dirty?setReview('reload'):void load()}>Reload customer questions draft</button>
             </div>
             <details>
               <summary>Open a known customer questions draft</summary>
               <label>Customer questions draft ID<input value={view.flowId}
                 onChange={event=>view.dirty?setReview({id:event.target.value}):identity(event.target.value)} /></label>
               <p>The browser keeps only the draft ID after refresh.</p>
             </details>
             {!blocked&&view.input.expectedRevision>0&&uuid(view.flowId)&&<section aria-label="Saved customer questions draft locator">
               <CopyInstallationSnippet label="Saved customer questions draft ID" value={view.flowId}
                 selection={JSON.stringify([tenantId,auth,view.flowId,view.input.expectedRevision])} />
               <p>Use this ID to reopen the draft with an authorized owner account. The published customer form uses a separate link.</p>
             </section>}
           </div>
         </section>

         <section id={sectionId('Design')} tabIndex={-1} onFocus={()=>setActiveSection('Design')} className="booking-form-editor__panel" aria-labelledby={sectionId('Design')+'-title'}>
           <header className="booking-form-editor__section-header">
             <h3 id={sectionId('Design')+'-title'}>Design</h3>
             <p>Choose the draft accent and layout, then save.</p>
           </header>
           <div className="booking-form-editor__form-grid">
             <label><span>Accent color</span><select aria-label="Customer questions accent" value={form.presentation.accentColor}
               onChange={event=>edit(input=>{input.form.presentation.accentColor=event.target.value as Form['presentation']['accentColor'];})}>
               {PAID_SIMPLE_ACCENT_COLORS.map((color,index)=><option key={color} value={color}>{['Indigo','Cyan','Teal','Blue','Rose'][index]}</option>)}
             </select></label>
             <label><span>Layout</span><select aria-label="Customer questions layout" value={form.presentation.layout}
               onChange={event=>edit(input=>{input.form.presentation.layout=event.target.value as 'stacked'|'compact';})}>
               <option value="stacked">Stacked</option>
               <option value="compact">Compact</option>
             </select></label>
           </div>
         </section>
       </fieldset>
     </form>
     {!validation.success&&view.dirty&&<p role="alert" className="booking-form-editor__message" data-tone="attention">Check the form name, field definitions, conditions and ordered step bindings before saving.</p>}

     <section id={sectionId('Preview')} tabIndex={-1} onFocus={()=>setActiveSection('Preview')} className="booking-form-editor__panel" aria-label="Read-only customer questions preview">
       <header className="booking-form-editor__section-header">
         <h3>Draft preview</h3>
         <p>Inspect the draft layout and try conditions without sending customer answers.</p>
       </header>
       <div className="booking-form-editor__preview-toggle">
         {(['Mobile','Tablet','Desktop'] as const).map(size=><button key={size} type="button" aria-pressed={viewport===size}
           aria-label={size+' customer questions preview'} onClick={()=>setViewport(size)}>{size}</button>)}
       </div>
       <div className="booking-form-editor__preview-tray">
         <div aria-label={viewport+' customer questions preview frame'} className="booking-form-editor__preview"
           style={{maxWidth:viewport==='Mobile'?375:viewport==='Tablet'?768:1100,borderTopColor:form.presentation.accentColor}}>
           <h4>{form.name||'Untitled draft'}</h4>
           <ol>{steps.filter(step=>step.enabled).map(step=><li key={step.id}>{step.label}
             {form.fieldBindings.some(binding=>binding.stageId===step.id)&&<ul>{form.fieldBindings.filter(binding=>binding.stageId===step.id).map(binding=>{
               const field=form.customerFields.find(item=>item.id===binding.fieldId);
               return <li key={binding.fieldId}>{field?.label}{field?.required?' (Required)':''}{field?.when?' (Conditional)':''}</li>;
             })}</ul>}
           </li>)}</ol>
         </div>
       </div>
       <p>Read-only draft preview. It does not collect customer answers, reserve capacity or take payment.</p>
       {validation.success?<ConnectedConditionalCustomerDraftPreview fields={validation.data.customerFields}
         scopeKey={JSON.stringify([tenantId,auth,view.flowId,validation.data])} disabled={blocked} />:
         <p>Fix the draft fields and journey step bindings before trying a local scenario.</p>}
     </section>

     {publicationSupported&&<>
       <section id={sectionId('Publish')} tabIndex={-1} onFocus={()=>setActiveSection('Publish')} className="booking-form-editor__panel" aria-label="Customer questions publication">
         <header className="booking-form-editor__section-header">
           <h3>Publish</h3>
           <p>Publish a saved revision to a staging Checkout origin. Publishing needs a separate confirmation.</p>
         </header>
         <label>Approved customer questions Checkout origins<input value={originText} disabled={blocked||publicationConflict}
           onChange={event=>{setOriginText(event.target.value);setPublishReview(undefined);}} /></label>
         <p>Enter exact HTTPS origins, separated by commas. Booking Lumin verifies each one against its allowlist.</p>
         <button type="button" className="booking-form-editor__primary" disabled={!publishable} onClick={reviewPublish}>Review customer questions publication</button>
         {publishReview&&<section className="booking-form-editor__review" aria-label="Review customer questions publication">
           <h4>Publish saved revision {publishReview.revision}</h4>
           <p>{form.name}</p>
           <ul>{publishReview.origins.map(origin=><li key={origin}>{origin}</li>)}</ul>
           <p>This publishes the exact saved revision to the approved origins above. Payments in this workspace are simulated.</p>
           <div className="booking-form-editor__actions">
             <button type="button" className="booking-form-editor__primary" disabled={!publishable} onClick={()=>void publish()}>Confirm customer questions publication</button>
             <button type="button" onClick={()=>setPublishReview(undefined)}>Cancel customer questions publication</button>
           </div>
         </section>}
         {(publicationConflict||publicationState?.phase==='conflict')&&!unknown&&
           <button type="button" disabled={busy} onClick={()=>view.dirty?setReview('reload'):void load()}>Reload rejected customer questions publication draft</button>}
       </section>
       <section id={sectionId('Install')} tabIndex={-1} onFocus={()=>setActiveSection('Install')} className="booking-form-editor__panel" aria-labelledby={sectionId('Install')+'-title'}>
         <header className="booking-form-editor__section-header">
           <h3 id={sectionId('Install')+'-title'}>Install</h3>
           <p>Read the current publication to get the verified staging booking link.</p>
         </header>
         <button type="button" disabled={busy||!uuid(view.flowId)} onClick={()=>void readPublication()}>Read current customer questions publication</button>
         {publication?.flowId===view.flowId&&<section className="booking-form-editor__publication" aria-label="Immutable customer questions publication">
           <h4>{publication.render.form.name}</h4>
           <p>Saved revision {publication.draftRevision}</p>
           <p>Version {publication.versionId}</p>
           <p>Installation {publication.installationId}</p>
           <ul>{publication.allowedOrigins.map(origin=>{
             const link=origin+'/checkout/journey-fields/flow/'+publication.installationId;
             return <li key={origin}>
               <a className="booking-form-editor__link" href={link} target="_blank" rel="noopener noreferrer">Open published booking form (staging) - {origin}</a>
               <CopyInstallationSnippet label={'Published form URL (staging) - '+origin} value={link}
                 selection={JSON.stringify([tenantId,publication.flowId,publication.versionId,publication.installationId])} />
             </li>;
           })}</ul>
           <p>Checkout verifies availability and whether test booking is enabled when opened.</p>
         </section>}
       </section>
     </>}
   </>}
   {view.verified&&!publicationSupported&&<p className="booking-form-editor__message">Publishing and independent hosted checkout are unavailable for this editor.</p>}
   {!view.verified&&busy&&<p role="status" className="booking-form-editor__message">Checking this business…</p>}
   {!view.verified&&view.error&&<p role="alert" className="booking-form-editor__message" data-tone="attention">{view.error}</p>}
   {!view.verified&&unknown&&<p role="alert" className="booking-form-editor__message" data-tone="attention">Conditional save outcome is unverified. Saving, reloading, replacing and discarding remain locked. No read or preview can settle this write.</p>}
 </section>;
}
