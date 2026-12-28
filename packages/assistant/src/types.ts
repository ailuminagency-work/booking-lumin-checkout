import type {z} from 'zod';
import type {
  AssistantArea,AssistantConnectionStatus,AssistantMode,AssistantNote,AssistantProposalKind,AssistantRisk,CalendarCheck,
  CalendarProof,MovePreview,NotificationPlannerReceipt,OperatingSettings,OutboundMessage,OwnerCalendar,OwnerInventory,OwnerOperations,
  OwnerPaymentConnectionItem,PreviewOwnerMove,SaveNotificationPlannerConfig,SaveOperatingSettings,SaveOwnerCalendar,SaveOwnerInventory,SaveOwnerOperation,
} from '@lumin/contracts';
import type {ChangeWebsite,OwnerJourney,SaveJourney,StyleProposal,WebsiteWorkspace} from '@lumin/workflow';

export type Json=null|boolean|number|string|Json[]|{[key:string]:Json};

/** The state of one booking form and its website, without reading the form itself. */
export interface FormStatus {
  serviceId:string;versionId:string|null;
  /** False when the saved draft has changes that are not published yet. */
  draftIsLive:boolean;
  /** False when price, hours, units or names changed after publishing. The form is offline then. */
  current:boolean;
  origin:string|null;
  site:{id:string;origin:string;current:boolean;lastLoadedAt:string|null}|null;
}
export interface BusinessSnapshot {
  /** Answers from the day the business was created. They cannot be changed any more. */
  answers:Record<string,string>;
  facts:{key:string;value:string}[];
  forms:FormStatus[];
  /** Every address on which a form of the business has ever loaded. Support has enabled those. */
  loadedOrigins:string[];
}
/** The saved look of the booking forms, one for the whole business, and the looks that are kept under a name. */
export interface FormLook {tenantId:string;revision:number;design:string|null;themes:{name:string;design:string}[]}
/** What is known about the private pictures of the business. The pictures themselves are not among it and cannot be asked for. */
export interface MediaLibrary {
  /** The newest first. `altText` is the owner's own description. `updatedAt` changes when another picture takes its place. */
  assets:{id:string;mimeType:string;bytes:number;altText:string|null;createdAt:string;updatedAt:string}[];
  covers:{serviceId:string;assetId:string}[];
}
/** What a public page says about the business. Every value is a quote from the page, never a verified fact. */
export interface WebsiteFacts {url:string;facts:{key:string;label:string;value:string}[]}

/**
 * What the assistant can look at. The server binds every function to one
 * verified owner and one business before the model runs, so no tool ever takes
 * a business or a user from the model. A missing member means this deployment
 * does not offer that part of the product, and its tools are not offered.
 */
export interface ReadPort {
  settings?:{read():Promise<OperatingSettings>};
  inventory?:{read():Promise<OwnerInventory>};
  /** The calendar snapshot already contains the inventory it belongs to. */
  calendar?:{
    read(date:string|null,days:1|7):Promise<OwnerCalendar>;
    check(query:CalendarCheck):Promise<CalendarProof>;
    /** Start times a customer would be offered on one day. Works on the given snapshot, so hours that are only proposed can be tried out. */
    departures(calendar:OwnerCalendar,input:{serviceId:string;date:string;quantity:number;periods:number}):CalendarProof[];
    /** Why one start time is not bookable, or null when it is. */
    obstacle(calendar:OwnerCalendar,query:CalendarCheck):string|null;
  };
  operations?:{read():Promise<OwnerOperations>;preview(input:PreviewOwnerMove):Promise<MovePreview>};
  snapshot?:{read():Promise<BusinessSnapshot>};
  journey?:{read(serviceId:string):Promise<OwnerJourney>};
  website?:{
    read(serviceId:string):Promise<WebsiteWorkspace>;
    style?(url:string):Promise<StyleProposal>;
    facts?(url:string):Promise<WebsiteFacts>;
    /** Whether the platform has enabled an address or an installed site. Null: this server cannot tell. */
    originEnabled(origin:string):boolean|null;
    siteEnabled(siteId:string):boolean|null;
  };
  media?:{read():Promise<MediaLibrary>};
  /** The accounts at payment providers, as they were last looked at. There is nothing here that could change one. */
  payments?:{read():Promise<PaymentAccount[]>};
  appearance?:{read():Promise<FormLook>};
  /** The owner's own message settings: which automatic messages go out, and their texts. */
  notifications?:{read():Promise<NotificationPlannerReceipt|null>};
  messages?:{
    status():{email:AssistantConnectionStatus;sms:AssistantConnectionStatus};
    /** The platform's own sender, the same for every business. */
    sender():{email:string|null;sms:string|null};
    /** Whether texts can go to this number's country. */
    smsAllowed(number:string):boolean;
    /** Those of the given addresses that opted out or do not work. */
    suppressed(channel:'email'|'sms',addresses:readonly string[]):Promise<string[]>;
    /** How many more messages may leave within a day, for the whole business and for each of these addresses. What waits counts already. */
    left(channel:'email'|'sms',addresses:readonly string[]):Promise<{business:number;people:number[]}>;
    list(filter:{bookingId?:string;limit:number}):Promise<OutboundMessage[]>;
  };
  notes:{list():Promise<AssistantNote[]>};
}

