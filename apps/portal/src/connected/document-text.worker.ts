import {DocumentProblem,pdfText,wordText} from './document-text';

const page=globalThis as unknown as {onmessage:((event:MessageEvent<{kind?:'docx'|'pdf';bytes?:ArrayBuffer}>)=>void)|null;postMessage(answer:{document:object}):void};
// The PDF library sends messages of its own as soon as it is inside a worker, so the answer has a name.
page.onmessage=({data:{kind,bytes}})=>{
  if(!kind||!bytes)return;
  void (kind==='pdf'?pdfText:wordText)(new Uint8Array(bytes)).then(document=>page.postMessage({document}),
    error=>page.postMessage({document:{problem:error instanceof DocumentProblem?error.message:null}}));
};
