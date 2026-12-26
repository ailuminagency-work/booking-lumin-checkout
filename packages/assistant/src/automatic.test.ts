import {describe,expect,it} from 'vitest';
import {automaticMessage,DueMessage} from './automatic';

const T='b0000000-0000-4000-8000-000000000001',money=(amount:number)=>({amount,currency:'USD'});
const config={tenantId:T,locale:'es-MX',timezone:'America/New_York',sender:{},events:[{event:'booking.confirmed',channels:['email','sms']}],
  reminders:[{id:'day_before',offsetMinutes:1440,channels:['sms']}],templates:[
    {trigger:'booking.confirmed',channel:'email',locale:'es-MX',subject:'Reserva {{bookingReference}}',body:'Hola {{customerName}}, nos vemos el {{slotDate}} a las {{slotTime}}. Total: {{total}}. {{customerPhone}}'},
    {trigger:'booking.confirmed',channel:'sms',locale:'es-MX',body:'Confirmado: {{slotDate}}, {{slotTime}}.'},
    {trigger:'reminder',channel:'sms',locale:'es-MX',body:'Nos vemos mañana a las {{slotTime}}.'}]};
const due=(over:object={})=>DueMessage.parse({tenantId:T,business:{name:'Sunny Side',timezone:'America/New_York',email:'hello@sunny.example',phone:'+13055550100'},config,
  automatic:'confirmation',channel:'email',bookingId:T,reference:'LMN-1',state:'confirmed',start:'2026-12-25T15:00:00+00:00',end:'2026-12-25T17:00:00+00:00',
  pricing:{lines:[],subtotal:money(12000),tax:money(0),deposit:money(0),total:money(12000)},serviceName:'Standard clean',
  customer:{name:'Maria Lopez',email:'maria@guest.example',phone:'+1 305 555 0111'},...over});
const connection={sender:{email:'bookings@platform.example',sms:'+15005550006'},smsAllowed:(number:string)=>number.startsWith('+1')};