/** Without the number of the account and without anything secret, which this never had. */
export type PaymentAccount=Pick<OwnerPaymentConnectionItem,'provider'|'health'|'onboardingComplete'|'blockedReason'|'lastObservedAt'>;

/** One finished message to one person about their own booking or enquiry. */
export interface OutgoingMessage {
  channel:'email'|'sms';name:string;address:string;
  /** Exactly one of them. */
  bookingId:string|null;leadId:string|null;
  /** What the text says about the booking. It is not sent once this is no longer true. */
  booking:{state:'confirmed'|'completed'|'cancelled'|'refunded';start:string}|null;
  subject:string|null;body:string;
  sendBefore:string;
}

/**
 * What an APPROVED proposal may use. Only the execution of an approved proposal
 * receives one. While the model is running there is no value of this type
 * anywhere in reach.
 */
export interface WritePort extends ReadPort {
  settings?:NonNullable<ReadPort['settings']>&{write(input:SaveOperatingSettings):Promise<OperatingSettings>};
  inventory?:NonNullable<ReadPort['inventory']>&{write(input:SaveOwnerInventory):Promise<OwnerInventory>};
  calendar?:NonNullable<ReadPort['calendar']>&{write(input:SaveOwnerCalendar):Promise<OwnerCalendar>};
  operations?:NonNullable<ReadPort['operations']>&{write(input:SaveOwnerOperation):Promise<OwnerOperations>};
  journey?:NonNullable<ReadPort['journey']>&{write(input:SaveJourney):Promise<OwnerJourney>};
  website?:NonNullable<ReadPort['website']>&{write(input:ChangeWebsite):Promise<WebsiteWorkspace>};
  /** Only chooses the cover of a service. Refused when it is no longer the expected one. */
  media?:NonNullable<ReadPort['media']>&{write(input:{serviceId:string;assetId:string|null;expectedAssetId:string|null}):Promise<MediaLibrary>};
  /** Saves the look, or keeps it as a theme of this name. Refused when somebody else has saved one in between. */
  appearance?:NonNullable<ReadPort['appearance']>&{write(input:{revision:number;design:string;name:string|null;key:string}):Promise<FormLook>};
  notifications?:NonNullable<ReadPort['notifications']>&{save(input:SaveNotificationPlannerConfig):Promise<NotificationPlannerReceipt>};
  messages?:NonNullable<ReadPort['messages']>&{
    /** Adds the messages to the outbox in the approval's own transaction. */
    queue(messages:readonly OutgoingMessage[],from:string,replyTo:string|null):Promise<void>;
  };
  notes:ReadPort['notes']&{
    save(note:{id:string;revision:number;title:string;body:string}):Promise<AssistantNote>;
    remove(note:{id:string;revision:number}):Promise<void>;
  };
}

