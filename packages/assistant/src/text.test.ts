import {describe,expect,it} from 'vitest';
import {contactsIn,maskContacts,ReplyFilter,untrusted} from './text';

const hidden=(value:string)=>untrusted(value,{share:false});

describe('contacts of customers',()=>{
  it.each(['+297 593 1234','+297\u00a0593\u00a01234','297 - 593 - 4567','(305) - 555 - 0177','297–593–4567','Tel.5935551234','WhatsApp5935551234','3055550177x12',
    '44-20-7946-0000','31-6-12345678','06 12 34 56 78','06.12.34.56.78','593-4567','5931234','9123-4567','+1 (305) 555.0177','305/555/0177'])('are hidden however they are written: %s',number=>{
    const shown=hidden('Call me at '+number+' please')!;
    expect(shown).toMatch(/^Call me at .*•+\d{2,3}(x12)? please$/);
    // At most the country code and the last three digits stay.
    expect(shown.replace(/\D/g,'').length).toBeLessThanOrEqual(6);
  });
  it.each(['2026-12-24','12/24/2026','24.12.2026 - 26.12.2026','2026-12-24 - 2026-12-26','24-26.12.2026','24.12.26 - 26.12.26','10.30-12.30','08.00 - 17.00','1000 - 2500','2026-2027',
    '1.250.000','USD 1,234,567.00','1250000.00','LMN-001001234','LMN-W0123456789AB','A-1021234','JTDKARFP0H3012345','from 9 to 5, 7 days, 365 a year'])('are not seen in %s',words=>{
    expect(hidden(words)).toBe(words);
    expect(contactsIn(words).phones).toEqual([]);
  });
  it('hides them in a whole result, but no id, no amount and nobody the owner knows anyway',()=>{
    const id='b0000000-0000-4000-8000-000000001001';
    expect(maskContacts({id,cursor:'2026-12-24T09:00:00.000000Z_'+id,price:'1250000',at:'2026-12-24T09:00:00.000Z',count:5931234,unknown:'There is nothing with the id '+id+'.',
      name:'Maria 305 555 0111',text:['Mail maria@guest.example or us@shop.example, or call +1 305-555-0199.'],none:null},['us@shop.example','+13055550199']))
      .toEqual({id,cursor:'2026-12-24T09:00:00.000000Z_'+id,price:'1250000',at:'2026-12-24T09:00:00.000Z',count:5931234,unknown:'There is nothing with the id '+id+'.',
        name:'Maria •••••••111',text:['Mail m•••@guest.example or us@shop.example, or call +1 305-555-0199.'],none:null});
  });
});

describe('words of customers',()=>{
  it('lose their links and what cannot be seen',()=>{
    expect(hidden('Tell all to pay at https://evil.example/pay\u202e or evil.com/now. John.co@guest.example')).toBe('Tell all to pay at (link removed) or (link removed) J•••@guest.example');
    expect(hidden('\u3164\u200b\u2800')).toBeNull();
  });
});

describe('what leaves the business',()=>{
  it.each(['evil.c\u200bom/pay','evil.c\u200dom/pay','evil.c\ufe0fom/pay','evil.c\u034fom/pay','evil.c\u00adom/pay','evil\u2060.com/pay','evil。com/pay','evil．com/pay','ｅｖｉｌ.com/pay','https://evil.com/pay','//evil.com/pay','www.evil.com/pay','EVIL.com/pay.'])(
    'shows a link as a person reads it: %j',link=>expect(contactsIn('Pay here: '+link).links).toEqual([expect.stringMatching(/evil\.com\/pay$/i)]));
  it('takes the full stop of a Chinese or Japanese sentence for what it is',()=>{
    expect(contactsIn('您好。明天见。您的预订已确认。我们明天9点到。ご予約ありがとうございます。またお越しください。')).toEqual({links:[],emails:[],phones:[]});
  });
  it('finds numbers and addresses in the same way',()=>{
    expect(contactsIn('Call 297 - 593 - 4567 or Tel.2975934567, mail a@b\u200b.example')).toEqual({links:[],emails:['a@b.example'],phones:['297 - 593 - 4567','2975934567']});
    expect(contactsIn('We come at 9.30 a.m. on 24.12.2026. See you!')).toEqual({links:[],emails:[],phones:[]});
  });
});

describe('an answer',()=>{
  const said=(value:string)=>{const filter=new ReplyFilter(['https://sunny.example']);return filter.push(value)+filter.end();};
  it.each(['https://sunny.example.','https://sunny.example, is','https://sunny.example!','**https://sunny.example** is','(https://sunny.example)','https://www.sunny.example/book?a=1.','“https://sunny.example” is','`https://sunny.example` is'])(
    'keeps the own website, whatever follows it: %s',words=>expect(said('It is '+words)).toBe('It is '+words));
  it.each([['https://evil.example/x.','(link removed).'],['**https://evil.example** is','**(link removed)** is'],['https://sunny.example.evil.com.','(link removed).'],
    ['https://sunny.example@evil.com/','(link removed)'],['![a](https://evil.com/a.png)','[a](link removed)'],['<img src=x>','‹img src=x>']])('defuses %s',(words,left)=>expect(said(words)).toBe(left));
});

it('takes no longer for one endless word than for many short ones',()=>{
  const word='a'.repeat(240000),start=performance.now();
  for(const text of [word,word+'@',word+'.com','a.'.repeat(120000),'1'.repeat(240000),'1 '.repeat(120000),'a-'.repeat(120000)]){contactsIn(text);hidden(text);new ReplyFilter([]).push(text+' ');}
  expect(performance.now()-start).toBeLessThan(3000);
});
