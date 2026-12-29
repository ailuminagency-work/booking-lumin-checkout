import type {z} from 'zod';
import type {
  AssistantArea,AssistantChange,AssistantMessagePreview,AssistantNote,AssistantObjectType,AssistantProposalKind,AssistantReceipt,
  NotificationPlannerReceipt,OperatingSettings,OwnerCalendar,OwnerInventory,OwnerOperations,
} from '@lumin/contracts';
import type {BusinessView,JourneyView,WebsiteView} from './state';
import type {AssistantTool,FormLook,Json,MediaLibrary,WritePort} from './types';

/** How the business looks once a command has been applied. `id` stands for what the command creates. */
export interface Projection<C> {
  settings?(value:OperatingSettings,command:C,id:string):OperatingSettings;
  inventory?(value:OwnerInventory,command:C,id:string):OwnerInventory;
  /** The inventory inside the calendar is projected by `inventory`. */
  calendar?(value:OwnerCalendar,command:C,id:string):OwnerCalendar;
  /** Exact in everything a customer is told: state, start, end and contact. */
  operations?(value:OwnerOperations,command:C,id:string):OwnerOperations;
  journey?(value:JourneyView,command:C,id:string):JourneyView;
  website?(value:WebsiteView,command:C,id:string):WebsiteView;
  media?(value:MediaLibrary,command:C,id:string):MediaLibrary;
  appearance?(value:FormLook,command:C,id:string):FormLook;
  notifications?(value:NotificationPlannerReceipt|null,command:C,id:string):NotificationPlannerReceipt|null;
  notes?(value:AssistantNote[],command:C,id:string):AssistantNote[];
}
export interface Shown {
  target:{id:string|null;name:string};changes:AssistantChange[];message?:AssistantMessagePreview;
  /** Private pictures of the business that the Portal shows next to the change, by their id. */
  picture?:{before:string|null;after:string|null};
  /** Two designs of the booking forms, which the Portal draws with its own preview. */
  look?:{before:string|null;after:string};
}
export interface Applied {
  /** What was created or changed, for the receipt. */
  object:{type:AssistantObjectType;id:string;name:string}|null;
  /** Later steps that used the temporary id of this one get this id instead. Without it: the id of `object`. */
  created?:string;
  /** Read back from the server after the change, in the owner's words. At least one. */
  lines:string[];
  /** Something only the owner can do now. */
  nextStep?:AssistantReceipt['nextSteps'][number];
}

/**
 * Everything about one kind of command, in one place. The same `facts` are read
 * when a proposal is drafted and again when it is approved. The same command
 * that is shown is the one that is applied. No tool can go around either.
 */
export interface Kind<C=unknown,F extends Json=Json> {
  kind:AssistantProposalKind;area:AssistantArea;object:AssistantObjectType;
  /**
   * What is stored. Creating something holds the whole object, changing something
   * only the changed fields. Never a revision, a key, a business or a user.
   */
  command:z.ZodType<C>;
  /** Whether other steps may use the id of this step for what it creates. */
  creates?(command:C):boolean;
  /** Names of the things it changes, e.g. `service:<id>`. Two proposals that change the same thing are decided in order. */
  writes?(command:C):string[];
  /** Broader names for others to wait for, e.g. `catalog`. Does not put two such changes in an order. */
  touches?(command:C):string[];
  /** Names of things that have to be settled first. */
  reads?(command:C):string[];
  /**
   * Everything the owner is shown as the present state, and everything the
   * decision relies on. Approval compares it again, and any difference makes the
   * proposal outdated. Null only when nothing existing is involved.
   */
  facts(view:BusinessView,command:C):Promise<F>;
  /** Whether the decision still stands with the facts of now, or in words why not. Without it they have to be the same. */
  holds?(then:F,now:F):boolean|string;
  /**
   * Everything that is lost with it, said on the card or not, one entry for each thing. Only asked when another one, which counted
   * while this was written, is not applied after all: what that would have taken is on this card nowhere.
   */
  loses?(view:BusinessView,command:C):Promise<string[]>;
  /** The card. Must change whenever any value in the command changes. */
  show(command:C,facts:F,view:BusinessView):Promise<Shown>|Shown;
  /** Why the server would refuse it, or null. Asked when drafting and again on approval. */
  refusal?(view:BusinessView,command:C):Promise<string|null>;
  /**
   * Asked on approval: is it already the way this step wants it? Then it counts as done and nothing is changed. A form,
   * for example, fits again by itself as soon as the crew it was published with is back.
   */
  already?(view:BusinessView,command:C):Promise<Applied|null>;
  project?:Projection<C>;
  /** Applies it with the owner function of this part of the product. `key` is the idempotency key, a uuid v4. */
  apply(input:{port:WritePort;view:BusinessView;command:C;key:string}):Promise<Applied>;
  /**
   * What a customer in the middle of a checkout could be holding. Lets the
   * server say "try again in ten minutes" instead of failing the proposal.
   */
  contended?(command:C):{serviceId:string|null;resourceId:string|null};
  /** The booking to lock first, if there is one, so an approval and a checkout can never wait for each other. */
  booking?(command:C):string|undefined;
}
export function defineKind<C,F extends Json>(kind:Kind<C,F>):Kind{return kind as unknown as Kind;}

/** One part of the product. */
export interface AreaModule {tools:readonly AssistantTool[];kinds:readonly Kind[]}
export type Kinds=ReadonlyMap<AssistantProposalKind,Kind>;
export function kindsOf(modules:readonly AreaModule[]):Kinds{
  const kinds=new Map<AssistantProposalKind,Kind>();
  for(const kind of modules.flatMap(module=>module.kinds)){
    if(kinds.has(kind.kind))throw new Error('DUPLICATE_KIND '+kind.kind);
    kinds.set(kind.kind,kind);
  }
  return kinds;
}
export function kindOf(kinds:Kinds,name:AssistantProposalKind):Kind{
  const kind=kinds.get(name);
  if(!kind)throw new Error('UNKNOWN_KIND '+name);
  return kind;
}
