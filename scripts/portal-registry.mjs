// Static release inventory. Walk source text only. Never execute application modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const registry = path.join(root, 'docs/PORTAL_REGISTRY.md');
const args = process.argv.slice(2);
const check = args[0] === '--check';
if (check) args.shift();
if (args.length && !(args.length === 2 && args[0] === '--audit' && args[1].endsWith('.json')))
  throw Error('Usage: node scripts/portal-registry.mjs [--check] [--audit file.json]');
const apps = ['portal', 'checkout', 'command-center'];
const files = [];
function collect(dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), {withFileTypes:true})) {
    if (/^(__tests__|__fixtures__|test-utils|node_modules|dist)$/.test(entry.name)) continue;
    const file = dir+'/'+entry.name;
    if (entry.isDirectory()) collect(file);
    if (entry.isFile() && !/(?:\.(?:spec|test|d)\.[tj]sx?|\/test-setup.ts)$/.test(file)) files.push(file);
  }
}
for (const app of apps) {
  for (const sub of ['src', 'public']) collect('apps/'+app+'/'+sub);
  files.push('apps/'+app+'/index.html');
}
const sources = new Map(files.sort().filter(f=>/\.(?:[tj]sx?|css|html)$/.test(f))
  .map(f=>[f,fs.readFileSync(path.join(root,f),'utf8')]));
