import {describe,expect,it} from 'vitest';
import {digits} from '@lumin/contracts/src/price-lists';
import {notInReference} from './reference';

const card=(name:string,rows:Record<string,string>)=>({target:{type:'service' as const,id:null,name},changes:[{field:'Name',before:null,after:name},...Object.entries(rows).map(([field,after])=>({field,before:null,after}))]});
/** A new service as the AI has written it, on its card and as input of the tool. */
const service=(name:string,price:string,minutes:number,{guests,extras={}}:{guests?:number;extras?:Record<string,string>}={})=>{
  const hours=Math.floor(minutes/60),rest=minutes%60,duration=[hours&&hours+' hour'+(hours===1?'':'s'),rest&&rest+' minutes'].filter(Boolean).join(' ');
  return {step:card(name,{Price:'USD '+Number(price).toLocaleString('en-US',{minimumFractionDigits:2}),'Tax added on top':'none',Duration:duration,...(guests?{'Guests at most':String(guests)}:{}),
    ...Object.fromEntries(Object.entries(extras).map(([extra,cost])=>['Extra: '+extra,'USD '+Number(cost).toFixed(2)])),Status:'switched on'}),
    input:{name,price,duration_minutes:minutes,...(guests?{guest_limit:guests}:{}),extras:Object.entries(extras).map(([extra,cost])=>({name:extra,price:cost}))}};
};
const missing=(file:string,owner:string,...services:ReturnType<typeof service>[])=>notInReference(services.map(({step})=>step),{services:services.map(({input})=>input)},file,owner);

