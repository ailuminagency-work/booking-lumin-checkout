import {BlockList, isIP, SocketAddress} from 'node:net';

// Accept only infrastructure-owned networks that append the observed peer.
// Allowing a remote socket (trustProxy) never makes its headers trustworthy.
export function rateAddressReader(config?:string) {
  const proxies=new BlockList();
  const ranges=config?.trim() ? config.split(',') : [];
  if(ranges.length>128)throw new Error('Invalid trusted proxy network count');
  for(const item of ranges){
    const [ip='',bits='',...extra]=item.trim().split('/');
    const family=isIP(ip);
    if(!family||ip.includes('%')||extra.length||!/^([1-9]\d{0,2})$/.test(bits)||
      +bits>(family===4?32:128)||ip.toLowerCase().includes('::ffff:')){
      throw new Error('Expected explicit IPv4 or IPv6 trusted proxy networks');
    }
    proxies.addSubnet(ip,+bits,family===4?'ipv4':'ipv6');
  }
  function trusted(ip:string){
    return proxies.check(ip,isIP(ip)===4?'ipv4':'ipv6');
  }
  return (peer:string,forwarded?:string|string[])=>{
    if(!ranges.length||typeof forwarded!=='string'||forwarded.length>1024||!isIP(peer)||!trusted(peer))return peer;
    // Stop at the nearest untrusted hop. Earlier entries can be client input.
    const chain=forwarded.split(',');
    if(chain.length>16)return peer;
    for(let n=chain.length-1;n>=0;n--){
      const ip=chain[n]?.trim()??'';
      const family=isIP(ip);
      if(!family||ip.includes('%'))return peer;
      if(!trusted(ip)){
        const address=new SocketAddress({address:ip,family:family===4?'ipv4':'ipv6'}).address;
        return address.replace(/^::ffff:(?=\d+\.)/,'');
      }
    }
    return peer;
  };
}
