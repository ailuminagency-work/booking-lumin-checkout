import {z} from 'zod';
import {BusinessTimezone,BusinessType,CreateBusiness} from './business-profile';
import {CurrencyCode} from './money';

/**
 * AssistantContract v1
 *
 * Every business account has exactly one assistant with its own private
 * settings, notes, conversations and change history. The assistant reads the
 * account and PROPOSES work. Nothing is changed or sent until the owner approves
 * the exact proposal, identified by its digest, and the server has read the
 * result back.
 *
 * These are the shapes a front end needs. Raw model messages, reasoning, tool
 * input and tool output never leave the server. docs/ASSISTANT_FRONTEND.md maps
 * every control of the screen to them.
 */

const id=z.string().guid().transform(value=>value.toLowerCase());
const newId=z.uuidv4().transform(value=>value.toLowerCase());
const idempotencyKey=CreateBusiness.shape.idempotencyKey;
const revision=z.number().int().min(0).max(2147483647);
const count=z.number().int().min(0).safe();
const instant=z.iso.datetime({offset:true});
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const words=z.string().min(1);

/**
 * Removes what a reader cannot see: direction marks, zero-width characters and
 * hidden tags. Text that looks harmless on an approval card must be harmless.
 * Joiners stay, because emoji and some scripts need them. Letters that look
 * like nothing become a space, so that no name is there and yet empty. Every
 * kind of line break becomes the usual one, also the one copied from a slide.
 */
export const visibleText=(value:string)=>
  value.replace(/\r\n?|[\u000b\u000c\u2028\u2029]/g,'\n').replace(/(?![\u200c\u200d])\p{Cf}/gu,'').replace(/[\u115f\u1160\u2800\u3164\uffa0]/g,' ');
const printable=(value:string)=>!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|[\ud800-\udfff]/u.test(value);
const prose=(max:number)=>z.string().max(max*2).transform(value=>visibleText(value).trim())
  .pipe(z.string().max(max).refine(printable,'Remove invalid characters.'));
const line=(max:number)=>z.string().max(max*2).transform(value=>visibleText(value).trim())
  .pipe(z.string().min(1).max(max).refine(value=>printable(value)&&!/[\n\t]/.test(value),'Remove invalid characters.'));

export const ASSISTANT_LIMITS=Object.freeze({
  name:40,instructions:2000,message:4000,conversationTitle:120,noteTitle:120,noteBody:4000,notes:200,
  recipientsPerMessage:25,emailBody:4000,smsBody:640,stepsPerProposal:20,waitingProposals:30,turnsPerPage:20,
  /** A long list from a file is read in parts, and each part is a question of its own. */
  files:10,fileParts:12,filePartCharacters:3000,
});
/** Said to the assistant with the owner's words when files are read in parts, so that it neither waits for the rest nor asks for it. */
export const filePartNote=(part:number,of:number)=>of<2?'':`\n\n(Part ${part} of ${of} of my files. ${part<of?'The next one follows by itself.':'This is the last one.'})`;
const ABOUT_LINES='These lines of my file are on no card. What about them?',ASKED=new RegExp(ABOUT_LINES.replace(/[.?]/g,'\\$&')+'(.*)\\n((?:> .*(?:\\n|$))+)','g');
/**
 * What the page asks about lines of a file that no card has. They stand below the question, each behind "> ", so that nobody takes
 * them for the owner's own words. Only whole lines, as many as fit into `most` characters: half of one could end in half a price.
 */
export function askAboutLines(lines:readonly string[],most=1500):string{
  const quoted=lines.map(line=>'> '+line.replace(/\s*\n\s*/g,' ')),fit=quoted.findIndex((_,index)=>quoted.slice(0,index+1).join('\n').length>most);
  return [ABOUT_LINES,...fit===0?[quoted[0]!.slice(0,most).replace(/\s+\S*$/,'')]:quoted.slice(0,fit<0?quoted.length:fit)].join('\n');
}
/** Those lines, or null when a text asks about none. */
export const linesAskedAbout=(text:string):string|null=>[...text.matchAll(ASKED)].map(([,,lines])=>lines!.trimEnd().replace(/^> /gm,'')).join('\n')||null;
/** A question as it stood in the field. */
export const withoutPartNote=(text:string)=>text.replace(/\n\n\(Part \d+ of \d+ of my files\. (?:The next one follows by itself|This is the last one)\.\)/g,'');
/** Only what the owner has written, also in front of the page's question about lines and right behind it. The numbers of the parts, and those in lines of a file, are no prices or times that somebody has confirmed. */
export const ownWords=(text:string)=>withoutPartNote(text).replace(ASKED,(_,said:string)=>said.trim()&&said.trim()+'\n');