describe('what a card says and the file does not',()=>{
  const list='Package | Car | SUV | Duration\nExpress wash | $39 | $49 | 45 min\nFull interior & exterior with ceramic spray | $1,189.50 | $1,229.50 | 3 h 30\nPet hair removal $35';
  it('is nothing when everything is there, however it is written',()=>{
    expect(missing(list,'Add these',service('Express wash','39',45),service('Full interior & exterior','1189.50',210,{extras:{'Pet hair removal':'35'}}))).toEqual([]);
    for(const file of ['Wash;39,00;1:30','Wash 39.- 90 min','Wash: 39 dollars, one hour and 30 minutes','WASH\n39 USD\n1h30','Wash 39 (1.5 hours)','Lavado wash 39, 90','wash $ 39 – 60-90 min','Wash 39 $, takes 1 h 30 min.'])expect(missing(file,'',service('Wash','39',90)),file).toEqual([]);
    expect(missing('Tour 1.250,00 half an hour','',service('Tour','1250',30))).toEqual([]);
    expect(missing("Tour CHF 1'250 for up to 12 guests, 2 days",'',service('Tour','1250',2880,{guests:12}))).toEqual([]);
  });
  it('is every price, duration, number of guests and name that was made up',()=>{
    expect(missing(list,'Add these',service('Express wash','41',60),service('Express wash SUV','49',60),service('Wax','25',45,{guests:4}))).toEqual([
      'Price USD 41.00 of "Express wash"','Duration 1 hour of "Express wash", "Express wash SUV"','the name "Wax"','Price USD 25.00 of "Wax"','Guests at most 4 of "Wax"']);
    expect(missing('Wash $9\nWax $5','',service('Wash','9',30,{extras:{Wax:'5',Polish:'8'}}))).toEqual(['Duration 30 minutes of "Wash"','the name "Polish"','USD 8.00 of "Polish"']);
    const many=Array.from({length:6},(_,n)=>service('Package '+(n+10),String(n+20),60));
    expect(missing(many.map(({input})=>input.name+' $'+input.price).join('\n'),'',...many)).toEqual(['Duration 1 hour of "Package 10", "Package 11", "Package 12" and 3 more']);
  });
  it('does not take the number of another service for it',()=>{
    // 60 is the price of the engine bay, and nobody has said how long the wash takes.
    expect(missing('Wash $9\n\n\nEngine bay $60','',service('Wash','9',60))).toEqual(['Duration 1 hour of "Wash"']);
    // In a table every service has a row of its own, and a price is no duration.
    const table='Service | Price | Time\nWindow cleaning | $60 | on request\nIroning | $35 | 60 min\nBalcony | $25 | 30 min';
    expect(missing(table,'',service('Window cleaning','60',60),service('Ironing','25',30))).toEqual(['Duration 1 hour of "Window cleaning"','Price USD 25.00 of "Ironing"','Duration 30 minutes of "Ironing"']);
    expect(missing(table.replace(/ \| /g,';'),'',service('Window cleaning','60',60))).toEqual(['Duration 1 hour of "Window cleaning"']);
    expect(missing('Wash\n$9\nWax\n$5\n20 min','',service('Wash','5',20),service('Wax','5',20))).toEqual(['Price USD 5.00 of "Wash"','Duration 20 minutes of "Wash"']);
  });
  it('reads the columns of a CSV file, where a comma directly before a digit is no part of the number',()=>{
    const right=[service('Deep clean','120',180),service('Ironing','35',60)];
    for(const file of ['Name,Price,Minutes\nDeep clean,120,180\nIroning,35,60','Name,Minutes,Price\nDeep clean,180,120.00\nIroning,60,35.00','"Name","Price","Minutes"\n"Deep clean","120","180"\n"Ironing","35","60"'])
      expect(missing(file,'Add these',...right),file).toEqual([]);
    // What is not there is still not there.
    expect(missing('Deep clean,120,180\nIroning,35,60','',service('Deep clean','180.12',120),service('Ironing','60',35))).toEqual(['Price USD 180.12 of "Deep clean"']);
    expect(missing('Deep clean,120,180\nIroning,35,60','',service('Deep clean','35',60))).toEqual(['Price USD 35.00 of "Deep clean"','Duration 1 hour of "Deep clean"']);
    // Commas between quotes belong to the cell, and one inside of a price can be a decimal point.
    expect(missing('"Villa, 3 bedrooms","1,250",240\nReinigung,12,50,90','',service('Villa, 3 bedrooms','1250',240),service('Reinigung','12.50',90))).toEqual([]);
    expect(missing('"Villa, 3 bedrooms","1,250",240','',service('Villa, 3 bedrooms','250',240))).toEqual(['Price USD 250.00 of "Villa, 3 bedrooms"']);
    // A list with commas in a sentence is read as before.
    expect(missing('Wash 12,50, 90 min, wax included','',service('Wash','50',90))).toEqual(['Price USD 50.00 of "Wash"']);
  });
  it('reads one line after the other, and takes a sentence with commas for no row of a table',()=>{
    // "2 hours" and the "24" below it are no 2 hours 24 minutes, and the minutes of a square metre are none either.
    expect(missing('Deep clean $120, 2 hours\n24 windows $60','',service('Deep clean','120',144))).toEqual(['Duration 2 hours 24 minutes of "Deep clean"']);
    expect(missing('Deep clean of 90 m² $210','',service('Deep clean','210',90))).toEqual(['Duration 1 hour 30 minutes of "Deep clean"']);
    // A line that begins like one about the name above is about its own when a card is called that.
    expect(missing('Deep clean up to 100 m²: $260 (6 h)\nIroning: $32.50 per hour, at least 2 h','',service('Deep clean up to 100 m²','32.50',120),service('Ironing','32.50',120))).toEqual(
      ['Price USD 32.50 of "Deep clean up to 100 m²"','Duration 2 hours of "Deep clean up to 100 m²"']);
    // A price that stands above its name belongs to it, and not to the one before.
    expect(missing('$39\nWash\n45 min\n\n$79\nWax\n90 min','',service('Wash','79',45),service('Wax','39',90))).toEqual(['Price USD 79.00 of "Wash"','Price USD 39.00 of "Wax"']);
    const menu=(basic:string,deep:string)=>'Basic Clean\n'+basic+'\n$110, 2 hours\n\nDeep Clean\n'+deep+'\n$210, 4 hours';
    for(const file of [menu('Kitchen and floors','Oven and fridge'),menu('Kitchen, bathroom, floors and dusting','Everything in Basic, plus oven, fridge and windows')]){
      expect(missing(file,'',service('Basic Clean','110',120),service('Deep Clean','210',240)),file).toEqual([]);
      expect(missing(file,'',service('Basic Clean','210',240),service('Deep Clean','110',120)),file).toEqual(['Price USD 210.00 of "Basic Clean"','Duration 4 hours of "Basic Clean"','Price USD 110.00 of "Deep Clean"','Duration 2 hours of "Deep Clean"']);
    }
  });
  it('accepts what a sentence says about all of them',()=>{
    expect(missing('Every wash takes 45 minutes and costs $20.\nCars | yes\nVans | yes','',service('Cars','20',45),service('Vans','20',45))).toEqual([]);
  });
  it('is not what the owner has said in the chat',()=>{
    expect(missing('Wash $9','They take an hour each, and add a wax for 5',service('Wash','9',60,{extras:{Wax:'5'}}))).toEqual([]);
    expect(missing('Wash $9','60 minutes',service('Wash','9',60))).toEqual([]);
  });
  it('is not what the server has added from the business, and not what was there before',()=>{
    const {step,input}=service('Tour','80',120);
    expect(notInReference([{...step,changes:[...step.changes,{field:'Guests at most',before:null,after:'12'},{field:'Longest rental',before:null,after:'30 days'}]}],{services:[input]},'Tour $80, 2 hours','')).toEqual([]);
    expect(notInReference([{target:step.target,changes:[{field:'Price',before:'USD 75.00',after:'USD 80.00'},{field:'Description',before:null,after:'We need 3 days'}]}],{changes:[{price:'80'}]},'Tour $80','')).toEqual([]);
  });
  it('knows opening hours and the rules for bookings',()=>{
    const hours=(after:string,rows:Record<string,string>={})=>[{target:{type:'schedule' as const,id:null,name:'Opening hours'},changes:Object.entries({Monday:after,Sunday:'closed',...rows}).map(([field,value])=>({field,before:null,after:value}))}];
    const input={days:{monday:'09:00-17:00'},notice:'2 hours',book_ahead_days:60,start_every_minutes:60},rules={'Notice before a booking':'2 hours','Can be booked ahead':'60 days','Start times':'every hour'};
    for(const file of ['Mon-Fri 9-5','Monday 9 am to 5 pm','Montag 9.00 - 17.00 Uhr','Mo 09:00–17:00','open from nine to 5pm'])expect(notInReference(hours('9:00 AM - 5:00 PM'),input,file,''),file).toEqual([]);
    expect(notInReference(hours('9:00 AM - 5:00 PM',rules),input,'Monday 10 to 6','')).toEqual(['Monday 9:00 AM - 5:00 PM of "Opening hours"','Notice before a booking 2 hours of "Opening hours"','Can be booked ahead 60 days of "Opening hours"','Start times every hour of "Opening hours"']);
    expect(notInReference(hours('9:00 AM - 5:00 PM',rules),input,'Monday 9 to 5. Book two hours before, up to 60 days ahead, every hour','')).toEqual([]);
  });
  it('knows on which day a time is meant, and that a price or a length is none',()=>{
    const DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    /** The days on which 9 to 5 is not in the text, if all of them are on the card. */
    const invented=(file:string,owner='')=>notInReference([{target:{type:'schedule' as const,id:null,name:'Opening hours'},changes:DAYS.map(field=>({field,before:null,after:'9:00 AM - 5:00 PM'}))}],
      {days:Object.fromEntries(DAYS.map(day=>[day.toLowerCase(),'09:00-17:00']))},file,owner).map(line=>line.slice(0,3)).join(' ');
    const every='Sun Mon Tue Wed Thu Fri Sat',weekend='Sun Sat';
    for(const file of ['Wash $9\nWax $5','Deep clean | $120 | 3 hours\nWindows | $9 per window','Tent 9 x 5 m $350','Package 9 for 5 people','2 h or 9 days, 5 guests','9 $ and 5 €','Kayak $9-5 off'])expect(invented(file),file).toBe(every);
    for(const file of ['Mon-Fri 9-5','Monday to Friday: 9am - 5pm','Weekdays 9:00-17:00','Mo-Fr 9-17 Uhr','Montag bis Freitag 9.00 bis 17.00 Uhr','lunes a viernes de 9 a 17 h','Du lundi au vendredi 9h-17h','maandag t/m vrijdag 9 tot 17 uur','segunda a sexta das 9h as 17h','dal lunedi al venerdi 9-17',
      '9-5 Monday to Friday','Open Mon, Tue, Wed, Thu and Fri from 9 to 5','Monday\nTuesday\nWednesday\nThursday\nFriday\n9:00 AM - 5:00 PM','Mon | 9 | 17\nTue | 9 | 17\nWed | 9 | 17\nThu | 9 | 17\nFri | 9 | 17'])expect(invented(file),file).toBe(weekend);
    expect(invented('Open Tuesday to Friday 8-6, Saturday 9-5')).toBe('Sun Mon Tue Wed Thu Fri');
    expect(invented('Sat 10-2, Sun closed, Mon-Fri 9-5')).toBe(weekend);
    expect(invented('9-5 Mon-Fri; 10-2 Sat')).toBe(weekend);
    for(const file of ['Open 9 to 5','Opening hours: 9 - 17','Daily from nine to 5pm','We are closed on Sunday.\nTours leave at 9:00 and 17:00','7 days a week 9-5','Every day 9 AM until 5 PM','Horario: de 9 a 17'])expect(invented(file),file).toBe('');
    // Nobody writes a sentence in the chat only for this.
    for(const owner of ['9 5','from 9 in the morning until 5 in the evening','9 to 5 every day'])expect(invented('Wash $9',owner),owner).toBe('');
    expect(invented('Wash $9','weekdays 9 to 5')).toBe(weekend);
  });
  it('knows rental lengths in periods, and the tax',()=>{
    const kayak=(period:string,minimum:number,maximum:number,shortest:string,longest:string)=>[[{target:{type:'service' as const,id:null,name:'Kayak'},changes:[{field:'Name',before:null,after:'Kayak'},{field:'Price',before:null,after:'USD 100.00 per '+period},{field:'Shortest rental',before:null,after:shortest},{field:'Longest rental',before:null,after:longest}]}],
      {services:[{name:'Kayak',price:'100',rental:{period,minimum,maximum}}]}] satisfies [object[],object];
    for(const [period,minimum,maximum,shortest,longest] of [['day',3,14,'3 days','14 days'],['week',2,8,'14 days','56 days'],['4 hours',2,6,'8 hours','1 day'],['30 minutes',4,10,'2 hours','5 hours']] as const){
      const made=kayak(period,minimum,maximum,shortest,longest);
      expect(notInReference(...made,'Kayak | $100 per '+period,'Add it'),period).toEqual(['Shortest rental '+shortest+' of "Kayak"','Longest rental '+longest+' of "Kayak"']);
      expect(notInReference(...made,'Kayak | $100 per '+period+' | min. '+minimum+' | max. '+maximum,'Add it'),period).toEqual([]);
      expect(notInReference(...made,'Kayak | $100 per '+period,'At least '+minimum+', at most '+maximum),period).toEqual([]);
    }
    expect(notInReference(...kayak('week',2,4,'14 days','28 days'),'Kayak $100 a week, from two weeks up to 28 days','')).toEqual([]);
    // One period is what the price is for.
    expect(notInReference(...kayak('week',1,4,'7 days','28 days'),'Kayak $100 a week','')).toEqual(['Longest rental 28 days of "Kayak"']);
    const taxed=(file:string,owner='')=>notInReference([{target:{type:'service',id:null,name:'Wash'},changes:[{field:'Tax added on top',before:null,after:'7%'}]}],{services:[{name:'Wash',price:'9',tax_percent:'7'}]},file,owner);
    expect(taxed('Wash $9, 7 cars a day')).toEqual(['Tax added on top 7% of "Wash"']);
    for(const file of ['Wash $9\nAll prices plus 7% tax','Wash $9 (+7 % MwSt)','Wash $9\nSales tax: 7'])expect(taxed(file),file).toEqual([]);
    expect(taxed('Wash $9','add 7 tax')).toEqual([]);
  });
  it('is quick, whatever is in the file',()=>{
    const started=performance.now();
    for(const file of ['1 '.repeat(2000),'1,111'.repeat(800),'9-'.repeat(2000),'a'.repeat(4000),'1.1.1.'.repeat(600),'(('.repeat(2000),'9 to '.repeat(900),'mon-'.repeat(1000),'1/2 '.repeat(1000),'half a '.repeat(600),'"a",'.repeat(900),'hour and '.repeat(450),'a\n'.repeat(2000),'1'.repeat(4000)])
      missing(file,file,...Array.from({length:10},(_,n)=>service('Package '+n,'9',30)));
    expect(performance.now()-started).toBeLessThan(4000);
    // A run of digits that is no number is not read at all: this one alone held up the server for a second.
    expect(digits('1'.repeat(4000)+' $5').trim()).toBe('$5');
  });
  it('is told apart by the number or letter in a name',()=>{
    const swapped=(file:string,one:[string,string,number],two:[string,string,number],alone=true)=>{
      const [a,b]=[service(...one),service(...two)],[c,d]=[service(one[0],two[1],two[2]),service(two[0],one[1],one[2])];
      expect(missing(file,'',a,b),file).toEqual([]);
      const found=missing(file,'',c,d).join();
      for(const name of [one[0],two[0]])expect(found,file).toContain('"'+name+'"');
      // Also when only one of them is on the card.
      if(alone)expect(missing(file,'',c).join(),file).toContain('"'+one[0]+'"');
    };
    swapped('1 bedroom | $90 | 2 h\n2 bedroom | $120 | 3 h\n3 bedroom | $180 | 4 h',['2 bedroom','120',180],['3 bedroom','180',240]);
    swapped('2 bedroom clean - $120 - 2 h\n3 bedroom clean - $180 - 3 h',['2 bedroom clean','120',120],['3 bedroom clean','180',180]);
    swapped('1/4 truckload | $180 | 1 hour\n1/2 truckload | $300 | 2 hours\nFull truckload | $550 | 3 hours',['1/4 truckload','180',60],['1/2 truckload','300',120]);
    swapped('¼ load $180, 1 hour\n½ load $300, 2 hours',['1/4 load','180',60],['1/2 load','300',120]);
    swapped('Plan A: $20 for 30 min\nPlan B: $35 for 45 min',['Plan A','20',30],['Plan B','35',45]);
    swapped('Tent 20 x 20 | $350 | 60 min\nTent 20 x 40 | $595 | 90 min',['Tent 20x20','350',60],['Tent 20x40','595',90]);
    // Here 90 is a price once and a length of time once.
    swapped('Full body massage, oil included\n60 min $90\n90 min $130',['Full body massage 60 minutes','90',60],['Full body massage 90 minutes','130',90]);
    swapped('Standard home clean | $120 | 2 h\nDeep home clean | $220 | 4 h',['Standard home clean','120',120],['Deep home clean','220',240]);
    // Nobody can say that a paragraph is about something else when only one of the two is known.
    swapped('Sunset sail\nA relaxing trip along the coast.\nDrinks are included.\nPrice: $75\nDuration: 3 hours\n\nPrivate charter\nThe whole boat for you.\nDrinks are included.\nPrice: $600\nDuration: 4 hours',['Sunset sail','75',180],['Private charter','600',240],false);
    // "min.", "ca." and "ex." are no beginning of a name, as "Zi." is one of "Zimmer".
    for(const [file,right,wrong] of [['Mini valet - $35 (min. 1 hour)\nFull valet - $85 (min. 3 hours)',service('Full valet','85',180),service('Mini valet','85',180)],['Camper Innenreinigung 120 $ ca. 3 Std.\nPKW Innenreinigung 79 $ ca. 2 Std.',service('PKW Innenreinigung','79',120),service('Camper Innenreinigung','79',120)],
      ['Express wash $12 ex. tax, 20 min\nInterior wash $25 ex. tax, 45 min',service('Interior wash','25',45),service('Express wash','25',45)]] as const)
      expect(missing(file,'',right,wrong).map(line=>line.replace(/ of ".*/,'')+' of '+wrong.input.name),file).toEqual(expect.arrayContaining(['Price USD '+wrong.input.price+'.00 of '+wrong.input.name]));
    expect(missing('Full valet - $85 (min. 3 hours)','',service('Mini valet','85',180))[0]).toBe('the name "Mini valet"');
    // The numbers that the server gives to several of one kind are in no file.
    const kayak=(n:number)=>({target:{type:'unit' as const,id:null,name:'Kayak '+n},changes:[{field:'Name',before:null,after:'Kayak '+n}]});
    expect(notInReference([kayak(1),kayak(2),kayak(3)],{units:[{name:'Kayak',count:3}]},'3 kayaks, $15 per hour','')).toEqual([]);
    // A sentence about all of them stays one, also right below the last.
    expect(missing('Cars $20\nVans $30\nAll of them take 45 minutes','',service('Cars','20',45),service('Vans','30',45))).toEqual([]);
  });
});