const routes = [], redirects = [], navigation = [], mounted = [], endpoints = [], modules = [];
const surfaces = [], unusedImports = [], deprecated = [], views = [], components = [];
const checkout = new Map();
const unique = list => [...new Set(list)].sort();
const concise = (s='') => s.replace(/\s+/g,' ').trim().slice(0,110);
function walk(n, visit) {
  visit(n);
  n.forEachChild(child=>{walk(child,visit)});
}
function attr(node,key) {
  const prop=node.attributes.properties.find(p=>ts.isJsxAttribute(p) && p.name.text===key);
  if (!prop) return;
  const v = prop.initializer;
  return !v ? 'true' : ts.isStringLiteral(v) ? v.text : v.expression?.getText();
}
function ownerOf(n) {
  for(let a=n.parent; a; a=a.parent) {
    const name = a.name?.getText();
    if (name && /^[A-Z]/.test(name) && (ts.isFunctionDeclaration(a)||ts.isVariableDeclaration(a)||ts.isClassDeclaration(a))) return name;
  }
  return '';
}
function renderNames(n) {
  if(!n) return [];
  if(ts.isParenthesizedExpression(n)) return renderNames(n.expression);
  if(ts.isConditionalExpression(n)) return [...renderNames(n.whenTrue), ...renderNames(n.whenFalse)];
  if(ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken)return renderNames(n.right);
  if(ts.isBinaryExpression(n)) return [...renderNames(n.left), ...renderNames(n.right)];
  if(ts.isIdentifier(n)) return n.text==='undefined'?[]:[n.text];
  if(ts.isCallExpression(n)&& n.expression.getText()==='page') return [...renderNames(n.arguments[1]),'UnavailablePage'];
  if(ts.isCallExpression(n))return [n.expression.getText()+'()'];
  if(ts.isJsxFragment(n)) return n.children.flatMap(renderNames);
  if(ts.isJsxExpression(n)) return renderNames(n.expression);
  const tag = ts.isJsxElement(n)?n.openingElement:ts.isJsxSelfClosingElement(n)?n:null;
  if(!tag) return [];
  const name = tag.tagName.getText();
  if((name==='Suspense'||name.endsWith('.Provider')) && ts.isJsxElement(n))return n.children.flatMap(renderNames);
  if(name==='Navigate') return ['→ '+(attr(tag,'to')?.match(/pathname:\s*["']([^"']+)/)?.[1]??attr(tag,'to'))];
  if(name==='ConnectedRouteLoader') return [attr(tag,'load')||name];
  return [name];
}
function binding(node) {
  return node.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.text==='element')?.initializer?.expression;
}
function buttonStatus(node) {
  if(attr(node,'disabled')==='true')return 'disabled';
  const click=attr(node,'onClick');
  if(click && /^(?:undefined|null|\(\s*\)\s*=>\s*\{\s*\})$/.test(click.trim())) return 'review';
  if(click || ['onPointerDown','onMouseDown','onKeyDown','onTouchStart','onPointerUp','onClickCapture','onMouseUp'].some(k=>attr(node,k)))return 'handler';
  if(node.attributes.properties.some(ts.isJsxSpreadAttribute))return 'spread';
  if(['commandFor','popoverTarget','formAction','form'].some(k=>attr(node,k))) return 'native';
  for(let p=node.parent;p;p=p.parent){
    if(!ts.isJsxElement(p)) continue;
    const el=p.openingElement;
    if(el.tagName.getText()==='fieldset' && attr(el,'disabled')==='true')return 'disabled';
    if(el.tagName.getText()==='form' && attr(node,'type')!=='button')return 'form';
    if(attr(el,'onClick'))return 'ancestor';
  }
  return 'review';
}
for(const [file,source] of sources) {
  if(!/\.[tj]sx?$/.test(file) || !file.includes('/src/')) continue;
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
  if(ast.parseDiagnostics.length) throw Error('Syntax error in '+file);
  const names = new Map(), imports=[], locals=[];
  const loc = n => ({file,line:ast.getLineAndCharacterOfPosition(n.getStart()).line+1});
  const remember = (s,n)=> {if(s && ts.isStringLiteralLike(s)) imports.push({specifier:s.text,line:loc(n).line});};
  walk(ast,n=>{
    if(ts.isIdentifier(n)) names.set(n.text,(names.get(n.text)||0)+1);
    if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)){
      remember(n.moduleSpecifier,n);
      const c=n.importClause;
      if(c?.name)locals.push(c.name);
      const b=c?.namedBindings;
      if(b) locals.push(...(ts.isNamedImports(b)?b.elements.map(x=>x.name):[b.name]));
    }
    if(ts.isCallExpression(n)&&n.expression.kind===ts.SyntaxKind.ImportKeyword)remember(n.arguments[0],n);
    if (ts.isFunctionDeclaration(n)||ts.isClassDeclaration(n)||ts.isVariableDeclaration(n)) {
      if (ts.getJSDocDeprecatedTag(n))deprecated.push({...loc(n),name:n.name?.getText()});
      if(n.name && /^[A-Z][a-zA-Z0-9]*$/.test(n.name.getText()) && file.endsWith('tsx') &&
        (!ts.isClassDeclaration(n)||n.members.some(member=>member.name?.getText()==='render')) &&
        (!ts.isVariableDeclaration(n)||n.initializer && (ts.isArrowFunction(n.initializer)||ts.isFunctionExpression(n.initializer)||/^(?:lazy|memo|forwardRef)\(/.test(n.initializer.getText())))) {
        components.push({...loc(n),name:n.name.getText()});
      }
      if(ts.isVariableDeclaration(n)&&n.initializer){
        const name=n.name.getText();
        if(['LEGACY','CONNECTED_ALIASES','CONNECTED_TARGETS'].includes(name) && ts.isObjectLiteralExpression(n.initializer))
          for(const p of n.initializer.properties) if(ts.isPropertyAssignment(p)) redirects.push({...loc(p),map:name,from:p.name.text,to:p.initializer.text});
        if(file.endsWith('ConnectedCommandCenter.tsx') && n.type?.getText()==='ViewSpec')
          views.push({name,key:n.initializer.properties?.find(p=>p.name?.text==='key')?.initializer?.text});
      }
    }
    if(ts.isRegularExpressionLiteral(n) && file==='apps/checkout/src/App.tsx' && /(?:relativePath|location\.pathname)/.test(n.parent.parent.getText())){
      const match=n.text.match(/^\/\^([^()]+)\(/);
      if(match) {
        let scope=n.parent;
        while(scope && !ts.isVariableDeclaration(scope) && !ts.isIfStatement(scope))scope=scope.parent;
        checkout.set(n.text,{...loc(n),prefix:match[1].replaceAll('\\/','/').replace(/^\//,''),pattern:n.text,binding:scope?.name?.getText()});
      }
    }
    if(ts.isStringLiteralLike(n)){
      if(/^\/(?:settings|services|calendar|payments|bookings)\//.test(n.text))endpoints.push({...loc(n),target:n.text});
      if(ts.isPropertyAssignment(n.parent)&&n.parent.name.getText()==='to'&&n.text.startsWith('/'))
        navigation.push({...loc(n),target:n.text,label:n.parent.parent.properties.find(p=>p.name?.text==='label')?.initializer?.text});
    }
    if(!ts.isJsxOpeningElement(n)&&!ts.isJsxSelfClosingElement(n))return;
    const tag=n.tagName.getText(), role=attr(n,'role'), css=attr(n,'className')||'';
    if(file==='apps/checkout/src/App.tsx' && ownerOf(n)==='App' && /^(Hosted|PayPal)/.test(tag)){
      let scope=n.parent;
      while(scope && !ts.isIfStatement(scope))scope=scope.parent;
      const condition=scope?.expression.getText()||'';
      for(const record of checkout.values()){
        if(record.binding ? (attr(n,'installationId')||'').includes(record.binding) : condition.includes(record.pattern))
          record.renderer=tag;
      }
    }
    if(tag==='Route')routes.push({...loc(n),owner:ownerOf(n),path:'/'+(attr(n,'path')||'').replace(/^\//,''),renders:unique(renderNames(binding(n)))});
    if(tag==='PortalRoutes')for(const p of n.attributes.properties){
      if(!ts.isJsxAttribute(p))continue;
      const names=unique(renderNames(p.initializer?.expression));
      if(names.length)mounted.push({...loc(p),slot:p.name.text,renders:names});
    }
    const kinds=[];
    if(tag==='button'||role==='button'||attr(n,'onClick')||/Button$/.test(tag))kinds.push('action');
    if(['Link','NavLink','Navigate','a'].includes(tag))kinds.push('link');
    if(tag==='dialog'||role==='dialog'||role==='alertdialog'||/Modal|Dialog|Drawer|Sheet/.test(tag)||/\b(drawer|modal|sheet)\b/.test(css))kinds.push('overlay');
    if(['tab','tablist','tabpanel'].includes(role)||/Tab(s|List|Panel)?$/.test(tag))kinds.push('tab');
    if(['input','select','textarea','fieldset','form','summary','details'].includes(tag)||role==='switch')kinds.push('field');
    if(/Editor|Settings|Inspector|Wizard|Builder|Composer|Panel|Studio/.test(tag))kinds.push('editor');
    if(!kinds.length)return;
    const owner=ownerOf(n);
    if(/Settings|Config|Preferences|Policy|Policies/.test(file+owner+tag))kinds.push('settings');
    const label=attr(n,'aria-label')||attr(n,'title')||attr(n,'name')||
      (ts.isJsxElement(n.parent)?n.parent.children.filter(x=>ts.isJsxText(x)||ts.isJsxExpression(x)).map(x=>x.getText()).join(' '):'');
    surfaces.push({...loc(n),owner,tag,role,kinds,label:concise(label),target:attr(n,'to')||attr(n,'href'),
      ...(tag==='button'?{binding:buttonStatus(n)}:{}),events:n.attributes.properties.filter(p=>ts.isJsxAttribute(p)&&/^on[A-Z]/.test(p.name.text)).map(p=>p.name.text)});
  });
  for(const id of locals) if(names.get(id.text)===1)unusedImports.push({...loc(id),name:id.text});
  for(const item of imports){
    if(file.startsWith('apps/portal/') && item.specifier==='@lumin/templates')item.target='apps/portal/src/demo-onboarding/lumin-templates.ts';
    if(!item.specifier.startsWith('.'))continue;
    const base=path.posix.join(path.posix.dirname(file),item.specifier.split('?')[0].replace(/\.[mc]?js$/,''));
    item.target=['','.ts','.tsx','.js','.jsx','/index.ts','/index.tsx'].map(ext=>base+ext).find(f=>files.includes(f));
  }
  modules.push({file,imports});
}
const byFile=new Map(modules.map(m=>[m.file,m.imports]));
const reached=new Set();
function follow(file){
  if (reached.has(file))return;
  reached.add(file);
  for(const {target} of byFile.get(file)||[])if(target)follow(target);
}
for(const app of apps) follow('apps/'+app+'/src/main.tsx');
// Checkout also builds a standalone library for installation on customer websites.
if(fs.readFileSync(path.join(root,'apps/checkout/vite.config.ts'),'utf8').includes('src/journey-embed.tsx'))
  follow('apps/checkout/src/journey-embed.tsx');
const detached=modules.map(m=>m.file).filter(f=>!reached.has(f));
const publicFiles=files.filter(file=>file.includes('/public/')||/\.(png|webp|jpg|svg|woff2?)$/.test(file));
const resources=publicFiles.map(file=>({file,referencedBy:[...sources].filter(([from,text])=>from!==file&&text.includes(path.basename(file))).map(([from])=>from)}));
const buttonReview=surfaces.filter(s=>s.binding==='review');
const summary=Object.fromEntries(apps.map(app=>{
  const own=items=>items.filter(x=>x.file.startsWith('apps/'+app+'/'));
  return [app,{files:own(modules).length,components:own(components).length,
    ...Object.fromEntries(['action','field','tab','overlay','link','editor','settings'].map(k=>[k,own(surfaces).filter(s=>s.kinds.includes(k)).length])),
    review:own(buttonReview).length}];
}));
const lines=['# Booking Lumin route and component registry','',
  'Generated from application source with `node scripts/portal-registry.mjs`. Use `--check` to detect drift or `--audit path/to/report.json` for per-control source locations, handlers, links, settings, imports and asset candidates.',
  '',
  'Counts describe static JSX sites. A mapped control can render many times and a conditional site may be hidden. Categories overlap. Review counts flag native buttons without an obvious binding. Component props, delegated actions, permissions and runtime availability require separate verification.',
  '',
  '| App | Modules | Components | Actions | Fields | Tab sites | Overlays | Links | Editors | Settings sites | Review |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
for (const [app,values] of Object.entries(summary))lines.push('| '+app+' | '+Object.values(values).join(' | ')+' |');
const code=s=>'`'+String(s).replaceAll('|','&#124;').replaceAll('`','')+'`';
const list=items=>items.map(code).join(', ');
function table(title,headers,rows){
  lines.push('', '## '+title,'','| '+headers.join(' | ')+' |','| '+headers.map(()=>'---').join(' | ')+' |');
  for(const row of rows)lines.push('| '+row.join(' | ')+' |');
}
const routeRows=app=>routes.filter(r=>r.file.startsWith('apps/'+app+'/')).map(r=>[code(r.path),code(r.owner),list(r.renders)||'Inline fallback']);
table('Owner portal',['Path','Router','Possible renderers or connected slots'],routeRows('portal'));
lines.push('','The portal router shares declarations across modes. A demo renderer is only a possibility for explicit demo mode. Lowercase slot names refer to the connected controller. Capability and role checks determine which slots are supplied.');
table('Connected portal',['Slot','Controller or loader'],mounted.filter(m=>m.file.endsWith('/ConnectedPortal.tsx')).map(m=>[code(m.slot), list(m.renders)]));
table('Compatibility and navigation maps',['Source','From','To'],redirects.map(r=>[code(r.map),code(r.from),code(r.to)]));
table('Customer checkout',['Path relative to the configured base','Renderer'],[
 ...[...checkout.values()].map(r=>[code('/'+r.prefix+(r.prefix.endsWith('/')?':installationId':'')),code(r.renderer||'Review App.tsx')]),
 ['Connected default',code('ConnectedCheckout')],['Explicit demo default',code('DemoCheckoutEntry')]]);
lines.push('','Checkout validates URL formats and modes in [App.tsx](../apps/checkout/src/App.tsx). The dedicated /checkout/ alias is limited by the published route prefix. Invalid published links fail closed.');
table('Command Center demo routes',['Path','Router','Renderer'],routeRows('command-center'));
lines.push('','The signed-in Command Center uses [ConnectedCommandCenter](../apps/command-center/src/connected/ConnectedCommandCenter.tsx) with permission-checked views. Its view keys are '+list(views.map(x=>x.key))+'.');
table('Workspace entry components',['Module','Declared components and lazy bindings'],modules.filter(m=>/\/(App|Layout|PortalRoutes|ConnectedPortal|ConnectedCommandCenter|ConnectedCheckout|.*(?:Studio|Workspace|Builder|Composer|Wizard|Inspector|Settings|Page))\.tsx$/.test(m.file)).map(m=>{
 const names=components.filter(c=>c.file===m.file).map(c=>c.name);
 return ['['+m.file.replace(/^apps\//,'')+'](../'+m.file+')',list(names)];
}).filter(([,names])=>names));
lines.push('','The detailed audit includes nested helper components, imports and dynamic imports with literal paths. Unused bindings are lexical candidates. Reachability starts at each main.tsx and follows relative module paths. Public files, shared packages, vendor aliases and external embeds can be referenced outside this graph. Do not delete any candidate on this evidence alone.','');
const generated=lines.join('\n');
if(check){
  if(!fs.existsSync(registry)||fs.readFileSync(registry,'utf8').replaceAll('\r\n','\n')!==generated){
    console.error('Regenerate docs/PORTAL_REGISTRY.md with node scripts/portal-registry.mjs');
    process.exitCode=1;
  }
}else fs.writeFileSync(registry,generated);
if(args.length) fs.writeFileSync(args[1],JSON.stringify({summary,routes,checkout:[...checkout.values()],redirects,mounted,navigation,views,endpoints,components,surfaces,buttonReview,modules,unusedImports,deprecated,detached,resources},null,2)+'\n');
console.log(JSON.stringify(summary));
