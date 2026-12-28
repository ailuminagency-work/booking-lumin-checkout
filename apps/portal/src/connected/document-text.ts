/**
 * The words of a Word or PDF file, and nothing else: no macro, no link, no picture and no other file inside it is opened.
 * Everything that is read is shown to the owner first, so text that a document hides comes to light here. It runs in a
 * worker without access to the page, which is ended when it takes too long (`catalog-files.ts`).
 */
export const DOCUMENT_LIMITS={unpackedBytes:8*1024*1024,pages:30};
/** `message` is for the owner. Any other error means that the file cannot be read. */
export class DocumentProblem extends Error {}
export interface DocumentText {text:string;/** What was left out. */note?:string}

const PROTECTED='This file is protected with a password. Save it without one, or copy the text into your question.';
const unreadable=()=>new Error('unreadable');

// ---- Word ----------------------------------------------------------------------------------------
/** One file of a zip archive. Whatever the archive says about its size, reading stops at the limit. */
async function unzipped(bytes:Uint8Array,wanted:string):Promise<string>{
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),last=bytes.length-22;
  // The list of its files is at the end, before a comment of any length up to 65,535.
  let end=last;
  while(end>=0&&end>=last-65535&&view.getUint32(end,true)!==0x06054b50)end--;
  if(end<0||view.getUint32(end,true)!==0x06054b50)throw unreadable();
  let at=view.getUint32(end+16,true);
  for(let count=view.getUint16(end+10,true);count>0;count--){
    if(view.getUint32(at,true)!==0x02014b50)throw unreadable();
    const nameLength=view.getUint16(at+28,true),name=new TextDecoder().decode(bytes.subarray(at+46,at+46+nameLength));
    if(name===wanted){
      if(view.getUint16(at+8,true)&1)throw new DocumentProblem(PROTECTED);
      const method=view.getUint16(at+10,true),local=view.getUint32(at+42,true);
      if(view.getUint32(local,true)!==0x04034b50||method!==0&&method!==8)throw unreadable();
      const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true),packed=new Blob([bytes.slice(start,start+view.getUint32(at+20,true))]).stream();
      const reader=(method===8?packed.pipeThrough(new DecompressionStream('deflate-raw')):packed).getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
      let text='',size=0;
      for(;;){
        const {done,value}=await reader.read();
        if(done)return text+decoder.decode();
        size+=value.length;
        if(size>DOCUMENT_LIMITS.unpackedBytes){void reader.cancel().catch(()=>undefined);throw new DocumentProblem('This file is too long. Choose one that only has your services.');}
        text+=decoder.decode(value,{stream:true});
      }
    }
    at+=46+nameLength+view.getUint16(at+30,true)+view.getUint16(at+32,true);
  }
  throw unreadable();
}
const ENTITIES:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const readable=(text:string)=>text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,4}));/gi,(whole,decimal?:string,hex?:string,name?:string)=>{
  const code=decimal?Number(decimal):hex?parseInt(hex,16):NaN;
  return name?ENTITIES[name]??whole:code>0&&code<=0x10ffff?String.fromCodePoint(code):'';
});
const oneLine=(text:string)=>text.replace(/\s+/g,' ').trim();

