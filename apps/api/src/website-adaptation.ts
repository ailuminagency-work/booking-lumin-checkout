import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {
  ChangeWebsite,WebsiteOrigin,WebsiteSession,WebsiteWorkspace,type OwnerJourney,type WebsiteApi,
} from '@lumin/workflow';
import {createOwnerJourneyApi,prepareJourneySession} from './owner-journey';
import {FlowError} from './repository';

export type {WebsiteApi} from '@lumin/workflow';
const id=z.string().guid().transform(v=>v.toLowerCase());
const ownerScope=z.tuple([id,id,id]);
const verification=z.object({ready:z.boolean(),fresh:z.boolean()}).passthrough();
const proofScope=z.object({tenantId:id,serviceId:id,publicationRevision:z.number().int().positive()}).passthrough();

function reconcileWebsite(value:unknown,journey:OwnerJourney):WebsiteWorkspace{
  // The database DTO cannot grant a process-scoped test booking capability.
  const {ready,fresh,testBookingAvailable:_untrustedTestBooking,...data}=verification.parse(value);
  const result=WebsiteWorkspace.parse({...data,health:'UNKNOWN',issues:[]});
  const {tenantId,serviceId,installation,profile,revision}=result;
  if(tenantId!==journey.tenantId||serviceId!==journey.serviceId||
    (revision===0)!==(profile===null)||(!profile&&installation))throw new FlowError('INTERNAL_ERROR');
  if(!installation){
    if(!journey.activeVersionId)result.issues=['Publish the booking form before installing it.'];
    else if(journey.publishedIssues.length)result.issues=journey.publishedIssues;
    return result;
  }
  if(!ready||!journey.activeVersionId||!journey.installationId||journey.publishedIssues.length){
    result.health='BROKEN';
    result.issues=journey.publishedIssues.length?journey.publishedIssues:['Review the published form and its catalog and calendar settings.'];
  }else if(installation.origin!==profile?.origin||installation.installationId!==journey.installationId||
    installation.versionId!==journey.activeVersionId){
    result.health='UPDATE_REQUIRED';
    result.issues=['Install this profile for the current website and published version.'];
  }else if(fresh){
    result.health='HEALTHY';
  }else{
    result.issues=['A recent preview load from this website has not been verified.'];
  }
  return result;
}

export function createWebsiteApi(pool:Pool,checkoutOrigin:string,options:{testBookingSiteIds?:readonly string[]}={}):WebsiteApi{
  const permittedTestSites=new Set(options.testBookingSiteIds??[]);
  const journey=createOwnerJourneyApi(pool,checkoutOrigin);

  // Never hold a pool connection while calling the existing Journey API.
  // Re-check the resolved identities under lock on the second transaction.
  async function transaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
    for(let attempt=0;;attempt++){
      const client=await pool.connect();
      let broken=false;
      try{
        await client.query('begin isolation level read committed');
        await client.query("set local statement_timeout='5s'");
        await client.query("set local lock_timeout='3s'");
        await client.query('set local role service_role');
        const state=await work(client);
        await client.query('commit');
        return state;
      }catch(error){
        try{await client.query('rollback');}catch{broken=true;}
        if(error instanceof FlowError)throw error;
        const code=(error as {code?:string})?.code;
        if(!broken&&!attempt&&(code==='55P03'||code==='40P01'))continue;
        throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
          ['22023','22003','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
          ['23505','40001','23P01'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
      }finally{client.release(broken);}
    }
  }

  async function owner(actor:string,tenant:string,service:string,request?:ChangeWebsite){
    const parsed=ownerScope.safeParse([actor,tenant,service]);
    if(!parsed.success)throw new FlowError('INVALID_REQUEST');
    const [user,tenantId,serviceId]=parsed.data;
    const current=await journey.read(user,tenantId,serviceId);
    const expected={versionId:current.activeVersionId,installationId:current.installationId,
      ready:!!current.activeVersionId&&!current.publishedIssues.length};
    return transaction(async client=>{
      const result=await client.query(
        'select public.owner_website($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::jsonb) as state',
        [user,tenantId,serviceId,checkoutOrigin,JSON.stringify(expected),request?JSON.stringify(request):null]);
      const workspace=reconcileWebsite(result.rows[0]?.state,current);
      if(request){
        const {installation:site,profile}=workspace;
        if(workspace.lastMutationId!==request.idempotencyKey||workspace.revision!==request.revision+1||
          (request.action==='save'&&!equal(request.profile,profile))||
          (request.action==='install'&&(!site||site.installationId!==request.installationId||
            site.versionId!==request.versionId||site.origin!==profile?.origin)))
          throw new FlowError('INTERNAL_ERROR');
        if(request.action==='install'&&['BROKEN','UPDATE_REQUIRED'].includes(workspace.health))
          throw new FlowError('CONFLICT');
      }
      // Only advertise the existing booking runtime when the SAME server
      // allowlist permits this exact active, verified site. No authorization
      // is added to the database, and the guest runtime rechecks everything.
      if(workspace.health==='HEALTHY'&&workspace.installation&&permittedTestSites.has(workspace.installation.siteId))
        return WebsiteWorkspace.parse({...workspace,testBookingAvailable:true});
      return workspace;
    });
  }

  return {
    read:(actor,tenant,serviceId)=>owner(actor,tenant,serviceId),
    write:async(actor,tenant,input)=>{
      const request=ChangeWebsite.safeParse(input);
      if(!request.success)throw new FlowError('INVALID_REQUEST');
      return owner(actor,tenant,request.data.serviceId,request.data);
    },
    session:async(origin,site)=>{
      if(!WebsiteOrigin.safeParse(origin).success)throw new FlowError('FORBIDDEN');
      const parsed=id.safeParse(site);
      if(!parsed.success)throw new FlowError('INVALID_REQUEST');
      const siteId=parsed.data;
      async function resolve(client:PoolClient,proof?:{digest:string;revision:number;publicationRevision:number},expected?:WebsiteSession){
        const result=await client.query('select public.website_preview($1::uuid,$2::text,$3::text,$4::jsonb) as state',
          [siteId,origin,checkoutOrigin,proof?JSON.stringify(proof):null]);
        const {tenantId,serviceId,publicationRevision,...dto}=proofScope.parse(result.rows[0]?.state);
        const session=WebsiteSession.parse(dto);
        if(session.siteId!==siteId||session.profile.origin!==origin||
          session.contract.tenantId!==tenantId||session.contract.serviceId!==serviceId||
          (expected&&(!equal(session,expected)||publicationRevision!==proof?.publicationRevision)))
          throw new FlowError('INTERNAL_ERROR');
        return {session,publicationRevision};
      }
      const {session,publicationRevision}=await transaction(client=>resolve(client));
      const validate=prepareJourneySession(checkoutOrigin,checkoutOrigin,session.installationId,null);
      return transaction(async client=>{
        const preview=await validate(client);
        if(session.versionId!==preview.versionId||!equal(session.contract,preview.contract))throw new FlowError('CONFLICT');
        // Commit issuance, retirement and a verified load atomically. A stale
        // profile or failed proof cannot leave an active checkout session.
        const digest=createHash('sha256').update(preview.token).digest('hex');
        const receipt=await resolve(client,{digest,publicationRevision,revision:session.revision},session);
        return receipt.session;
      });
    },
  };
}
