import {expect,it} from 'vitest';
import {realView} from '../state';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation,scriptedModel} from '../testing/conversation';
import type {ToolContext} from '../types';
import {ownContactsOnly} from './contacts';
import {notes} from './notes';

const business=new PracticeBusiness('AUTO_DETAILING');
business.addLocation('Oficina','Rua Augusta 12, 1100-053 Lisboa');
/** The contacts that only the owner's words allow, or the refusal. */
const check=(words:string,ownerText='')=>ownContactsOnly({planned:realView(business.port()),ownerText} as ToolContext,words).catch((error:Error)=>error.message);

it('allows an invoice or order number that the owner typed, whatever the message calls it',async()=>{
  for(const words of ['Your invoice #2026-0045 is ready.','Invoice number 2026-0045'])expect(await check(words,'Tell Maria that her invoice 2026-0045 is ready.')).toEqual(['2026-0045']);
  expect(await check('Your order number 1002345 is ready.','Order no. 1002345 can be picked up')).toEqual(['1002345']);
  expect(await check('Your invoice #2026-0046 is ready.','Tell Maria that her invoice 2026-0045 is ready.')).toMatch(/^The text contains 2026-0046, which is not a contact of this business/);
});
it('allows an account only when the owner typed it, however it is written',async()=>{
  for(const words of ['Pay to DE89 3704 0044 0532 0130 00','pay to de89 3704 0044 0532 0130 00.','DE89370400440532013000'])for(const typed of ['Our account is DE89370400440532013000','de89 3704 0044 0532 0130 00'])
    expect(await check(words,typed)).toHaveLength(1);
  for(const words of ['Pay to de89370400440532013000','CLABE 032180000118359719','Ask Juan,3055550177'])expect(await check(words,'Our account is DE12500105170648489890')).toMatch(/^The text contains /);
});
it('knows the postal code of its own locations',async()=>{
  expect(await check('Estamos na Rua Augusta 12, 1100-053 Lisboa.')).toEqual([]);
  expect(await check('Estamos na Rua Augusta 12 1100-053 Lisboa.')).toEqual([]);
  expect(await check('Estamos na Rua do Ouro 1, 1100-060 Lisboa.')).toMatch(/^The text contains 1100-060/);
});
it('lets the model read back what the owner typed and the own address, but no account of anybody else',async()=>{
  const talk=new PracticeConversation(business,[notes]),body='DE89370400440532013000, invoice 2026-0045, Rua Augusta 12, 1100-053 Lisboa, ';
  business.state.notes=[{id:business.id(),revision:1,title:'Accounts',body:body+'NL91ABNA0417164300',source:'owner',updatedAt:business.now}];
  await talk.ask('Our account is DE89 3704 0044 0532 0130 00, and invoice 2026-0045 is open.',scriptedModel({content:[]}));
  expect((await talk.use('read_notes')).notes[0].text).toBe(body+'•••••••••300');
});