// ---- Why a request was refused ----------------------------------------------

/**
 * The `reason` next to `code` in a refused answer: `{ok:false,code,reason}`.
 * Without a reason the usual meaning of the code applies, and
 * UNSUPPORTED_CONFIG means that this deployment has no assistant.
 */
export const AssistantRefusal=z.enum([
  'DISABLED','NOT_CONNECTED','LIMIT_REACHED','TOO_FAST','BUSINESS_BUSY','CONVERSATION_BUSY','CONVERSATION_FULL',
  'NOTHING_TO_CONTINUE','NOT_FOUND','STALE','NOTES_FULL',
]);
export type AssistantRefusal=z.infer<typeof AssistantRefusal>;

// ---- Settings ---------------------------------------------------------------

export const AssistantTone=z.enum(['friendly','professional','concise']);
export type AssistantTone=z.infer<typeof AssistantTone>;
const settings={
  enabled:z.boolean(),name:line(ASSISTANT_LIMITS.name),tone:AssistantTone,
  /** The owner's standing preferences. Only the owner can write these; the assistant cannot propose them. */
  instructions:prose(ASSISTANT_LIMITS.instructions),
  /** Off: customer email addresses and phone numbers are masked before the AI provider sees them. */
  shareContactDetails:z.boolean(),
};
export const AssistantSettings=z.strictObject({
  ...settings,revision,lastMutationId:idempotencyKey.nullable(),updatedAt:instant,
}).refine(value=>(value.revision===0)===(value.lastMutationId===null));
export type AssistantSettings=z.infer<typeof AssistantSettings>;
export const SaveAssistantSettings=z.strictObject({...settings,revision,idempotencyKey});
export type SaveAssistantSettings=z.infer<typeof SaveAssistantSettings>;
export function assistantSettingsMatch(saved:AssistantSettings,input:SaveAssistantSettings):boolean{
  return saved.revision===input.revision+1&&saved.lastMutationId===input.idempotencyKey&&
    saved.enabled===input.enabled&&saved.name===input.name&&saved.tone===input.tone&&
    saved.instructions===input.instructions&&saved.shareContactDetails===input.shareContactDetails;
}

// ---- Overview: status, context and authority for the assistant screen -------

export const AssistantArea=z.enum([
  'business','catalog','schedule','bookings','leads','booking_form','website','messages','payments','notes',
]);
export type AssistantArea=z.infer<typeof AssistantArea>;
/** The action allowlist. `change` means the assistant may PROPOSE changes in this area, never apply them itself. */
export const AssistantCapability=z.strictObject({
  area:AssistantArea,label:words,read:z.boolean(),change:z.boolean(),note:words.nullable(),
});
export type AssistantCapability=z.infer<typeof AssistantCapability>;
/** `simulated` answers or accepts messages without contacting a provider. It exists for staging and local work only. */
export const AssistantConnectionStatus=z.enum(['connected','simulated','not_connected']);
export type AssistantConnectionStatus=z.infer<typeof AssistantConnectionStatus>;
export const AssistantUsage=z.strictObject({
  /** Calendar month in UTC, e.g. 2026-12. */
  period:z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),used:count,limit:count.min(1),resetsAt:instant,
});
export type AssistantUsage=z.infer<typeof AssistantUsage>;
/**
 * Anything but `ready` only stops new questions. Reading, deciding on waiting
 * proposals, notes, settings and sent messages keep working in every status.
 */
