import {describe,expect,it} from 'vitest';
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
  it('is quick, whatever is in the file',()=>{
    const started=performance.now();
    for(const file of ['1 '.repeat(2000),'1,111'.repeat(800),'9-'.repeat(2000),'a'.repeat(4000),'1.1.1.'.repeat(600),'(('.repeat(2000)])missing(file,file,...Array.from({length:10},(_,n)=>service('Package '+n,'9',30)));
    expect(performance.now()-started).toBeLessThan(3000);
  });
});
