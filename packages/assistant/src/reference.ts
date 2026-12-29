import type {AssistantProposalStep} from '@lumin/contracts';
import {COUNTED,DEPOSIT,MEASURED,TIMED,all,amounts,cellsOf,counts,digits,durations,isDetail,isNumbered,numbers,openings,priced,rates,tally,tokensOf,without} from '@lumin/contracts/src/price-lists';

/**
 * What a card says and neither the owner's file nor the owner's own words do. This is a plain comparison without the AI,
 * because the AI must never be the only one who says that it has not made up a price. It is a hint and no verdict: a file
 * can say it in a way that is not known here, and a price can be worked out from others.
 */

const isWord=(token:string)=>[...token].length>1;
/** What is cut short without being the beginning of a name: "min. 2 hours" has nothing to do with a "Mini valet". */
const SHORT=/^(?:min|max|mind|ca|approx|aprox|ex|excl|inc|incl|inkl|zzgl|env|st|std|stk|hrs?|wk|mo|no|nr|pp|pers?|tel|etc|usw|bzw|evtl|vs|avg|ea|pcs|qty)$/;
/** What alone tells "Plan A" from "Plan B", or 2 bedrooms from 3. */
const telling=(name:readonly string[],index:number)=>/\d/.test(name[index]!)||!isWord(name[index]!)&&(index===0||index===name.length-1);
/** Whether most words of a name are among others. */
function most(name:readonly string[],words:ReadonlySet<string>):boolean{
  const main=name.some(isWord)?name.filter(isWord):name;
  return main.length>0&&main.filter(word=>words.has(word)).length>=main.length*.6;
}
const letters=(name:readonly string[])=>name.filter(token=>isWord(token)&&!/\d/.test(token));
/** Whether the numbers and single letters of a name stand in front of or behind the same word as in the name. "2 bedrooms" is not in "3 bedrooms, 2 hours", and "90 min" not in "60 min $90". */
const beside=(name:readonly string[],line:readonly string[])=>name.every((token,index)=>!telling(name,index)||line.some((other,at)=>other===token&&
  (name.length<2||[-1,1].some(step=>name[index+step]!==undefined&&name[index+step]===line[at+step]))));

/** A line without the numbers that belong to the name, so that "2 bedrooms" does not stand for two hours. */
const nameless=(name:readonly string[],line:string)=>name.reduce((rest,token,index)=>{
  if(!/\d/.test(token))return rest;
  if(/[/x]/.test(token))return rest.replace(new RegExp('(?<![\\d/])'+token.replace(/x/g,'\\s*[\'"″′]?\\s*[x×]\\s*')+'(?![\\d/])','g'),' ');
  const around=[['(?<![\\d.,])'+token+'(?=[\\s"\'″′-]*',name[index+1],')'],['(?<=',name[index-1],'\\p{L}*[\\s#-]*)'+token+'(?!\\d|[.,]\\d)']] as const;
  return around.reduce((text,[start,word,end])=>word&&/^\p{L}+$/u.test(word)?text.replace(new RegExp(start+word+end,'gu'),' '):text,rest);
},line);

/** One row of a table. What it does not say is not said by the row below it either. "Kitchen, bathroom, floors and dusting" is none: in a row with commas one cell is a number. */
const isRow=(line:string)=>line.includes(' | ')||line.split(/[;\t]/).length>2||cellsOf(line).cells.length>2||line.split(/,\s*/).length>2&&/,\s*[$€£¥₹]?\s*\d[\d.]*\s*(?:,|$)/.test(line);
/** In a CSV file "120,180" can be a price and the minutes, so such a row is also read with one cell after the other. `once` has every cell only once. */
function read(line:string):{line:string;once:string}{
  const {cells,quoted}=/ \| |[;\t]/.test(line)?{cells:[],quoted:false}:cellsOf(line),once=cells.length>2?cells.join(' | '):line;
  return {line:cells.length>2&&!quoted?line+' | '+once:once,once};
}

