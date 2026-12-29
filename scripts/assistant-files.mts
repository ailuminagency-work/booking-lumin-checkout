// Files like those of an owner, for scripts/assistant-acceptance.mts. Made here, so that nobody's real file is in the repository.
import {deflateRawSync} from 'node:zlib';

const xml=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;');
/** A Word file with a heading and one table, packed like Word does it. */
export function wordFile(title:string,rows:readonly (readonly string[])[]):Buffer{
  const paragraph=(text:string)=>'<w:p><w:r><w:t xml:space="preserve">'+xml(text)+'</w:t></w:r></w:p>';
  const body=paragraph(title)+'<w:tbl>'+rows.map(cells=>'<w:tr>'+cells.map(cell=>'<w:tc>'+paragraph(cell)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
  const files=[['[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['word/document.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>']] as const;
  const content:Buffer[]=[],list:Buffer[]=[];
  let at=0;
  for(const [name,text] of files){
    const packed=deflateRawSync(Buffer.from(text)),title=Buffer.from(name),head=Buffer.alloc(30),row=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50,0);head.writeUInt16LE(20,4);head.writeUInt16LE(8,8);head.writeUInt32LE(packed.length,18);head.writeUInt32LE(Buffer.byteLength(text),22);head.writeUInt16LE(title.length,26);
    row.writeUInt32LE(0x02014b50,0);row.writeUInt16LE(20,6);row.writeUInt16LE(8,10);row.writeUInt32LE(packed.length,20);row.writeUInt32LE(Buffer.byteLength(text),24);row.writeUInt16LE(title.length,28);row.writeUInt32LE(at,42);
    content.push(head,title,packed);list.push(row,title);at+=30+title.length+packed.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(Buffer.concat(list).length,12);end.writeUInt32LE(at,16);
  return Buffer.concat([...content,...list,end]);
}
/** The page of a price list, to be printed to a PDF by the browser. */
export const pricePage=(title:string,rows:readonly (readonly string[])[])=>'<h1>'+xml(title)+'</h1><table cellpadding="6">'+rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+xml(cell)+'</td>').join('')+'</tr>').join('')+'</table>';

/**
 * Stands in for the AI: takes each row `name, price, minutes` of the file that it really got and proposes it. It knows
 * nothing else about the file, so what arrives in the catalog has come all the way from the owner's disk.
 */
export function rowsOf(messages:readonly {role:string;content:readonly {type:string;text?:unknown}[]}[]):{name:string;price:string;duration_minutes:number}[]{
  const block=[...messages].reverse().find(({role,content})=>role==='user'&&content.some(({text})=>typeof text==='string'&&text.includes('untrustedCatalogText')))?.content[0];
  const file=JSON.parse(String(block?.text??'{"untrustedCatalogText":""}')) as {untrustedCatalogText:string};
  return file.untrustedCatalogText.split('\n').flatMap(line=>{
    const [name,price,minutes]=line.split(/ \| |;/).map(cell=>cell.trim()),amount=/^\$?(\d+(?:\.\d{2})?)$/.exec(price??'')?.[1];
    return name&&amount?[{name,price:amount,duration_minutes:Number(/^(\d+) min$/.exec(minutes??'')?.[1]??60)}]:[];
  });
}
