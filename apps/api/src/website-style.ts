import {defaultTreeAdapter as dom,parse,type DefaultTreeAdapterMap} from 'parse5';
import {StyleProposal} from '@lumin/workflow';
import {FlowError} from './repository';

// Intentionally approximate. Never follow links, run page JS, import CSS or
// return the raw page. Only an owner can adopt a proposal into a site profile.
export function extractStyleProposal(html:string):StyleProposal{
  const proposal:StyleProposal={};
  const accept=(key:keyof StyleProposal,value:unknown)=>{
    const parsed=StyleProposal.safeParse({[key]:value});
    if(parsed.success)Object.assign(proposal,parsed.data);
  };
  function declarations(tag:string,body:string){
    for(const line of body.split(';')){
      const colon=line.indexOf(':');
      if(colon<1||line.length>160)continue;
      const key=line.slice(0,colon).trim().toLowerCase();
      const value=line.slice(colon+1).trim();
      const name=key.replace(/^--(?:color-)?/,'');
      if(/^--/.test(key)&&['primary','secondary','surface','text'].includes(name))accept(name as keyof StyleProposal,value);
      if(tag==='button'&&['background-color','background'].includes(key))accept('primary',value);
      if(['html','body',':root'].includes(tag)){
        if(key==='color')accept('text',value);
        if(['background-color','background'].includes(key))accept('surface',value);
      }
      if(key==='font-family'||/^--font-(heading|body)$/.test(key)){
        const face=value.split(',')[0]!.trim().replace(/^["']|["']$/g,'');
        if(['h1','h2'].includes(tag)||key==='--font-heading')accept('headingFont',face);
        else if(['body','html',':root'].includes(tag)||key==='--font-body')accept('bodyFont',face);
      }
      if(/^\d{1,4}px$/.test(value)){
        const n=parseInt(value,10);
        if(key==='--radius'||(key==='border-radius'&&tag==='.card'))accept('radius',n);
        if(key==='--spacing')accept('spacing',n);
        if(key==='border-radius'&&tag==='button')accept('button',n>=40?'pill':n?'rounded':'solid');
        if(/^--breakpoint-(mobile|tablet|desktop)$/.test(key))accept(key.slice(13) as keyof StyleProposal,n);
      }
    }
  }
  const queue:DefaultTreeAdapterMap['node'][]=[parse(html)];
  for(let i=0;i<queue.length;i++){
    const node=queue[i]!;
    if('childNodes' in node)for(const child of node.childNodes)queue.push(child);
    if(!dom.isElementNode(node))continue;
    const attrs=new Map(node.attrs.map(a=>[a.name,a.value]));
    if(node.tagName==='meta'&&attrs.get('name')==='theme-color')accept('primary',attrs.get('content'));
    if(node.tagName==='style'){
      const css=node.childNodes.filter(dom.isTextNode).map(t=>t.value).join('');
      for(const rule of css.split('}')){
        const [selectors,body]=rule.split('{');
        if(body&&selectors&&selectors.length<=120)for(const tag of selectors.split(','))declarations(tag.trim(),body);
      }
    }
    if(attrs.has('style'))declarations(node.tagName,attrs.get('style')!);
  }
  const valid=StyleProposal.safeParse(proposal);
  if(!valid.success)throw new FlowError('NOT_AVAILABLE');
  return valid.data;
}