/** What a price is called, or stands behind: no name of anything. */
const PRICE_WORDS=/^(?:price|cost|rate|fee|from|start|starting|only|just|now|per|each|about|approx|usd|eur|gbp|preis|ab|nur|pro|je|precio|desde|solo|por|prix|partir|prijs|vanaf|preco|prezzo|da|min(?:imum)?|max(?:imum)?|hour|day|week)$/;
type Kind='money'|'duration'|'count'|'clock'|'rate';
/** The numbers in one row of a card that a file can confirm. */
function factsIn(field:string,after:string):{kind:Kind;value:number;currency?:string}[]{
  const money=[...after.matchAll(/\b([A-Z]{3}) ([\d,]+(?:\.\d+)?)/g)];
  if(money.length)return money.map(([,currency,amount])=>({kind:'money',value:Number(amount!.replace(/,/g,'')),currency}));
  const times=[...after.matchAll(/\b(\d{1,2}):(\d{2}) (AM|PM)\b/g)];
  if(times.length)return times.map(([,hour,minute,half])=>({kind:'clock',value:(Number(hour)%12+(half==='PM'?12:0))*60+Number(minute)}));
  const time=/^(?:every )?(?=\d|hour$)(?:(\d+) days?)? ?(?:(\d+) hours?|(hour))? ?(?:(\d+) minutes?)?$/.exec(after);
  if(time)return [{kind:'duration',value:Number(time[1]??0)*1440+(time[3]?60:Number(time[2]??0)*60)+Number(time[4]??0)}];
  const rate=/^Tax/.test(field)&&/^(\d+(?:\.\d+)?)%/.exec(after);
  if(rate)return [{kind:'rate',value:Number(rate[1])}];
  const count=/^(?:up to )?(\d+)(?: (?:places|jobs) at the same time)?$/.exec(after);
  return count&&/^(?:Guests|Places|Booked|Bookings)/.test(field)?[{kind:'count',value:Number(count[1])}]:[];
}
/** How long a rental is comes from the number of periods in the input. */
function rentalsIn(input:string):{periods:readonly number[];lengths:(field:string)=>ReadonlySet<number>}{
  const periods=all(input,'"period":"(?:per |each )?([^"]+)"').flatMap(([,period])=>[...durations((/^\d/.test(period!)?'':'1 ')+period)]),given=(key:string)=>all(input,'"'+key+'":(\\d+)').map(([,count])=>Number(count));
  return {periods,lengths:field=>new Set(given(field.startsWith('Shortest')?'minimum':'maximum').flatMap(count=>(periods.length?periods:[60,1440,10080]).map(period=>count*period)))};
}
const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
/** A line that is about every service, wherever it stands. */
const FOR_ALL=/\ball\b(?!-|\s+(?:in|inclusive|day)\b)|\beach(?=\s+\p{L})|\b(?:every|both|alle[nr]?|jede[rsn]?|beiden?|todos?|todas?|cada|ambos|ambas|tous|toutes|chaque|elke?|iedere?|allemaal|tutti|tutte|ogni|entrambi)\b/u;

/**
 * In the words of the card, e.g. `Price USD 49.00 of "Wax"`. `input` is what the AI has written itself: what the server has
 * added from the business is not questioned.
 */
