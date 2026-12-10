import {expect, it, vi} from 'vitest';
import {createRuntimeClient} from './index';

const tenant='11111111-1111-4111-8111-111111111111';
const first='22222222-2222-4222-8222-222222222222';
const second='33333333-3333-4333-8333-333333333333';
const draft='44444444-4444-4444-8444-444444444444';
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
const denied=()=>json({ok:false,code:'UNAUTHENTICATED'},401);
const config={url:'https://auth.example.test',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'};

function fixture(){
 let loginCount=0;
 let denyLogin=false;
 const importResponse=vi.fn<()=>Promise<Response>>(async()=>denied());
 const members=vi.fn(async()=>json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]));
 const fetcher=vi.fn<typeof fetch>(async input=>{
  const {pathname}=new URL(String(input));
  if(pathname==='/auth/v1/token')return denyLogin?denied():json({access_token:'synthetic-credential-'+(++loginCount)});
  if(pathname==='/auth/v1/user')return json({id:loginCount===1?first:second});
  if(pathname==='/rest/v1/tenant_members')return members();
  if(pathname==='/api/business-import-drafts')return importResponse();
  throw Error('Unexpected fixture request');
 });
 return {client:createRuntimeClient(config,fetcher),denyLogin:()=>{denyLogin=true;},importResponse,members};
}

it('notifies established expiry once and does not notify manual sign-out or rejected password authentication',async()=>{
 const {client,denyLogin}=fixture();
 const listener=vi.fn();
 const unsubscribe=client.onAuthenticatedSessionInvalidated(listener);
 await client.signIn('first@example.test','fixture-only');
 const established=client.authContextRevision();
 await expect(client.readBusinessImportDraft(tenant,draft)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 expect(listener).toHaveBeenCalledExactlyOnceWith({expiredRevision:established,revision:established+1});
 expect(client.authContextRevision()).toBe(established+1);
 expect(client.businessImportActor()).toBeUndefined();
 await expect(client.readBusinessImportDraft(tenant,draft)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 client.signOut();
 denyLogin();
 await expect(client.signIn('first@example.test','wrong-fixture-password')).rejects.toThrow();
 expect(listener).toHaveBeenCalledOnce();
 unsubscribe();
});

it('does not notify or invalidate when an older owner read finishes with 401 after a fresh sign-in',async()=>{
 const {client,importResponse}=fixture();
 const listener=vi.fn();
 client.onAuthenticatedSessionInvalidated(listener);
 await client.signIn('first@example.test','fixture-only');
 let finish!:(value:Response)=>void;
 importResponse.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const earlier=client.readBusinessImportDraft(tenant,draft);
 const status=expect(earlier).rejects.toMatchObject({code:'STALE_CONTEXT'});
 await vi.waitFor(()=>expect(importResponse).toHaveBeenCalledOnce());
 client.signOut();
 await client.signIn('second@example.test','fixture-only');
 const revision=client.authContextRevision();
 finish(denied());
 await status;
 expect(listener).not.toHaveBeenCalled();
 expect(client.authContextRevision()).toBe(revision);
 expect(client.businessImportActor()).toBe(second);
});

it('notifies on current authenticated membership expiry and supports unsubscribing',async()=>{
 const {client,members}=fixture();
 const listener=vi.fn(),removed=vi.fn();
 client.onAuthenticatedSessionInvalidated(listener);
 const unsubscribe=client.onAuthenticatedSessionInvalidated(removed);
 unsubscribe();
 await client.signIn('first@example.test','fixture-only');
 const established=client.authContextRevision();
 members.mockResolvedValueOnce(denied());
 await expect(client.memberships()).rejects.toThrow('Please sign in again.');
 expect(listener).toHaveBeenCalledExactlyOnceWith({expiredRevision:established,revision:established+1});
 expect(removed).not.toHaveBeenCalled();
});
