import {describe,expect,it} from 'vitest';
import {priceLabel} from './money';
import {notInReference} from './reference';
import {durationLabel} from './time';

/** Price lists as owners of small businesses write them, and what a careful reader takes from each. `per` is the length of one rental period. */
interface Entry {name:string;price:string;minutes?:number;guests?:number;per?:number;deposit?:string;extras?:Record<string,string>}
const PERIOD:Record<number,string>={60:'hour',1440:'day',10080:'week'};
function missing(file:string,entries:readonly Entry[],currency='USD',owner='Add these'):string[]{
  const money=(value:string)=>priceLabel(Math.round(Number(value)*100),currency),period=(minutes:number)=>PERIOD[minutes]??durationLabel(minutes);
  return notInReference(entries.map(({name,price,minutes,guests,per,deposit,extras={}})=>({target:{type:'service' as const,id:null,name},changes:Object.entries({
    Name:name,Price:money(price)+(per?' per '+period(per):''),...(minutes?{Duration:durationLabel(minutes)}:{}),...(guests?{'Guests at most':String(guests)}:{}),...(deposit?{Deposit:money(deposit)}:{}),
    ...Object.fromEntries(Object.entries(extras).map(([extra,cost])=>['Extra: '+extra,money(cost)])),Status:'switched on'}).map(([field,after])=>({field,before:null,after}))})),
  {services:entries.map(({name,price,minutes,guests,per,deposit,extras={}})=>({name,price,...(minutes?{duration_minutes:minutes}:{}),...(guests?{guest_limit:guests}:{}),
    ...(per?{rental:{period:period(per),...(deposit?{deposit}:{})}}:{}),extras:Object.entries(extras).map(([extra,cost])=>({name:extra,price:cost}))}))},file,owner);
}
type List=[file:string,entries:Entry[],currency?:string];
const LISTS:Record<string,List>={
  'CSV with units':['Service,Price,Duration\nStandard clean,$120,2 hours\nDeep clean,$220,4 hours\nMove-out clean,$1,250.00,8 hours',[{name:'Standard clean',price:'120',minutes:120},{name:'Deep clean',price:'220',minutes:240}]],
  'CSV in quotes':['Service,Price,Duration\n"Move-out clean","$1,250.00","8 hours"\n"Deep clean","$220.00","4 hours"',[{name:'Move-out clean',price:'1250',minutes:480},{name:'Deep clean',price:'220',minutes:240}]],
  'CSV with two columns':['Service,Price\nIroning,35\nBalcony,25',[{name:'Ironing',price:'35'},{name:'Balcony',price:'25'}]],
  'CSV with numbers in the names':['Bedrooms,Price\n2 bedrooms,120\n3 bedrooms,150',[{name:'2 bedrooms',price:'120'},{name:'3 bedrooms',price:'150'}]],
  'CSV with hours':['Service,Hours,Price\nDeep clean,2.5,220\nIroning,1,35',[{name:'Deep clean',price:'220',minutes:150},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with spaces':['Service, Price, Minutes\nDeep clean, 120, 180',[{name:'Deep clean',price:'120',minutes:180}]],
  'CSV with some spaces':['Service,Price, Minutes\nDeep clean,120, 180\nIroning,35, 60',[{name:'Deep clean',price:'120',minutes:180},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with a remark after a space':['Name,Price,Minutes,Note\nDeep clean,120,180, includes oven\nIroning,35,60, shirts only',[{name:'Deep clean',price:'120',minutes:180},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with commas in quotes':['Name,Description,Price,Minutes\nDeep clean,"Kitchen, bath, floors",220,240\nIroning,"Shirts, trousers",35,60',[{name:'Deep clean',price:'220',minutes:240},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with commas in the text':['Name,Description,Price,Minutes\nDeep clean,Kitchen, bath and floors,220,240\nIroning,Shirts, trousers,35,60',[{name:'Deep clean',price:'220',minutes:240},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with an inch mark':['Name,Price,Minutes\nTV 55" removal,120,180\n60" round table,12,45\nSofa removal,95,60',[{name:'TV 55" removal',price:'120',minutes:180},{name:'60" round table',price:'12',minutes:45},{name:'Sofa removal',price:'95',minutes:60}]],
  'CSV with an inch mark in quotes':['Name,Price,Minutes\n"TV 55"" removal",120,180',[{name:'TV 55" removal',price:'120',minutes:180}]],
  'CSV with a quote that never ends':['Name,Price,Minutes\n"Deep clean,120,180',[{name:'Deep clean',price:'120',minutes:180}]],
  'CSV with empty cells':['Name,Price,Minutes,Notes\nDeep clean,120,180,\n,,,\nIroning,35,60,',[{name:'Deep clean',price:'120',minutes:180},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with a category first':['Cat,Name,Price,Minutes\n,Deep clean,120,180\n,Ironing,35,60',[{name:'Deep clean',price:'120',minutes:180},{name:'Ironing',price:'35',minutes:60}]],
  'CSV with a price for each size':['Service,Studio,1BR,2BR,Minutes\nDeep clean,120,150,180,240',[{name:'Deep clean studio',price:'120',minutes:240},{name:'Deep clean 1BR',price:'150',minutes:240},{name:'Deep clean 2BR',price:'180',minutes:240}]],
  'loads':['1/4 truckload - $180 (1 hour)\n1/2 truckload - $300 (2 hours)\nFull truckload - $550 (3 hours)\nMattress - $75',[{name:'1/4 truckload',price:'180',minutes:60},{name:'1/2 truckload',price:'300',minutes:120},{name:'Full truckload',price:'550',minutes:180}]],
  'half a day with hours':['Garage cleanout: $400, half day (4 hours)',[{name:'Garage cleanout',price:'400',minutes:240}]],
  'hours in words':['Deep clean $220, an hour and a half\nIroning $35, one and a half hours\nWindows $60, two and a half hours\nOven $30, three quarters of an hour\nFridge $20, one hour and fifteen minutes',[{name:'Deep clean',price:'220',minutes:90},{name:'Ironing',price:'35',minutes:90},{name:'Windows',price:'60',minutes:150},{name:'Oven',price:'30',minutes:45},{name:'Fridge',price:'20',minutes:75}]],
  'a table':['Package | Sedan | SUV | Time\nBronze | $99 | $129 | 1.5 hrs\nSilver | $179 | $219 | 2h30\nGold | $1,299 | $1,499 | 1-2 days',[{name:'Bronze',price:'99',minutes:90},{name:'Silver',price:'179',minutes:150},{name:'Gold',price:'1299',minutes:2880}]],
  'fractions':['Silver detail $179, 2 1/2 hours\nGold $250, 3½ hours\nWash $20, ½ hour\nPolish $90, 1 3/4 hrs',[{name:'Silver detail',price:'179',minutes:150},{name:'Gold',price:'250',minutes:210},{name:'Wash',price:'20',minutes:30},{name:'Polish',price:'90',minutes:105}]],
  'a Markdown table':['| Package | Price | Time |\n|---|---|---|\n| Wash | $29.99 | 30 min |\n| Wax | $89.50 | 1 hr 15 min |',[{name:'Wash',price:'29.99',minutes:30},{name:'Wax',price:'89.50',minutes:75}]],
  'extras':['Full detail $249 (3 hrs)\nAdd-ons:\nPet hair +$40\nEngine bay +$35\nHeadlights +$60',[{name:'Full detail',price:'249',minutes:180,extras:{'Pet hair':'40','Engine bay':'35',Headlights:'60'}}]],
  'cars as CSV':['Class,Per day,Per week,Deposit\nCompact,45,270,200\nSUV,85,510,400',[{name:'Compact',price:'45',per:1440,deposit:'200'},{name:'SUV',price:'510',per:10080,deposit:'400'}]],
  'cars':['Kia Rio: $45/day, $270/week, deposit $200\nJeep Wrangler: $95/day, $600/week, deposit $500',[{name:'Kia Rio',price:'45',per:1440,deposit:'200'},{name:'Jeep Wrangler',price:'600',per:10080,deposit:'500'}]],
  'machines':['Mini excavator;4 h: 160;Day: 280;Week: 1.150\nTrencher;4 h: 120;Day: 190;Week: 800',[{name:'Mini excavator',price:'280',per:1440},{name:'Mini excavator week',price:'1150',per:10080},{name:'Trencher',price:'120',per:240}]],
  'tents':['Folding chair — $2.50 each\nTent 20x20 — $350\nTent 20x40 — $595',[{name:'Folding chair',price:'2.50'},{name:'Tent 20x20',price:'350'},{name:'Tent 20x40',price:'595'}]],
  'tours':['Sunset sail - $75 pp - 2.5 hours - max 12 guests\nPrivate charter - $600 - half day (4 hrs) - up to six people\nSnorkel trip: adults $65, kids $45, 3hrs, 20 pax',[{name:'Sunset sail',price:'75',minutes:150,guests:12},{name:'Private charter',price:'600',minutes:240,guests:6},{name:'Snorkel trip',price:'65',minutes:180,guests:20}]],
  'tours as CSV':['Tour,Price,Duration (h),Max guests\nSunset sail,75,2.5,12\nPrivate charter,1200,4,6',[{name:'Sunset sail',price:'75',minutes:150,guests:12},{name:'Private charter',price:'1200',minutes:240,guests:6}]],
  'blocks':['Sunset sail\nA relaxing trip along the coast with drinks.\nMeet at pier 4.\nPrice: $75\nDuration: 3 hours\n\nPrivate charter\nThe whole boat for you.\nPrice: $600\nDuration: 4 hours',[{name:'Sunset sail',price:'75',minutes:180},{name:'Private charter',price:'600',minutes:240}]],
  'the price first':['$75 Sunset sail 3h\n$600 Private charter 4h',[{name:'Sunset sail',price:'75',minutes:180},{name:'Private charter',price:'600',minutes:240}]],
  'German':['Leistung;Preis;Dauer\nGrundreinigung;189,00 €;4 Std.\nFensterreinigung;1.250,50 €;1 Std. 30 Min.',[{name:'Grundreinigung',price:'189',minutes:240},{name:'Fensterreinigung',price:'1250.50',minutes:90}],'EUR'],
  'German words':['Grundreinigung ab 189 €, eine Stunde\nFensterreinigung 60 €, eine halbe Stunde\nBüroreinigung 90 €, anderthalb Stunden\nTreppenhaus 120 €, zweieinhalb Stunden\nBalkon 20 €, eine Viertelstunde\nKeller 45 €, 1 Stunde und 30 Minuten\nGarten 80 €, zwei bis drei Stunden',[{name:'Grundreinigung',price:'189',minutes:60},{name:'Fensterreinigung',price:'60',minutes:30},{name:'Büroreinigung',price:'90',minutes:90},{name:'Treppenhaus',price:'120',minutes:150},{name:'Balkon',price:'20',minutes:15},{name:'Keller',price:'45',minutes:90},{name:'Garten',price:'80',minutes:120}],'EUR'],
  'German guests':['Bootstour 60 € pro Person, zwei Stunden, maximal zwölf Personen\nKajak 30 €, drei Stunden, höchstens acht Gäste',[{name:'Bootstour',price:'60',minutes:120,guests:12},{name:'Kajak',price:'30',minutes:180,guests:8}],'EUR'],
  'German CSV':['Name,Preis,Minuten\nGrundreinigung,"189,50",240\nBügeln,"35,00",60',[{name:'Grundreinigung',price:'189.50',minutes:240},{name:'Bügeln',price:'35',minutes:60}],'EUR'],
  'German rentals':['Minibagger 180,– € / Tag, Kaution 500 €\nRüttelplatte 45,- pro Tag, Kaution 200,-',[{name:'Minibagger',price:'180',per:1440,deposit:'500'},{name:'Rüttelplatte',price:'45',per:1440,deposit:'200'}],'EUR'],
  'German decimals':['Innenreinigung 79 € 1,5 Std\nKomplett 249 € 1 Tag',[{name:'Innenreinigung',price:'79',minutes:90},{name:'Komplett',price:'249',minutes:1440}],'EUR'],
  'Spanish':['Limpieza profunda: $1.200, 3 horas y media\nPlanchado: $350, una hora\nVentanas: $400, media hora\nHorno: $90, hora y media\nBalcón: $80, un cuarto de hora\nMudanza: $900, un día',[{name:'Limpieza profunda',price:'1200',minutes:210},{name:'Planchado',price:'350',minutes:60},{name:'Ventanas',price:'400',minutes:30},{name:'Horno',price:'90',minutes:90},{name:'Balcón',price:'80',minutes:15},{name:'Mudanza',price:'900',minutes:1440}]],
  'Spanish tours':['Paseo al atardecer | 75 € | 2 h 30 min | hasta 12 personas\nCharter privado | 600 € | medio día (4 h) | hasta seis personas\nPaseo corto | 40 € | dos horas | hasta doce personas',[{name:'Paseo al atardecer',price:'75',minutes:150,guests:12},{name:'Charter privado',price:'600',minutes:240,guests:6},{name:'Paseo corto',price:'40',minutes:120,guests:12}],'EUR'],
  'Spanish CSV':['Servicio;Precio;Duración\nLimpieza;45,50;90 minutos\nMudanza;1.500,00;1 día',[{name:'Limpieza',price:'45.50',minutes:90},{name:'Mudanza',price:'1500',minutes:1440}],'EUR'],
  'French':['Ménage complet : 89,90 € – 2h30\nVitres : 45 € – 1 h\nDébarras : 1\u202f250,00\u00a0€ – une demi-journée (4h)\nLavage : 25 € – trois quarts d’heure\nCire : 60 € – une heure et demie\nPolissage : 80 € - deux heures\nJantes : 15 € - une demi-heure\nCuir : 95 € - 1 heure et 30 minutes',[{name:'Ménage complet',price:'89.90',minutes:150},{name:'Vitres',price:'45',minutes:60},{name:'Débarras',price:'1250',minutes:240},{name:'Lavage',price:'25',minutes:45},{name:'Cire',price:'60',minutes:90},{name:'Polissage',price:'80',minutes:120},{name:'Jantes',price:'15',minutes:30},{name:'Cuir',price:'95',minutes:90}],'EUR'],
  'French rentals':['Location kayak : 15 €/heure, 40 €/demi-journée, 70 €/jour\nPaddle : 12 €/heure, 55 €/jour, caution 100 €',[{name:'Kayak',price:'15',per:60},{name:'Paddle',price:'55',per:1440,deposit:'100'}],'EUR'],
  'French guests':['Croisière 75 €, 3 heures, dix personnes maximum\nCroisière privée 700 €, une journée, six passagers',[{name:'Croisière',price:'75',minutes:180,guests:10},{name:'Croisière privée',price:'700',minutes:1440,guests:6}],'EUR'],
  'Dutch':['Grote schoonmaak € 189,- 4 uur\nRamen wassen € 45,50 anderhalf uur\nStrijken € 25 een half uur\nTuin € 60 een uur\nBuitenwas € 15 drie kwartier\nBinnen € 30 1 uur en 15 minuten\nKelder € 90 twee en een half uur',[{name:'Grote schoonmaak',price:'189',minutes:240},{name:'Ramen wassen',price:'45.50',minutes:90},{name:'Strijken',price:'25',minutes:30},{name:'Tuin',price:'60',minutes:60},{name:'Buitenwas',price:'15',minutes:45},{name:'Binnen',price:'30',minutes:75},{name:'Kelder',price:'90',minutes:150}],'EUR'],
  'Dutch tours':['Zonsondergang tocht;Afl. 75;twee uur;max. 12 personen\nPriveboot;Afl. 1.200;4 uur;tot 6 gasten',[{name:'Zonsondergang tocht',price:'75',minutes:120,guests:12},{name:'Priveboot',price:'1200',minutes:240,guests:6}],'AWG'],
  'Portuguese':['Limpeza completa: R$ 250,00, 3 horas\nPasseio de barco: R$ 1.200, 4h, até 10 pessoas\nLavagem: R$ 80, uma hora e meia\nPolimento: R$ 50, meia hora\nEnceramento: R$ 120, duas horas\nVidros: R$ 30, 1 hora e 30 minutos',[{name:'Limpeza completa',price:'250',minutes:180},{name:'Passeio de barco',price:'1200',minutes:240,guests:10},{name:'Lavagem',price:'80',minutes:90},{name:'Polimento',price:'50',minutes:30},{name:'Enceramento',price:'120',minutes:120},{name:'Vidros',price:'30',minutes:90}],'BRL'],
  'Italian':["Pulizia: 80 €, due ore\nVetri: 40 €, mezz'ora\nCera: 60 €, un'ora e mezza\nGiro in barca: 75 €, tre ore, massimo dodici persone",[{name:'Pulizia',price:'80',minutes:120},{name:'Vetri',price:'40',minutes:30},{name:'Cera',price:'60',minutes:90},{name:'Giro in barca',price:'75',minutes:180,guests:12}],'EUR'],
  'names above, with one deposit for all':['CATEGORY A - Kia Picanto or similar\nDay 38 / Week 228 / Month 800\nCATEGORY B - Hyundai Accent or similar\nDay 48 / Week 288 / Month 990\nCATEGORY C - Suzuki Jimny 4x4\nDay 75 / Week 450 / Month 1,600\nDeposit for all cars: 250',
    [{name:'Kia Picanto',price:'38',per:1440,deposit:'250'},{name:'Hyundai Accent',price:'48',per:1440,deposit:'250'},{name:'Suzuki Jimny 4x4',price:'450',per:10080,deposit:'250'}]],
  'a deposit that is mentioned once':['Bouncy castle (4x5 m)\n  Mon-Fri $89/day\n  Sat/Sun $119/day\nPirate slide (5x6 m)\n  Mon-Fri $109/day\n  Sat/Sun $149/day\nDeposit $100 each',[{name:'Bouncy castle',price:'89',per:1440,deposit:'100'},{name:'Pirate slide',price:'109',per:1440,deposit:'100'}]],
  'sentences with commas below a name':['# Basic Clean – $110\nKitchen, bathroom, floors. About 2 hours.\n\n# Deep Clean – $210\nEverything in Basic, plus oven, fridge and windows. About 4 hours.\n\n# Move-Out Clean – $320\nEmpty home, ready for the landlord. About 6 hours.',
    [{name:'Basic Clean',price:'110',minutes:120},{name:'Deep Clean',price:'210',minutes:240},{name:'Move-Out Clean',price:'320',minutes:360}]],
  'numbers in the sentences':['Harbor Cruise\nSee the skyline from the water with a drink in hand. Departs at 5.\n$49 per person · 90 minutes · max 40\n\nDolphin Watch\nWe have seen dolphins on 95% of our trips in 2025.\n$65 per person · 2 hours · max 24\n\nPrivate Yacht\nFor birthdays and proposals. 3 crew, 2 decks.\n$950 per group · 4 hours · max 12',
    [{name:'Harbor Cruise',price:'49',minutes:90,guests:40},{name:'Dolphin Watch',price:'65',minutes:120,guests:24},{name:'Private Yacht',price:'950',minutes:240,guests:12}]],
  'lengths below a name':['Jet ski rental\n30 min $75\n60 min $120\n90 min $165\n\nFlyboard\n20 min $90\n40 min $160',
    [{name:'Jet ski rental 30 minutes',price:'75',minutes:30},{name:'Jet ski rental 60 minutes',price:'120',minutes:60},{name:'Jet ski rental 90 minutes',price:'165',minutes:90},{name:'Flyboard 20 minutes',price:'90',minutes:20},{name:'Flyboard 40 minutes',price:'160',minutes:40}]],
  'the price above the name':['$39\nWash and Vacuum\n45 min\n\n$79\nWash and Wax\n1.5 hrs\n\n$129\nClay Bar\n2.5 hrs',[{name:'Wash and Vacuum',price:'39',minutes:45},{name:'Wash and Wax',price:'79',minutes:90},{name:'Clay Bar',price:'129',minutes:150}]],
  'names that are cut short':['Entrümpelung Keller      Festpreis 490 €       ca. 4 Std.\nHaushaltsauflösung 2 Zi. Festpreis 1.290 €     1 Tag\nHaushaltsauflösung 4 Zi. Festpreis 2.490 €     2 Tage',
    [{name:'Entrümpelung Keller',price:'490',minutes:240},{name:'Haushaltsauflösung 2 Zimmer',price:'1290',minutes:1440},{name:'Haushaltsauflösung 4 Zimmer',price:'2490',minutes:2880}],'EUR'],
  'square metres, and colons behind the names':['Grundreinigung bis 60 m²: 180,00 EUR (4 h)\nGrundreinigung bis 100 m²: 260,00 EUR (6 h)\nUnterhaltsreinigung: 32,50 EUR je Stunde, mind. 2 h',
    [{name:'Grundreinigung bis 60 m²',price:'180',minutes:240},{name:'Grundreinigung bis 100 m²',price:'260',minutes:360},{name:'Unterhaltsreinigung',price:'32.50',minutes:120}],'EUR'],
  'a length of time in the title':['Deep clean (4 hours)\nStudio: $160\n1 bedroom: $210\n2 bedrooms: $260',[{name:'Deep clean studio',price:'160',minutes:240},{name:'Deep clean 1 bedroom',price:'210',minutes:240},{name:'Deep clean 2 bedrooms',price:'260',minutes:240}]],
  'a number of people in the title':['Private boat charter, up to 8 guests\nHalf day (4 hours): $600\nFull day (8 hours): $1,000',[{name:'Private boat charter half day',price:'600',minutes:240,guests:8},{name:'Private boat charter full day',price:'1000',minutes:480,guests:8}]],
  'titles above two tables':['Interior detailing\nSedan | $120 | 2 h\nSUV | $150 | 3 h\n\nExterior detailing\nSedan | $80 | 1 h\nSUV | $100 | 1.5 h',
    [{name:'Interior detailing sedan',price:'120',minutes:120},{name:'Interior detailing SUV',price:'150',minutes:180},{name:'Exterior detailing sedan',price:'80',minutes:60},{name:'Exterior detailing SUV',price:'100',minutes:90}]],
  'titles above two lists':['KIDS\nHaircut $18, 20 min\nBraids $25, 45 min\n\nADULTS\nHaircut $35, 40 min\nBraids $60, 90 min',
    [{name:'Kids haircut',price:'18',minutes:20},{name:'Kids braids',price:'25',minutes:45},{name:'Adults haircut',price:'35',minutes:40},{name:'Adults braids',price:'60',minutes:90}]],
  'a printed menu with two columns':['Swedish massage\nLong strokes and warm oil\n60 min | $90\n\nDeep tissue massage\nFor sore muscles\n75 min | $120',[{name:'Swedish massage',price:'90',minutes:60},{name:'Deep tissue massage',price:'120',minutes:75}]],
  'names that begin with a number':['1 bedroom apartment\n$90\n2 bedroom apartment\n$120\n3 bedroom apartment\n$150',[{name:'1 bedroom apartment',price:'90'},{name:'2 bedroom apartment',price:'120'},{name:'3 bedroom apartment',price:'150'}]],
  'words between a name with a number and its price':['Cleaning prices\n1 bedroom apartment\nKitchen and bath\n$90\n2 bedroom apartment\nKitchen and bath\n$120\n3 bedroom house\nKitchen and two baths\n$160',[{name:'1 bedroom apartment',price:'90'},{name:'2 bedroom apartment',price:'120'},{name:'3 bedroom house',price:'160'}]],
  'a numbered list with the prices below':['1. Airport transfer\n$35, 30 min\n2. City tour\n$55, 3 hours\n3. Beach shuttle\n$15, 20 min',[{name:'Airport transfer',price:'35',minutes:30},{name:'City tour',price:'55',minutes:180},{name:'Beach shuttle',price:'15',minutes:20}]],
  'names with a plus':['Wash $20\nWax $40\nWash + wax $55\nWash + wax + interior $99',[{name:'Wash',price:'20'},{name:'Wax',price:'40'},{name:'Wash + wax',price:'55'},{name:'Wash + wax + interior',price:'99'}]],
  'the price above names with a number':['$90\n1 bedroom apartment\n2 hours\n\n$120\n2 bedroom apartment\n3 hours',[{name:'1 bedroom apartment',price:'90',minutes:120},{name:'2 bedroom apartment',price:'120',minutes:180}]],
  'the price above each name, without empty lines':['$39\nWash and Vacuum\n$79\nWash and Wax\n$129\nClay Bar',[{name:'Wash and Vacuum',price:'39'},{name:'Wash and Wax',price:'79'},{name:'Clay Bar',price:'129'}]],
  'sizes that are no price':['22 ft pontoon, 8 people\n$450\n26 ft center console, 6 people\n$650\nTent 5,20 m\n$80',[{name:'22 ft pontoon',price:'450',guests:8},{name:'26 ft center console',price:'650',guests:6},{name:'Tent 5,20 m',price:'80'}]],
  'Chinese':['深层清洁 300元 2小时\n擦窗 80元 1小时',[{name:'深层清洁',price:'300',minutes:120},{name:'擦窗',price:'80',minutes:60}],'CNY'],
};
describe('price lists of all kinds',()=>{
  it('have no value on a card that is called made up although it is there',()=>{
    for(const [name,[file,entries,currency]] of Object.entries(LISTS)){
      expect(missing(file,entries,currency),name).toEqual([]);
      // The same said in the chat.
      expect(missing('Services',entries,currency,file),name+', in the chat').toEqual([]);
    }
  });
  it('tell on the card about nearly every value that is not there',()=>{
    let tried=0;
    const unnoticed:string[]=[];
    for(const [list,[file,entries,currency]] of Object.entries(LISTS))for(const [index,entry] of entries.entries()){
      const wrong:[field:string,over:Partial<Entry>][]=[...[Number(entry.price)*2,Number(entry.price)+10,...entries.filter(other=>other!==entry&&other.price!==entry.price).map(other=>Number(other.price))].map(price=>['Price',{price:String(Math.round(price*100)/100)}] as [string,Partial<Entry>]),
        ...(entry.minutes?[30,45,60,90,120,150,180,240,300].filter(minutes=>minutes!==entry.minutes).map(minutes=>['Duration',{minutes}] as [string,Partial<Entry>]):[]),...(entry.guests?[2,4,8,10,15].filter(guests=>guests!==entry.guests).map(guests=>['Guests',{guests}] as [string,Partial<Entry>]):[]),
        ...(entry.deposit?[['Deposit',{deposit:'150'}] as [string,Partial<Entry>]]:[])];
      for(const [field,over] of wrong){
        tried++;
        const made=missing(file,entries.map((other,at)=>at===index?{...entry,...over}:other),currency).filter(line=>line.startsWith(field)&&line.includes('"'+entry.name+'"'));
        if(!made.length)unnoticed.push(list+': '+entry.name+' '+JSON.stringify(over));
      }
    }
    // Where a row has several bare numbers, nobody can say which of them is meant.
    expect(tried).toBeGreaterThan(1500);
    expect(unnoticed.length/tried,unnoticed.join('\n')).toBeLessThan(.015);
    // More than 1,500 cards are a lot for a busy machine. How quick one is has a test of its own.
  },30000);
  it('tell on the card about the price of another row, also when a service is alone on it',()=>{
    let tried=0;
    const unnoticed:string[]=[],made:string[]=[];
    for(const [list,[file,entries,currency]] of Object.entries(LISTS))for(const entry of entries){
      made.push(...missing(file,[entry],currency).map(line=>list+': '+line));
      for(const price of new Set(entries.filter(other=>other.price!==entry.price).map(other=>other.price))){
        tried++;
        if(!missing(file,[{...entry,price}],currency).some(line=>line.startsWith('Price')))unnoticed.push(list+': '+entry.name+' for '+price);
      }
    }
    expect(made).toEqual([]);
    // Only where one row has the prices of several sizes or lengths, which nobody can tell apart.
    expect(tried).toBeGreaterThan(400);
    expect([...new Set(unnoticed.map(line=>line.split(':')[0]))],unnoticed.join('\n')).toEqual(['CSV with a price for each size','machines']);
  });
});