/** Paragraphs as lines, and each row of a table as one line with ` | ` between its cells. */
export function wordLines(xml:string):string{
  // A Word file never declares anything of its own, and what is declared could grow without end.
  if(/<!(?:DOCTYPE|ENTITY)/i.test(xml))throw unreadable();
  const lines:string[]=[],rows:{cells:string[];before:string}[]=[];
  let line='',mark='',words=false,run=false,twice=0;
  for(const [,close,name,attributes='',alone,text] of xml.matchAll(/<(\/?)([\w:]+)([^<>]*?)(\/?)>|([^<>]+)/g)){
    if(text!==undefined){if(words&&!twice)line+=readable(text);continue;}
    const opens=!close,ends=!!(close||alone);
    switch(name){
      // The same words once more, for programs that do not know text boxes.
      case 'mc:Fallback':twice+=ends?alone?0:-1:1;break;
      case 'w:r':run=!ends;break;
      case 'w:t':words=!ends;break;
      // Outside a run this is only the position of a tab.
      case 'w:tab':if(run&&opens)line+=' ';break;
      case 'w:br':case 'w:cr':if(opens)line+=rows.length?' ':'\n';break;
      case 'w:numPr':if(opens)mark='- ';break;
      case 'w:pStyle':if(/w:val="(?:heading|title)/i.test(attributes))mark='# ';break;
      case 'w:p':
        if(!ends)break;
        if(rows.length)line+=' ';
        else{lines.push(line.trim()?mark+line.trim():'');line='';}
        mark='';
        break;
      case 'w:tr':
        if(!ends)rows.push({cells:[],before:line});
        else if(close){
          const row=rows.pop(),said=row?.cells.join(' | ')??'';
          // A table inside a cell is part of what that cell says.
          if(rows.length)line=row!.before+' '+said+' ';else{lines.push(said);line='';}
          break;
        }
        line='';
        break;
      case 'w:tc':if(close){rows.at(-1)?.cells.push(oneLine(line));line='';}break;
      case 'w:tbl':if(close&&!rows.length)lines.push('');break;
    }
  }
  return lines.join('\n');
}
export async function wordText(bytes:Uint8Array):Promise<DocumentText>{
  // What a password-protected Word file and one of before 2007 look like from outside.
  if(bytes[0]===0xd0&&bytes[1]===0xcf)throw new DocumentProblem('Only Word files that end in .docx can be read, without a password. Save this one again as .docx.');
  return {text:wordLines(await unzipped(bytes,'word/document.xml'))};
}

// ---- PDF -----------------------------------------------------------------------------------------
interface Piece {str:string;transform:number[];width:number;height:number}
/** What stands beside each other becomes one line, in whatever order the file has it. A gap of more than two spaces is another column. */
export function pageLines(pieces:readonly Piece[]):string{
  const lines:{y:number;size:number;pieces:{x:number;end:number;str:string}[]}[]=[];
  for(const {str,transform,width,height} of pieces){
    if(!str.trim())continue;
    // Some fonts have control characters where they should have a space.
    const said=str.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ');
    const x=transform[4]!,y=transform[5]!,size=height||Math.hypot(transform[2]!,transform[3]!)||10,near=lines.find(line=>Math.abs(line.y-y)<(line.size+size)/4);
    const line=near??{y,size,pieces:[]};
    if(!near)lines.push(line);
    line.pieces.push({x,end:x+width,str:said});
  }
  let above:number|undefined;
  return lines.sort((a,b)=>b.y-a.y).flatMap(({y,size,pieces})=>{
    let text='',end:number|undefined;
    for(const piece of pieces.sort((a,b)=>a.x-b.x)){
      const gap=end===undefined?0:piece.x-end;
      text+=(gap>size*.65?' | ':gap>size*.12&&!/\s$/.test(text)&&!/^\s/.test(piece.str)?' ':'')+piece.str;
      end=Math.max(end??piece.end,piece.end);
    }
    // More room than between two lines begins something new.
    const apart=above!==undefined&&above-y>size*2.6;
    above=y;
    return [...(apart?['']:[]),oneLine(text)];
  }).join('\n');
}
export async function pdfText(bytes:Uint8Array):Promise<DocumentText>{
  if(!new TextDecoder('latin1').decode(bytes.subarray(0,1024)).includes('%PDF-'))throw unreadable();
  const {getDocument}=await import('unpdf/pdfjs');
  const task=getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,enableXfa:false,verbosity:0});
  try{
    const file=await task.promise.catch(error=>{throw (error as {name?:string}|null)?.name==='PasswordException'?new DocumentProblem(PROTECTED):unreadable();}),pages:string[]=[];
    const count=Math.min(file.numPages,DOCUMENT_LIMITS.pages);
    for(let number=1;number<=count;number++){
      const page=await file.getPage(number),{items}=await page.getTextContent();
      pages.push(pageLines(items.filter((item):item is typeof item&Piece=>'str' in item)));
      page.cleanup();
    }
    const text=pages.filter(Boolean).join('\n\n');
    if(!text)throw new DocumentProblem('This PDF only has pictures of its pages. Add a picture of each page with your services instead.');
    return {text,...(count<file.numPages?{note:'Only the first '+count+' of '+file.numPages+' pages were read.'}:{})};
  }finally{await task.destroy().catch(()=>undefined);}
}
