import {Pool} from 'pg';
import {AREAS,createClaudeModel,createSimulatedModel,kindsOf,type AssistantModel} from '@lumin/assistant';
import {describe} from './assistant-approvals';
import {assistantConfiguration} from './assistant-configuration';
import {ownerPort,websitePages,websiteSwitches} from './assistant-port';
import {databaseRecords} from './assistant-records';
import {createAssistantService,type AssistantService} from './assistant-service';
import {messagingConfiguration} from './messaging-configuration';
import {createOutboundMessageWorker} from './outbound-message-worker';
import {CHECKOUT_ORIGIN,ownerAreas} from './owner-areas';
import type {productionOwner} from './production-owner';
import {steady} from './steady-pool';
import {websiteDiscoveryEnabled} from './website-discovery';

export interface AssistantRuntime {
  /** Missing when only the sending of messages is switched on. */
  service:AssistantService|null;
  /** Begins to send messages. Nothing is sent before. */
  start():void;
  /** No new questions, running answers are stored as interrupted, and the message on its way is finished. */
  stop():Promise<void>;
}
/**
 * Puts the assistant and the sending of messages together from the switches of
 * this deployment. Checkout comes first: a mistake in these settings is logged,
 * and only the part it is about stays off. docs/ASSISTANT.md lists the switches.
 */
export function composeAssistant(env:Readonly<Record<string,string|undefined>>,options:{
  connectionString:string;ownerOrigins:readonly string[];customerOrigins:readonly string[];testBookingSiteIds:readonly string[];
  /** The same validated capabilities used by the owner routes. */
  production?:ReturnType<typeof productionOwner>;
  /** False when this process must not serve anybody, for example in front of the wrong database. */
  serving():boolean;
  log(event:object):void;
  /** Instead of the configured one, for tests. */
  model?:AssistantModel;
}):AssistantRuntime|null{
  const {log,production}=options;
  function configured<T>(part:string,read:()=>T|null):T|null{
    // These messages name a variable and never its value.
    try{return read();}catch(error){log({event:'assistant_part_not_configured',part,problem:error instanceof Error?error.message:'unknown'});return null;}
  }
  const configuration=configured('assistant',()=>assistantConfiguration(env));
  const messaging=configured('messaging',()=>messagingConfiguration(env,{staging:env.BOOKING_LUMIN_ENV==='staging'}));
  if(!configuration&&!messaging)return null;
  if(env.BOOKING_LUMIN_ENV!=='staging'&&
    (env.BOOKING_LUMIN_ENV!=='production'||!production?.assistant||!configuration||configuration.model||
      options.model||messaging||options.testBookingSiteIds.length))
    throw new Error('Invalid production owner configuration');

  // A pool of its own, so that look-ups for a chat can never use up the connections of checkout.
  const pool=steady(new Pool({connectionString:options.connectionString,max:4,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,statement_timeout:8000}));

  const areas=(db:Pool)=>ownerAreas(env,db,{customerOrigins:options.customerOrigins,testBookingSiteIds:options.testBookingSiteIds,production});
  let service:AssistantService|null=null,model:AssistantModel|null=null;
  if(configuration){
    const kinds=kindsOf(AREAS),extras={
      ...(websiteDiscoveryEnabled(env)?{pages:websitePages()}:{}),
      // Which websites may show a form is a setting of the checkout, which this server does not know.
      switches:websiteSwitches({sites:options.testBookingSiteIds}),
    };
    model=options.model??(!configuration.model?null:configuration.model.kind==='simulated'?createSimulatedModel()
      :createClaudeModel({apiKey:configuration.model.apiKey,model:configuration.model.name,report:log}));
    service=createAssistantService({
      model,messaging,areas:AREAS,kinds,limits:configuration.limits,platformSites:[...options.ownerOrigins,...(production?options.customerOrigins:[CHECKOUT_ORIGIN])],report:log,
      records:databaseRecords({pool,kinds,messaging,report:log,owner:(db,actor,tenant)=>ownerPort(areas(db),actor,tenant,extras)}),
    });
  }
  const worker=createOutboundMessageWorker(pool,messaging,{serving:options.serving,log});
  /** Says once what is missing. Without it every question would fail, and nobody would know why. */
  async function checkDatabase(){
    const client=await pool.connect().catch(()=>null);
    // A database that is away is reported by the health check, and may be back for the next question.
    if(!client)return;
    const missing='The migrations 0177 to 0179 are missing.',said=(problem:string)=>log({event:'assistant_database_not_ready',problem});
    let allowed=false,look=false;
    try{
      await client.query('begin');
      await client.query('set local role lumin_assistant');
      allowed=true;
      // Asked in that role, because a login without inherited rights cannot look into the schema itself.
      const {rows}=await client.query("select to_regclass('lumin.outbound_messages') is not null as ready");
      if(!rows[0].ready)said(missing);
      // The look of the forms is only given to a signed-in owner, for whom this login then has to speak.
      else if(service&&areas(pool).appearance){look=true;await client.query('set local role authenticated');}
      await client.query('rollback');
      client.release();
    }catch(error){
      client.release(true);
      const {code}=error as {code?:unknown};
      // 22023: there is no such role. After it was accepted, 42501 is about the tables: the role comes from another database of this server.
      said(look&&code==='42501'?'The login of DATABASE_URL may not use the role authenticated, so the assistant cannot see or change the look of the booking forms. Grant it: grant authenticated to that login.':
        code==='22023'||code==='42501'&&allowed?missing:code==='42501'?'The login of DATABASE_URL may not use the role lumin_assistant. Grant it: grant lumin_assistant to that login.':describe(error));
    }
  }
  return {
    service,
    start(){void checkDatabase();void model?.check?.();worker.start();},
    async stop(){
      const results=await Promise.allSettled([service?.close(),worker.stop()]);
      for(const result of results)if(result.status==='rejected')log({event:'assistant_stop_failed',error:describe(result.reason)});
      await pool.end().catch(()=>undefined);
    },
  };
}
