import {describe,expect,it} from 'vitest';
import {contactsIn,leadsTo,maskContacts,ReplyFilter,untrusted} from './text';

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
    '1.250.000','USD 1,234,567.00','1250000.00','LMN-001001234','LMN-W0123456789AB','A-1021234','JTDKARFP0H3012345','from 9 to 5, 7 days, 365 a year',
    'It costs USD 1200.00 - 1500.00.','Between 12000-15000 JPY','Cuesta 250.000 - 350.000 COP','10 000 - 15 000 kr','$1 250 000','€ 1.200.000,00','250.000.000 - 350.000.000 COP',
    'We are closed from 12/24/26 5:00 PM.','Dec 24 2026 10:00','24.12.26 10:00','Miami, FL 33101-1234','Open 08.00-12.00 / 13.00-17.00.'])('are not seen in %s',words=>{
    expect(hidden(words)).toBe(words);
    expect(contactsIn(words).phones).toEqual([]);
  });
  it.each([['٣٠٥٥٥٥٠١٧٧','•••••••177'],['۳۰۵۵۵۵۰۱۷۷','•••••••177'],['३०५ ५५५ ०१७७','•••••••177'],['３０５５５５０１７７','•••••••177'],['TRY 612 345 678','TRY •••••••78'],['FL 3055550177','FL •••••••177']])(
    'are hidden in the digits of every script, and behind words that only look like a currency: %s',(number,shown)=>{
      expect(hidden('Call '+number+' now')).toBe('Call '+shown+' now');
      expect(contactsIn('Call '+number+' now').phones).toHaveLength(1);
    });
  it.each(['Your invoice is 2026-0012.','ref: 4711-2026','Order: 1002345 is ready.','Order no. 1002345','Factura n.º 1002345','Booking #1002345'])('are not seen in the number of an invoice or an order that leaves: %s',words=>{
    expect(contactsIn(words).phones).toEqual([]);
    expect(hidden(words)).toMatch(/•/);
  });
  it.each(['To order 5550177','For a booking 5550177 is the number','Text #5550177'])('are seen in %s',words=>expect(contactsIn(words).phones).toEqual(['5550177']));
  it('end before "24/7"',()=>expect(contactsIn('Call +1 305 555 0100 24/7').phones).toEqual(['+1 305 555 0100']));
  it('hides them in a whole result, but no id, no amount and nobody the owner knows anyway',()=>{
    const id='b0000000-0000-4000-8000-000000001001';
    expect(maskContacts({id,cursor:'2026-12-24T09:00:00.000000Z_'+id,price:'1250000',at:'2026-12-24T09:00:00.000Z',count:5931234,unknown:'There is nothing with the id '+id+'.',
      name:'Maria 305 555 0111',text:['Mail maria@guest.example or us@shop.example, or call +1 305-555-0199.'],none:null},['us@shop.example','+13055550199']))
      .toEqual({id,cursor:'2026-12-24T09:00:00.000000Z_'+id,price:'1250000',at:'2026-12-24T09:00:00.000Z',count:5931234,unknown:'There is nothing with the id '+id+'.',
        name:'Maria •••••••111',text:['Mail m•••@guest.example or us@shop.example, or call +1 305-555-0199.'],none:null});
  });
  it('leaves a known number readable however it is written, and a known account in one piece',()=>{
    const text='Call +31 (0)6 1234 5678 or pay to DE89 3704 0044 0532 0130 00.';
    expect(maskContacts(text,['+31612345678','DE89370400440532013000'])).toBe(text);
    expect(maskContacts(text,[])).toMatch(/^Call [^\d]*\+3•+678 or pay to DE89 [\d•]*•[\d• ]*\.$/);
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
  it('knows addresses in other scripts by what a browser calls them',()=>{
    expect(contactsIn('pay at xn--80ak6aa92e.xn--p1ai/pay now').links).toEqual(['xn--80ak6aa92e.xn--p1ai/pay']);
    expect(hidden('pay at xn--80ak6aa92e.xn--p1ai/pay now')).toBe('pay at (link removed) now');
  });
  it.each([['sunny.example/book?a=1','https://www.sunny.example',true],['shop.sunny.example','https://sunny.example',false],
    ['facebook.com/SunnySide','https://www.facebook.com/sunnyside/',true],['facebook.com/sunnyside/photos','https://www.facebook.com/sunnyside',true],['facebook.com/evilpay','https://www.facebook.com/sunnyside',false],
    ['facebook.com/sunnyside2','https://www.facebook.com/sunnyside',false],['facebook.com','https://www.facebook.com',false],['facebook.com/profile.php?id=2','https://www.facebook.com/profile.php?id=1',false],
    ['instagram.com/sunny','https://instagram.com/sunny?igsh=abc',true],['sites.google.com/view/evil','https://sites.google.com/view/sunny',false],['mailto:a@sunny.example','https://sunny.example',false]])(
    'tells whether %s belongs to %s',(link,page,own)=>expect(leadsTo(link,[page])).toBe(own));
  it('takes the full stop of a Chinese or Japanese sentence for what it is',()=>{
    expect(contactsIn('您好。明天见。您的预订已确认。我们明天9点到。ご予約ありがとうございます。またお越しください。')).toEqual({links:[],emails:[],phones:[],accounts:[]});
  });
  it('finds where money could go',()=>{
    expect(contactsIn('Pay to DE89 3704 0044 0532 0130 00 or GB82WEST12345698765432, or card 4111 1111 1111 1111.')).toEqual({links:[],emails:[],phones:[],
      accounts:['DE89 3704 0044 0532 0130 00','GB82WEST12345698765432','4111 1111 1111 1111']});
    // One digit is different, and a chassis number is no account.
    expect(contactsIn('DE89370400440532013001, 4111111111111112 and JTDKARFP0H3012345').accounts).toEqual([]);
    expect(contactsIn('Open 5.9.1.2/pay. Version 5.9.1.2 is out.').links).toEqual(['5.9.1.2/pay']);
  });
  it('finds numbers and addresses in the same way',()=>{
    expect(contactsIn('Call 297 - 593 - 4567 or Tel.2975934567, mail a@b\u200b.example')).toEqual({links:[],emails:['a@b.example'],phones:['297 - 593 - 4567','2975934567'],accounts:[]});
    expect(contactsIn('We come at 9.30 a.m. on 24.12.2026. See you!')).toEqual({links:[],emails:[],phones:[],accounts:[]});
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