export const AssistantStatus=z.enum(['ready','disabled','not_connected','limit_reached']);
export type AssistantStatus=z.infer<typeof AssistantStatus>;
export const AssistantOverview=z.strictObject({
  tenantId:id,status:AssistantStatus,
  /** What the owner should know about the status or about parts that are missing. */
  notice:words.nullable(),
  now:instant,role:z.literal('BUSINESS_OWNER'),
  business:z.strictObject({name:words,type:BusinessType.nullable(),timezone:BusinessTimezone,currency:CurrencyCode}),
  settings:AssistantSettings,capabilities:z.array(AssistantCapability),
  connections:z.strictObject({model:AssistantConnectionStatus,email:AssistantConnectionStatus,sms:AssistantConnectionStatus}),
  usage:AssistantUsage,
  /** Proposals of this owner that wait for a decision. */
  waitingProposals:count,
}).refine(value=>value.status==='ready'||value.notice!==null);
export type AssistantOverview=z.infer<typeof AssistantOverview>;

/** The parts of the product, as the owner sees them in the Portal. What the assistant can do for each of them is in packages/assistant/src/capabilities.ts. */
export const AssistantDomain=z.enum([
  'onboarding','services','pricing','packages','availability','resources','media','workforce','journey','form_design','website','calendar',
  'bookings','customers','leads','payments','communications','documents','analytics','settings',
]);
export type AssistantDomain=z.infer<typeof AssistantDomain>;
/**
 * - `real`: what is approved is saved and counts.
 * - `test`: it works, but nothing real comes out of it yet.
 * - `manual`: only the owner does it, in the Portal.
 * - `missing`: the product does not have it.
 * - `off`: this deployment has not switched it on.
 */
export const AssistantDomainState=z.enum(['real','test','manual','missing','off']);
export type AssistantDomainState=z.infer<typeof AssistantDomainState>;
export const AssistantDomainView=z.strictObject({
  domain:AssistantDomain,title:words,path:z.string().regex(/^\/[a-z/-]*$/).nullable(),
  /** Whether the assistant can look something up or prepare a change here. */
  look:z.boolean(),prepare:z.boolean(),state:AssistantDomainState,
  /** For the owner: how real it is, and what is not possible. */
  note:words,cannot:z.array(words),
  /** Questions to begin with. Empty when the assistant cannot help here. */
  ask:z.array(words),
});
export type AssistantDomainView=z.infer<typeof AssistantDomainView>;
export const AssistantCapabilities=z.strictObject({tenantId:id,domains:z.array(AssistantDomainView)});
export type AssistantCapabilities=z.infer<typeof AssistantCapabilities>;

/** A separate request, because it looks at the whole business. Load it after the chat is usable. */
export const AssistantSetupStep=z.strictObject({
  key:z.enum(['business_details','locations','units','services','opening_hours','booking_form','website','messages','taking_bookings']),
  label:words,state:z.enum(['done','todo','attention','unavailable']),detail:words,
});
export type AssistantSetupStep=z.infer<typeof AssistantSetupStep>;
export const AssistantSetup=z.strictObject({tenantId:id,checkedAt:instant,steps:z.array(AssistantSetupStep)});
export type AssistantSetup=z.infer<typeof AssistantSetup>;

// ---- Conversations and turns ------------------------------------------------

export const AssistantConversation=z.strictObject({
  id,title:z.string().min(1).max(ASSISTANT_LIMITS.conversationTitle),
  /** `full` conversations stay readable. Start a new one to carry on. */
  state:z.enum(['idle','running','full']),turnCount:count,createdAt:instant,updatedAt:instant,
});
export type AssistantConversation=z.infer<typeof AssistantConversation>;
/** Last used first. */
export const AssistantConversations=z.strictObject({
  tenantId:id,conversations:z.array(AssistantConversation),nextCursor:words.nullable(),
});
export type AssistantConversations=z.infer<typeof AssistantConversations>;
/** Deleting removes questions, answers and look-ups, and takes back every card that still waits. What the owner approved or rejected stays on record. */
export const ChangeAssistantConversation=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('rename'),conversationId:id,title:line(ASSISTANT_LIMITS.conversationTitle)}),
  z.strictObject({action:z.literal('delete'),conversationId:id}),
]);
export type ChangeAssistantConversation=z.infer<typeof ChangeAssistantConversation>;
export const AssistantConversationChanged=z.strictObject({tenantId:id,conversation:AssistantConversation.nullable()});
export type AssistantConversationChanged=z.infer<typeof AssistantConversationChanged>;

