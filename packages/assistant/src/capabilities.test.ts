import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {AssistantDomain,AssistantDomainView,AssistantProposalKind} from '@lumin/contracts';
import {AREAS} from './areas';
import {CAPABILITIES,capabilitiesHere,capabilityTable,DOMAINS,OWN_TOOLS,todayLines} from './capabilities';

const tools=AREAS.flatMap(area=>area.tools),access=new Map(tools.map(tool=>[tool.name,tool.access])),all=Object.entries(CAPABILITIES);
const file=(path:string)=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8');

describe('the capability registry',()=>{
  it('has every part of the product, and every tool in at least one of them',()=>{
    expect(DOMAINS).toEqual(AssistantDomain.options);
    const listed=new Set(all.flatMap(([,{looks,prepares}])=>[...looks,...prepares]));
    expect([...listed].filter(name=>!access.has(name))).toEqual([]);
    expect(tools.map(tool=>tool.name).filter(name=>!listed.has(name)&&!OWN_TOOLS.includes(name))).toEqual([]);
    expect(OWN_TOOLS.filter(name=>listed.has(name)||!access.has(name))).toEqual([]);
  });
  it.each(all)('%s looks things up with tools that only read, and changes only through a proposal',(_domain,{looks,prepares,changes,state,through,flags,ask})=>{
    expect(looks.filter(name=>access.get(name)!=='read')).toEqual([]);
    expect(prepares.filter(name=>access.get(name)!=='propose')).toEqual([]);
    expect(changes.length>0).toBe(prepares.length>0);
    // Where the assistant can do something there is an owner function behind it, and a question to begin with.
    const used=looks.length+prepares.length>0;
    expect([through.length>0,ask.length>0]).toEqual([used,used]);
    expect(used).toBe(state==='real'||state==='test');
    if(used)expect(flags.length).toBeGreaterThan(0);
  });
  it('knows every kind of change that an approval can make',()=>{
    const listed=new Set(all.flatMap(([,{changes}])=>changes));
    expect(AssistantProposalKind.options.filter(kind=>!kind.startsWith('notes.')&&!listed.has(kind))).toEqual([]);
  });
  it('sends the owner to pages that the Portal has',()=>{
    const routes=[...file('apps/portal/src/components/PortalRoutes.tsx').matchAll(/<Route (?:index|path="([^"]+)")/g)].map(([,path])=>'/'+(path??''));
    const fits=(path:string)=>routes.some(route=>route===path||route.endsWith('/*')&&route!=='/*'&&path.startsWith(route.slice(0,-1)));
    expect(all.flatMap(([,{path}])=>path&&!fits(path)?[path]:[])).toEqual([]);
    expect([fits('/invented'),fits('/settings/notifications')]).toEqual([false,true]);
  });
  it('speaks to the owner in short, plain sentences',()=>{
    for(const [domain,{title,note,cannot,ask}] of all)for(const words of [title,note,...cannot,...ask]){
      expect(words,domain).not.toMatch(/\b(?:APIs?|SQL|JSON|endpoints?|webhooks?|tenants?|staging|backend|database|revisions?)\b|_/i);
      expect(words.length,words).toBeLessThanOrEqual(110);
    }
  });
  it('calls nobody "you" where the model reads it as well, because there "you" is the assistant',()=>{
    expect(todayLines()).not.toMatch(/\byour?s?\b/i);
  });
  it('never makes more of the product than it is',()=>{
    expect(CAPABILITIES.payments).toMatchObject({state:'test',prepares:[],changes:[]});
    expect(CAPABILITIES.payments.note).toContain('test');
    expect([CAPABILITIES.website.state,CAPABILITIES.journey.state,CAPABILITIES.analytics.state]).toEqual(['test','test','test']);
    expect([CAPABILITIES.documents.state,CAPABILITIES.workforce.state]).toEqual(['missing','missing']);
  });
  it('says for a deployment what is switched on there',()=>{
    const view=(names:readonly string[],sending:Parameters<typeof capabilitiesHere>[1]='connected')=>
      Object.fromEntries(capabilitiesHere(names.map(name=>({name})),sending).map(item=>[item.domain,AssistantDomainView.parse(item)]));
    const full=view([...access.keys()]);
    expect(full.services).toMatchObject({state:'real',look:true,prepare:true,path:'/services'});
    expect(full.documents).toMatchObject({state:'missing',look:false,prepare:false,ask:[]});
    const little=view(['get_catalog']);
    expect(little.services).toMatchObject({state:'real',look:true,prepare:false});
    expect(little.bookings).toMatchObject({state:'off',look:false,prepare:false,ask:[],note:'This is not switched on here yet.'});
    // Whether messages leave is another question than whether they can be written.
    expect([view([...access.keys()],'simulated').communications!.state,view([...access.keys()],'not_connected').communications!.state,full.communications!.state]).toEqual(['test','off','real']);
  });
  it('is the table in the documentation',()=>{
    // To write it again: put what this test expects between the two markers.
    const [,shown]=file('docs/ASSISTANT.md').split(/<!-- capabilities:(?:start|end) -->\n/);
    expect(shown).toBe(capabilityTable()+'\n');
  });
  it('fits into one answer of the guide',()=>{
    expect(todayLines().split('\n')).toHaveLength(DOMAINS.length);
    expect(todayLines().length).toBeLessThan(1650);
  });
});