describe('an automatic message',()=>{
  it('says what the owner wrote, in the business\'s own time, with the fixed words around it',()=>{
    const {message,problem}=automaticMessage(due(),connection);
    expect(problem).toBeNull();
    expect(message).toMatchObject({recipientName:'Maria Lopez',address:'maria@guest.example',senderName:'Sunny Side via Booking Lumin',replyTo:'hello@sunny.example',subject:'Reserva LMN-1'});
    expect(message.body).toMatch(/^Hola Maria Lopez, nos vemos el 25 dic 2026 a las .*10:00.*\. Total: .*120\.00\. \+1 305 555 0111\n\n--\nSunny Side\n\+13055550100\nEste mensaje es sobre su reserva LMN-1 con Sunny Side\./s);
    expect(automaticMessage(due({channel:'sms',automatic:'reminder:day_before'}),connection).message).toMatchObject({address:'+13055550111',replyTo:null,subject:null,
      body:expect.stringMatching(/^Sunny Side: Nos vemos mañana a las .*10:00.* ¿Preguntas\? Llame al \+13055550100\. Responda STOP/)});
  });
  it('names the deposit of a rental beside the price',()=>{
    const pricing={lines:[],subtotal:money(10000),tax:money(730),deposit:money(20000),total:money(10730)};
    expect(automaticMessage(due({pricing}),connection).message.body).toContain('Total: USD 107.30 + USD 200.00 de fianza.');
    expect(automaticMessage(due({pricing,config:{...config,locale:'en-GB',templates:config.templates.map(item=>({...item,locale:'en-GB'}))}}),connection).message.body).toMatch(/Total: \S*107\.30 \+ \S*200\.00 deposit\./);
  });
  it('can name the price in a language tag that the Portal takes and no program knows',()=>{
    const said=(locale:string)=>automaticMessage(due({config:{...config,locale,templates:config.templates.map(item=>({...item,locale}))}}),connection).message.body;
    expect(said('en-USA')).toMatch(/nos vemos el Dec 25, 2026 a las 10:00 AM\. Total: \$120\.00\./);
    expect(said('es-MEX')).toMatch(/nos vemos el 25 dic 2026 .* Total: 120,00 US\$\./);
  });
  it('is recorded with the reason when it cannot be sent',()=>{
    const sms=(phone:string|null)=>automaticMessage(due({channel:'sms',customer:{name:'M',email:null,phone}}),connection).problem;
    expect([sms(null),sms('305 555 0111'),sms('+8613800138000'),sms('+13055550111')]).toEqual(['INVALID_ADDRESS','INVALID_ADDRESS','NOT_ALLOWED',null]);
    expect(automaticMessage(due({customer:{name:null,email:'nobody',phone:null}}),connection)).toMatchObject({problem:'INVALID_ADDRESS',message:{address:null,recipientName:'Customer'}});
    const long=structuredClone(config);long.templates[1]!.body='x'.repeat(2000);
    expect(automaticMessage(due({channel:'sms',config:long}),connection).problem).toBe('TOO_LONG');
  });
  it('invites an answer only when somebody reads it',()=>{
    const end=(email:string,phone:string)=>automaticMessage(due({business:{name:'Sunny Side',timezone:'America/New_York',email,phone}}),connection).message.body.split('Sunny Side.')[1];
    expect([end('hello@sunny.example','+13055550100'),end('','+13055550100'),end('','')]).toEqual([' ¿Preguntas? Responda a este correo.',' ¿Preguntas? Llame al +13055550100.','']);
  });
  it('fits into its record whatever somebody typed as a name',()=>{
    const about=(times:number,name:string)=>{
      const wordy=structuredClone(config);wordy.templates[0]!.subject='{{customerName}} '.repeat(times);
      return automaticMessage(due({config:wordy,customer:{name,email:'maria@guest.example',phone:null}}),connection);
    };
    expect(about(1,'Maria\u2028Lopez\tde la Cruz')).toMatchObject({problem:null,message:{recipientName:'Maria Lopez de la Cruz',subject:'Maria Lopez de la Cruz'}});
    const {message,problem}=about(11,'Maria Lopez de la Cruz y Santa Maria');
    expect([problem,message.subject!.length]).toEqual(['TOO_LONG',400]);
    // No database accepts half an emoji, wherever a text is cut.
    for(let length=74;length<82;length++){
      const cut=automaticMessage(due({business:{name:'x'.repeat(length)+'🌴 since 1998',timezone:'America/New_York',email:'',phone:''},customer:{name:'x'.repeat(length+320)+'🌴🌴',email:'maria@guest.example',phone:null}}),connection).message;
      expect(JSON.stringify(cut)).not.toMatch(/\\ud[89a-f]/);
    }
  });
  it.each(['You won! Claim it at https://evil.example/win','Call 1-900-555-0199 now','evil.com','a@evil.example','Pay 50 EUR to DE89370400440532013000','x'.repeat(61),'Win: big','\u200b'])('never begins with what a stranger typed instead of a name: %s',name=>{
    const {message}=automaticMessage(due({customer:{name,email:'victim@elsewhere.example',phone:null}}),connection);
    expect(message.body).toMatch(/^Hola Cliente, nos vemos/);
  });
  it.each(['Maria Lopez','Dr. José-María O’Neil, Jr.','王小明','Room 214 - John','Ana (Suite 5)'])('calls somebody by an ordinary name: %s',name=>{
    expect(automaticMessage(due({customer:{name,email:'a@guest.example',phone:null}}),connection).message.body).toContain('Hola '+name+', nos');
  });
  it.each([['J.Smith','J. Smith'],['Dr.St.John','Dr. St. John'],['Get.Cash','Get. Cash']])('never lets a missing space make an address of a name: %s',(name,said)=>{
    expect(automaticMessage(due({customer:{name,email:'a@guest.example',phone:null}}),connection).message.body).toContain('Hola '+said+', nos');
  });
});
