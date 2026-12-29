import {describe,it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {rateAddressReader} from './proxy-address';
import {createFlowHttpServer} from './http';

describe('trusted reverse proxy accounting',()=>{
  const edge='192.0.2.1', client='198.51.100.3';
  const read=rateAddressReader('192.0.2.0/24,2001:db8::1/128');
  it('ignores forwarded input by default, on direct connections or without a valid client',()=>{
    expect(rateAddressReader()(edge,client)).toBe(edge);
    expect(read(client,edge)).toBe(client);
    for(const bad of [undefined,'unknown','127.0.0.1:9','',edge,client+', bad',client+', '+edge+',',Array(18).fill(client).join(',')]){
      expect(read(edge,bad)).toBe(edge);
    }
  });
  it('uses the first client before the configured proxy chain and normalizes addresses',()=>{
    expect(read(edge,'203.0.113.8, '+client+', 2001:db8::1')).toBe(client);
    expect(read('::ffff:192.0.2.1','::ffff:'+client)).toBe(client);
    expect(read(edge,'2001:0db8:0::2')).toBe('2001:db8::2');
  });
  it.each(['0.0.0.0/0','::/0','192.0.2.0/33','bad','192.0.2.0/24,','::1/129'])('rejects invalid trust settings %s',value=>{
    expect(()=>rateAddressReader(value)).toThrow();
  });
  it('keeps separate quotas through an explicitly configured loopback proxy',async()=>{
    const server=createFlowHttpServer({repository:{call:async()=>{throw Error('unexpected data read');}},
      ownerOrigins:[],customerOrigins:[],authenticateOwner:async()=>null,trustProxy:true,
      trustedProxyNetworks:'127.0.0.1/32',now:()=>10});
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
      const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/health';
      async function get(ip:string){
        const r=await fetch(url,{headers:{'x-forwarded-for':ip}});
        await r.text();
        return r.status;
      }
      for(let i=0;i<120;i++)expect(await get(client)).toBe(200);
      expect(await get('203.0.113.7, '+client)).toBe(429);
      expect(await get('198.51.100.4')).toBe(200);
    }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
  });
});

describe('Render ingress configuration',()=>{
  const api=new URL('../',import.meta.url);
  const check=['--import','tsx','scripts/check-render-proxy.mjs'];
  function preflight(mode:string,networks?:string){
    const env:NodeJS.ProcessEnv={...process.env,BOOKING_LUMIN_ENV:mode};
    if(networks===undefined)delete env.BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS;
    else env.BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS=networks;
    const result=spawnSync(process.execPath,check,{cwd:api,env,encoding:'utf8',windowsHide:true,timeout:8000});
    expect(result.error).toBeUndefined();
    return result;
  }
  it('declares operator-supplied ingress CIDRs on both services and gates only the production build',()=>{
    const production=readFileSync(new URL('render.yaml',api),'utf8');
    const staging=readFileSync(new URL('render.staging.yaml',api),'utf8');
    for(const source of [production,staging]){
      expect(source.match(/- key: BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS/g)).toHaveLength(1);
      expect(source).toMatch(/- key: BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS\r?\n        sync: false/);
    }
    expect(production).toMatch(/- key: BOOKING_LUMIN_ENV\r?\n        value: production/);
    expect(production.split(/\r?\n/).find(line=>line.includes('buildCommand:'))).toContain('npm run build && node '+check.join(' '));
    expect(staging).not.toContain('check-render-proxy');
  });
  it.each([undefined,'  ','bad-input','0.0.0.0/0','::/0','192.0.2.0/24,'])('blocks production with missing or invalid ingress %s',value=>{
    const result=preflight('production',value);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS');
    if(value?.trim())expect(result.stdout+result.stderr).not.toContain(value);
  },10000);
  it('accepts an explicit list of IPv4 and IPv6 networks',()=>{
    const result=preflight('production','192.0.2.0/24,2001:db8::1/128');
    expect(result.status,result.stderr).toBe(0);
  },10000);
  it('leaves staging with no configured CIDRs operational',()=>{
    const result=preflight('staging');
    expect(result.status,result.stderr).toBe(0);
  },10000);
});
