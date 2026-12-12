import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ProviderKey,ProviderSettingsRequest,ProviderSettingsState,providerTestCapabilities} from '@lumin/contracts';
import {createTestProviderSimulator} from './provider-settings';

describe('test-only connection credentials and public receipts',()=>{
  const base={provider:'calendar',revision:1,action:'callback',state:'a'.repeat(43),verifier:'b'.repeat(43),decision:'approve'};
  const state={
    mode:'TEST',tenantId:randomUUID(),intent:null,
    connections:ProviderKey.options.map(provider=>({provider,status:'CONNECTED',revision:2,
      checkedAt:new Date().toISOString(),expiresAt:null,accountLabel:'Test account · 123abc',
      capabilities:providerTestCapabilities[provider]})),
  };
  it('refuses browser attempts to supply account or status or bypass PKCE',()=>{
    expect(ProviderSettingsRequest.safeParse(base).success).toBe(true);
    for(const bad of [{provider:'stripe_connect'},{revision:0.5},{verifier:'short'},{state:'x'.repeat(90)},
      {account:'fake'},{status:'CONNECTED'},{decision:'bypass'},{fault:'revoked'},{tenantId:randomUUID()}])
      expect(ProviderSettingsRequest.safeParse({...base,...bad}).success).toBe(false);
  });
  it('requires all capabilities, a checked account and a single receipt per provider',()=>{
    expect(ProviderSettingsState.safeParse(state).success).toBe(true);
    for(const bad of [{accountLabel:null},{accountLabel:'acct_mock_secret'},{checkedAt:null},
      {capabilities:[]},{capabilities:['Test charges','Test charges']},{status:'UNKNOWN'},
      {apiKey:'must-never-leak'},{expiresAt:new Date().toISOString()},{provider:'calendar'}]){
      const [payment,...others]=state.connections;
      expect(ProviderSettingsState.safeParse({...state,connections:[{...payment,...bad},...others]}).success).toBe(false);
    }
    expect(ProviderSettingsState.safeParse({...state,mode:'LIVE'}).success).toBe(false);
    expect(ProviderSettingsState.safeParse({...state,intent:{provider:'payment',state:base.state,expiresAt:new Date().toISOString()}}).success).toBe(false);
  });
  it.each(ProviderKey.options)('isolates %s probes and never treats unknown or foreign replies as grants',async(provider)=>{
    const sim=createTestProviderSimulator();
    const inspect=(tenant:string)=>sim.inspect(tenant,provider,null,randomUUID(),false);
    sim.arm(state.tenantId,provider,'wrong_account');
    expect((await inspect(randomUUID())).status).toBe('CONNECTED');
    expect(await inspect(state.tenantId)).toEqual({status:'ACTION_REQUIRED',account:null,facts:null});
    sim.arm(state.tenantId,provider,'malformed');
    expect(await inspect(state.tenantId)).toEqual({status:'UNKNOWN',account:null,facts:null});
    expect((await inspect(state.tenantId)).status).toBe('CONNECTED');
  });
});