export function notInReference(steps:readonly Pick<AssistantProposalStep,'target'|'changes'>[],input:unknown,file:string,owner:string):string[]{
  const cut=(text:string)=>text.split('\n').map(line=>digits(line)).map(line=>({...read(line),row:isRow(line)}));
  const text=cut(file),said=cut(owner).map(({line})=>line).join('\n'),claimed=digits(JSON.stringify(input)),claimedWords=new Set(tokensOf(claimed));
  const facts=steps.flatMap(({target,changes})=>changes.flatMap(({field,before,after})=>{
    if(after===null)return [];
    const part=/^(?:Extra|Vehicle type|Answer): (?:.* › )?(.+)$/.exec(field)?.[1],title=field==='Name'?after:part??target.name;
    return [{field,before,after,part,title,name:tokensOf(digits(title))}];
  }));
  const names=new Map(facts.map(({title,name})=>[title,name])),about=new Map<string,Set<number>>(),parts=new Set([...names.values()].flat());
  /** The words of a text, and those of a name that are cut short in it: "2 Zi." for "2 Zimmer". */
  const wordsOf=(text:string)=>new Set([...tokensOf(text),...[...text.matchAll(/(?<!\p{L})(\p{L}{2,})\./gu)].flatMap(([,word])=>SHORT.test(word!)?[]:[...parts].filter(part=>part.length>word!.length&&part.startsWith(word!)))]),ownWords=wordsOf(said);
  // "20 min $90" below "Flyboard" is about "Flyboard 20 minutes". The name is the first line of a paragraph, `top`, or the one below a price that begins it.
  let heading:readonly string[]=[],top=-1,fresh=true,beginning=true,priceFirst=false,title:{words:readonly string[];at:number}={words:[],at:-1};
  const priceIn=(line='')=>/\d/.test(without(isNumbered(line)?line.replace(/^\D*\d[\d.,/]*/,''):line,[MEASURED,...TIMED,...COUNTED]));
  /** Whether a price stands below a name. In front of it there can be some words, and a time or a number of people. */
  const priceBelow=(index:number)=>{
    const at=(below:number)=>text[below]?.line??'';
    let below=index+1;
    while(below<index+4&&at(below).trim()&&!priceIn(at(below))&&(!/\d/.test(at(below))||isDetail(at(below))))below++;
    return priceIn(at(below))&&isDetail(at(below));
  };
  const lines=text.map((cut,index)=>{
    const tokens=tokensOf(cut.line),alone=(line='')=>!!line.trim()&&!/\p{L}/u.test(without(line,[...TIMED,...COUNTED,...priced('usd')])),after=text[index+1]?.line,here=wordsOf(cut.line);
    // "Ironing: $35" looks like "Adults: $40", unless a card is called that, and "2 bedroom apartment" like "2 hours", unless its price stands below. Below the title "Kids" the line "Haircut $18" is about a "Kids haircut".
    const called=[...names.values()].some(name=>most(letters(name),here))||isNumbered(cut.line)&&!priceIn(cut.line)&&priceBelow(index),under=called||!/\d/.test(cut.line)?undefined:[{words:heading,at:top},title].find(({words,at})=>!priceIn(text[at]?.line)&&[...names.values()].some(name=>name.every(token=>here.has(token)||words.includes(token))&&(cut.row||name.some(token=>!words.includes(token)))));
    const detail=!called&&(!!under||!cut.row&&isDetail(cut.line));
    const next=(beginning||priceFirst)&&detail&&alone(cut.line)&&!!after&&/\p{L}/u.test(after)&&(!/\d/.test(after)||isNumbered(after)),below=!detail?[]:next?tokensOf(after):under?.words??heading,of=!detail?-1:next?index+1:under?.at??top;
    priceFirst=!!cut.line.trim()&&(priceFirst||beginning&&next);
    if(!cut.line.trim()||detail)fresh=true;
    else{
      if(fresh&&!cut.row){heading=tokens;top=index;if(!/\d/.test(cut.line))title={words:tokens,at:index};}
      fresh=cut.row||amounts(without(cut.line,TIMED),'usd').size+durations(cut.line).size>0;
    }
    beginning=!cut.line.trim();
    return {...cut,tokens,all:[...below,...tokens],words:new Set([...here,...below]),of,first:next};
  });
  /**
   * The line in which the entry begins that a line belongs to: a name with a price, next to it or below, before the paragraph is over.
   * A card can have one entry of a long list, and then the prices of all others are about something else.
   */
  let begun=-1,open=false;
  const entries=lines.map(({line,first},index)=>{
    const words=tokensOf(without(line,[...TIMED,...COUNTED,...priced('usd')])).filter(word=>isWord(word)&&!/\d/.test(word)&&!PRICE_WORDS.test(word)),paid=priceIn(line);
    if(!line.trim())begun=-1;
    // The price stands above its name.
    else if(first){begun=index+1;open=false;return begun;}
    else if(lines[index-1]?.first)return begun;
    // "Small: $180" and "$45 - Women's cut" are options below a heading, and entries of their own below another one like them.
    else if(words.length&&(isNumbered(line)||!isDetail(line)&&!(open&&begun>=0)||paid&&(begun<0||priceIn(lines[begun]!.line)))){
      if(paid||priceBelow(index)){begun=index;open=true;}
    }
    if(paid)open=false;
    return begun;
  });
  const similar=new Map([...names].map(([title,name])=>[title,lines.flatMap(({words},index)=>most(name,words)?[index]:[])])),named=new Set([...similar.values()].flat());
  // A row for another size is about this service neither, nor does it count for all of them.
  for(const name of names.values())lines.forEach(({words},index)=>{if(most(letters(name),words))named.add(index);});
  /** The lines that are about a name and not about one that is nearly the same: the number in it has to be there, and nothing that only the other one is called. */
  const ownLines=(name:readonly string[],among:readonly number[])=>{
    const near=[among.filter(index=>beside(name,lines[index]!.all)),among.filter(index=>name.every((token,at)=>!telling(name,at)||lines[index]!.words.has(token)))].find(list=>list.length)??among;
    // A line with the whole name and a number is the one that is meant, whatever else has most of its words.
    const numbered=near.filter(index=>name.every(token=>lines[index]!.words.has(token))&&lines[index]!.tokens.some(token=>/\d/.test(token)&&!name.includes(token)));
    const left=(numbered.length?numbered:near).filter(index=>![...names.values()].some(other=>{
      const {words}=lines[index]!,mine=name.filter(token=>!other.includes(token)),theirs=other.filter(token=>!name.includes(token));
      return mine.length?most(other,words)&&theirs.some(token=>words.has(token))&&!mine.some(token=>words.has(token)):theirs.length>0&&other.every(token=>words.has(token));
    }));
    // "Wash" is not "Wash + wax": of several entries that have the name it is the one that says least besides it, and one that has it from its title comes last.
    const all=left.length?left:near,besides=new Map(all.filter(index=>entries[index]===index&&priceIn(lines[index]!.line)).map(index=>{
      const {line,tokens}=lines[index]!;
      return [index,letters(tokensOf(without(line,[...TIMED,...COUNTED]))).filter(token=>!name.includes(token)&&!PRICE_WORDS.test(token)).length+(name.every(token=>tokens.includes(token))?0:99)];
    })),least=Math.min(...besides.values());
    return all.filter(index=>(besides.get(index)??least)===least);
  };
  for(const [title,name] of names){
    const chosen=ownLines(name,similar.get(title)!),own=new Set<number>();
    for(const index of chosen){
      own.add(index);
      // What stands in the title holds for everything below it: "Deep clean (4 hours)", "Boat charter, up to 8 guests".
      if(lines[index]!.of>=0)own.add(lines[index]!.of);
      // Below a name stands what it costs: two lines, or the whole paragraph when the name is a heading. In a list with one line for each the next one is about something else. Below a heading "Low season $35" is an option, but "Ironing" with its price in the next line is not.
      const heading=!/\d/.test(lines[index]!.tokens.filter(token=>!name.includes(token)).join(' '));
      for(let next=index+1,whole=heading;!lines[index]!.row&&next<index+9&&next<lines.length&&!lines[next]!.row&&(!named.has(next)||chosen.includes(next));next++){
        whole&&=!!lines[next]!.line.trim();
        if(next>index+2&&!whole)break;
        const other=entries[next]!;
        if(other>index&&!chosen.includes(other)&&!(heading&&priceIn(lines[other]!.line))&&!lines[other]!.tokens.some(token=>name.includes(token)&&!lines[index]!.words.has(token))){if(heading)continue;break;}
        own.add(next);
      }
    }
    about.set(title,own);
  }
  const taken=new Set([...about.values()].flatMap(own=>[...own])),whole=lines.map(({line})=>line).join('\n');
  // A sentence such as "All of them take 45 minutes" counts for every service. A row about something else does not.
  const general=lines.filter(({line,row},index)=>!row&&(FOR_ALL.test(line)||!named.has(index)&&!taken.has(index)&&entries[index]!<0)).map(({line})=>line).join('\n');
  // The only line about a deposit counts for all of them as well.
  const deposits=lines.filter(({line})=>DEPOSIT.test(line)&&/\d/.test(line)),deposit=deposits.length===1?[deposits[0]!.once]:[];
  const known={hours:[openings(whole),openings(said,true)],numbers:numbers(said),durations:durations(said)},rentals=rentalsIn(claimed);
  const claims={numbers:numbers(claimed),durations:durations(claimed),times:new Set(all(claimed,'\\b(\\d{1,2}):(\\d{2})\\b').map(([,hour,minute])=>Number(hour)*60+Number(minute)))};
  const missing=new Map<string,string[]>(),add=(what:string,of:string)=>missing.set(what,[...new Set([...missing.get(what)??[],of])]);
  const fits=(set:ReadonlySet<number>,kind:Kind,wanted:number)=>set.has(wanted)||kind==='duration'&&(set.has(wanted/60)||set.has(wanted/1440));
  const spent=new Map<string,string>();
  for(const {field,before,after,part,title,name} of facts){
    const own=about.get(title)!,found=own.size>0,near=lines.filter((_,index)=>!found||own.has(index)),day=WEEKDAYS.indexOf(field),rental=/^(?:Shortest|Longest) rental$/.test(field);
    // Only what is new on this card, and only what the AI has given a name to.
    if((field==='Name'||part)&&before===null&&name.length&&!found&&!most(name,ownWords)&&most(name,claimedWords))add('the name',title);
    for(const {kind,value:wanted,currency='usd'} of factsIn(field,after)){
      const made=kind==='clock'?claims.times.has(wanted):rental?rentals.lengths(field).has(wanted):fits(claims.numbers,kind,wanted)||kind==='duration'&&claims.durations.has(wanted);
      if(!made||before?.includes(after))continue;
      const row=near.map(({line})=>line).join('\n'),sold=[row,general,...(field==='Deposit'?deposit:[])].map(text=>without(text,TIMED));
      /** Next to its name a bare number is enough, unless it is the number of something else. As often as it is there it can stand for something. */
      const bare=(meant:readonly number[],others:readonly string[]=COUNTED)=>{
        const there=tally(without([...near.map(({once})=>nameless(name,once)),...(field==='Deposit'?deposit:[])].join('\n'),[MEASURED,...TIMED,...others,...priced(currency)]));
        return meant.some(number=>{
          const free=Array.from({length:there.get(number)??0},(_,time)=>[title,number,time].join('\n')).find(key=>!found||(spent.get(key)??field)===field);
          if(free)spent.set(free,field);
          return !!free;
        });
      };
      // A rental can be said in periods, as "min. 2" of something that is rented by the week. One period is what the price is for.
      const there=kind==='clock'?known.hours.some(({any,on})=>any.has(wanted)||(day<0?on:[on[day]!]).some(times=>times.has(wanted)))
        :kind==='rate'?known.numbers.has(wanted)||rates(whole).has(wanted)
        :kind==='money'?known.numbers.has(wanted)||sold.some(text=>amounts(text,currency).has(wanted))||bare([wanted])
        :kind==='count'?known.numbers.has(wanted)||counts(row).has(wanted)||counts(general).has(wanted)||bare([wanted])
        :fits(known.numbers,kind,wanted)||[known.durations,durations(row),durations(general)].some(set=>set.has(wanted))||(rental
          ?rentals.periods.some(period=>wanted===period||known.numbers.has(wanted/period)||bare([wanted/period],[])):bare([wanted,wanted/60,wanted/1440]));
      if(!there)add((part?'':field+' ')+after,title);
    }
  }
  return [...missing].map(([what,of])=>what+(what==='the name'?' ':' of ')+of.slice(0,3).map(name=>'"'+name+'"').join(', ')+(of.length>3?' and '+(of.length-3)+' more':''));
}
