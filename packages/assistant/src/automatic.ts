import {buildVariables,interpolate,resolveTemplate} from '@lumin/notifications';
import {PriceBreakdown,StrictNotificationPlannerConfig,visibleText} from '@lumin/contracts';
import {z} from 'zod';
import {canReplyTo,finishedText,languageOf,senderName,textNumber} from './areas/messages-core';

/**
 * Confirmations and reminders by a rule the owner switched on. The database
 * says which are due; this turns one into the words that leave. The owner
 * approved the template, so nothing here is written by a model.
 */
export const DueMessage=z.object({
  tenantId:z.guid(),business:z.object({name:z.string().min(1),timezone:z.string(),email:z.string(),phone:z.string()}),
  config:z.unknown(),automatic:z.string().regex(/^(confirmation|reminder:[a-z][a-z0-9_-]{0,39})$/),channel:z.enum(['email','sms']),
  bookingId:z.guid(),reference:z.string().min(1),state:z.literal('confirmed'),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),
  pricing:PriceBreakdown,serviceName:z.string(),
  customer:z.object({name:z.string().nullable(),email:z.string().nullable(),phone:z.string().nullable()}),
});
export type DueMessage=z.output<typeof DueMessage>;
export interface AutomaticMessage {recipientName:string;address:string|null;senderName:string;replyTo:string|null;subject:string|null;body:string}

/** The finished message, and why it cannot be sent if that is already known. */
export function automaticMessage(due:DueMessage,connection:{sender:{email:string|null;sms:string|null};smsAllowed(number:string):boolean}):
  {message:AutomaticMessage;problem:'INVALID_ADDRESS'|'NOT_ALLOWED'|'REFUSED'|null}{
  const {business,channel,customer}=due,config=StrictNotificationPlannerConfig.parse(due.config),name=visibleText(customer.name??'').trim()||'Customer';
  const template=resolveTemplate(config,due.automatic==='confirmation'?'booking.confirmed':'reminder',channel,config.locale);
  if(!template)throw new Error('AUTOMATIC_MESSAGE_WITHOUT_TEMPLATE');
  const values=buildVariables({tenant:{id:due.tenantId,name:business.name},booking:{
    id:due.bookingId,reference:due.reference,state:due.state,slotStart:due.start,slotEnd:due.end,
    customerName:name,customerEmail:customer.email??'',...(customer.phone?{customerPhone:customer.phone}:{}),total:due.pricing.total,
  } as Parameters<typeof buildVariables>[0]['booking']},{...config,timezone:business.timezone},config.locale);
  const say=(text:string)=>interpolate(text,values).replace(/\{\{[A-Za-z]+\}\}/g,'').replace(/[\u00a0\u202f]/g,' ').trim();
  const address=channel==='email'?z.email().max(254).safeParse(customer.email?.trim()).data??null:textNumber(customer.phone);
  const body=finishedText({channel,business,language:languageOf(config.locale),text:say(template.body),reference:due.reference,canReply:canReplyTo(connection.sender.sms)});
  return {
    message:{recipientName:name,address,senderName:senderName(business.name),replyTo:channel==='email'?business.email||null:null,
      subject:channel==='email'?say(template.subject??'')||business.name:null,
      body},
    // The Portal's own editor allows longer templates than a text message can carry.
    problem:!address?'INVALID_ADDRESS':channel==='sms'&&!connection.smsAllowed(address)?'NOT_ALLOWED':body.length>(channel==='sms'?1600:5000)?'REFUSED':null,
  };
}
