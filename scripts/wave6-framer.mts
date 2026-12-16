import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {assertCustomerReadback} from './wave6-reconciliation.mts';

// Compile the real sample component. The test host only supplies Framer's
// property registration and render-target constants. The module, rendering,
// origin checks, registration, API calls and field logic are the built code.
export async function bundleFramer(testBooking=false){
  const result=await build({
    stdin:{loader:'tsx',resolveDir:process.cwd(),contents:[
      'import * as React from "react";',
      'import {createRoot} from "react-dom/client";',
      'import JourneyPreview from "./examples/website-adaptation/JourneyPreview.tsx";',
      'const host=document.querySelector("#component");',
      'createRoot(host).render(<JourneyPreview siteId={host.dataset.siteId} calendar="strip" '+(testBooking?' testBooking={true}':'')+'/>);',
    ].join('\n')},
    bundle:true,format:'esm',platform:'browser',write:false,minify:true,
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'framer-host-interface',setup(build){
      build.onResolve({filter:/^framer$/},args=>({path:args.path,namespace:'host'}));
      build.onLoad({filter:/^framer$/,namespace:'host'},()=>({contents:[
        'export const ControlType={String:"String",Boolean:"Boolean"};',
        'export function addPropertyControls(component,fields){',
        'if(fields.siteId.type!==ControlType.String||fields.siteId.defaultValue!=="")throw new Error("Invalid Site ID control");',
        'if(fields.testBooking.type!==ControlType.Boolean||fields.testBooking.defaultValue!==false)throw new Error("Expected preview by default");',
        '}',
        'export const RenderTarget={canvas:"canvas", current:()=>document.querySelector("#component").dataset.target};',
      ].join('\n')}));
    }}],
  });
  assert.equal(result.outputFiles.length,1);
  return result.outputFiles[0].text;
}

export async function exerciseFramer(actions,site,state){
  const {modules,sessions,siteHost,guestPage,inspect,check,pace,proof}=actions;
  await pace(10);
  const script=await bundleFramer();
  proof.framerComponentHostSha256=createHash('sha256').update(script).digest('hex');
  siteHost.asset(site,'/preview.js',script);
  const {siteId}=state.installation;
  assert.match(siteId,/^[0-9a-f-]{36}$/);
  const render=(id,target,path)=>siteHost.install(site,
    '<div id="component" data-site-id="'+id+'" data-target="'+target+'"></div>'+
    '<script type="module" src="/preview.js"></script>',path);
  const count=modules.length,requests=sessions.length;
  const tab=await guestPage(render('','preview','/empty'));
  await tab.getByRole('heading',{name:'Connect the published form'}).waitFor();
  assert.equal(await tab.getByTestId('journey-surface').count(),0);
  await tab.goto(render(siteId,'canvas','/canvas'));
  await tab.getByRole('heading',{name:'Open in Preview'}).waitFor();
  assert.equal(modules.length,count);
  assert.equal(sessions.length,requests);
  actions.faults.module=true;
  await tab.goto(render(siteId.toUpperCase(),'preview','/framer'));
  await tab.getByRole('heading',{name:'Preview unavailable'}).waitFor();
  assert.equal(actions.faults.module,false);
  assert.equal(sessions.length,requests);
  await actions.keys(tab.getByRole('button',{name:'Try again'}),tab);
  const shell=await assertCustomerReadback(actions,site,tab,state);
  assert.equal(modules.length,count+1);
  assert.equal(sessions.length,requests+1);
  assert.equal(await tab.locator('lumin-journey-preview').getAttribute('site-id'),siteId);
  await shell.getByRole('button',{name:'Next week'}).first().waitFor();
  const guests=shell.getByLabel('Guest count',{exact:true});
  const host=shell.getByLabel(site.question,{exact:true});
  await guests.fill('6');
  for(let n=0;n<12;n++){
    await tab.keyboard.press('Tab');
    if(await host.evaluate(el=>el.getRootNode().activeElement===el))break;
  }
  assert.ok(await host.evaluate(el=>el.getRootNode().activeElement===el&&el.matches(':focus-visible')));
  await tab.keyboard.type('Charter host');
  assert.equal(await host.inputValue(),'Charter host');
  await guests.fill('5');
  await host.waitFor({state:'hidden'});
  await guests.fill('6');
  assert.equal(await host.inputValue(),'');
  await inspect('framer-charter',tab);
  await tab.close();
  check('Aruba Life · Compiled Framer component stays idle without a site or on canvas. Keyboard retry loads the charter and guest visibility clears hidden answers');
}
