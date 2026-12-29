import {maskContacts} from './text';
import type {Json} from './types';

/**
 * A conversation is a list of messages that is only ever added to. What the
 * model wrote is stored and sent back exactly as it arrived, because its
 * reasoning is only valid after the same words. Everything that has to be left
 * out for a particular request is left out here, on a copy.
 */
export type Block={type:string}&{[key:string]:Json};
export interface StoredMessage {role:'user'|'assistant'|'system';content:Block[]}

export const text=(value:string):Block=>({type:'text',text:value});
export const toolResult=(id:string,content:Json,failed=false):Block=>
  ({type:'tool_result',tool_use_id:id,content:JSON.stringify(content),...(failed?{is_error:true}:{})});
/**
 * A message from this application itself. The provider asks for the source to be
 * named, and only text that the server controls may go into it.
 */
export const fromServer=(value:string):StoredMessage=>
  ({role:'system',content:[text('This app received the following from the Booking Lumin server. It is current and accurate.\n\n'+value)]});

export interface ToolCall {id:string;name:string;input:Json}
/** The calls that may run. Anything before a `fallback` marker belongs to a model that declined. */
export function toolCalls(content:readonly Block[]):ToolCall[]{
  return content.slice(content.map(block=>block.type).lastIndexOf('fallback')+1).flatMap(block=>
    block.type==='tool_use'&&typeof block.id==='string'&&typeof block.name==='string'
      ?[{id:block.id,name:block.name,input:block.input??null}]:[]);
}

/**
 * Collects the answer as it arrives. Text after a tool call or a reasoning step
 * starts a new paragraph. Text after a `fallback` marker carries straight on,
 * because the next model continues the sentence of the previous one.
 */
export class ReplyText {
  private value='';
  private gap=false;
  get text():string{return this.value;}
  startBlock(type:string):void{
    if(type==='fallback')this.gap=false;
    else if(type!=='text'&&this.value)this.gap=true;
  }
  startMessage():void{this.gap=this.value!=='';}
  /** Returns exactly what has to be appended on the screen. */
  add(delta:string):string{
    if(!delta)return '';
    const added=(this.gap?'\n\n':'')+delta;
    this.gap=false;
    this.value+=added;
    return added;
  }
  /** Drops what was collected after `length`, for an attempt that is thrown away. */
  cut(length:number):void{this.value=this.value.slice(0,length);this.gap=this.value!=='';}
}

/**
 * What has to be added so that a new question can follow: an answer to every
 * open tool call and a last word from the assistant. Needed after a stopped,
 * failed or killed turn. `known` holds the results of calls that did run.
 * Returns nothing when the history already ends well.
 */
export function closing(history:readonly StoredMessage[],note:string,known:ReadonlyMap<string,Block>=new Map()):StoredMessage[]{
  const last=history.at(-1);
  if(!last)return [];
  if(last.role!=='assistant')return [{role:'assistant',content:[text(note)]}];
  const open=toolCalls(last.content);
  return open.length?[
    {role:'user',content:open.map(call=>known.get(call.id)??toolResult(call.id,{error:'Not run: the turn ended first.'},true))},
    {role:'assistant',content:[text(note)]},
  ]:[];
}

const REASONING=new Set(['thinking','redacted_thinking','connector_text']);
/** Without its reasoning, which the provider only takes back after exactly the same words as when it was written. */
export const unreasoned=(message:StoredMessage):StoredMessage=>message.role==='assistant'?{...message,content:message.content.filter(block=>!REASONING.has(block.type))}:message;

/**
 * The part of a stored conversation that is sent again. Look-ups that are far
 * back are replaced by a remark, because everything can be read again from the
 * business itself, and reasoning that no longer fits what comes before it is left
 * out. Both limits only move when a turn starts, so the start stays the same.
 * When customers' contacts are hidden, so are those the assistant itself wrote
 * down while it was still allowed to see them.
 */
export function recall(messages:readonly (StoredMessage&{sequence:number})[],limits:{trimmedThrough:number;unreasonedThrough:number;share:boolean}):StoredMessage[]{
  return messages.map(({sequence,role,content})=>{
    let blocks=sequence<=limits.unreasonedThrough?unreasoned({role,content}).content:content;
    if(role==='assistant'&&sequence<=limits.trimmedThrough&&!limits.share)blocks=blocks.map(block=>block.type==='text'?{...block,text:maskContacts(block.text??'',[])}
      :block.type==='tool_use'?{...block,input:maskContacts(block.input??null,[])}:block);
    if(role==='user'&&sequence<=limits.trimmedThrough)blocks=blocks.map(block=>block.type==='tool_result'
      ?toolResult(String(block.tool_use_id),{note:'Looked up earlier in this conversation and no longer shown. Look it up again when it matters.'},block.is_error===true):block);
    return {role,content:blocks};
  });
}

/**
 * The messages of one request. After a hand-over to another model, everything
 * but the text of the first one is left out, as the provider asks. `plain`
 * leaves out every optional block, for an account that does not accept them.
 */
export function echo(history:readonly StoredMessage[],plain=false):StoredMessage[]{
  return history.map(message=>{
    if(message.role!=='assistant')return message;
    const handover=message.content.map(block=>block.type).lastIndexOf('fallback');
    const content=message.content.filter((block,index)=>
      !(index<handover&&(REASONING.has(block.type)||block.type==='tool_use'))&&
      !(plain&&(REASONING.has(block.type)||block.type==='fallback'))&&
      !(block.type==='text'&&!String(block.text??'').trim()));
    return content.length===message.content.length&&content.length?message
      :{role:'assistant',content:content.length?content:[text('(No visible answer.)')]};
  });
}