/** `explain` answers questions and cannot propose anything. `act` may also draft proposals for approval. */
export const AssistantMode=z.enum(['explain','act']);
export type AssistantMode=z.infer<typeof AssistantMode>;
export const AssistantTurnInput=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('message'),text:prose(ASSISTANT_LIMITS.message).pipe(z.string().min(1))}),
  /**
   * Carry on: after decisions, or after a turn that was stopped, interrupted or
   * failed with `retryable`. The server tells the assistant what has happened.
   * This is the only way to try again. Sending the question a second time would
   * draft everything twice. Never send it without the owner pressing a button.
   */
  z.strictObject({kind:z.literal('continue')}),
]);
export type AssistantTurnInput=z.infer<typeof AssistantTurnInput>;
/**
 * The browser chooses both ids. A new conversationId starts a conversation. A
 * known turnId is never asked twice: the answer is the stream of that turn.
 */
// Reviewed business material is reference data for this turn only. In
// particular, it must never become the owner's own words or a decision.
export const AssistantCatalogSource=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('text'),text:prose(ASSISTANT_LIMITS.message).pipe(z.string().min(1))}),
  z.strictObject({kind:z.literal('image'),src:z.string().max(310000).regex(/^data:image\/(?:jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/)}),
]);
export type AssistantCatalogSource=z.infer<typeof AssistantCatalogSource>;
/**
 * Where the owner is in the Portal, so that "this service" means something. The
 * browser only names the place. The server looks the record up among those of
 * the business, and never tells the assistant about one that is not there.
 */
export const AssistantPlace=z.strictObject({
  domain:AssistantDomain,
  record:z.strictObject({type:z.enum(['service','unit','booking','payment','customer','lead','picture']),id}).nullable(),
});
export type AssistantPlace=z.infer<typeof AssistantPlace>;
export const StartAssistantTurn=z.strictObject({
  conversationId:newId,turnId:newId,mode:AssistantMode,input:AssistantTurnInput,catalogSource:AssistantCatalogSource.optional(),
  place:AssistantPlace.optional(),
}).refine(({mode,input,catalogSource})=>!catalogSource||(
  mode==='act'&&input.kind==='message'&&(catalogSource.kind==='image'||input.text.length+catalogSource.text.length+2<=ASSISTANT_LIMITS.message)
));
export type StartAssistantTurn=z.infer<typeof StartAssistantTurn>;
export const StopAssistantTurn=z.strictObject({turnId:id});
export type StopAssistantTurn=z.infer<typeof StopAssistantTurn>;

export const AssistantTurnStatus=z.enum(['running','completed','stopped','failed','interrupted']);
export type AssistantTurnStatus=z.infer<typeof AssistantTurnStatus>;
export const AssistantProblemCode=z.enum([
  'MODEL_UNAVAILABLE','MODEL_BUSY','DECLINED','CUT_SHORT','TIME_LIMIT','USAGE_LIMIT','DAILY_LIMIT','CONVERSATION_FULL','INTERRUPTED','INTERNAL',
]);
export type AssistantProblemCode=z.infer<typeof AssistantProblemCode>;
export const AssistantTurnProblem=z.strictObject({
  code:AssistantProblemCode,message:words,
  /** Offer "Try again", which sends `continue`. */
  retryable:z.boolean(),
});
export type AssistantTurnProblem=z.infer<typeof AssistantTurnProblem>;
/** What the assistant is looking up or drafting, in words an owner understands. */
export const AssistantActivity=z.strictObject({
  id:z.string().min(1).max(128),label:z.string().min(1).max(200),state:z.enum(['running','done','failed']),
});
export type AssistantActivity=z.infer<typeof AssistantActivity>;
export const AssistantTurn=z.strictObject({
  id,conversationId:id,number:count.min(1),mode:AssistantMode,status:AssistantTurnStatus,
  /** Null for `continue`. Show a divider instead of a message. */
  request:words.nullable(),
  /** A small part of Markdown. Render it only through `assistantReplyBlocks`. */
  reply:z.string(),
  /** The answer ends with a question the owner has to answer before the work can go on. */
  question:z.boolean(),
  activities:z.array(AssistantActivity),proposalIds:z.array(id),
  /** `completed` with a problem is a useful answer that was cut short. */
  problem:AssistantTurnProblem.nullable(),
  /** Stop was pressed and has not taken effect yet. */
  stopRequested:z.boolean(),
  startedAt:instant,finishedAt:instant.nullable(),
}).refine(turn=>(turn.status==='running')===(turn.finishedAt===null))
  .refine(turn=>turn.status==='running'||turn.activities.every(activity=>activity.state!=='running'))
  .refine(turn=>turn.status==='failed'||turn.status==='interrupted'?turn.problem!==null
    :turn.problem===null||turn.status==='completed'&&['CUT_SHORT','TIME_LIMIT'].includes(turn.problem.code));
