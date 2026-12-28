import type {AssistantProposalStep} from '@lumin/contracts';

/**
 * What a card says and neither the owner's file nor the owner's own words do. This is a plain comparison without the AI,
 * because the AI must never be the only one who says that it has not made up a price. It is a hint and no verdict: a file
 * can say it in a way that is not known here, and a price can be worked out from others.
 */
const plain=(text:string)=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
const wordsOf=(text:string):string[]=>plain(text).match(/[\p{L}\p{N}]{2,}/gu)??[];

/** Numbers that people write as words. */
export const SPELLED:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,fifteen:15,twenty:20,thirty:30,'forty-five':45,sixty:60,ninety:90};
const digits=(text:string)=>plain(text).replace(/\bhalf an? hour\b/g,'30 min').replace(/\bquarter of an hour\b/g,'15 min').replace(/\ban? (?=(?:hour|day|week)\b)/g,'1 ')
  .replace(/\bnoon\b/g,'12:00').replace(/\bmidnight\b/g,'0:00').replace(/\b(?:forty-five|[a-z]+)\b/g,word=>String(SPELLED[word]??word));

/** Every way to read a number: 1.250 can be more than a thousand or a little more than one. */
function readings(token:string):number[]{
  const number=token.replace(/['’\s]/g,''),mark=Math.max(number.lastIndexOf('.'),number.lastIndexOf(','));
  if(mark<0)return [Number(number)];
  const whole=number.slice(0,mark).replace(/[.,]/g,''),rest=number.slice(mark+1);
  return [Number(whole+'.'+rest),...(rest.length===3?[Number(whole+rest)]:[])];
}
const value=(token:string)=>readings(token)[0]!;
const N='(\\d+(?:[.,]\\d+)?)',LARGE=/\d{1,3}(?:['’ .,]\d{3})+(?:[.,]\d{1,2})?/g;
const all=(text:string,pattern:string)=>[...text.matchAll(new RegExp(pattern,'g'))];
const numbers=(text:string)=>new Set([...text.match(LARGE)??[],...text.match(/\d+(?:[.,]\d+)?/g)??[]].flatMap(readings));

const UNITS:readonly [minutes:number,names:string][]=[
  [1,'(?:m|mins?|minutes?|minuten?|minutos?|minuti)'],[60,'(?:h|hrs?|hours?|std|stunden?|heures?|horas?|or[ae]|uur|uren)'],
  [1440,'(?:d|days?|tage?|jours?|dias?|giorn[io]|dag|dagen)'],[10080,'(?:weeks?|wochen?|semaines?|semanas?|settiman[ae]|weken)'],
];
function durations(text:string):Set<number>{
  const found=new Set<number>();
  for(const [size,names] of UNITS)for(const [,first,second] of all(text,N+'(?:\\s*(?:-|–|to|bis|a)\\s*'+N+')?\\s*-?\\s*'+names+'\\b'))for(const amount of [first,second])if(amount)found.add(Math.round(value(amount)*size));
  // 1 h 30, 1h30 and 2 days 4 hours.
  for(const [,hours,minutes] of all(text,'(\\d+)\\s*'+UNITS[1]![1]+'\\.?\\s*(?:and\\s*)?(\\d{1,2})\\b'))found.add(Number(hours)*60+Number(minutes));
  for(const [,days,hours] of all(text,'(\\d+)\\s*'+UNITS[2]![1]+'\\s*(?:and\\s*)?(\\d{1,2})\\s*'+UNITS[1]![1]+'\\b'))found.add(Number(days)*1440+Number(hours)*60);
  for(const [,hours,minutes] of all(text,'\\b(\\d{1,2}):(\\d{2})\\b'))found.add(Number(hours)*60+Number(minutes));
  return found;
}
/** Times of a day in minutes. Without "am" or "pm" a time can be either. */
function clocks(text:string):Set<number>{
  const found=new Set<number>();
  for(const [,h,m='0',half] of all(text,'\\b(\\d{1,2})(?:[:.h](\\d{2}))?\\s*(am|pm|a\\.m|p\\.m)?(?![\\d])')){
    const hour=Number(h),minute=Number(m);
    if(hour>24||minute>59)continue;
    if(!half)found.add(hour*60+minute);
    if(hour<13&&!half?.startsWith('p'))found.add(hour%12*60+minute);
    if(hour<13&&!half?.startsWith('a'))found.add((hour%12+12)*60+minute);
  }
  return found;
}
const PEOPLE='(?:guests?|people|persons?|personen|personnes?|personas?|pessoas?|persone|pax|seats?|places?|passengers?|gaste|platze|kids|adults|children)';
const counts=(text:string)=>new Set([...all(text,N+'\\s*-?\\s*'+PEOPLE+'\\b'),...all(text,'(?:max\\.?|maximum|up to|bis zu|hasta|jusqu.a|fino a)\\s*'+N)].map(([,amount])=>value(amount!)));
const AMOUNT='('+LARGE.source+'|\\d+(?:[.,]\\d+)?)';
/** Prices: with a sign or name of money, or with two digits behind the point. */
const priced=(currency:string)=>['(?:[$€£¥₹]|\\b(?:'+currency.toLowerCase()+'|usd|eur|gbp|chf|awg))\\s*'+AMOUNT,AMOUNT+'\\s*(?:[$€£¥₹]|(?:'+currency.toLowerCase()+'|usd|eur|gbp|chf|awg|dollars?|euros?|pounds?)\\b|[.,]-)','\\b(\\d+[.,]\\d{2})\\b'];
const amounts=(text:string,currency:string)=>new Set(priced(currency).flatMap(pattern=>all(text,pattern)).flatMap(([,amount])=>readings(amount!)));
const without=(text:string,patterns:readonly string[])=>patterns.reduce((rest,pattern)=>rest.replace(new RegExp(pattern,'g'),' '),text);
const TIMED=UNITS.map(([,names])=>N+'\\s*-?\\s*'+names+'\\b(?:\\s*\\d{1,2}\\b)?');
/** One row of a table. What it does not say is not said by the row below it either. */
const isRow=(line:string)=>line.includes(' | ')||line.split(/[;\t]/).length>2||line.split(/,\s*/).length>2;
/**
 * In a CSV file "120,180" can be a price and the minutes, so such a row is also read with one cell after the other. A comma
 * between quotes belongs to its cell, and a comma that is followed by a space never stands inside of a number.
 */
function withCells(line:string):string{
  if(/ \| |[;\t]/.test(line))return line;
  const cells=[''];
  let quoted=false;
  for(const letter of line){
    if(letter==='"')quoted=!quoted;
    if(letter===','&&!quoted)cells.push('');else cells[cells.length-1]+=letter;
  }
  return cells.length>2&&cells.every(cell=>!cell.startsWith(' '))?(line.includes('"')?'':line+' | ')+cells.join(' | '):line;
}

type Kind='money'|'duration'|'count'|'clock';
/** The numbers in one row of a card that a file can confirm. */
function factsIn(field:string,after:string):{kind:Kind;value:number;currency?:string}[]{
  const money=[...after.matchAll(/\b([A-Z]{3}) ([\d,]+(?:\.\d+)?)/g)];
  if(money.length)return money.map(([,currency,amount])=>({kind:'money',value:Number(amount!.replace(/,/g,'')),currency}));
  const times=[...after.matchAll(/\b(\d{1,2}):(\d{2}) (AM|PM)\b/g)];
  if(times.length)return times.map(([,hour,minute,half])=>({kind:'clock',value:(Number(hour)%12+(half==='PM'?12:0))*60+Number(minute)}));
  const time=/^(?:every )?(?=\d|hour$)(?:(\d+) days?)? ?(?:(\d+) hours?|(hour))? ?(?:(\d+) minutes?)?$/.exec(after);
  if(time)return [{kind:'duration',value:Number(time[1]??0)*1440+(time[3]?60:Number(time[2]??0)*60)+Number(time[4]??0)}];
  const count=/^(?:up to )?(\d+)(?: (?:places|jobs) at the same time)?$/.exec(after);
  return count&&/^(?:Guests|Places|Booked|Bookings)/.test(field)?[{kind:'count',value:Number(count[1])}]:[];
}

/**
 * In the words of the card, e.g. `Price USD 49.00 of "Wax"`. `input` is what the AI has written itself: what the server has
 * added from the business is not questioned.
 */
export function notInReference(steps:readonly Pick<AssistantProposalStep,'target'|'changes'>[],input:unknown,file:string,owner:string):string[]{
  const text=digits(file),said=digits(owner),claimed=digits(JSON.stringify(input)),ownWords=new Set(wordsOf(said)),claimedWords=new Set(wordsOf(claimed));
  const most=(name:readonly string[],words:ReadonlySet<string>)=>name.filter(word=>words.has(word)).length>=name.length*.6;
  const facts=steps.flatMap(({target,changes})=>changes.flatMap(({field,before,after})=>{
    if(after===null)return [];
    const part=/^(?:Extra|Vehicle type|Answer): (?:.* › )?(.+)$/.exec(field)?.[1],title=field==='Name'?after:part??target.name;
    return [{field,before,after,part,title,name:wordsOf(digits(title))}];
  }));
  // Which lines are about which name: its own row, or its line and what stands right below it.
  const lines=text.split('\n').map(line=>({line:withCells(line),row:isRow(line),words:new Set(wordsOf(line))})),names=new Map(facts.map(({title,name})=>[title,name])),about=new Map<string,Set<number>>();
  const named=lines.map(({words})=>[...names].some(([,name])=>name.length>0&&most(name,words)));
  for(const [title,name] of names){
    const own=new Set<number>();
    if(name.length)lines.forEach(({row,words},index)=>{
      if(!most(name,words))return;
      own.add(index);
      for(let next=index+1;!row&&next<index+3&&next<lines.length&&!lines[next]!.row&&!named[next];next++)own.add(next);
    });
    about.set(title,own);
  }
  const taken=new Set([...about.values()].flatMap(own=>[...own])),textOf=(which:(index:number)=>boolean)=>lines.filter((_,index)=>which(index)).map(({line})=>line).join('\n');
  // A sentence such as "All of them take 45 minutes" counts for every service. A row about something else does not.
  const general=textOf(index=>!taken.has(index)&&!lines[index]!.row),known={clocks:new Set([...clocks(text),...clocks(said)]),numbers:numbers(said),durations:durations(said)};
  const claims={numbers:numbers(claimed),durations:durations(claimed),clocks:clocks(claimed)};
  const missing=new Map<string,string[]>(),add=(what:string,of:string)=>missing.set(what,[...new Set([...missing.get(what)??[],of])]);
  const fits=(set:ReadonlySet<number>,kind:Kind,wanted:number)=>set.has(wanted)||kind==='duration'&&(set.has(wanted/60)||set.has(wanted/1440));
  for(const {field,before,after,part,title,name} of facts){
    const own=about.get(title)!,found=own.size>0,near=textOf(index=>!found||own.has(index));
    // Only what is new on this card, and only what the AI has given a name to.
    if((field==='Name'||part)&&before===null&&name.length&&!found&&!most(name,ownWords)&&most(name,claimedWords))add('the name',title);
    for(const {kind,value:wanted,currency='usd'} of factsIn(field,after)){
      const made=kind==='clock'?claims.clocks.has(wanted):fits(claims.numbers,kind,wanted)||kind==='duration'&&claims.durations.has(wanted);
      if(!made||before?.includes(after))continue;
      // Next to its name a bare number is enough, unless it is the number of something else.
      const there=kind==='clock'?known.clocks.has(wanted):fits(known.numbers,kind,wanted)
        ||(kind==='money'?numbers(without(near,TIMED)).has(wanted)||amounts(general,currency).has(wanted)
          :kind==='duration'?known.durations.has(wanted)||durations(near).has(wanted)||durations(general).has(wanted)||fits(numbers(without(near,priced(currency))),kind,wanted)
          :counts(general).has(wanted)||numbers(without(near,[...priced(currency),...TIMED])).has(wanted));
      if(!there)add((part?'':field+' ')+after,title);
    }
  }
  return [...missing].map(([what,of])=>what+(what==='the name'?' ':' of ')+of.slice(0,3).map(name=>'"'+name+'"').join(', ')+(of.length>3?' and '+(of.length-3)+' more':''));
}
