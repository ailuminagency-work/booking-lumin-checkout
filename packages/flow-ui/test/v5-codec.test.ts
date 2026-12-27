import {it,expect} from 'vitest';
import {defaultAppearance} from '../src/v5-appearance';
import {defaultFormDesign,formDesignHash} from '../src/BookingCard';
import {decodeAppearance,encodeAppearance,installationAppearance,installationFragment} from '../src/v5-codec';

it('round trips all appearance keys and compatible overrides without carrying private resources into public links',()=>{
  const device={columns:'two' as const,padding:27,gap:24,stack:true,balance:false,width:'compact' as const};
  const value={...defaultAppearance,font:'Playfair Display' as const,responsive:{desktop:device,tablet:device,mobile:device}};
  const logoId='22222222-2222-4222-8222-222222222222';
  const privateToken=encodeAppearance(value,logoId);
  expect(privateToken.length).toBeLessThan(1800);
  expect(decodeAppearance(privateToken)).toEqual({value,logoId});
  expect(installationAppearance(privateToken)).toBeNull();
  const old={...defaultFormDesign,contactFirst:true};
  const link=installationFragment(value,formDesignHash(old));
  expect(installationAppearance(link)).toEqual({value,guided:old});
  expect(decodeAppearance(link.split('~')[0]!)).toEqual({value});
  expect(installationAppearance(installationFragment(value))).toEqual({value,guided:null});
});

it('rejects unknown keys, asset URLs and malformed or ambiguous snapshots',()=>{
  const valid=encodeAppearance(defaultAppearance);
  for(const token of [valid+'=',valid+'~',valid+'~~',valid+'~000000000000000000~bad',valid+'~00',valid.slice(0,-3),'#bl5-'+('x'.repeat(1800)),'#bl5-WzFd']){
    expect(installationAppearance(token)).toBeNull();
  }
  expect(()=>encodeAppearance(defaultAppearance,'https://untrusted.invalid/image')).toThrow();
  expect(()=>encodeAppearance({...defaultAppearance,...{servicePrice:2000}})).toThrow();
  expect(()=>encodeAppearance({...defaultAppearance,accent:'url(untrusted)'})).toThrow();
  expect(()=>installationFragment(defaultAppearance,'#invalid')).toThrow();
});