export type AssistantTurn=z.infer<typeof AssistantTurn>;

// ---- Proposals: exact targets, consequences, approval and server receipt ----

export const AssistantProposalKind=z.enum([
  'settings.identity','settings.location',
  'inventory.category','inventory.resource','inventory.service','media.cover',
  'calendar.schedule','calendar.block','calendar.unblock','calendar.dates',
  'bookings.action','leads.action',
  'journey.save','journey.publish','journey.rollback','appearance.save','website.profile','website.install',
  'messages.send','messages.automatic','notes.save','notes.delete',
]);
export type AssistantProposalKind=z.infer<typeof AssistantProposalKind>;
export const AssistantObjectType=z.enum([
  'business','location','category','unit','service','schedule','block','booking','lead','booking_form','form_look','website',
  'message','automatic_messages','note',
]);
export type AssistantObjectType=z.infer<typeof AssistantObjectType>;
export const AssistantProposalStatus=z.enum(['waiting','applied','rejected','withdrawn','stale','failed','expired']);
export type AssistantProposalStatus=z.infer<typeof AssistantProposalStatus>;
export const AssistantRisk=z.enum(['low','medium','high']);
export type AssistantRisk=z.infer<typeof AssistantRisk>;
/** `confirm`: ask a second time before approving, and leave it out of "approve all". The consequences say what cannot be undone. */
/** What stands next to the text field and in the settings. The assistant tells owners about these controls in the same words. */
export const ASSISTANT_CONTROLS=Object.freeze({act:'Prepare changes',explain:'Only explain',shareContactDetails:'Show contact details to the assistant'});
export const ASSISTANT_RISK=Object.freeze({
  low:{label:'Low risk',confirm:false},
  medium:{label:'Customers can notice this',confirm:false},
  high:{label:'Look twice before you approve',confirm:true},
} satisfies Record<AssistantRisk,{label:string;confirm:boolean}>);
export const AssistantChange=z.strictObject({
  field:words,before:z.string().nullable(),after:z.string().nullable(),
}).refine(change=>change.before!==change.after);
export type AssistantChange=z.infer<typeof AssistantChange>;
/** One thing the proposal does. All steps of a proposal are applied together or not at all. */
const formDesign=z.string().max(1800).regex(/^#bl5-[A-Za-z0-9_-]+$/);
export const AssistantProposalStep=z.strictObject({
  kind:AssistantProposalKind,
  target:z.strictObject({type:AssistantObjectType,
    /** Null for something that does not exist yet. */
    id:id.nullable(),name:words}),
  changes:z.array(AssistantChange),
  /** Private pictures of the business that belong to the change, by their id in the media library. Show them, so that the owner approves what they see. */
  picture:z.strictObject({before:id.nullable(),after:id.nullable()}).optional(),
  /** Two designs of the booking forms, as "Booking Form" saves them. Draw them with its own preview. Null before: the look of a new business. */
  look:z.strictObject({before:formDesign.nullable(),after:formDesign}).optional(),
});
export type AssistantProposalStep=z.infer<typeof AssistantProposalStep>;
export const AssistantMessagePreview=z.strictObject({
  channel:z.enum(['email','sms']),
  /** What customers see as the sender, and where their answers go. */
  from:words,replyTo:words.nullable(),
  /** Every message exactly as it will be sent. Show all of them before approval. */
  messages:z.array(z.strictObject({
    name:words,address:words,detail:words.nullable(),subject:words.nullable(),body:words,
  })).min(1).max(ASSISTANT_LIMITS.recipientsPerMessage),
}).refine(value=>value.messages.every(message=>(message.subject!==null)===(value.channel==='email')));
export type AssistantMessagePreview=z.infer<typeof AssistantMessagePreview>;
export const AssistantProposalProblem=z.strictObject({
  /** BLOCKED and BUSY pass: the proposal still waits and can be approved later. */
  code:z.enum(['STALE','BLOCKED','BUSY','NOT_ALLOWED','NOT_AVAILABLE','NOT_CONNECTED','INTERNAL']),message:words,
});
export type AssistantProposalProblem=z.infer<typeof AssistantProposalProblem>;
export const AssistantReceipt=z.strictObject({
  at:instant,lines:z.array(words).min(1),
  /** What was created or changed, for a link to its screen. */
  objects:z.array(z.strictObject({type:AssistantObjectType,id,name:words})),
  /** What only the owner can do now, for example copying new code to their website. Most often there is nothing. */
  nextSteps:z.array(z.strictObject({text:words,open:AssistantObjectType,id:id.nullable()})),
});
export type AssistantReceipt=z.infer<typeof AssistantReceipt>;
/** What to say right after Approve. */
export const receiptMessage=({nextSteps}:Pick<AssistantReceipt,'nextSteps'>):string=>
  nextSteps.length>1?'Done. '+nextSteps.length+' things are left that only you can do. The card lists them.':nextSteps[0]?.text??'Done.';
export const AssistantProposal=z.strictObject({
  id,
  /** Null once the conversation has been deleted. */
  conversationId:id.nullable(),turnId:id.nullable(),
  /** Counts up inside a conversation. The assistant refers to proposals as #1, #2 and so on. */
  number:count.min(1),
  area:AssistantArea,title:words,steps:z.array(AssistantProposalStep).min(1).max(ASSISTANT_LIMITS.stepsPerProposal),
  /** Null when nothing is sent. Also on an old card, because the words and addresses are erased 90 days after it was made. */
  message:AssistantMessagePreview.nullable(),
  consequences:z.array(words).min(1),warnings:z.array(words),risk:AssistantRisk,
  evidence:z.strictObject({readAt:instant,items:z.array(words)}),
  /** Decide on these first. Approve is possible only when the list is empty. */
  waitingFor:z.array(z.strictObject({id,number:count.min(1)})),
  /** Send this back unchanged when approving, so the owner approves exactly what was shown. */
  digest,status:AssistantProposalStatus,createdAt:instant,expiresAt:instant,decidedAt:instant.nullable(),
  receipt:AssistantReceipt.nullable(),problem:AssistantProposalProblem.nullable(),
}).refine(p=>(p.status==='applied')===(p.receipt!==null))
  .refine(p=>['waiting','expired'].includes(p.status)===(p.decidedAt===null))
  .refine(p=>!['stale','failed'].includes(p.status)||p.problem!==null)
  .refine(p=>p.message===null?p.status!=='waiting'||!p.steps.some(step=>step.kind==='messages.send'):p.steps.some(step=>step.kind==='messages.send'));
export type AssistantProposal=z.infer<typeof AssistantProposal>;
/** Newest first. */
export const AssistantProposals=z.strictObject({tenantId:id,proposals:z.array(AssistantProposal),nextCursor:words.nullable()});
export type AssistantProposals=z.infer<typeof AssistantProposals>;
export const AssistantProposalView=z.strictObject({tenantId:id,proposal:AssistantProposal});
export type AssistantProposalView=z.infer<typeof AssistantProposalView>;

/** One decision about one proposal. Deciding is possible while the assistant is still writing. */
export const DecideAssistantProposal=z.strictObject({decision:z.enum(['approve','reject']),proposalId:id,digest});
export type DecideAssistantProposal=z.infer<typeof DecideAssistantProposal>;
export const AssistantDecision=z.strictObject({
  tenantId:id,
  /**
   * `already_decided`: nothing was done now, the proposal shows what was decided before.
   * `blocked` and `busy`: nothing was changed and the proposal still waits.
   */
  outcome:z.enum(['applied','rejected','already_decided','stale','failed','expired','blocked','busy']),
  message:words,proposal:AssistantProposal,
  /**
   * The other cards of this conversation that still wait or were taken back
   * now, because a decision can unlock some and end others. Replace them on the
   * screen as well.
   */
  others:z.array(AssistantProposal),
});
export type AssistantDecision=z.infer<typeof AssistantDecision>;

// ---- Reading a conversation and following a turn ----------------------------

/**
 * Newest turns last, 20 per page. Page backwards with `before` = the first turn
 * number. `proposals` holds every proposal of these turns, and on the newest page
 * also every other one of the conversation that still waits.
 */
export const AssistantTranscript=z.strictObject({
  tenantId:id,conversation:AssistantConversation,turns:z.array(AssistantTurn),proposals:z.array(AssistantProposal),hasEarlier:z.boolean(),
}).refine(t=>t.turns.every(turn=>turn.conversationId===t.conversation.id)&&
  t.proposals.every(proposal=>proposal.conversationId===t.conversation.id));
export type AssistantTranscript=z.infer<typeof AssistantTranscript>;
/** `proposals`: everything the turn created or changed, withdrawals included. */
const turnState={conversation:AssistantConversation,turn:AssistantTurn,proposals:z.array(AssistantProposal)};
export const AssistantTurnState=z.strictObject({tenantId:id,...turnState});
export type AssistantTurnState=z.infer<typeof AssistantTurnState>;

/**
 * Server-sent events of one turn, one JSON object per `data:` line and a comment
 * line every ten seconds. The first event is always `turn`, the last is always
 * `done`. Both replace everything known about the turn. `text` appends to the
 * answer, `reply` replaces it, `activity` and `proposal` replace the entry with
 * the same id. If the connection drops, the turn carries on: open its event
 * stream again. An end without `done`, or 25 seconds of silence, means just that.
 */
export const AssistantEvent=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('turn'),...turnState}),
  z.strictObject({type:z.literal('text'),turnId:id,delta:words}),
  z.strictObject({type:z.literal('reply'),turnId:id,reply:z.string()}),
  z.strictObject({type:z.literal('activity'),turnId:id,activity:AssistantActivity}),
  z.strictObject({type:z.literal('proposal'),turnId:id,proposal:AssistantProposal}),
  z.strictObject({type:z.literal('done'),...turnState}),
]);
export type AssistantEvent=z.infer<typeof AssistantEvent>;

