import {describe,it,expect} from 'vitest';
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
