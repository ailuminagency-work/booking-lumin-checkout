import {SiteVariant,WebsiteSession,WebsiteWorkspace} from './websiteAdaptation';
import {JourneyVersion} from './journeyWorkspace';

const requiredSources={
  availability:'AVAILABILITY_NOT_AUTHORITATIVE',resource:'RESOURCE_NOT_AUTHORITATIVE',quote:'NON_AUTHORITATIVE_PRICE',
  hold:'HOLD_REQUIRED',payment:'PAYMENT_NOT_AUTHORITATIVE',confirmation:'CONFIRMATION_NOT_AUTHORITATIVE',
} as const;
export type WebsiteEvidence={
  origin:string;
  response:unknown;
  renderedVersion:string|null;
  states:readonly string[];
  fields:readonly string[];
  usableInputs:readonly string[];
  calls:readonly string[];
  interactiveAuthority:readonly string[];
  requiredIntegration?:'disconnected'|'unknown'|'verified';
};

// Evidence is collected independently by a site runner, never trusted as a
// certification supplied by the merchant or as permission to transact.
export function checkWebsitePreview(owner:WebsiteWorkspace,version:JourneyVersion,evidence?:WebsiteEvidence){
  const binding=WebsiteWorkspace.safeParse(owner);
  const published=JourneyVersion.safeParse(version);
  const report=(status:'BROKEN'|'UPDATE_REQUIRED'|'UNKNOWN'|'HEALTHY',issues:string[])=>({
    scope:'preview_only' as const,transactionSupported:false as const,status,issues,
  });
  if(!binding.success||!published.success)return report('BROKEN',['INVALID_CONTRACT']);
  const {installation,profile,revision,tenantId,serviceId,health}=binding.data;
  if(!installation||!profile)return report('UNKNOWN',['NOT_INSTALLED']);
  if(health==='BROKEN'||published.data.contract.tenantId!==tenantId||published.data.contract.serviceId!==serviceId)
    return report('BROKEN',['BINDING_INVALID']);
  if(health==='UPDATE_REQUIRED'||installation.versionId!==version.versionId||installation.origin!==profile.origin)
    return report('UPDATE_REQUIRED',['BINDING_CHANGED']);
  if(!evidence)return report('UNKNOWN',['BROWSER_EVIDENCE_REQUIRED']);
  const session=WebsiteSession.safeParse(evidence.response);
  if(!session.success)return report('BROKEN',['INVALID_PREVIEW_RESPONSE']);
  const received=session.data;
  if(evidence.origin!==installation.origin||received.profile.origin!==evidence.origin||
    received.siteId!==installation.siteId||received.installationId!==installation.installationId||
    received.contract.tenantId!==tenantId||received.contract.serviceId!==serviceId)
    return report('BROKEN',['INSTALLATION_MISMATCH']);
  if(received.versionId!==installation.versionId||evidence.renderedVersion!==installation.versionId||
    received.revision!==revision||JSON.stringify(received.profile)!==JSON.stringify(profile))
    return report('UPDATE_REQUIRED',['STALE_PREVIEW']);
  const findings:string[]=[];
  if(JSON.stringify(received.contract)!==JSON.stringify(published.data.contract))findings.push('PUBLISHED_CONTRACT_CHANGED');
  if(!evidence.calls.includes('/api/website-session'))findings.push('SESSION_METHOD_REQUIRED');
  if(evidence.calls.some(call=>call!=='/api/website-session'))findings.push('UNSUPPORTED_RUNTIME_CALL');
  for(const state of SiteVariant.options)if(!evidence.states.includes(state))findings.push('MISSING_STATE_'+state);
  for(const step of published.data.contract.steps){
    if(step.required&&!step.condition&&!evidence.fields.includes(step.id))findings.push('MISSING_STEP_'+step.id);
    const expectsInput=step.inputType!=='none'&&(step.inputType!=='select'||step.choices.length>0);
    if(step.required&&expectsInput&&(!step.condition||evidence.fields.includes(step.id))&&
      !evidence.usableInputs.includes(step.id))findings.push('MISSING_INPUT_'+step.id);
    if(evidence.interactiveAuthority.includes(step.id)&&Object.hasOwn(requiredSources,step.kind))
      findings.push(requiredSources[step.kind as keyof typeof requiredSources]);
  }
  if(evidence.requiredIntegration==='disconnected')findings.push('REQUIRED_INTEGRATION_DISCONNECTED');
  if(findings.length)return report('BROKEN',findings);
  if(health!=='HEALTHY'||evidence.requiredIntegration==='unknown')return report('UNKNOWN',['CURRENT_VERIFICATION_REQUIRED']);
  return report('HEALTHY',[]);
}
