import {afterEach,expect,it,vi} from 'vitest';
import {createRuntimeClient,gotNoAnswer} from './index';

const user='22222222-2222-4222-8222-222222222222',tenant='11111111-1111-4111-8111-111111111111';
afterEach(()=>vi.unstubAllGlobals());
/** What comes of the memberships and of the business type when the server answers like this. */
async function outcome(answer:()=>Promise<Response>){
 let ready=false;
 const json=(value:unknown)=>new Response(JSON.stringify(value));
 vi.stubGlobal('fetch',vi.fn<typeof fetch>(async input=>{
  const {pathname}=new URL(String(input));
  if(ready)return answer();
  return pathname==='/auth/v1/token'?json({access_token:'synthetic-owner-private-token'}):json({id:user});
 }));
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test',allowMembershipDiscovery:true});
 await client.signIn('owner@example.test','fixture-only');
 ready=true;
 const errors:unknown[]=[];
 for(const read of [()=>client.memberships(),()=>client.businessProfile(tenant)])await read().catch(error=>errors.push(error));
 expect(errors).toHaveLength(2);
 return errors.map(gotNoAnswer);
}
it('a lost connection, a busy or broken server and half an answer say nothing about the sign-in',async()=>{
 for(const status of [408,425,429,500,502,503,504])expect(await outcome(async()=>new Response('{}',{status})),String(status)).toEqual([true,true]);
 expect(await outcome(async()=>{throw new TypeError('Failed to fetch');})).toEqual([true,true]);
 expect(await outcome(async()=>new Response('{"ok":tr'))).toEqual([true,true]);
});
it('every refusal is an answer, and so is anything else that has gone wrong',async()=>{
 for(const status of [400,403,404,409,422])expect(await outcome(async()=>new Response('{}',{status})),String(status)).toEqual([false,false]);
 // Whoever is refused as signed out is signed out at once, so the second question is not even asked.
 expect(await outcome(async()=>new Response('{"ok":false,"code":"UNAUTHENTICATED"}',{status:401}))).toEqual([false,false]);
 expect([gotNoAnswer(new Error('Connection unavailable. Check your connection and retry.')),gotNoAnswer(undefined),gotNoAnswer('x')]).toEqual([false,false,false]);
});