/** One thing a proposal does, as a tool drafts it. The server adds what it relies on and how it is shown. */
export interface StepDraft {
  kind:AssistantProposalKind;command:Json;
  /** Set it with `context.newId()` when a later step of the same proposal uses what this one creates. */
  id?:string;
  /** Created along the way for the others, such as the crew of the first services. A ref counts it last. */
  aside?:true;
}
/** What a tool decides. The list of changes is not among it: that is generated from the commands, so it cannot leave anything out. */
export interface ProposalDraft {
  area:AssistantArea;
  /** Short and exact, e.g. `Change price of "Deep clean"`. */
  title:string;
  /** Applied together or not at all, in this order. */
  steps:StepDraft[];
  /** What happens because of it that the changes do not say, in the owner's words. At least one. */
  consequences:string[];
  warnings?:string[];
  risk:AssistantRisk;
  /** What the draft is based on, e.g. `14 upcoming bookings`. */
  evidence?:string[];
  /** The latest moment it can be approved. Without it: seven days. */
  expiresAt?:string;
}
/** A step that waits for the owner, with the ids of applied proposals already filled in. */
export interface PlannedStep {id:string;kind:AssistantProposalKind;command:Json}
export interface WaitingProposal {
  id:string;number:number;title:string;ref:string|null;createdAt:string;
  steps:readonly PlannedStep[];creates:readonly string[];
}

export interface ToolContext {
  port:ReadPort;
  /** The business as it is. The only source for answers to the owner. */
  business:import('./state').BusinessView;
  /**
   * The business as it will be once the waiting proposals are approved. New proposals are drafted against this. When a
   * call corrects a waiting proposal, that one and everything built on it is left out, here and in `waiting`.
   */
  planned:import('./state').BusinessView;
  /** The business after some more steps, on top of everything that waits. For checking what a draft would cause. */
  after(steps:readonly StepDraft[]):import('./state').BusinessView;
  now:Date;mode:AssistantMode;
  /** Those that can still be applied, whatever creates something first. */
  waiting:readonly WaitingProposal[];
  /** All of this conversation, decided ones included. */
  proposals:readonly import('./plan').ProposalState[];
  /** Everything the owner typed in this conversation. */
  ownerText:string;
  /** Prepares a customer's own words for the model: invisible characters, contact details and length. */
  guest(text:string|null|undefined,max?:number):string|null;
  /** A customer's email address or phone number, masked unless the owner shares them. */
  contact(value:string|null|undefined):string|null;
  newId():string;
}

export type ToolOutcome=
  /**
   * Sent to the model as JSON. `sources` names text written by others that is in it, e.g. `notes and answers of customers`.
   * `readable` are contacts in it that belong to the business and are not masked, e.g. those on its own website.
   */
  |{kind:'result';data:unknown;sources?:string[];readable?:string[]}
  /** Checked, stored and shown to the owner. `next` tells the model what usually has to follow. */
  |{kind:'proposal';draft:ProposalDraft;next?:string}
  |{kind:'withdraw';number:number}
  /** The model gets the reason and can correct itself. Nothing was stored. */
  |{kind:'refused';message:string};

export interface AssistantTool<Input extends z.ZodObject=z.ZodObject> {
  name:string;
  /** When to use it, what it needs, and what it does not do. Read by the model. */
  description:string;
  /** Always one flat object. The provider refuses the whole request if a schema has alternatives at its top level. */
  input:Input;
  access:'read'|'propose';
  area:AssistantArea;
  /** Whether this deployment has what the tool needs. */
  available(port:ReadPort):boolean;
  /** What the owner sees while it runs, e.g. `Looking up bookings`. Never include customer data. */
  label(input:z.output<Input>):string;
  run(input:z.output<Input>,context:ToolContext):Promise<ToolOutcome>;
}
export function defineTool<Input extends z.ZodObject>(tool:AssistantTool<Input>):AssistantTool{return tool as unknown as AssistantTool;}

/** The model asked for something that cannot be proposed. It gets the message and can correct itself. */
export class CannotPropose extends Error {
  constructor(message:string){super(message);this.name='CannotPropose';}
}
/** The business no longer looks the way the owner was shown. */
export class StaleProposal extends Error {
  constructor(message:string){super(message);this.name='StaleProposal';}
}
/** The approved change cannot be made. The message is shown to the owner. */
export class RefusedProposal extends Error {
  constructor(message:string){super(message);this.name='RefusedProposal';}
}