// ---- Notes: what the business has asked its assistant to remember -----------

export const AssistantNote=z.strictObject({
  id,revision:revision.min(1),title:line(ASSISTANT_LIMITS.noteTitle),body:prose(ASSISTANT_LIMITS.noteBody).pipe(z.string().min(1)),
  source:z.enum(['owner','assistant']),updatedAt:instant,
});
export type AssistantNote=z.infer<typeof AssistantNote>;
export const AssistantNotes=z.strictObject({tenantId:id,notes:z.array(AssistantNote).max(ASSISTANT_LIMITS.notes)});
export type AssistantNotes=z.infer<typeof AssistantNotes>;
/** revision 0 creates the note. The browser chooses noteId, so repeating a lost request cannot create it twice. */
export const ChangeAssistantNote=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('save'),noteId:newId,revision,title:AssistantNote.shape.title,body:AssistantNote.shape.body}),
  z.strictObject({action:z.literal('delete'),noteId:id,revision:revision.min(1)}),
]);
export type ChangeAssistantNote=z.infer<typeof ChangeAssistantNote>;

// ---- Emails and texts to customers, and what happened to them ---------------

/** `sent` means that the provider accepted it. `unconfirmed` means that nobody can tell, so it is not repeated. */
export const OutboundMessageStatus=z.enum(['queued','sending','sent','failed','unconfirmed','expired','cancelled']);
export type OutboundMessageStatus=z.infer<typeof OutboundMessageStatus>;
export const OutboundMessageProblem=z.strictObject({
  code:z.enum(['OPTED_OUT','INVALID_ADDRESS','REFUSED','SENDER_REJECTED','RETRIES_EXHAUSTED','NOT_CONNECTED','UNKNOWN_OUTCOME',
    'TOO_LATE','TOO_LONG','BOOKING_CHANGED','LIMIT_REACHED','CANCELLED','NOT_ALLOWED']),message:words,
});
export type OutboundMessageProblem=z.infer<typeof OutboundMessageProblem>;
export const OutboundMessage=z.strictObject({
  id,proposalId:id.nullable(),bookingId:id.nullable(),leadId:id.nullable(),
  /** Sent by a rule the owner switched on, not by a single approval. */
  automatic:z.enum(['confirmation','reminder']).nullable(),
  channel:z.enum(['email','sms']),
  recipient:z.strictObject({name:words.nullable(),addressHint:words}),
  /** Null once the text has been erased. */
  subject:words.nullable(),body:words.nullable(),
  status:OutboundMessageStatus,problem:OutboundMessageProblem.nullable(),
  createdAt:instant,sendBefore:instant,sentAt:instant.nullable(),
}).refine(message=>(message.status==='sent')===(message.sentAt!==null))
  .refine(message=>['failed','unconfirmed','expired','cancelled'].includes(message.status)===(message.problem!==null));
export type OutboundMessage=z.infer<typeof OutboundMessage>;
/** Newest first. */
export const OutboundMessages=z.strictObject({tenantId:id,messages:z.array(OutboundMessage),nextCursor:words.nullable()});
export type OutboundMessages=z.infer<typeof OutboundMessages>;
/** Stops a message that is still `queued`. */
export const CancelOutboundMessage=z.strictObject({action:z.literal('cancel'),messageId:id});
export type CancelOutboundMessage=z.infer<typeof CancelOutboundMessage>;

// ---- Showing an answer ------------------------------------------------------

export type AssistantReplySpan={text:string;style:'plain'|'bold'|'code'};
export type AssistantReplyBlock=
  |{type:'paragraph'|'heading';spans:AssistantReplySpan[]}
  /** `start` is the number of the first item, so render an ordered list with it. */
  |{type:'list';ordered:boolean;start:number;items:AssistantReplySpan[][]};

function spans(value:string):AssistantReplySpan[]{
  const result:AssistantReplySpan[]=[];
  for(const part of value.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)){
    if(!part)continue;
    if(/^\*\*[^*\n]+\*\*$/.test(part))result.push({text:part.slice(2,-2),style:'bold'});
    else if(/^`[^`\n]+`$/.test(part))result.push({text:part.slice(1,-1),style:'code'});
    else result.push({text:part,style:'plain'});
  }
  return result;
}
/**
 * The answer as blocks to render: paragraphs, headings, lists, bold and code.
 * Everything else, including images, HTML and links, comes out as plain text.
 * Do not use a general Markdown component: text written by a customer can end up
 * in an answer, and an image address would send data out without a click.
 */
export function assistantReplyBlocks(reply:string):AssistantReplyBlock[]{
  const blocks:AssistantReplyBlock[]=[];
  let paragraph:string[]=[];
  const flush=()=>{
    if(paragraph.length)blocks.push({type:'paragraph',spans:spans(paragraph.join('\n'))});
    paragraph=[];
  };
  for(const raw of visibleText(reply).split('\n')){
    const row=raw.trim(),item=/^(?:([-*•])|(\d{1,3})[.)])\s+(.+)$/.exec(row),heading=/^#{1,6}\s+(.+?)\s*#*$/.exec(row);
    if(!row)flush();
    else if(heading){flush();blocks.push({type:'heading',spans:spans(heading[1]!)});}
    else if(item){
      flush();
      const ordered=item[2]!==undefined,number=Number(item[2]??1),last=blocks.at(-1);
      // Numbers count on after details in between, and "24. Dezember" is a date.
      if(last?.type==='list'&&last.ordered===ordered&&(!ordered||number===last.start+last.items.length))last.items.push(spans(item[3]!));
      else blocks.push({type:'list',ordered,start:number,items:[spans(item[3]!)]});
    }else paragraph.push(row);
  }
  flush();
  return blocks;
}
